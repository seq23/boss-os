import type { Env } from "../env";
import { appToken } from "../cron/githubApp";

/**
 * The second lane for a full agent's turn (her words 25 Dec 2026: "simone and noelle should also work on maca nd github
 * with failover"): when her Mac has not been seen, the Worker starts `.github/workflows/agent-turn.yml` for one claimed
 * call. The workflow can only be started this way (workflow_dispatch), never by a pull request: the repo is public.
 */
export const AGENT_MAC_SEEN_MS = 10 * 60_000;
export const AGENT_TURN_URL = "https://api.github.com/repos/seq23/boss-os/actions/workflows/agent-turn.yml/dispatches";

export type AgentTurn = { agent: "simone"; id: string; lease: number; turn: string };
export type Dispatched = "dispatched" | "failed" | "unavailable";

export async function dispatchAgentTurn(env: Env, turn: AgentTurn, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<Dispatched> {
  const app = await appToken(env, now, fetchImpl);
  const tokens = [app.token, env.GITHUB_SEQ23_PAT].filter((token): token is string => Boolean(token));
  if (!tokens.length) return "unavailable";
  const body = JSON.stringify({ ref: "main", inputs: { agent: turn.agent, id: turn.id, lease: String(turn.lease), turn: turn.turn } });
  for (const token of tokens) {
    let status = 0;
    try {
      const response = await fetchImpl(AGENT_TURN_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "boss-os-clock",
          "content-type": "application/json",
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      status = response.status;
    } catch {
      return "failed"; // the request may have reached GitHub: never send it a second time with another token
    }
    if (status === 204) return "dispatched";
    if (![401, 403, 404].includes(status)) break;
  }
  return "failed";
}

/** Whether there is any credential to start a run with: without one the turn goes straight to the text-only cloud rung. */
export const canDispatch = (env: Env) => Boolean(env.GITHUB_SEQ23_PAT || env.BOSS_CLOCK_GITHUB_APP_ID);
