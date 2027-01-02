// The Agent Bridge's shared ground: switches, tokens, limits and the audit (docs/boss/FEATURE_RULES.md "The Agent Bridge").
// Everything here fails closed: a row that cannot be read is off, a count that cannot be taken is a refusal.
import type { Env } from "../env";
import { noelleRunning } from "../lib/noelleRunning";
import { operatingStopped } from "../lib/operatingStop";
import { DAY, LIMITS, OUTSIDE } from "../../../shared/boss/agentBridge.mjs";

export type Agent = "sequoia" | "simone" | "noelle" | "muse" | "duet" | "dot";
export type Status = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503;

export class BridgeError extends Error {
  constructor(public status: Status, public code: string, message: string, public retryAfter?: number) { super(message); }
}
export const refuse = (status: Status, code: string, message: string, retryAfter?: number): never => {
  throw new BridgeError(status, code, message, retryAfter);
};

export const isOutside = (agent: string): boolean => (OUTSIDE as readonly string[]).includes(agent);

/** The whole bridge. Off unless the row says `on`; a read that fails is off. */
export async function bridgeOn(db: D1Database): Promise<boolean> {
  try {
    const row = await db.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'bridge'").first<{ value: string }>();
    return row?.value === "on" && !(await operatingStopped(db));
  } catch { return false; }
}

/** One agent's switch. Sequoia has none. Noelle also needs Noelle herself to be on. */
export async function agentOn(env: Env, agent: string): Promise<boolean> {
  if (agent === "sequoia") return true;
  try {
    const row = await env.DB.prepare("SELECT enabled FROM agent_bridge_agents WHERE id = ?").bind(agent).first<{ enabled: number }>();
    if (row?.enabled !== 1) return false;
    return agent === "noelle" ? await noelleRunning(env) : true;
  } catch { return false; }
}

export async function agentRow(db: D1Database, agent: string): Promise<{ poll_hours: number; training_off_at: number | null; last_read_at: number | null }> {
  const row = await db.prepare("SELECT poll_hours, training_off_at, last_read_at FROM agent_bridge_agents WHERE id = ?").bind(agent)
    .first<{ poll_hours: number; training_off_at: number | null; last_read_at: number | null }>();
  return row ?? { poll_hours: LIMITS.pollHours, training_off_at: null, last_read_at: null };
}

export async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

export const newId = (prefix: string): string => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;

/** A new token for one outside agent. Only its hash is kept; the value is returned once. */
export async function mintToken(db: D1Database, agent: string, now: number): Promise<{ id: string; token: string; expires_at: number }> {
  if (!isOutside(agent)) refuse(400, "not_outside", "only an outside agent holds a token");
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = `bridge_${btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
  const id = newId("tok");
  const expires = now + LIMITS.tokenDays * DAY;
  const [made] = await db.batch([
    db.prepare(`INSERT INTO agent_bridge_tokens (id, agent_id, hash, created_at, expires_at)
        SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM agent_bridge_tokens WHERE agent_id = ? AND revoked_at IS NULL AND expires_at > ?) < ?`)
      .bind(id, agent, await sha256(token), now, expires, agent, now, LIMITS.liveTokens),
    auditIf(db, { at: now, actor: "sequoia", tool: "mint_token", outcome: agent }),
  ]);
  if (!made!.meta.changes) refuse(409, "token_limit", "Two keys are already live. Remove one first");
  return { id, token, expires_at: expires };
}

export async function revokeToken(db: D1Database, id: string, now: number): Promise<boolean> {
  const [done] = await db.batch([
    db.prepare("UPDATE agent_bridge_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, id),
    auditIf(db, { at: now, actor: "sequoia", tool: "revoke_token", outcome: id }),
  ]);
  return Boolean(done!.meta.changes);
}

/** Whose live token this is, or null. Reads only; nothing is written for a bad one. */
export async function tokenAgent(db: D1Database, token: string, now: number): Promise<Agent | null> {
  if (!/^bridge_[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await db.prepare("SELECT agent_id FROM agent_bridge_tokens WHERE hash = ? AND revoked_at IS NULL AND expires_at > ?")
    .bind(await sha256(token), now).first<{ agent_id: Agent }>();
  return row && isOutside(row.agent_id) ? row.agent_id : null;
}

export interface AuditRow { at: number; actor: string; tool: string; outcome: string; task_id?: string | null; message_id?: string | null; hash?: string | null }
const AUDIT_COLUMNS = "INSERT INTO agent_bridge_audit (at, actor, tool, task_id, message_id, outcome, hash)";
const auditArgs = (r: AuditRow) => [r.at, r.actor, r.tool, r.task_id ?? null, r.message_id ?? null, r.outcome, r.hash ?? null] as const;
/** Ids and codes only, never text. */
export const audit = (db: D1Database, r: AuditRow) => db.prepare(`${AUDIT_COLUMNS} VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(...auditArgs(r));
/** Placed straight after a guarded write in one batch: recorded only when that write changed a row. */
export const auditIf = (db: D1Database, r: AuditRow) => db.prepare(`${AUDIT_COLUMNS} SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() > 0`).bind(...auditArgs(r));

/** Count one use in a window and say whether it is still within the limit. */
export async function within(db: D1Database, agent: string, kind: string, window: string, limit: number): Promise<boolean> {
  const row = await db.prepare(`INSERT INTO agent_bridge_usage (agent, kind, window, count) VALUES (?, ?, ?, 1)
      ON CONFLICT (agent, kind, window) DO UPDATE SET count = count + 1 RETURNING count`)
    .bind(agent, kind, window).first<{ count: number }>();
  return (row?.count ?? Infinity) <= limit;
}

/** The door's limits for an outside agent. Finishing and stopping keep a reserve when the day's writes are used. */
export async function spendLimits(db: D1Database, agent: string, write: boolean, reserved: boolean, now: number): Promise<void> {
  const iso = new Date(now).toISOString();
  const day = iso.slice(0, 10);
  const untilTomorrow = Math.ceil((DAY - (now % DAY)) / 1000);
  if (!(await within(db, agent, "minute", iso.slice(0, 16), LIMITS.perMinute))) refuse(429, "per_minute", "too many calls this minute", 60);
  if (!(await within(db, agent, "day", day, LIMITS.perDay))) refuse(429, "per_day", "today's calls are used", untilTomorrow);
  if (!write) return;
  if (await within(db, agent, "write", day, LIMITS.writesPerDay)) return;
  if (reserved && (await within(db, agent, "reserve", day, LIMITS.reservePerDay))) return;
  refuse(429, "writes_per_day", "today's writes are used", untilTomorrow);
}

/** Turning an agent (or the whole bridge) off drops its leases at once, so a late completion is refused. */
export async function setSwitch(env: Env, target: string, on: boolean, now: number): Promise<void> {
  const db = env.DB;
  const change = target === "bridge"
    ? db.prepare(`INSERT INTO agent_bridge_settings (key, value, updated_at) VALUES ('bridge', ?, ?)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(on ? "on" : "off", now)
    : db.prepare("UPDATE agent_bridge_agents SET enabled = ?, updated_at = ? WHERE id = ?").bind(on ? 1 : 0, now, target);
  const stmts = [change, auditIf(db, { at: now, actor: "sequoia", tool: "switch", outcome: `${target}:${on ? "on" : "off"}` })];
  if (!on) {
    stmts.push(db.prepare(`UPDATE agent_bridge_tasks SET status = 'open', lease_holder = NULL, lease_expires_at = NULL, paused_lease_ms = NULL, state_at = ?
        WHERE status IN ('claimed','checking') ${target === "bridge" ? "" : "AND assignee = ?"}`).bind(...(target === "bridge" ? [now] : [now, target])));
  }
  await db.batch(stmts);
}

/**
 * No earlier yes stands (a restore, or a new set of passkeys): every approval is unread again and above green it waits
 * for her own tap. A held task stays held and returns to triage when it is let go. A refusal stays a refusal.
 */
export const unapproveAll = (db: D1Database) => db.prepare(`UPDATE agent_bridge_tasks SET approval = CASE WHEN approval = 'refused' THEN 'refused' ELSE 'unread' END,
  approval_by = NULL, approval_at = NULL, approval_hash = NULL, her_tap_needed = 1, crossed = 0, cleared = '{}',
  lease_holder = NULL, lease_expires_at = NULL, paused_lease_ms = NULL,
  prior_status = CASE WHEN status = 'held' THEN 'triage' ELSE prior_status END,
  status = CASE WHEN status IN ('open','claimed','checking','returned') THEN 'triage' ELSE status END`);

/**
 * Bridge cards are raised from the tasks and are never restored: a planted row could carry innocent words over a real
 * task. Nor may a restore rewrite the words of a card that is live now. Both are taken out of the snapshot's rows,
 * with the rows that cannot stand without them (their history and attachments), so the restore still commits.
 */
export async function dropBridgeCards(db: D1Database, tables: Record<string, unknown>): Promise<void> {
  type Row = Record<string, unknown>;
  const rowsOf = (name: string) => (Array.isArray(tables[name]) ? (tables[name] as Row[]) : []);
  const live = await db.prepare("SELECT id, approval_id FROM judgement_calls WHERE resume_kind LIKE 'agent_bridge%'").all<Row>();
  const planted = rowsOf("judgement_calls").filter((r) => String(r?.resume_kind ?? "").toLowerCase().startsWith("agent_bridge"));
  const bridge = [...live.results, ...planted];
  const judgements = new Set(bridge.map((r) => r.id));
  const cards = new Set(bridge.map((r) => r.approval_id).filter(Boolean));
  for (const name of Object.keys(tables)) {
    if (!Array.isArray(tables[name])) continue;
    tables[name] = rowsOf(name).flatMap((r) => {
      if (name === "approvals") return cards.has(r?.id) ? [] : [r];
      if (name === "judgement_calls") return planted.includes(r) ? [] : [r];
      if (judgements.has(r?.judgement_id)) return [];
      if (!cards.has(r?.approval_id)) return [r];
      return name === "approval_events" ? [] : [{ ...r, approval_id: null }];
    });
  }
}
