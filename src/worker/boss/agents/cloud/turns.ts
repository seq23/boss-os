/**
 * A container turn from start to end. Order: budget, lease, claim, container. The container is third in
 * line: her Mac is first and agent-turn.yml on GitHub second, and neither changes here. Nothing starts
 * unless `agents_container` is "on". The handoff that calls startContainerTurn (GitHub has not started
 * the turn) is not wired yet, so today nothing in production starts one.
 */
import { BUSINESS_MAP, statusOf } from "../../../../shared/boss/businessMap.mjs";
import type { Env } from "../../env";
import { claimCall, noelleMayRun, releaseCall, undoGithubClaim } from "../../growth/noelle";
import { DIRECTOR } from "../../growth/run";
import { getSetting } from "../../lib/settings";
import { noticeOnce as morningLine } from "../../router/modelLedger";
import { SIMONE, claimSimone, releaseSimone, undoDispatchClaim } from "../simone";
import { leaseRow, releaseLease, takeLease, type Agent } from "./lease";
import { budgetRefusal, endRun, meterNotes, spent, startRun } from "./meter";

export const CONTAINER_KEY = "agents_container";
/** On only when it says "on"; absent or anything else is off. */
export const containerOn = async (db: D1Database) => (await getSetting(db, CONTAINER_KEY)) === "on";

export type Woke = "off" | "busy" | "no_budget" | "nothing" | "started" | "not_started";

interface Item { id: string; lease: number }

async function claimFor(env: Env, agent: Agent, turn: string, now: number): Promise<Item | null> {
  if (agent === "simone") {
    // `waits`: an ask put off after a fault stays put off here too.
    const call = await claimSimone(env, now, false, turn, false, true, null, true, false, null, true);
    return call ? { id: call.id, lease: call.lease } : null;
  }
  const call = await claimCall(env, "cloud", now, turn);
  return call ? { id: call.task_id, lease: Number(call.try) } : null;
}

/** Puts back an item whose container never started: no try counted, and no hour's wait marked on it. */
async function undoClaim(env: Env, agent: Agent, item: Item) {
  if (agent === "simone") return undoDispatchClaim(env, item.id, item.lease);
  await undoGithubClaim(env, item.id, item.lease);
  await env.DB.prepare(`UPDATE tasks SET input = json_remove(input, '$.agent_github_at') WHERE id = ? AND status = 'queued'`).bind(item.id).run();
}

/** Give back whatever this turn still holds running, by each agent's own release rule. True: it held something. */
async function giveBack(env: Env, agent: Agent, turn: string, now: number, ran = true): Promise<boolean> {
  const task = await env.DB.prepare(
    `SELECT id, attempts FROM tasks WHERE employee_id = ? AND status = 'running'
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END = ?`,
  ).bind(agent === "simone" ? SIMONE : DIRECTOR, turn).first<{ id: string; attempts: number }>();
  if (!task) return false;
  if (!ran) await undoClaim(env, agent, { id: task.id, lease: task.attempts });
  else if (agent === "simone") await releaseSimone(env, task.id, task.attempts, "CLOUD_STOPPED", {}, now);
  else await releaseCall(env, { task_id: task.id, turn, stop: "NAMED STOP [CLOUD_RUN_STOPPED] the cloud run stopped before answering" }, now);
  return true;
}

/**
 * A container turn that stopped renewing (silent death) is given back and its lease freed. The item goes
 * first: if that throws, the lease stays expired and the next pass tries again.
 */
export async function reapCloud(env: Env, agent: Agent, now = Date.now()): Promise<boolean> {
  const row = await leaseRow(env.DB, agent);
  if (!row || row.state !== "claimed" || row.runner !== "cloud" || row.expires_at > now) return false;
  await giveBack(env, agent, row.holder, now);
  await endRun(env.DB, row.holder, now);
  return releaseLease(env.DB, agent, row.holder, now);
}

/** Start one container turn if it is on, paid for, there is work and nothing else is working. */
export async function startContainerTurn(env: Env, agent: Agent, now = Date.now(), map: unknown = BUSINESS_MAP): Promise<Woke> {
  if (!(await containerOn(env.DB))) return "off";
  // Noelle only once she is on: the business map says so AND her switch says run. Her switch reads "run" when never
  // touched, so the switch alone would start her while the map has her off.
  if (agent === "noelle" && !(statusOf("Noelle", map) === "live" && await noelleMayRun(env))) return "off";
  await reapCloud(env, agent, now);
  if (!env.JOBS_RUNNER) return "not_started";
  // Asked before anything is claimed: at the budget, or with it unread, the ask stays queued where it was.
  const refused = await budgetRefusal(env.DB, now);
  if (refused) {
    const key = `container-budget:${new Date(now).toISOString().slice(0, 10)}`;
    await morningLine(env.DB, key, { key, text: `The cloud backup did not start because ${refused}. What you asked stays queued for your Mac or GitHub.` }, now).catch(() => {});
    return "no_budget";
  }
  const turn = crypto.randomUUID();
  if (!(await takeLease(env, agent, turn, now))) return "busy";

  let item: Item | null = null;
  let started = false;
  try {
    item = await claimFor(env, agent, turn, now);
    if (!item) return "nothing";
    const used = await spent(env.DB, now);
    if (used) await meterNotes(env, item.id, used, now).catch(() => {}); // a note never stops a turn
    await startRun(env.DB, turn, item.id, agent, now);
    const res = await env.JOBS_RUNNER.fetch(new Request("https://boss-jobs-runner/agent-turn", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ agent, turn_id: turn, id: item.id, lease: item.lease }), signal: AbortSignal.timeout(20_000),
    }));
    started = res.status === 202;
    return started ? "started" : "not_started";
  } catch {
    // A call that failed after the container did start is harmless: without the lease it does nothing.
    return "not_started";
  } finally {
    if (!started) {
      if (item) {
        await undoClaim(env, agent, item);
        await endRun(env.DB, turn, now, false);
      } else await giveBack(env, agent, turn, now); // a claim that failed half way
      await releaseLease(env.DB, agent, turn, now);
    }
  }
}

/**
 * The container's own last word. Gives back what it did not answer, then frees the lease. `ran` false: it
 * stopped before the ask was run (no sandbox, stale code), so the ask goes back with no try counted.
 */
export async function endTurn(env: Env, agent: Agent, turn: string, ok: boolean, now = Date.now(), ran = true): Promise<boolean> {
  const row = await leaseRow(env.DB, agent);
  if (!row || row.holder !== turn || row.state !== "claimed" || row.runner !== "cloud") return false;
  const left = await giveBack(env, agent, turn, now, ran);
  await endRun(env.DB, turn, now, true, ran && ok && !left); // the container ran, so it cost, whether or not the ask did
  return releaseLease(env.DB, agent, turn, now);
}
