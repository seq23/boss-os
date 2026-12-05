/**
 * /api/boss/model-ledger — the Mac's way into the model ledger (router/modelLedger.ts). Behind the session like every
 * /api/boss route: the Mac's ledger client (scripts/ops/lib/model-ledger.mjs) signs in with the vault's passcode.
 *
 *   GET  /claude-api          the month's total, the cap and whether it is switched on: the gate the Mac reads
 *   POST /claude-api/spend    { rows: SpendRow[] }   any-model, ai-run and talk spend (idempotent by id)
 *   POST /calls               { rows: CallRow[] }    answered calls by lane and kind (the Monday line)
 *   POST /cloudflare-usage    { account, neuronsByDay }  Workers AI neurons per UTC day, from Cloudflare's analytics
 *
 * Every row is checked as if its sender lied: a negative or huge amount, a future time, an unknown lane or account
 * is refused whole, so a bad caller can never lower the month's total. Nothing here deletes a spend row.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";
import { CLAUDE_API_CAP } from "../../../shared/models/chains.mjs";
import { CLOUDFLARE_ACCOUNTS } from "../../../shared/models/ledger.mjs";
import {
  callRowProblem, claudeApiGate, putCloudflareUsage, recordClaudeApiSpend, recordModelCalls, spendRowProblem,
  type CallRow, type SpendRow,
} from "../router/modelLedger";

export const modelLedger = new Hono<{ Bindings: Env; Variables: Vars }>();
const MAX_ROWS = 500;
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
  const rows = await rowsOf(c);
  const now = Date.now();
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
