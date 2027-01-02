/**
 * /api/boss/model-ledger — the Mac's way into the model ledger (router/modelLedger.ts). Behind the session like every
 * /api/boss route: the Mac's ledger client (scripts/ops/lib/model-ledger.mjs) signs in with the vault's passcode.
 *
 *   POST /claude-api/emergency { on }   West Peek OS only: her emergency switch for its use of her key, on for 24 h or off
 *   GET  /claude-api[?scope=] the pool's answer for a scope (boss-os with a session; network-os for the machine;
 *                             west-peek, asked for by West Peek OS): which key, each key's totals and caps, any stop
 *   POST /claude-api/spend    { rows: SpendRow[] }   any-model, ai-run and talk spend (idempotent by id)
 *   POST /calls               { rows: CallRow[] }    answered calls by lane and kind (the Monday line)
 *   POST /cloudflare-month    { cycle, usedCents, projectedCents, unread }  every per-use charge this bill month
 *   GET  /cloudflare-month    the stored total and whether optional Cloudflare work may run
 *
 * THE MACHINE DOOR (West Peek Network OS, a Pages app with no session): `Authorization: Bearer <BOSS_LEDGER_TOKEN>` opens
 * GET /claude-api and POST /claude-api/spend only (the West Peek OS token also opens POST /claude-api/emergency,
 * which takes on or off and never a time: the server sets the end 24 hours out and never extends a running one). Its rows send tokens and a model, never cents: the price comes from
 * chains.json here, the source is always "network-os" and every id is prefixed "network-os:", so a leaked token can add
 * spend (which only stops the API lane sooner) but can never lower, hide or pre-empt another source's row. A row
 * names its pool key; no key is "westpeek", the key Network OS holds (its Pages secret since 9 Dec 2026), so its
 * calls count on West Peek's own $100 cap, never hers. A 0-cent row with stop CLAUDE_API_CREDIT_OUT marks that key
 * out of credit for its month (it can only stop the lane sooner).
 *
 * Every row is checked as if its sender lied: a negative or huge amount, a future time, an unknown lane or account
 * is refused whole, so a bad caller can never lower the month's total. Nothing here deletes a spend row.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, AppError } from "../lib/http";
import { CLAUDE_API_POOL, POOL_SCOPES, claudeApiCents } from "../../../shared/models/chains.mjs";
import { cloudflareCycle } from "../../../shared/models/ledger.mjs";
import {
  callRowProblem, claudeApiGate, herKeyEmergency, cloudflareMonth, mayOptionalCloudflareWorkRun, putCloudflareMonth, recordCappedSpend, recordClaudeApiSpend, recordModelCalls, spendRowProblem,
  type CallRow, type SpendRow,
} from "../router/modelLedger";
import { audit } from "../lib/audit";
import { setSetting } from "../lib/settings";

export const modelLedger = new Hono<{ Bindings: Env; Variables: Vars }>();
const MAX_ROWS = 500;

/** The paths index.ts lets past the session when a Bearer is sent; the check is the middleware below. */
export const LEDGER_MACHINE_PATHS: ReadonlySet<string> = new Set([
  "/api/model-ledger/claude-api", "/api/model-ledger/claude-api/spend", "/api/model-ledger/claude-api/emergency",
]);
/** The one machine caller that may flip her emergency switch (her ask 26 Dec 2026): West Peek OS, from its developer-only screen. */
export const EMERGENCY_SCOPE = "west-peek";
/** How far back a machine may ask for spend on her key: enough for the off email of a switch that just ran out. */
const EMERGENCY_SINCE_MAX_MS = 7 * 86_400_000;
export const MACHINE_SOURCE = "network-os";
/** Network OS's pool scope and key: its ANTHROPIC_API_KEY Pages secret is the West Peek key (9 Dec 2026). */
export const MACHINE_SCOPE = "network-os";
export const MACHINE_KEY = "westpeek";

/**
 * EACH MACHINE CALLER IS PINNED TO ITS OWN SCOPE (Open Loops follow-up to the pool, 10 Dec 2026). A caller is known
 * only by which token it sent, never by what it asks for: its source, its one pool scope and so the keys it may count
 * on (chains.json `heldBy`). A `?scope=` or body `scope` naming another scope is 403, a row on a key its scope does
 * not hold is refused whole, and its day ceiling counts its own source. Before, one token read any scope and could
 * post rows on her own key. A caller whose secret is unset (or under 32 characters) matches nothing: 401.
 *   network-os  BOSS_LEDGER_TOKEN           West Peek Network OS (Pages): the West Peek key only, $10 a day.
 *   west-peek   BOSS_LEDGER_TOKEN_WESTPEEK  West Peek OS (Worker): its own key, then hers by the pool's order, $30 a day
 *               (above its $75 monthly firm cap's busiest day, so real spend is never refused unrecorded).
 */
export type MachineCaller = { secret: "BOSS_LEDGER_TOKEN" | "BOSS_LEDGER_TOKEN_WESTPEEK"; source: string; scope: string; dayCents: number };
export const MACHINE_CALLERS: readonly MachineCaller[] = Object.freeze([
  { secret: "BOSS_LEDGER_TOKEN", source: MACHINE_SOURCE, scope: MACHINE_SCOPE, dayCents: 1_000 },
  { secret: "BOSS_LEDGER_TOKEN_WESTPEEK", source: "west-peek", scope: "west-peek", dayCents: 3_000 },
] as const);
/** The scope's first held key: the key a row with no key counts on. */
const homeKey = (scope: string) => ((CLAUDE_API_POOL.order as Record<string, string[]>)[scope] ?? [])[0] ?? null;
const holds = (scope: string, key: string) =>
  ((CLAUDE_API_POOL.keys as Record<string, { heldBy: string[] }>)[key]?.heldBy ?? []).includes(scope);
/**
 * How much one leaked token can add (follow-up to the door, 4 Dec 2026): a Network OS request carries at most
 * MACHINE_MAX_ROWS rows, each a real-sized call (in and out tokens bounded), and the source adds at most
 * MACHINE_DAY_CENTS in any 24 hours by the server's own clock; past that the gate says no to the machine and
 * spend is 429. Before: 500 rows x $100, no rate limit, so one request could fill the month and shut the lane.
 */
export const MACHINE_MAX_ROWS = 5;
const MAX_MACHINE_IN_TOKENS = 300_000;
const MAX_MACHINE_OUT_TOKENS = 64_000;
export const MACHINE_DAY_CENTS = MACHINE_CALLERS[0]!.dayCents;
const DAY_MS = 86_400_000;

/** The machine source's spend in the last 24 hours by write time (never the sender's `at`); null when unread. */
async function machineCentsLastDay(db: D1Database, now: number, source: string): Promise<number | null> {
  try {
    const r = await db.prepare(`SELECT COALESCE(SUM(cents), 0) AS total FROM claude_api_ledger WHERE source = ? AND created_at > ?`)
      .bind(source, now - DAY_MS).first<{ total: number }>();
    const t = Number(r?.total);
    return Number.isFinite(t) ? t : null;
  } catch { return null; }
}
const bearerOf = (h: string | undefined) => /^Bearer\s+(\S+)$/i.exec(h ?? "")?.[1] ?? null;

function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** A Bearer anywhere on this router must be the ledger token on a machine path; anything else is 401, never a session. */
modelLedger.use("*", async (c, next) => {
  const h = c.req.header("authorization");
  if (!h || !/^Bearer\s/i.test(h)) return next();
  if (!LEDGER_MACHINE_PATHS.has(c.req.path) || !callerOf(c.env, h)) throw new AppError(401, "Locked");
  return next();
});
/** Which machine caller this Bearer is, by constant-time compare against each caller's own secret; null when none. */
export function callerOf(env: Partial<Record<MachineCaller["secret"], string>>, authorization: string | undefined): MachineCaller | null {
  const sent = bearerOf(authorization);
  if (!sent) return null;
  let found: MachineCaller | null = null;
  for (const caller of MACHINE_CALLERS) {
    const want = env[caller.secret] ?? "";
    if (want.length >= 32 && sameToken(sent, want)) found = caller;
  }
  return found;
}
const isMachine = (c: { req: { header: (n: string) => string | undefined } }) => /^Bearer\s/i.test(c.req.header("authorization") ?? "");
/** The caller behind a machine request; the middleware already refused any Bearer that matches none. */
const machineOf = (c: { env: Env; req: { header: (n: string) => string | undefined } }): MachineCaller => {
  const caller = callerOf(c.env, c.req.header("authorization"));
  if (!caller) throw new AppError(401, "Locked");
  return caller;
};
/** A scope the machine names must be its own pinned scope: anything else is 403, never a read of another's pool. */
function pinnedScope(caller: MachineCaller, asked: unknown): string {
  if (asked != null && asked !== caller.scope) throw new AppError(403, `this caller's scope is pinned to ${caller.scope}`);
  return caller.scope;
}
/** index.ts's one question: a machine path carrying a Bearer skips the session and meets the check above instead. */
export const ledgerMachineRequest = (path: string, authorization: string | undefined) =>
  LEDGER_MACHINE_PATHS.has(path) && /^Bearer\s/i.test(authorization ?? "");

/** A Network OS row as sent: { id, at, model, inTokens, outTokens, caller?, kind? }. Priced here; its cents are ignored. */
export function machineSpendRow(r: Record<string, unknown> | null, caller: MachineCaller = MACHINE_CALLERS[0]!): SpendRow | string {
  const source = caller.source;
  if (!r || typeof r !== "object") return "not a row";
  // The sender's own id is held to the ledger's rule before the prefix, so "x" never passes as "network-os:x".
  if (typeof r.id !== "string" || !/^[A-Za-z0-9_.:-]{8,100}$/.test(r.id)) return "id must be 8-100 letters, digits or _.:-";
  // An unknown key passes through to spendRowProblem, which refuses it with the pool's list; a known key the caller's
  // scope does not hold is refused here, so no caller can count spend on (or mark out) a key that is not its own.
  const key = r.key == null ? (homeKey(caller.scope) ?? MACHINE_KEY) : String(r.key);
  if (CLAUDE_API_POOL.keys[key] && !holds(caller.scope, key)) return `key ${key} is not held by scope ${caller.scope}`;
  if (r.stop != null) {
    if (r.stop !== CLAUDE_API_POOL.creditStop) return `stop is only ${CLAUDE_API_POOL.creditStop}`;
    return { id: `${source}:${r.id}`, at: r.at as number, source, cents: 0, costKnown: true, key, stop: CLAUDE_API_POOL.creditStop,
      caller: (r.caller as string | null) ?? null, kind: null, model: null, inTokens: 0, outTokens: 0 };
  }
  for (const [f, max] of [["inTokens", MAX_MACHINE_IN_TOKENS], ["outTokens", MAX_MACHINE_OUT_TOKENS]] as const) {
    const n = r[f];
    if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > max) return `${f} is a whole number 0 to ${max}`;
  }
  const cents = claudeApiCents(String(r.model ?? ""), r.inTokens as number, r.outTokens as number);
  if (cents === null) return "model has no price in chains.json";
  return {
    id: `${source}:${r.id}`, at: r.at as number, source, cents, costKnown: true,
    caller: (r.caller as string | null) ?? null, kind: (r.kind as string | null) ?? null, model: String(r.model),
    inTokens: r.inTokens as number, outTokens: r.outTokens as number, key,
  };
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function rowsOf(c: { req: { json: () => Promise<unknown> } }): Promise<unknown[]> {
  const b = (await c.req.json().catch(() => null)) as { rows?: unknown } | null;
  if (!b || !Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > MAX_ROWS) throw badRequest(`rows: 1 to ${MAX_ROWS} rows`);
  return b.rows;
}

modelLedger.get("/claude-api", async (c) => {
  // No scope: the machine is West Peek Network OS, which holds only the West Peek key (network-os: that key's cap,
  // never a move onto hers); a session is Boss OS (her own key).
  const caller = isMachine(c) ? machineOf(c) : null;
  const scope = caller ? pinnedScope(caller, c.req.query("scope")) : (c.req.query("scope") ?? "boss-os");
  if (!POOL_SCOPES.includes(scope)) throw badRequest(`scope must be one of ${POOL_SCOPES.join(", ")}`);
  const g = await claudeApiGate(c.env.DB, Date.now(), scope);
  const keys = Object.fromEntries(Object.entries(g.states).map(([id, st]) => [id, {
    month: st.month, totalCents: st.totalCents, creditOut: st.creditOut, warnCents: st.warnCents, stopCents: st.stopCents, capFrom: st.capFrom,
    allow: g.keys[id]?.allow ?? false, stop: g.keys[id]?.stop ?? null,
  }]));
  const body = { scope, key: g.key, month: g.month, totalCents: g.totalCents, creditOut: g.creditOut, /* always true: a Mac checkout from before the switch went still reads it */ enforced: true, warnCents: g.warnCents, stopCents: g.stopCents, capFrom: g.capFrom, allow: g.allow, stop: g.stop, line: g.line, failover: g.failover, unreachable: g.unreachable, keys };
  if (caller?.scope === EMERGENCY_SCOPE) {
    const asked = c.req.query("since");
    const now = Date.now();
    const since = asked == null ? undefined : Number(asked);
    if (since !== undefined && !(Number.isInteger(since) && since >= now - EMERGENCY_SINCE_MAX_MS && since <= now)) {
      throw badRequest("since: a time in epoch ms in the last 7 days");
    }
    Object.assign(body, { emergency: await herKeyEmergency(c.env.DB, caller.source, now, since) });
  }
  if (!caller || !g.allow) return ok(c, body);
  // The machine also meets its own day ceiling; an unread day total is a no, never a yes.
  const day = c.env.DB ? await machineCentsLastDay(c.env.DB, Date.now(), caller.source) : null;
  if (day === null) return ok(c, { ...body, allow: false, stop: "MACHINE_DAY_UNKNOWN", line: `${caller.source} day spend could not be read; Claude calls wait` });
  if (day >= caller.dayCents) return ok(c, { ...body, allow: false, stop: "MACHINE_DAY_CEILING", line: `${caller.source} used its $${caller.dayCents / 100} in the last 24 hours; Claude calls wait` });
  return ok(c, body);
});

/**
 * HER EMERGENCY SWITCH, from West Peek OS (her ask 26 Dec 2026). The body says on or off and nothing else: the end is
 * this server's clock plus chains.json maxHours, a running switch keeps its end (no quiet extension), off writes "0".
 * A session changes the same setting through PUT /api/boss/settings; Network OS's token is refused.
 */
modelLedger.post("/claude-api/emergency", async (c) => {
  if (!isMachine(c) || machineOf(c).scope !== EMERGENCY_SCOPE) throw new AppError(403, "Only West Peek OS may use this door");
  const caller = machineOf(c);
  const b = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
  if (!b || typeof b.on !== "boolean") throw badRequest('on: true or false');
  const now = Date.now();
  const before = await herKeyEmergency(c.env.DB, caller.source, now);
  if (b.on && before.on === null) throw new AppError(503, "the switch could not be read; nothing changed");
  if (!(b.on && before.on)) {
    const value = b.on ? String(now + CLAUDE_API_POOL.emergencyOnly.maxHours * 3_600_000) : "0";
    await setSetting(c.env.DB, CLAUDE_API_POOL.emergencyOnly.setting, value);
    await audit(c.env.DB, {
      actor: caller.source, lane: "ops", entityType: "setting", entityId: CLAUDE_API_POOL.emergencyOnly.setting,
      action: "updated", detail: { value, via: "west-peek-os emergency switch" },
    });
  }
  return ok(c, { emergency: await herKeyEmergency(c.env.DB, caller.source, now) });
});

modelLedger.post("/claude-api/spend", async (c) => {
  const now = Date.now();
  if (isMachine(c)) {
    const caller = machineOf(c);
    const b = (await c.req.json().catch(() => null)) as { rows?: unknown; scope?: unknown } | null;
    pinnedScope(caller, b?.scope);
    if (!b || !Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > MAX_ROWS) throw badRequest(`rows: 1 to ${MAX_ROWS} rows`);
    const sent = b.rows as unknown[];
    if (sent.length > MACHINE_MAX_ROWS) throw badRequest(`rows: 1 to ${MACHINE_MAX_ROWS} rows from a machine`);
    const priced = sent.map((r) => machineSpendRow(r as Record<string, unknown>, caller));
    for (const [i, r] of priced.entries()) {
      const p = typeof r === "string" ? r : spendRowProblem(r, now);
      if (p) throw badRequest(`rows[${i}]: ${p}`);
    }
    let written: Awaited<ReturnType<typeof recordCappedSpend>>;
    try {
      written = await recordCappedSpend(c.env.DB, priced as SpendRow[], caller.source, caller.dayCents, DAY_MS, now);
    } catch {
      throw new AppError(503, `${caller.source} day spend could not be read; nothing written`);
    }
    if (written === "ceiling") throw new AppError(429, `${caller.source} day ceiling ($${caller.dayCents / 100} in 24 hours) reached; nothing written`);
    return ok(c, written, 201);
  }
  const rows = await rowsOf(c);
  for (const [i, r] of rows.entries()) {
    const p = spendRowProblem(r as Partial<SpendRow>, now);
    if (p) throw badRequest(`rows[${i}]: ${p}`);
    if ((r as SpendRow).source === "worker") throw badRequest(`rows[${i}]: the Worker writes its own spend`);
  }
  return ok(c, await recordClaudeApiSpend(c.env.DB, rows as SpendRow[], now), 201);
});

modelLedger.post("/calls", async (c) => {
  const rows = await rowsOf(c);
  const now = Date.now();
  for (const [i, r] of rows.entries()) {
    const p = callRowProblem(r as Partial<CallRow>, now);
    if (p) throw badRequest(`rows[${i}]: ${p}`);
  }
  return ok(c, { inserted: await recordModelCalls(c.env.DB, rows as CallRow[]) }, 201);
});

modelLedger.post("/cloudflare-month", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { cycle?: unknown; usedCents?: unknown; projectedCents?: unknown; unread?: unknown } | null;
  const cents = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!b || b.cycle !== cloudflareCycle().first) throw badRequest(`cycle must be the current bill month, ${cloudflareCycle().first}`);
  if (!cents(b.usedCents) || !cents(b.projectedCents)) throw badRequest("usedCents and projectedCents: numbers of 0 or more");
  if (!Array.isArray(b.unread) || b.unread.length > 60 || b.unread.some((u) => typeof u !== "string" || u.length > 120)) throw badRequest("unread: the products that could not be read, at most 60");
  return ok(c, await putCloudflareMonth(c.env.DB, { usedCents: b.usedCents as number, projectedCents: b.projectedCents as number, unread: b.unread as string[] }), 201);
});

modelLedger.get("/cloudflare-month", async (c) => ok(c, { month: await cloudflareMonth(c.env.DB), optionalWork: await mayOptionalCloudflareWorkRun(c.env.DB) }));
