/**
 * /api/boss/model-ledger — the Mac's way into the model ledger (router/modelLedger.ts). Behind the session like every
 * /api/boss route: the Mac's ledger client (scripts/ops/lib/model-ledger.mjs) signs in with the vault's passcode.
 *
 *   GET  /claude-api          the month's total, the cap and whether it is switched on: the gate the Mac reads
 *   POST /claude-api/spend    { rows: SpendRow[] }   any-model, ai-run and talk spend (idempotent by id)
 *   POST /calls               { rows: CallRow[] }    answered calls by lane and kind (the Monday line)
 *   POST /cloudflare-usage    { account, neuronsByDay }  Workers AI neurons per UTC day, from Cloudflare's analytics
 *
 * THE MACHINE DOOR (West Peek Network OS, a Pages app with no session): `Authorization: Bearer <BOSS_LEDGER_TOKEN>` opens
 * GET /claude-api and POST /claude-api/spend only. Its rows send tokens and a model, never cents: the price comes from
 * chains.json here, the source is always "network-os" and every id is prefixed "network-os:", so a leaked token can add
 * spend (which only stops the API lane sooner) but can never lower, hide or pre-empt another source's row.
 *
 * Every row is checked as if its sender lied: a negative or huge amount, a future time, an unknown lane or account
 * is refused whole, so a bad caller can never lower the month's total. Nothing here deletes a spend row.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, AppError } from "../lib/http";
import { CLAUDE_API_CAP, claudeApiCents } from "../../../shared/models/chains.mjs";
import { CLOUDFLARE_ACCOUNTS } from "../../../shared/models/ledger.mjs";
import {
  callRowProblem, claudeApiGate, putCloudflareUsage, recordClaudeApiSpend, recordModelCalls, spendRowProblem,
  type CallRow, type SpendRow,
} from "../router/modelLedger";

export const modelLedger = new Hono<{ Bindings: Env; Variables: Vars }>();
const MAX_ROWS = 500;

/** The two paths index.ts lets past the session when a Bearer is sent; the check is the middleware below. */
export const LEDGER_MACHINE_PATHS: ReadonlySet<string> = new Set(["/api/model-ledger/claude-api", "/api/model-ledger/claude-api/spend"]);
export const MACHINE_SOURCE = "network-os";
/** One Network OS call never bills more than this many tokens either way (a forged count still lands under MAX_ROW_CENTS). */
const MAX_MACHINE_TOKENS = 2_000_000;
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
  const sent = bearerOf(h), want = c.env.BOSS_LEDGER_TOKEN ?? "";
  if (!LEDGER_MACHINE_PATHS.has(c.req.path) || !sent || want.length < 32 || !sameToken(sent, want)) throw new AppError(401, "Locked");
  return next();
});
const isMachine = (c: { req: { header: (n: string) => string | undefined } }) => /^Bearer\s/i.test(c.req.header("authorization") ?? "");
/** index.ts's one question: a machine path carrying a Bearer skips the session and meets the check above instead. */
export const ledgerMachineRequest = (path: string, authorization: string | undefined) =>
  LEDGER_MACHINE_PATHS.has(path) && /^Bearer\s/i.test(authorization ?? "");

/** A Network OS row as sent: { id, at, model, inTokens, outTokens, caller?, kind? }. Priced here; its cents are ignored. */
export function machineSpendRow(r: Record<string, unknown> | null): SpendRow | string {
  if (!r || typeof r !== "object") return "not a row";
  // The sender's own id is held to the ledger's rule before the prefix, so "x" never passes as "network-os:x".
  if (typeof r.id !== "string" || !/^[A-Za-z0-9_.:-]{8,100}$/.test(r.id)) return "id must be 8-100 letters, digits or _.:-";
  for (const f of ["inTokens", "outTokens"] as const) {
    const n = r[f];
    if (!Number.isInteger(n) || (n as number) < 0 || (n as number) > MAX_MACHINE_TOKENS) return `${f} is a whole number 0 to ${MAX_MACHINE_TOKENS}`;
  }
  const cents = claudeApiCents(String(r.model ?? ""), r.inTokens as number, r.outTokens as number);
  if (cents === null) return "model has no price in chains.json";
  return {
    id: `${MACHINE_SOURCE}:${r.id}`, at: r.at as number, source: MACHINE_SOURCE, cents, costKnown: true,
    caller: (r.caller as string | null) ?? null, kind: (r.kind as string | null) ?? null, model: String(r.model),
    inTokens: r.inTokens as number, outTokens: r.outTokens as number,
  };
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

async function rowsOf(c: { req: { json: () => Promise<unknown> } }): Promise<unknown[]> {
  const b = (await c.req.json().catch(() => null)) as { rows?: unknown } | null;
  if (!b || !Array.isArray(b.rows) || b.rows.length < 1 || b.rows.length > MAX_ROWS) throw badRequest(`rows: 1 to ${MAX_ROWS} rows`);
  return b.rows;
}

modelLedger.get("/claude-api", async (c) => {
  const g = await claudeApiGate(c.env.DB);
  return ok(c, { month: g.month, totalCents: g.totalCents, enforced: g.enforced, warnCents: CLAUDE_API_CAP.warnCents, stopCents: CLAUDE_API_CAP.stopCents, allow: g.allow, stop: g.stop, line: g.line });
});

modelLedger.post("/claude-api/spend", async (c) => {
  const now = Date.now();
  if (isMachine(c)) {
    const priced = (await rowsOf(c)).map((r) => machineSpendRow(r as Record<string, unknown>));
    for (const [i, r] of priced.entries()) {
      const p = typeof r === "string" ? r : spendRowProblem(r, now);
      if (p) throw badRequest(`rows[${i}]: ${p}`);
    }
    return ok(c, await recordClaudeApiSpend(c.env.DB, priced as SpendRow[], now), 201);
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

modelLedger.post("/cloudflare-usage", async (c) => {
  const b = (await c.req.json().catch(() => null)) as { account?: unknown; neuronsByDay?: unknown } | null;
  if (!b || !CLOUDFLARE_ACCOUNTS.includes(String(b.account))) throw badRequest(`account must be one of ${CLOUDFLARE_ACCOUNTS.join(", ")}`);
  const days = b.neuronsByDay && typeof b.neuronsByDay === "object" ? Object.entries(b.neuronsByDay as Record<string, unknown>) : [];
  if (!days.length || days.length > 62) throw badRequest("neuronsByDay: 1 to 62 days");
  for (const [day, n] of days) {
    if (!DAY_RE.test(day) || typeof n !== "number" || !Number.isFinite(n) || n < 0) throw badRequest(`neuronsByDay.${day}: a UTC day and a count of 0 or more`);
  }
  const r = await putCloudflareUsage(c.env.DB, String(b.account), Object.fromEntries(days) as Record<string, number>);
  return ok(c, { month: r.month, byAccount: r.byAccount, totalCents: r.totalCents, told: r.told }, 201);
});
