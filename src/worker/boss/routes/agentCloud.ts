/**
 * The two doors a running cloud turn calls: renew its lease, and say it is over. Machine token only.
 * A turn that is told `held: false` stops work; so does one that cannot reach these.
 */
import { Hono, type Context } from "hono";
import type { Env, Vars } from "../env";
import { AppError, ok } from "../lib/http";
import { operatingStopped } from "../lib/operatingStop";
import { isAgent, renewLease, type Agent } from "../agents/cloud/lease";
import { endTurn, fastWake } from "../agents/cloud/turns";
import { machineTokenOk } from "./openLoops";

export const AGENT_CLOUD_PATH = "/api/agents-cloud";
export const AGENT_CLOUD_MACHINE_PATHS = new Set([`${AGENT_CLOUD_PATH}/lease/renew`, `${AGENT_CLOUD_PATH}/end`]);

export const agentCloud = new Hono<{ Bindings: Env; Variables: Vars }>();

async function turnBody(c: Context<{ Bindings: Env; Variables: Vars }>): Promise<{ agent: Agent; turn: string }> {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const b = await c.req.json<{ agent?: unknown; turn_id?: unknown }>().catch(() => null);
  if (!b || !isAgent(b.agent) || typeof b.turn_id !== "string" || !b.turn_id) throw new AppError(400, "send { agent, turn_id }");
  return { agent: b.agent, turn: b.turn_id };
}

agentCloud.post("/lease/renew", async (c) => {
  const { agent, turn } = await turnBody(c);
  const held = !(await operatingStopped(c.env.DB)) && (await renewLease(c.env.DB, agent, turn, Date.now()));
  return ok(c, { held });
});

agentCloud.post("/end", async (c) => {
  const { agent, turn } = await turnBody(c);
  const ended = await endTurn(c.env, agent, turn);
  // Asks that came in during the turn are taken by one follow-up turn, after this answer has gone.
  if (ended) c.executionCtx.waitUntil(fastWake(c.env, agent));
  return ok(c, { ended });
});
