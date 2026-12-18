/**
 * THE ACTION LOG, WORKER SIDE (goal 1.5, 18 Dec 2026). One table (migration 0426), two doors in, one door out:
 *   guardedSimoneTool  Simone's NAMED tools (the Worker's own switch): checked before, written after, with the cost the
 *                      router recorded for that run in between. A tool the registry does not list is refused and logged;
 *                      a write, send or control whose decision row cannot be written is REFUSED (ACTION_LOG_DOWN) and
 *                      does not run; a read goes on and its answer says `unlogged: true`.
 *   ingestActions      the Mac hook's rows (Claude Code's own tools, both agents), checked as if the sender lied: one bad
 *                      row refuses the batch, and cost is never taken from the sender (it is "none": the router's records
 *                      are the only cost, and the Mac has no business stating one).
 *   actionsToday       what the owner reads: today's calls, refusals and cost per agent.
 * Nothing here updates or deletes a row (the table's triggers refuse it too).
 */
import type { Env } from "../env";
import { decideNamed, makeRow, rowProblem, type ActionRow } from "../../../shared/boss/agents/actionCheck.mjs";
import { dayOf, startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import { SIMONE } from "./simoneAuthority";

const COLS = "agent, run_id, call_id, phase, tool, kind, target, decision, reason, outcome, cost_micros, cost_source, day, at";
const INSERT = `INSERT OR IGNORE INTO agent_actions (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`;
const bindRow = (db: D1Database, r: ActionRow) => db.prepare(INSERT).bind(
  r.agent, r.run_id, r.call_id, r.phase, r.tool, r.kind, r.target, r.decision, r.reason, r.outcome, r.cost_micros, r.cost_source, r.day, r.at);

/** The Mac's batch: refused whole on one bad row. Returns how many rows were new. Throws when D1 is down (the caller answers 5xx, the Mac keeps its spool). */
export async function ingestActions(env: Env, rows: unknown, now = Date.now()): Promise<{ ok: true; written: number } | { ok: false; code: string; why: string }> {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) return { ok: false, code: "BAD_ROWS", why: "send 1 to 500 rows" };
  const clean: ActionRow[] = [];
  for (const raw of rows) {
    const r = raw && typeof raw === "object" ? { ...(raw as Record<string, unknown>), source: "mac" } : raw;
    const why = rowProblem(r, now);
    if (why) return { ok: false, code: "BAD_ROW", why };
    // The sender never states a cost: the router's records are the only cost there is.
    clean.push({ ...(r as ActionRow), cost_micros: null, cost_source: "none" });
  }
  const res = await env.DB.batch(clean.map((r) => bindRow(env.DB, r)));
  return { ok: true, written: res.reduce((n, x) => n + (x.meta?.changes ?? 0), 0) };
}

let seq = 0;
const callId = (now: number) => `w-${now.toString(36)}-${(seq++ % 1e6).toString(36)}-${crypto.randomUUID().slice(0, 8)}`;

/** What the router recorded for this run between two instants, or "unread" when it cannot be read (never a silent 0). */
async function costBetween(env: Env, runId: string, from: number, to: number) {
  try {
    const r = await env.DB.prepare(`SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM usage_ledger WHERE task_id = ? AND ts >= ? AND ts <= ?`)
      .bind(runId, from, to).first<{ micros: number }>();
    if (!r || !Number.isSafeInteger(r.micros)) return { cost_micros: null, cost_source: "unread" } as const;
    return { cost_micros: r.micros, cost_source: "usage_ledger" } as const;
  } catch { return { cost_micros: null, cost_source: "unread" } as const; }
}

type Refusal = { ok: false; code: string; unlogged?: true };

/** Simone's named tool, checked before and logged after. `run` is the real call; it is never started on a refusal. */
export async function guardedSimoneTool<T extends { ok: boolean }>(
  env: Env, req: { id: string; tool: string }, run: () => Promise<T>, now = () => Date.now(),
): Promise<T | Refusal> {
  const t0 = now();
  const verdict = decideNamed("simone", req.tool);
  const id = callId(t0);
  const base = { agent: "simone", run_id: req.id, call_id: id, tool: verdict.tool, kind: verdict.kind, target: verdict.target };
  const refused = verdict.decision === "refused";
  const decision = makeRow({ ...base, phase: "decision", decision: verdict.decision, reason: verdict.reason, outcome: refused ? "refused" : "unknown" }, t0);
  let logged = true;
  const problem = rowProblem({ ...decision, source: "named" }, t0);
  try {
    if (problem) throw new Error(`action row refused: ${problem}`);
    await bindRow(env.DB, decision).run();
  } catch (e) {
    logged = false;
    console.error(`ACTION_LOG_DOWN decision ${req.tool}: ${(e as Error).message}`);
  }
  // The caller keeps the code it always got for a tool that is not Simone's (TOOL_NOT_ALLOWED); the log keeps the finer reason.
  if (refused) return { ok: false, code: verdict.reason === "TOOL_UNKNOWN" ? "TOOL_NOT_ALLOWED" : verdict.reason ?? "TOOL_NOT_ALLOWED", ...(logged ? {} : { unlogged: true }) };
  // Fail closed: only a read goes on without its log line. Everything else does not run.
  if (!logged && verdict.kind !== "read" && verdict.kind !== "local") return { ok: false, code: "ACTION_LOG_DOWN" };

  let result: T | { ok: false };
  let threw: unknown = null;
  try { result = await run(); } catch (e) { threw = e; result = { ok: false }; }
  const t1 = now();
  if (logged) {
    try {
      const cost = await costBetween(env, req.id, t0, t1);
      await bindRow(env.DB, makeRow({ ...base, phase: "result", decision: "allowed", reason: null, outcome: result.ok ? "ok" : "failed", ...cost }, t1)).run();
    } catch (e) {
      logged = false;
      console.error(`ACTION_LOG_DOWN result ${req.tool}: ${(e as Error).message}`);
    }
  }
  if (threw) throw threw;
  return (logged ? result : { ...result, unlogged: true }) as T;
}

type AgentToday = {
  agent: string; calls: number; refused: number; by_kind: Record<string, number>; unfinished: number;
  refusals: { tool: string; kind: string; reason: string | null; at: number }[];
  cost_micros: number | null; cost_source: string; cost_unknown_calls: number;
};

/** The owner's read: today's (Central) calls, refusals and cost for each agent. A cost that cannot be read is null with source "unread", never 0. */
export async function actionsToday(env: Env, now = Date.now()) {
  const day = dayOf(now);
  const from = startOfDay(now);
  const q = async <T,>(sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<T>()).results ?? [];
  const agents: AgentToday[] = [];
  for (const agent of ["simone", "noelle"]) {
    const calls = await q<{ kind: string; decision: string; n: number }>(
      `SELECT kind, decision, COUNT(*) AS n FROM agent_actions WHERE day = ? AND agent = ? AND phase = 'decision' GROUP BY kind, decision`, day, agent);
    const refusals = await q<{ tool: string; kind: string; reason: string | null; at: number }>(
      `SELECT tool, kind, reason, at FROM agent_actions WHERE day = ? AND agent = ? AND phase = 'decision' AND decision = 'refused' ORDER BY at DESC LIMIT 20`, day, agent);
    // A call allowed more than ten minutes ago with no result row: it ran and was not finished off, or its result never reached the log.
    const [open] = await q<{ n: number }>(
      `SELECT COUNT(*) AS n FROM agent_actions d WHERE d.day = ? AND d.agent = ? AND d.phase = 'decision' AND d.decision = 'allowed' AND d.at < ?
         AND NOT EXISTS (SELECT 1 FROM agent_actions r WHERE r.call_id = d.call_id AND r.phase = 'result')`, day, agent, now - 600_000);
    let cost: { cost_micros: number | null; cost_source: string };
    let unknownCost = 0;
    try {
      const [row] = agent === "simone"
        ? await q<{ micros: number }>(`SELECT COALESCE(SUM(cost_micros), 0) AS micros FROM usage_ledger WHERE employee_id = ? AND ts >= ?`, SIMONE, from)
        : await q<{ micros: number }>(`SELECT CAST(COALESCE(SUM(cents), 0) * 10000 AS INTEGER) AS micros FROM claude_api_ledger WHERE caller LIKE 'noelle%' AND at >= ?`, from);
      cost = row && Number.isSafeInteger(row.micros) ? { cost_micros: row.micros, cost_source: agent === "simone" ? "usage_ledger" : "claude_api_ledger" } : { cost_micros: null, cost_source: "unread" };
      // Noelle's seat plan costs nothing per call, so her figure is only what went to the capped API; a call whose price the
      // API ledger could not know (cost_known = 0) is counted, never added as 0 silently.
      if (agent === "noelle") {
        const [u] = await q<{ n: number }>(`SELECT COUNT(*) AS n FROM claude_api_ledger WHERE caller LIKE 'noelle%' AND at >= ? AND cost_known = 0`, from);
        unknownCost = u?.n ?? 0;
      }
    } catch { cost = { cost_micros: null, cost_source: "unread" }; }
    const by_kind: Record<string, number> = {};
    for (const c of calls) by_kind[c.kind] = (by_kind[c.kind] ?? 0) + c.n;
    agents.push({
      agent, calls: calls.reduce((n, c) => n + c.n, 0), refused: calls.filter((c) => c.decision === "refused").reduce((n, c) => n + c.n, 0),
      by_kind, unfinished: open?.n ?? 0, refusals, ...cost, cost_unknown_calls: unknownCost,
    });
  }
  return { day, agents };
}
