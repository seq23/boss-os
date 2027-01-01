/**
 * The two doors a running container turn calls: renew its lease, and say it is over. Machine token only.
 * A turn that is told `held: false` stops work; so does one that cannot reach these.
 */
import { Hono, type Context } from "hono";
import type { Env, Vars } from "../env";
import { AppError, ok } from "../lib/http";
import { operatingStopped } from "../lib/operatingStop";
import { noelleMayRun } from "../growth/noelle";
import { isAgent, renewLease, type Agent } from "../agents/cloud/lease";
import { endTurn } from "../agents/cloud/turns";
import { machineTokenOk } from "./openLoops";

export const AGENT_CLOUD_PATH = "/api/agents-cloud";
export const AGENT_CLOUD_MACHINE_PATHS = new Set([`${AGENT_CLOUD_PATH}/lease/renew`, `${AGENT_CLOUD_PATH}/end`]);

export const agentCloud = new Hono<{ Bindings: Env; Variables: Vars }>();

async function turnBody(c: Context<{ Bindings: Env; Variables: Vars }>) {
  if (!(await machineTokenOk(c))) throw new AppError(401, "Locked");
  const b = await c.req.json<{ agent?: unknown; turn_id?: unknown; ok?: unknown; ran?: unknown }>().catch(() => null);
  if (!b || !isAgent(b.agent) || typeof b.turn_id !== "string" || !b.turn_id) throw new AppError(400, "send { agent, turn_id }");
  const agent: Agent = b.agent;
  // Only a plain true counts as answered, and only a plain false as never run.
  return { agent, turn: b.turn_id, answered: b.ok === true, ran: b.ran !== false };
}

agentCloud.post("/lease/renew", async (c) => {
  const { agent, turn } = await turnBody(c);
  const stopped = (await operatingStopped(c.env.DB)) || (agent === "noelle" && !(await noelleMayRun(c.env)));
  return ok(c, { held: !stopped && (await renewLease(c.env.DB, agent, turn, Date.now())) });
});

agentCloud.post("/end", async (c) => {
  const { agent, turn, answered, ran } = await turnBody(c);
  return ok(c, { ended: await endTurn(c.env, agent, turn, answered, Date.now(), ran) });
});
