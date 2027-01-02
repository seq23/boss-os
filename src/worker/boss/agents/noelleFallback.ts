import type { Env } from "../env";
import { claimCall, noelleOnGithub, undoGithubClaim } from "../growth/noelle";
import { noelleRunning } from "../lib/noelleRunning";
import { canDispatch, startFailoverTurn } from "./agentTurn";
import { githubDue, macLane, type WakeReason } from "./wakeTimes";

/**
 * Noelle's two lanes, the same shape as Simone's (startFailoverTurn): her Mac first; a call (each is her own ask) it has
 * not taken in 2 minutes, or at once when its check has stopped, a GitHub run answers (agent-turn.yml). The claim is the
 * lease, so the Mac and GitHub never both run her. She has no cloud text rung. Paused or stopped: nothing is claimed.
 */
export async function routeNoelleWhenMacIsDown(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch, reason?: WakeReason, mayRun: (env: Env) => Promise<boolean> = noelleRunning) {
  if (!(await mayRun(env))) return "refused";
  const away = await macLane(env.DB, "noelle", now) === "alive" ? "mac_online" : null;
  if (!canDispatch(env)) return away ?? "waits_for_mac";
  const due = await githubDue(env, "noelle", now);
  return (await startFailoverTurn(env, {
    agent: "noelle",
    busy: () => noelleOnGithub(env, now),
    claim: async (turn) => {
      const call = await claimCall(env, "github", now, turn, due.urgentBefore);
      return call ? { id: call.task_id, lease: call.try } : null;
    },
    undo: (id, lease) => undoGithubClaim(env, id, lease, now),
    whenFailed: "the call waits for her Mac",
    reason,
  }, now, fetchImpl)) ?? away ?? "idle";
}
