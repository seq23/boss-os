/**
 * A cloud turn from wake to end. Order: lease, then claim, then container. The lease is held by the turn
 * id; her Mac's claim doors take or read the same lease (macClaim), so only one of them ever works.
 * Nothing here changes what runs while `agents_first_place` is the Mac.
 */
import type { Env } from "../../env";
import { claimCall, noelleMayRun, releaseCall, undoGithubClaim } from "../../growth/noelle";
import { DIRECTOR } from "../../growth/run";
import { SIMONE, claimSimone, releaseSimone, undoDispatchClaim } from "../simone";
import { firstPlace, leaseRow, releaseLease, takeLease, type Agent } from "./lease";
import { endRun, meterNotes, spent, startRun, underCap } from "./meter";

/** Work she is not waiting on: at the month's cap it is left for her Mac. Everything else is hers or urgent. */
export const BACKGROUND = new Set(["simone_daily", "simone_booked", "simone_stuck", "agent_bridge", "tech_request"]);
const MAC_PROBE_MS = 60_000;

export type Woke = "off" | "busy" | "nothing" | "held_for_mac" | "started" | "not_started";

interface Item { id: string; lease: number; source: string }

async function claimFor(env: Env, agent: Agent, turn: string, now: number): Promise<Item | null> {
  if (agent === "simone") {
    const call = await claimSimone(env, now, false, turn, false, true, null, true);
    return call ? { id: call.id, lease: call.lease, source: String(call.message.source) } : null;
  }
  const call = await claimCall(env, "cloud", now, turn);
  // Noelle's calls come only by a source she writes herself, so none of them is background work.
  return call ? { id: call.task_id, lease: Number(call.try), source: "boss_page" } : null;
}

const undoClaim = (env: Env, agent: Agent, item: Item) =>
  agent === "simone" ? undoDispatchClaim(env, item.id, item.lease) : undoGithubClaim(env, item.id, item.lease);

/** Give back whatever this turn still holds running, by each agent's own release rule. */
async function giveBack(env: Env, agent: Agent, turn: string, now: number) {
  const task = await env.DB.prepare(
    `SELECT id, attempts FROM tasks WHERE employee_id = ? AND status = 'running'
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END = ?`,
  ).bind(agent === "simone" ? SIMONE : DIRECTOR, turn).first<{ id: string; attempts: number }>();
  if (!task) return;
  if (agent === "simone") await releaseSimone(env, task.id, task.attempts, "CLOUD_STOPPED", {}, now);
  else await releaseCall(env, { task_id: task.id, turn, stop: "NAMED STOP [CLOUD_RUN_STOPPED] the cloud run stopped before answering" }, now);
}

/**
 * A cloud turn that stopped renewing (silent death) is given back and its lease freed. The item goes
 * first: if that throws, the lease stays expired and the next pass tries again.
 */
export async function reapCloud(env: Env, agent: Agent, now = Date.now()): Promise<boolean> {
  const row = await leaseRow(env.DB, agent);
  if (!row || row.state !== "claimed" || row.runner !== "cloud" || row.expires_at > now) return false;
  await giveBack(env, agent, row.holder, now);
  await endRun(env.DB, row.holder, now);
  return releaseLease(env.DB, agent, row.holder, now);
}

/** Start one cloud turn if there is work and nothing else is working. Safe to call as often as wanted. */
export async function wake(env: Env, agent: Agent, now = Date.now()): Promise<Woke> {
  if ((await firstPlace(env.DB)) !== "cloud") return "off";
  if (agent === "noelle" && !(await noelleMayRun(env))) return "off";
  await reapCloud(env, agent, now);
  if (!env.JOBS_RUNNER) return "not_started";
  const turn = crypto.randomUUID();
  if (!(await takeLease(env, agent, turn, "cloud", now))) return "busy";

  let item: Item | null = null;
  let started = false;
  try {
    item = await claimFor(env, agent, turn, now);
    if (!item) return "nothing";
    const used = await spent(env.DB, now);
    if (used) await meterNotes(env, item.id, used, now).catch(() => {}); // a note never stops a turn
    if (BACKGROUND.has(item.source) && !underCap(used)) return "held_for_mac";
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
      }
      await releaseLease(env.DB, agent, turn, now);
    }
  }
}

/** The wake on a new ask: never breaks the request that called it; the 5-minute cron is the backup. */
export async function fastWake(env: Env, agent: Agent): Promise<void> {
  try { await wake(env, agent); } catch { /* the cron wakes it */ }
}

/** For the 5-minute cron: true when a cloud turn has the agent, so nothing else should start on it. */
export async function cloudHas(env: Env, agent: Agent, now: number): Promise<boolean> {
  try {
    const woke = await wake(env, agent, now);
    return woke === "started" || woke === "busy";
  } catch {
    return false;
  }
}

/** The container's own last word. Gives back what it did not answer, then frees the lease. */
export async function endTurn(env: Env, agent: Agent, turn: string, now = Date.now()): Promise<boolean> {
  const row = await leaseRow(env.DB, agent);
  if (!row || row.holder !== turn || row.state !== "claimed" || row.runner !== "cloud") return false;
  await giveBack(env, agent, turn, now);
  await endRun(env.DB, turn, now);
  return releaseLease(env.DB, agent, turn, now);
}

/**
 * Her Mac's claim, behind the shared lease. Cloud first: the Mac is the backup and takes a short lease
 * around its claim, so a cloud turn starting at the same moment wins or loses cleanly. Mac first: it
 * claims as it always has, and holds back only while a cloud turn is still live (a switch mid-turn).
 * `null` means another worker has the agent.
 */
export async function macClaim<T>(env: Env, agent: Agent, claim: () => Promise<T>, now = Date.now()): Promise<T | null> {
  await reapCloud(env, agent, now).catch(() => {});
  if ((await firstPlace(env.DB)) === "cloud") {
    const holder = `mac:${crypto.randomUUID()}`;
    if (!(await takeLease(env, agent, holder, "mac", now, MAC_PROBE_MS))) return null;
    try {
      return await claim();
    } finally {
      await releaseLease(env.DB, agent, holder, now);
    }
  }
  const row = await leaseRow(env.DB, agent);
  if (row?.state === "claimed" && row.runner === "cloud" && row.expires_at > now) return null;
  return claim();
}
