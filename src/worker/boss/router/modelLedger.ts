/**
 * THE MODEL LEDGER (model plan draft 3, her yes 4 Dec 2026; "claude api fallback is last resort but cap it").
 *
 * One place in D1 (migration 0389) that every Claude API use is written to, whichever path spent it: the Worker's
 * Anthropic adapter (anthropic.ts), any-model.mjs and ai-run/talk on the Mac (POST /api/boss/model-ledger/...). The
 * rules are src/shared/models/ledger.mjs; this file is only their D1 side.
 *
 * - Gate: before any claude_api call. A ledger that cannot be read refuses (CLAUDE_API_LEDGER_UNREAD), switch or no
 *   switch; at chains.json `stopCents` it refuses (CLAUDE_API_CAP) once `claude_api_cap_enforced` is "true".
 * - Warn: the first spend that takes the month to `warnCents` writes ONE Notices line that month.
 * - Workers AI: neurons per account per day (read by Toni's risk watch from Cloudflare's analytics). Past $10 of
 *   overage across both accounts the main account's lane stops and ONE Notices line goes out that day.
 * - Monday: one usage line (calls per lane per kind, and how many reached the Claude API).
 * Nothing here ever reloads, buys or raises anything.
 */
import { KIND_IDS, LANE_IDS } from "../../../shared/models/chains.mjs";
import {
  CAP_DOLLARS_SETTING, CAP_SETTING, capFromSetting, CLOUDFLARE_ACCOUNTS, CLOUDFLARE_OVERAGE_CAP_CENTS, LEDGER_SOURCES, capDecision, centralClock,
  claudeApiWarnLine, cloudflareOverageLine, ledgerDay, ledgerMonth, weeklyUsageLine, workersAiOverageCents,
  type CapDecision, type NoticeLine,
} from "../../../shared/models/ledger.mjs";
import { appendMorningLines } from "../mail/morningSection.ts";
import { dayIdInZone } from "../../../shared/boss/timezone.ts";

export const LEDGER_JOB = "model_ledger";
const ID_RE = /^[\w.:-]{8,120}$/;
const SHORT_RE = /^[A-Za-z0-9._:\/ -]{1,80}$/;
/** A row may say it happened at most this far in the future (clock skew), never later. */
const FUTURE_SLACK_MS = 10 * 60_000;
/** One use is never more than $100: a larger number is a broken caller, refused rather than believed. */
const MAX_ROW_CENTS = 10_000;

export interface ClaudeApiState { month: string; totalCents: number | null; enforced: boolean; stopCents: number; warnCents: number; capFrom: "default" | "setting" }

/** The month's total and the switch. A failed read is `totalCents: null` (refused by capDecision). */
export async function claudeApiState(db: D1Database | undefined, now = Date.now()): Promise<ClaudeApiState> {
  const month = ledgerMonth(now);
  if (!db) return { month, totalCents: null, enforced: true, ...capFromSetting(null) };
  try {
    const [sum, sw, cap] = await db.batch([
      db.prepare(`SELECT COALESCE(SUM(cents), 0) AS total FROM claude_api_ledger WHERE month = ?`).bind(month),
      db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(CAP_SETTING),
      db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(CAP_DOLLARS_SETTING),
    ]);
    const dollars = (cap!.results?.[0] as { value?: string } | undefined)?.value;
    const total = Number((sum!.results?.[0] as { total?: number } | undefined)?.total);
    const value = (sw!.results?.[0] as { value?: string } | undefined)?.value;
    return { month, totalCents: Number.isFinite(total) ? total : null, enforced: value === "true", ...capFromSetting(dollars) };
  } catch {
    return { month, totalCents: null, enforced: true, ...capFromSetting(null) };
  }
}

/** May a claude_api call go out now? */
export async function claudeApiGate(db: D1Database | undefined, now = Date.now()): Promise<CapDecision & ClaudeApiState> {
  const state = await claudeApiState(db, now);
  return { ...state, ...capDecision(state) };
}

export interface SpendRow {
  id: string; at: number; source: string; caller?: string | null; kind?: string | null; model?: string | null;
  inTokens?: number; outTokens?: number; cents: number; costKnown?: boolean;
}

/** What is wrong with a posted spend row, or null. Every caller is treated as untrusted. */
export function spendRowProblem(r: Partial<SpendRow> | null, now = Date.now()): string | null {
  if (!r || typeof r !== "object") return "not a row";
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return "id must be 8-120 letters, digits or _.:-";
  if (!LEDGER_SOURCES.includes(String(r.source))) return `source must be one of ${LEDGER_SOURCES.join(", ")}`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0 || r.at > now + FUTURE_SLACK_MS) return "at must be a past time in ms";
  if (typeof r.cents !== "number" || !Number.isFinite(r.cents) || r.cents < 0 || r.cents > MAX_ROW_CENTS) return `cents must be 0 to ${MAX_ROW_CENTS}`;
  for (const f of ["caller", "kind", "model"] as const) if (r[f] != null && !(typeof r[f] === "string" && SHORT_RE.test(r[f] as string))) return `${f} is a short name`;
  for (const f of ["inTokens", "outTokens"] as const) if (r[f] != null && !(Number.isInteger(r[f]) && (r[f] as number) >= 0)) return `${f} is a whole number`;
  return null;
}

/**
 * Write one month's Notices line once: the claim (a settings row) is taken first so two writers never both write
 * it, and given back if the line could not be written, so the next spend tries again.
 */
export async function noticeOnce(db: D1Database, claimKey: string, line: NoticeLine, now = Date.now()): Promise<boolean> {
  const claim = await db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING`)
    .bind(claimKey, line.key, now).run();
  if (!claim.meta?.changes) return false;
  try {
    const { problems } = await appendMorningLines(db, { section: "notices", job: LEDGER_JOB, day: dayIdInZone(now), lines: [line], now });
    if (problems.length) throw new Error(problems.join("; "));
    return true;
  } catch (e) {
    await db.prepare(`DELETE FROM settings WHERE key = ?`).bind(claimKey).run().catch(() => undefined);
    throw e;
  }
}

/** Record spend rows (a row seen before counts once), then warn once at the month's mark. */
export async function recordClaudeApiSpend(db: D1Database, rows: SpendRow[], now = Date.now()): Promise<{ inserted: number; totalCents: number | null; warned: boolean }> {
  let inserted = 0;
  for (const r of rows) {
    const res = await db.prepare(
      `INSERT OR IGNORE INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(r.id, ledgerMonth(r.at), r.at, r.source, r.caller ?? null, r.kind ?? null, r.model ?? null,
      r.inTokens ?? 0, r.outTokens ?? 0, r.cents, r.costKnown === false ? 0 : 1, now).run();
    inserted += res.meta?.changes ?? 0;
  }
  return afterSpend(db, inserted, now);
}

async function afterSpend(db: D1Database, inserted: number, now: number): Promise<{ inserted: number; totalCents: number | null; warned: boolean }> {
  const { month, totalCents, warnCents, stopCents } = await claudeApiState(db, now);
  let warned = false;
  if (totalCents !== null && totalCents >= warnCents) {
    warned = await noticeOnce(db, `claude_api_warned:${month}`, claudeApiWarnLine(month, totalCents, stopCents), now);
  }
  return { inserted, totalCents, warned };
}

/**
 * Rows from one source under a rolling 24-hour ceiling (by the server's write time, never the sender's `at`).
 * All rows go in as ONE statement whose WHERE re-reads the source's day total, so two requests at the same
 * moment can never both pass the ceiling: it is all the rows or none. "ceiling" when they would pass it.
 * A failed read or write throws (the caller answers 503); nothing here ever says yes on an unread total.
 */
export async function recordCappedSpend(
  db: D1Database, rows: SpendRow[], source: string, ceilingCents: number, windowMs: number, now = Date.now(),
): Promise<{ inserted: number; totalCents: number | null; warned: boolean } | "ceiling"> {
  if (rows.length === 0) return afterSpend(db, 0, now);
  const adding = rows.reduce((n, r) => n + r.cents, 0);
  const daySql = `SELECT COALESCE(SUM(cents), 0) AS total FROM claude_api_ledger WHERE source = ? AND created_at > ?`;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at)
     SELECT * FROM (VALUES ${rows.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?)").join(",")}) WHERE (${daySql}) + ? <= ?`,
  ).bind(
    ...rows.flatMap((r) => [r.id, ledgerMonth(r.at), r.at, source, r.caller ?? null, r.kind ?? null, r.model ?? null,
      r.inTokens ?? 0, r.outTokens ?? 0, r.cents, r.costKnown === false ? 0 : 1, now]),
    source, now - windowMs, adding, ceilingCents,
  );
  const [res] = await db.batch([insert]);
  const inserted = res!.meta?.changes ?? 0;
  if (inserted === 0) {
    // Nothing went in: either every id was already written (a retry) or the ceiling said no. Read which.
    const day = await db.prepare(daySql).bind(source, now - windowMs).first<{ total: number }>();
    const total = Number(day?.total);
    if (!Number.isFinite(total)) throw new Error("day total unread");
    if (total + adding > ceilingCents) return "ceiling";
  }
  return afterSpend(db, inserted, now);
}

export interface CallRow { id: string; at: number; lane: string; kind: string; source: string }

/** What is wrong with a posted call row, or null. A lane must be a chains.json lane. */
export function callRowProblem(r: Partial<CallRow> | null, now = Date.now()): string | null {
  if (!r || typeof r !== "object") return "not a row";
  if (typeof r.id !== "string" || !ID_RE.test(r.id)) return "id must be 8-120 letters, digits or _.:-";
  if (!LANE_IDS.includes(String(r.lane))) return `lane must be one of ${LANE_IDS.join(", ")}`;
  if (typeof r.kind !== "string" || !(KIND_IDS.includes(r.kind) || SHORT_RE.test(r.kind))) return "kind is a chain kind or a short role";
  if (!LEDGER_SOURCES.includes(String(r.source))) return `source must be one of ${LEDGER_SOURCES.join(", ")}`;
  if (typeof r.at !== "number" || !Number.isFinite(r.at) || r.at <= 0 || r.at > now + FUTURE_SLACK_MS) return "at must be a past time in ms";
  return null;
}

export async function recordModelCalls(db: D1Database, rows: CallRow[]): Promise<number> {
  if (!rows.length) return 0;
  const res = await db.batch(rows.map((r) => db.prepare(
    `INSERT OR IGNORE INTO model_calls (id, day, lane, kind, source, at) VALUES (?,?,?,?,?,?)`,
  ).bind(r.id, ledgerDay(r.at), r.lane, r.kind, r.source, r.at)));
  return res.reduce((n, x) => n + (x.meta?.changes ?? 0), 0);
}

/** The month's Workers AI overage per account, from the stored daily neuron counts (UTC days of the month). */
export async function cloudflareOverage(db: D1Database, now = Date.now()): Promise<{ month: string; byAccount: Record<string, number>; totalCents: number; mainReadAt: number | null }> {
  const month = new Date(now).toISOString().slice(0, 7);
  const { results } = await db.prepare(`SELECT account, day, neurons, read_at FROM cloudflare_ai_usage WHERE substr(day, 1, 7) = ?`)
    .bind(month).all<{ account: string; day: string; neurons: number; read_at: number }>();
  const byAccount: Record<string, number> = {};
  let mainReadAt: number | null = null;
  for (const a of CLOUDFLARE_ACCOUNTS) {
    const rows = (results ?? []).filter((r) => r.account === a);
    if (!rows.length) continue;
    byAccount[a] = workersAiOverageCents(Object.fromEntries(rows.map((r) => [r.day, r.neurons])));
    if (a === "main") mainReadAt = Math.max(...rows.map((r) => r.read_at));
  }
  return { month, byAccount, totalCents: Object.values(byAccount).reduce((s, c) => s + c, 0), mainReadAt };
}

/** Store one account's neurons per UTC day; past $10 across both accounts, one Notices line that month. */
export async function putCloudflareUsage(db: D1Database, account: string, neuronsByDay: Record<string, number>, now = Date.now()) {
  await db.batch(Object.entries(neuronsByDay).map(([day, n]) => db.prepare(
    `INSERT INTO cloudflare_ai_usage (account, day, neurons, read_at) VALUES (?,?,?,?)
     ON CONFLICT(account, day) DO UPDATE SET neurons = excluded.neurons, read_at = excluded.read_at`,
  ).bind(account, day, Math.round(n), now)));
  const o = await cloudflareOverage(db, now);
  const told = o.totalCents >= CLOUDFLARE_OVERAGE_CAP_CENTS
    ? await noticeOnce(db, `cloudflare_ai_over:${o.month}`, cloudflareOverageLine(o.month, o.byAccount), now)
    : false;
  return { ...o, told };
}

/** A main-account reading older than this turns the lane off: unread overage is never treated as none. */
export const MAIN_READING_FRESH_MS = 48 * 3_600_000;

/** Why the main account's Workers AI lane may not run now, or null when it may. */
export async function workersAiMainRefusal(db: D1Database | undefined, now = Date.now()): Promise<string | null> {
  if (!db) return "no ledger here to meter the main account's overage";
  try {
    const o = await cloudflareOverage(db, now);
    if (o.mainReadAt === null || now - o.mainReadAt > MAIN_READING_FRESH_MS) return "the main account's Workers AI use has not been read in the last 2 days";
    if (o.totalCents >= CLOUDFLARE_OVERAGE_CAP_CENTS) return `Workers AI overage is $${(o.totalCents / 100).toFixed(2)} this month, past the $10 allowed`;
    return null;
  } catch {
    return "the Workers AI overage could not be read";
  }
}

/** Monday, from 05:00 Central, once: the week's usage line in Notices. */
export async function runModelUsageWeekly(db: D1Database, now = Date.now()): Promise<{ ran: boolean; reason?: string }> {
  const { hour, weekday } = centralClock(now);
  if (weekday !== "Mon") return { ran: false, reason: "not Monday" };
  if (hour < 5) return { ran: false, reason: "before 05:00 Central" };
  const today = ledgerDay(now);
  const from = ledgerDay(now - 7 * 86_400_000);
  const { results } = await db.prepare(
    `SELECT lane, kind, COUNT(*) AS calls FROM model_calls WHERE day >= ? AND day < ? GROUP BY lane, kind`,
  ).bind(from, today).all<{ lane: string; kind: string; calls: number }>();
  const line = weeklyUsageLine(results ?? []);
  const wrote = await noticeOnce(db, `model_usage_week:${today}`, { ...line, key: `${line.key}:${today}` }, now);
  // Rows older than 60 days are not read by anything: kept small.
  await db.prepare(`DELETE FROM model_calls WHERE day < ?`).bind(ledgerDay(now - 60 * 86_400_000)).run();
  return wrote ? { ran: true } : { ran: false, reason: "already written today" };
}
