/**
 * THE MODEL LEDGER (model plan draft 3, her yes 4 Dec 2026; "claude api fallback is last resort but cap it").
 *
 * One place in D1 (migration 0389) that every Claude API use is written to, whichever path spent it: the Worker's
 * Anthropic adapter (anthropic.ts), any-model.mjs and ai-run/talk on the Mac (POST /api/boss/model-ledger/...). The
 * rules are src/shared/models/ledger.mjs; this file is only their D1 side.
 *
 * - Two keys (chains.json `claudeApiPool`, her ask 9 Dec 2026): every row carries its `key_id`; each key has its own
 *   total, cap, credit month and warn line. Nothing here ever adds one key's spend to the other's.
 * - Gate: before any claude_api call, for a scope (boss-os, west-peek). A key whose ledger cannot be read refuses
 *   (CLAUDE_API_LEDGER_UNREAD); a key Anthropic said is out of credit refuses
 *   (CLAUDE_API_CREDIT_OUT); at its `stopCents` it refuses (CLAUDE_API_CAP): always, no switch turns that off.
 *   The scope then moves to its next held key (CLAUDE_API_KEY_FAILOVER). Each stop and failover is written to the
 *   ledger as a 0-cent row, once per key, scope and credit month.
 * - Stop: the first gate that refuses a key at its cap writes ONE Notices line that month.
 * - Warn: the first spend that takes a key's month to its `warnCents` writes ONE Notices line that month.
 * - Cloudflare: Toni's risk watch reads every per-use charge of both accounts for the bill month. Used or on pace
 *   at $25, the main account's Workers AI lane stops and ONE Notices line goes out that bill month.
 * - Monday: one usage line (calls per lane per kind, and how many reached the Claude API).
 * Nothing here ever reloads, buys or raises anything.
 */
import { CLAUDE_API_POOL, KIND_IDS, LANE_IDS, POOL_KEY_IDS, poolKey } from "../../../shared/models/chains.mjs";
import {
  capFromSetting, CLOUDFLARE_OVERAGE_CAP_CENTS, LEDGER_SOURCES, capDecision, centralClock,
  claudeApiStopLine, claudeApiWarnLine, cloudflareBudgetLine, cloudflareCycle, emergencyOn, ledgerDay, ledgerMonth, poolDecision, weeklyUsageLine,
  type CapDecision, type NoticeLine, type PoolDecision,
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

export interface ClaudeApiState { key: string; month: string; totalCents: number | null; creditOut: boolean; stopCents: number; warnCents: number; capFrom: "default" | "setting" }

/** One key's credit-month total, its credit-out mark and its cap. A failed read is `totalCents: null` (refused). */
export async function claudeApiState(db: D1Database | undefined, now = Date.now(), key = "seq"): Promise<ClaudeApiState> {
  const k = poolKey(key);
  const month = ledgerMonth(now, key);
  if (!db) return { key, month, totalCents: null, creditOut: false, ...capFromSetting(null, key) };
  try {
    const [sum, cap] = await db.batch([
      db.prepare(`SELECT COALESCE(SUM(cents), 0) AS total, COALESCE(MAX(stop = ?), 0) AS credit_out FROM claude_api_ledger WHERE key_id = ? AND month = ?`)
        .bind(CLAUDE_API_POOL.creditStop, key, month),
      db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(k.dollarsSetting),
    ]);
    const row = sum!.results?.[0] as { total?: number; credit_out?: number } | undefined;
    const dollars = (cap!.results?.[0] as { value?: string } | undefined)?.value;
    const total = Number(row?.total);
    return { key, month, totalCents: Number.isFinite(total) ? total : null, creditOut: Number(row?.credit_out) === 1, ...capFromSetting(dollars, key) };
  } catch {
    return { key, month, totalCents: null, creditOut: false, ...capFromSetting(null, key) };
  }
}

/** Her emergency switch for West Peek reaching her own key (chains.json claudeApiPool.emergencyOnly). Unreadable = off. */
async function herKeyEmergencyOn(db: D1Database | undefined, now: number): Promise<boolean> {
  if (!db) return false;
  try {
    const v = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(CLAUDE_API_POOL.emergencyOnly.setting).first<string>("value");
    return emergencyOn(v, now);
  } catch { return false; }
}

/**
 * THE SWITCH AS WEST PEEK OS SEES IT (26 Dec 2026). `until` is the stored end time, 0 for off; `on` is null when the
 * setting could not be read (the gate treats that as off, a person is told it is unknown, never "off"). `cents` is
 * what that source spent on her key from `since`, null when unread, never a made-up 0.
 */
export interface HerKeyEmergency { on: boolean | null; until: number | null; since: number; cents: number | null }

export async function herKeyEmergency(db: D1Database | undefined, source: string, now: number, since?: number): Promise<HerKeyEmergency> {
  let until: number | null = null;
  let on: boolean | null = null;
  try {
    const v = await db!.prepare(`SELECT value FROM settings WHERE key = ?`).bind(CLAUDE_API_POOL.emergencyOnly.setting).first<string>("value");
    on = emergencyOn(v, now);
    until = Number.isFinite(Number(v)) ? Number(v) : 0;
  } catch { /* unread: both stay null */ }
  const from = since ?? (on && until ? until - CLAUDE_API_POOL.emergencyOnly.maxHours * 3_600_000 : now - 86_400_000);
  let cents: number | null = null;
  try {
    const r = await db!.prepare(`SELECT COALESCE(SUM(cents), 0) AS total FROM claude_api_ledger WHERE source = ? AND key_id = 'seq' AND at >= ?`)
      .bind(source, from).first<{ total: number }>();
    const t = Number(r?.total);
    cents = r && Number.isFinite(t) ? t : null;
  } catch { /* unread */ }
  return { on, until, since: from, cents };
}

export type ClaudeApiGate = PoolDecision & Omit<ClaudeApiState, "key"> & { scope: string; states: Record<string, ClaudeApiState> };

/**
 * May a claude_api call go out now for this scope, and on which key? Reads every key the scope holds, asks
 * poolDecision, and writes each stop and failover it meets to the ledger (0-cent rows, once a key/scope/month).
 * The top-level month/total/cap fields are the chosen key's, or the scope's first key's when refused.
 */
export async function claudeApiGate(db: D1Database | undefined, now = Date.now(), scope = "boss-os"): Promise<ClaudeApiGate> {
  const order = (CLAUDE_API_POOL.order as Record<string, string[]>)[scope] ?? [];
  const held = order.filter((id) => poolKey(id).heldBy.includes(scope));
  const states: Record<string, ClaudeApiState> = {};
  for (const id of held) states[id] = await claudeApiState(db, now, id);
  const decisions = Object.fromEntries(held.map((id) => [id, capDecision(states[id]!)]));
  const pool = poolDecision({ scope, decisions, emergency: await herKeyEmergencyOn(db, now) });
  if (db) await logPoolStops(db, scope, pool, states, now);
  const shown = states[pool.key ?? held[0] ?? ""] ?? await claudeApiState(undefined, now);
  const { key: _k, ...rest } = shown;
  return { ...rest, ...pool, scope, states };
}

/** The stops and the failover a gate met, each one 0-cent ledger row a key, scope and credit month. Never throws. */
async function logPoolStops(db: D1Database, scope: string, pool: PoolDecision, states: Record<string, ClaudeApiState>, now: number) {
  const rows: { id: string; key: string; month: string; stop: string }[] = [];
  for (const [key, d] of Object.entries(pool.keys)) {
    const month = states[key]?.month;
    if (!d.allow && month && (d.stop === CLAUDE_API_POOL.stop)) rows.push({ id: `pool:${d.stop}:${key}:${scope}:${month}`, key, month, stop: d.stop });
  }
  if (pool.failover) {
    const month = states[pool.failover.to]!.month;
    rows.push({ id: `pool:${CLAUDE_API_POOL.failover}:${pool.failover.from}-${pool.failover.to}:${scope}:${month}`, key: pool.failover.to, month, stop: CLAUDE_API_POOL.failover });
  }
  for (const r of rows) {
    await db.prepare(
      `INSERT OR IGNORE INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at, key_id, stop)
       VALUES (?,?,?,?,?,NULL,NULL,0,0,0,1,?,?,?)`,
    ).bind(r.id, r.month, now, "worker", `pool:${scope}`, now, r.key, r.stop).run()
      .catch((e) => console.error(`model ledger: the ${r.stop} row was not written (${String((e as Error)?.message ?? e).slice(0, 120)})`));
    if (r.stop !== CLAUDE_API_POOL.stop) continue;
    const { totalCents, stopCents } = states[r.key]!;
    const claim = r.key === "seq" ? `claude_api_stopped:${r.month}` : `claude_api_stopped:${r.key}:${r.month}`;
    // The note never decides the gate: a note that cannot be written is logged, and the next refusal tries again.
    await noticeOnce(db, claim, claudeApiStopLine(r.month, totalCents!, stopCents, r.key), now)
      .catch((e) => console.error(`model ledger: the cap note was not written (${String((e as Error)?.message ?? e).slice(0, 120)})`));
  }
}

export interface SpendRow {
  id: string; at: number; source: string; caller?: string | null; kind?: string | null; model?: string | null;
  inTokens?: number; outTokens?: number; cents: number; costKnown?: boolean;
  /** The pool key it was spent on (default "seq", her own key). */
  key?: string;
  /** Only CLAUDE_API_CREDIT_OUT, on a 0-cent row: Anthropic said this key has no credit left this month. */
  stop?: string | null;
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
  if (r.key != null && !POOL_KEY_IDS.includes(String(r.key))) return `key must be one of ${POOL_KEY_IDS.join(", ")}`;
  if (r.stop != null && (r.stop !== CLAUDE_API_POOL.creditStop || r.cents !== 0)) return `stop is only ${CLAUDE_API_POOL.creditStop}, on a 0-cent row`;
  return null;
}
const keyOfRow = (r: SpendRow) => r.key ?? "seq";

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
    const key = keyOfRow(r);
    const res = await db.prepare(
      `INSERT OR IGNORE INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at, key_id, stop)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(r.id, ledgerMonth(r.at, key), r.at, r.source, r.caller ?? null, r.kind ?? null, r.model ?? null,
      r.inTokens ?? 0, r.outTokens ?? 0, r.cents, r.costKnown === false ? 0 : 1, now, key, r.stop ?? null).run();
    inserted += res.meta?.changes ?? 0;
  }
  return afterSpend(db, inserted, now, rows.map(keyOfRow));
}

/**
 * After a write: each touched key's warn line, once a month. `totalCents` is the first touched key's total
 * (her own key's when nothing was touched), so the Mac's reply reads as before.
 */
async function afterSpend(db: D1Database, inserted: number, now: number, keys: string[]): Promise<{ inserted: number; totalCents: number | null; warned: boolean }> {
  const touched = [...new Set(keys.length ? keys : ["seq"])];
  let warned = false;
  let first: number | null | undefined;
  for (const key of touched) {
    const { month, totalCents, warnCents, stopCents } = await claudeApiState(db, now, key);
    if (first === undefined) first = totalCents;
    if (totalCents !== null && totalCents >= warnCents) {
      const claim = key === "seq" ? `claude_api_warned:${month}` : `claude_api_warned:${key}:${month}`;
      warned = (await noticeOnce(db, claim, claudeApiWarnLine(month, totalCents, stopCents, key), now)) || warned;
    }
  }
  return { inserted, totalCents: first ?? null, warned };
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
  if (rows.length === 0) return afterSpend(db, 0, now, []);
  const adding = rows.reduce((n, r) => n + r.cents, 0);
  const daySql = `SELECT COALESCE(SUM(cents), 0) AS total FROM claude_api_ledger WHERE source = ? AND created_at > ?`;
  const insert = db.prepare(
    `INSERT OR IGNORE INTO claude_api_ledger (id, month, at, source, caller, kind, model, in_tokens, out_tokens, cents, cost_known, created_at, key_id, stop)
     SELECT * FROM (VALUES ${rows.map(() => "(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").join(",")}) WHERE (${daySql}) + ? <= ?`,
  ).bind(
    ...rows.flatMap((r) => [r.id, ledgerMonth(r.at, keyOfRow(r)), r.at, source, r.caller ?? null, r.kind ?? null, r.model ?? null,
      r.inTokens ?? 0, r.outTokens ?? 0, r.cents, r.costKnown === false ? 0 : 1, now, keyOfRow(r), r.stop ?? null]),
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
  return afterSpend(db, inserted, now, rows.map(keyOfRow));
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

export interface CloudflareMonth { cycle: string; readAt: number; usedCents: number; projectedCents: number; unread: string[] }

/** The stored total for the bill month `now` falls in, or null when none is held. */
export async function cloudflareMonth(db: D1Database, now = Date.now()): Promise<CloudflareMonth | null> {
  const r = await db.prepare(`SELECT cycle, read_at, used_cents, projected_cents, unread FROM cloudflare_month WHERE cycle = ?`)
    .bind(cloudflareCycle(now).first).first<{ cycle: string; read_at: number; used_cents: number; projected_cents: number; unread: string }>();
  return r ? { cycle: r.cycle, readAt: r.read_at, usedCents: r.used_cents, projectedCents: r.projected_cents, unread: JSON.parse(r.unread) as string[] } : null;
}

/**
 * Store the daily read of the bill month. A partial read under the cap is not stored, so an unread product never
 * reads as $0 and the earlier total goes stale; a partial read already at the cap is stored, which only stops
 * more. At or past the cap: one Notices line that bill month.
 */
export async function putCloudflareMonth(db: D1Database, m: { usedCents: number; projectedCents: number; unread: string[] }, now = Date.now()) {
  const cycle = cloudflareCycle(now);
  const cents = Math.max(m.usedCents, m.projectedCents);
  const over = cents >= CLOUDFLARE_OVERAGE_CAP_CENTS;
  const stored = over || m.unread.length === 0;
  if (stored) {
    await db.prepare(
      `INSERT INTO cloudflare_month (cycle, read_at, used_cents, projected_cents, unread) VALUES (?,?,?,?,?)
       ON CONFLICT(cycle) DO UPDATE SET read_at = excluded.read_at, used_cents = excluded.used_cents, projected_cents = excluded.projected_cents, unread = excluded.unread`,
    ).bind(cycle.first, now, m.usedCents, m.projectedCents, JSON.stringify(m.unread)).run();
  }
  const told = over ? await noticeOnce(db, `cloudflare_over:${cycle.first}`, cloudflareBudgetLine(cycle, cents), now) : false;
  return { cycle: cycle.first, stored, told };
}

/** A total older than this turns optional work off: an unread month is never treated as inside the budget. */
export const CLOUDFLARE_READING_FRESH_MS = 48 * 3_600_000;

/**
 * MAY OPTIONAL CLOUDFLARE WORK RUN? The one answer for work Boss OS adds on Cloudflare that nothing live depends on
 * (its own extra Workers AI lane, and the agent container, agents/cloud/meter.ts). Live sites, R2 serving and D1 never ask.
 */
export async function mayOptionalCloudflareWorkRun(db: D1Database | undefined, now = Date.now()): Promise<{ run: boolean; why: string | null }> {
  const no = (why: string) => ({ run: false, why });
  if (!db) return no("no ledger here holds the month's Cloudflare total");
  try {
    const m = await cloudflareMonth(db, now);
    if (!m) return no("Cloudflare's charges for this bill month have not all been read yet");
    if (now - m.readAt > CLOUDFLARE_READING_FRESH_MS) return no("Cloudflare's charges have not all been read in the last 2 days");
    const cents = Math.max(m.usedCents, m.projectedCents);
    if (cents >= CLOUDFLARE_OVERAGE_CAP_CENTS) return no(`Cloudflare is at or heading past the budget: $${(cents / 100).toFixed(2)} of per-use charges against $${(CLOUDFLARE_OVERAGE_CAP_CENTS / 100).toFixed(2)} this bill month`);
    return { run: true, why: null };
  } catch {
    return no("the month's Cloudflare total could not be read");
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
