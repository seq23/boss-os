import type { Env } from "../env";
import { appToken } from "../cron/githubApp";
import { getSetting, setSetting } from "../lib/settings";
import { countStart, DISPATCH_FAILED_WAIT_MS, dispatchFailedKey, recordWake, STARTS_AN_HOUR, startsThisHour, type WakeReason } from "./wakeTimes";

export { GITHUB_RETRY_MS } from "./wakeTimes";

/**
 * The second lane for a full agent's turn (her words 25 Dec 2026: "simone and noelle should also work on maca nd github
 * with failover"): what her Mac has not taken in time (wakeTimes.ts) the Worker gives `.github/workflows/agent-turn.yml`,
 * one claimed call a run. The workflow can only be started this way (workflow_dispatch), never by a pull request: the repo is public.
 */
export const AGENT_TURN_URL = "https://api.github.com/repos/seq23/boss-os/actions/workflows/agent-turn.yml/dispatches";

export type AgentTurn = { agent: "simone" | "noelle"; id: string; lease: number; turn: string };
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

/** Whether there is any credential to start a run with: without one no run is started (Simone's turn goes to the text-only cloud rung, Noelle's waits). */
export const canDispatch = (env: Env) => Boolean(env.GITHUB_SEQ23_PAT || env.BOSS_CLOCK_GITHUB_APP_ID);

/** GitHub would not take a run just now, or there is nothing to start one with: the container does not wait for it. */
export async function githubRefusing(env: Env, agent: AgentTurn["agent"], now = Date.now()) {
  const failedAt = Number(await getSetting(env.DB, dispatchFailedKey(agent)));
  return !canDispatch(env) || now - failedAt < DISPATCH_FAILED_WAIT_MS;
}

/** A call GitHub holds takes a release, reply or handoff only from the run that carries its turn's token. */
export async function heldByAnotherTurn(db: D1Database, id: string, lease: number, turn: unknown) {
  return Boolean(await db.prepare(`SELECT 1 FROM tasks WHERE id = ? AND attempts = ?
    AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END IS NOT ?`)
    .bind(id, lease, typeof turn === "string" ? turn : null).first());
}

/** What one agent's call queue lends the failover: one GitHub turn at a time, claimed before the run is started. */
export type FailoverLane = {
  agent: AgentTurn["agent"];
  busy: () => Promise<boolean>;
  claim: (turn: string) => Promise<{ id: string; lease: number } | null>;
  /** Puts the call back as it was when the run never started. */
  undo: (id: string, lease: number) => Promise<unknown>;
  /** What happens to a call whose run could not be started, for the log line. */
  whenFailed: string;
  /** Why this wake happened, for the record (recordWake). */
  reason?: WakeReason;
};

/** The one GitHub failover, for Simone and Noelle alike: claim, start the run, log it on the task, undo a run that never started. Null when GitHub took nothing. */
export async function startFailoverTurn(env: Env, lane: FailoverLane, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<"github_busy" | "dispatched" | null> {
  if (await lane.busy()) return "github_busy";
  // GitHub would not take the last run: a one-minute tick must not claim and undo the same call every minute.
  const failedAt = Number(await getSetting(env.DB, dispatchFailedKey(lane.agent)));
  if (failedAt && now - failedAt < DISPATCH_FAILED_WAIT_MS) return null;
  const starts = await startsThisHour(env.DB, lane.agent, "github", now);
  if (starts.length >= STARTS_AN_HOUR) return null;
  const turn = crypto.randomUUID();
  const call = await lane.claim(turn);
  if (!call) return null;
  const started = await dispatchAgentTurn(env, { agent: lane.agent, id: call.id, lease: call.lease, turn }, now, fetchImpl) === "dispatched";
  const detail = started ? "MAC_AWAY_DISPATCHED_TO_GITHUB" : "NAMED STOP [AGENT_DISPATCH_FAILED]";
  await env.DB.prepare("INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'agent_failover', ?) ON CONFLICT(id) DO NOTHING")
    .bind(`tev_${call.id}_failover_${call.lease}_${now}`, call.id, now, detail).run();
  if (started) {
    await countStart(env.DB, lane.agent, "github", starts, now);
    await recordWake(env.DB, call.id, { reason: lane.reason ?? "check", lane: "github", found: 1 }, now);
    return "dispatched";
  }
  await setSetting(env.DB, dispatchFailedKey(lane.agent), String(now));
  console.warn(`${detail} task ${call.id}: ${lane.whenFailed}`);
  await lane.undo(call.id, call.lease);
  return null;
}
