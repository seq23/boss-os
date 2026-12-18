/**
 * /api/boss/agent-actions: the action log's two doors (agents/actionLog.ts).
 *   POST /ingest  the Mac hook's spooled rows, machine token only (the same Bearer the Mac's Simone and Noelle clients hold)
 *   GET  /today   today's calls, refusals and cost per agent (behind the session, like every other /api/boss route)
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { AppError, badRequest, ok } from "../lib/http";
import { machineTokenOk } from "./openLoops";
import { actionsToday, ingestActions } from "../agents/actionLog";

export const agentActions = new Hono<{ Bindings: Env; Variables: Vars }>();
export const AGENT_ACTIONS_MACHINE_PATHS: ReadonlySet<string> = new Set(["/api/agent-actions/ingest"]);

agentActions.post("/ingest", async (c) => {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const body = await c.req.json<{ rows?: unknown }>().catch(() => null);
  const res = await ingestActions(c.env, body?.rows);
  if (!res.ok) throw badRequest(`${res.code}: ${res.why}`);
  return ok(c, res);
});

agentActions.get("/today", async (c) => {
  c.header("Cache-Control", "no-store");
  return ok(c, await actionsToday(c.env));
});
