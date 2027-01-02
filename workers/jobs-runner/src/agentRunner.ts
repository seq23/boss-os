/**
 * The `agent_turn` kind: one Durable Object per agent, one container per turn (step 3).
 * What it does is in src/shared/boss/schedule/agentRunner.mjs, where it is tested.
 */
import { DurableObject } from "cloudflare:workers";
import { beginTurn, stopTurn, turnAlarm } from "../../../src/shared/boss/schedule/agentRunner.mjs";

type Env = Record<string, unknown>;

export class AgentRunner extends DurableObject<Env> {
  begin(turn: unknown): Promise<{ status: number; detail: string }> {
    return beginTurn(this.ctx, this.env, turn);
  }

  stop(): Promise<{ status: number; detail: string }> {
    return stopTurn(this.ctx);
  }

  override alarm(): Promise<void> {
    return turnAlarm(this.ctx);
  }
}

export async function agentTurn(req: Request, runners: DurableObjectNamespace<AgentRunner>, stop = false): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { agent?: unknown } | null;
  // One object per agent: only the two names ever become an object.
  const agent = body?.agent === "simone" || body?.agent === "noelle" ? body.agent : null;
  const r = agent
    ? await (stop ? runners.get(runners.idFromName(agent)).stop() : runners.get(runners.idFromName(agent)).begin(body))
    : { status: 400, detail: "NAMED STOP [RUNNER_BAD_TURN] not an agent turn" };
  return new Response(JSON.stringify({ detail: r.detail }), { status: r.status, headers: { "content-type": "application/json" } });
}
