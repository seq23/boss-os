import type { Env } from "../env";
import { macSeen } from "../queue/freeRung";
import { claimCall, noelleMayRun, noelleOnGithub, undoGithubClaim } from "../growth/noelle";
import { AGENT_MAC_SEEN_MS, canDispatch, startFailoverTurn } from "./agentTurn";

/**
 * Noelle's two lanes, the same shape as Simone's (startFailoverTurn): her Mac first; not seen for AGENT_MAC_SEEN_MS, a
 * GitHub run answers the call (agent-turn.yml). The claim is the lease, so the Mac and GitHub never both run her. She
 * has no cloud text rung: with no run to be had, the call waits for her Mac. Paused or stopped: nothing is claimed.
 */
export async function routeNoelleWhenMacIsDown(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  if (await macSeen(env, now, AGENT_MAC_SEEN_MS)) return "mac_online";
  if (!(await noelleMayRun(env))) return "refused";
  if (!canDispatch(env)) return "waits_for_mac";
  return (await startFailoverTurn(env, {
    agent: "noelle",
    busy: () => noelleOnGithub(env, now),
    claim: async (turn) => {
      const call = await claimCall(env, "github", now, turn);
      return call ? { id: call.task_id, lease: call.try } : null;
    },
    undo: (id, lease) => undoGithubClaim(env, id, lease),
    whenFailed: "the call waits for her Mac",
  }, now, fetchImpl)) ?? "idle";
}
