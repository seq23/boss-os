/**
 * A container turn from start to end. Order: budget, lease, claim, container. The container is third in
 * line: her Mac is first and agent-turn.yml on GitHub second. Nothing starts unless `agents_container`
 * is "on". The one-minute tick (wake.ts) calls handOff, which starts a turn only for what GitHub could
 * not start: a run that never asked for its call within 5 minutes, or a refusal.
 */
import { BUSINESS_MAP, statusOf } from "../../../../shared/boss/businessMap.mjs";
import type { Env } from "../../env";
import { claimCall, noelleSwitchedOn, releaseCall, undoGithubClaim } from "../../growth/noelle";
import { DIRECTOR } from "../../growth/run";
import { getSetting, setSetting } from "../../lib/settings";
import { noticeOnce as morningLine } from "../../router/modelLedger";
import { macSeen } from "../../queue/freeRung";
import { githubRefusing } from "../agentTurn";
import { OWNER_SOURCES, SIMONE, TEXT_AFTER_MS, claimSimone, releaseSimone, undoContainerClaim } from "../simone";
import { containerFailedKey, countStart, DISPATCH_FAILED_WAIT_MS, githubDue, macLane, recordWake, ROUTINE_MAC_MS, STARTS_AN_HOUR, startsThisHour } from "../wakeTimes";
import { leaseFree, leaseRow, releaseLease, takeLease, type Agent } from "./lease";
import { budgetRefusal, endRun, meterNotes, spent, startRun } from "./meter";

export const CONTAINER_KEY = "agents_container";
/** On only when it says "on"; absent or anything else is off. */
export const containerOn = async (db: D1Database) => (await getSetting(db, CONTAINER_KEY)) === "on";

export type Woke = "off" | "busy" | "no_budget" | "nothing" | "started" | "not_started";

interface Item { id: string; lease: number }

async function claimFor(env: Env, agent: Agent, turn: string, now: number): Promise<Item | null> {
  // Her Mac keeps its time first (githubDue), and GitHub first unless it could not start the ask.
  const box = { ...await githubDue(env, agent, now), refusing: await githubRefusing(env, agent, now) };
  if (agent === "simone") {
    // `waits`: an ask put off after a fault stays put off here too.
    const call = await claimSimone(env, now, false, turn, false, true, null, true, false, null, true, box);
    return call ? { id: call.id, lease: call.lease } : null;
  }
  const call = await claimCall(env, "cloud", now, turn, null, box);
  return call ? { id: call.task_id, lease: Number(call.try) } : null;
}

/** Puts back an item the container never ran: no try counted, and GitHub's own wait is left as it was. */
const undoClaim = (env: Env, agent: Agent, item: Item) =>
  agent === "simone" ? undoContainerClaim(env, item.id, item.lease) : undoGithubClaim(env, item.id, item.lease);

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
  // Noelle only once she is on: the business map says so AND her own written switch says run.
  if (agent === "noelle" && !(statusOf("Noelle", map) === "live" && await noelleSwitchedOn(env))) return "off";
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
    // One container try for each run GitHub lost: a turn that fails goes back to her Mac and GitHub.
    if (started) await env.DB.prepare(`UPDATE tasks SET input = json_remove(input, '$.agent_handoff') WHERE id = ?`).bind(item.id).run().catch(() => {});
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
 * Whether the container could take this agent's ask now: bound, switched on, paid for, Noelle only once she is on,
 * not waiting out a failed start, under the hour's starts and with no turn already working for the agent.
 * `givingBack`: the run working for the agent is the lost GitHub run about to be given back, so it does not count.
 */
export async function containerCanTake(env: Env, agent: Agent, now = Date.now(), map: unknown = BUSINESS_MAP, givingBack = false) {
  if (!env.JOBS_RUNNER || !(await containerOn(env.DB))) return false;
  if (agent === "noelle" && !(statusOf("Noelle", map) === "live" && await noelleSwitchedOn(env))) return false;
  if (now - Number(await getSetting(env.DB, containerFailedKey(agent))) < DISPATCH_FAILED_WAIT_MS) return false;
  if ((await startsThisHour(env.DB, agent, "cloud", now)).length >= STARTS_AN_HOUR) return false;
  if (!givingBack && !(await leaseFree(env, agent, now))) return false;
  return !(await budgetRefusal(env.DB, now));
}

export type Handed = Woke | "idle" | "held_off" | "capped" | "waits_for_text";

/** The longest new turns are held for the text answer's try: three of its five-minute checks. */
export const TEXT_TRY_HOLD_MS = 15 * 60_000;

/**
 * One of her asks a turn ran out of time on is the text answer's next (simone.ts). Once it is 30 minutes old and past
 * its wait, no new turn starts until the text answer has tried it (its claim drops `agent_capped`): the one-minute tick
 * would otherwise give every fresh ask a turn ahead of the five-minute text check. Counted from the first turn held
 * back, so an ask the text answer never reaches cannot stop the backup.
 */
async function textTryDue(env: Env, now: number): Promise<boolean> {
  // The text answer runs only with her Mac away (simoneFallback.ts).
  const lane = await macLane(env.DB, "simone", now);
  if (lane === "alive" || (lane === "unknown" && await macSeen(env, now, ROUTINE_MAC_MS))) return false;
  const { results } = await env.DB.prepare(
    `SELECT id, json_extract(input, '$.agent_text_held') AS held FROM tasks
       WHERE employee_id = ? AND status = 'queued' AND created_at <= ?
         AND CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_capped') IS NOT NULL
           AND json_extract(input, '$.source') IN ${OWNER_SOURCES} AND json_extract(input, '$.agent_mac_only') IS NOT 1
           AND COALESCE(json_extract(input, '$.agent_after'), 0) <= ? END`,
  ).bind(SIMONE, now - TEXT_AFTER_MS, now).all<{ id: string; held: number | null }>();
  let due = false;
  for (const ask of results ?? []) {
    if (ask.held === null) await env.DB.prepare("UPDATE tasks SET input = json_set(input, '$.agent_text_held', ?) WHERE id = ?").bind(now, ask.id).run();
    due ||= now - (ask.held ?? now) < TEXT_TRY_HOLD_MS;
  }
  return due;
}

/** The one-minute tick's last step: a turn only for what GitHub could not start, paced like GitHub's own runs. */
export async function handOff(env: Env, agent: Agent, now = Date.now(), map: unknown = BUSINESS_MAP): Promise<Handed> {
  if (!(await containerOn(env.DB))) return "off";
  // The claim decides which ask; this only spares a budget read and a lease every minute when there is nothing.
  const waiting = await env.DB.prepare(
    `SELECT id FROM tasks WHERE employee_id = ? AND status = 'queued'
       AND (? = 1 OR CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_handoff') END IS NOT NULL) LIMIT 1`,
  ).bind(agent === "simone" ? SIMONE : DIRECTOR, Number(await githubRefusing(env, agent, now))).first<{ id: string }>();
  if (!waiting) return "idle";
  const failedAt = Number(await getSetting(env.DB, containerFailedKey(agent)));
  if (now - failedAt < DISPATCH_FAILED_WAIT_MS) return "held_off";
  const starts = await startsThisHour(env.DB, agent, "cloud", now);
  if (starts.length >= STARTS_AN_HOUR) return "capped";
  if (agent === "simone" && await leaseFree(env, agent, now)) {
    await reapCloud(env, agent, now);
    if (await textTryDue(env, now)) return "waits_for_text";
  }
  const woke = await startContainerTurn(env, agent, now, map);
  if (woke === "not_started") await setSetting(env.DB, containerFailedKey(agent), String(now));
  if (woke === "started") {
    await countStart(env.DB, agent, "cloud", starts, now);
    const taken = await env.DB.prepare(`SELECT id FROM tasks WHERE employee_id = ? AND status = 'running' ORDER BY started_at DESC LIMIT 1`)
      .bind(agent === "simone" ? SIMONE : DIRECTOR).first<{ id: string }>();
    await recordWake(env.DB, taken?.id ?? waiting.id, { reason: "check", lane: "cloud", found: 1 }, now);
  }
  return woke;
}

/**
 * The container's own last word. Gives back what it did not answer, then frees the lease. `ran` false: it
 * stopped before the ask was run (no sandbox, stale code), so the ask goes back with no try counted.
 */
export async function endTurn(env: Env, agent: Agent, turn: string, ok: boolean, now = Date.now(), ran = true): Promise<boolean> {
  const row = await leaseRow(env.DB, agent);
  if (!row || row.holder !== turn || row.state !== "claimed" || row.runner !== "cloud") return false;
  const left = await giveBack(env, agent, turn, now, ran);
  // It could not run the ask: not started again every minute.
  if (!ran) await setSetting(env.DB, containerFailedKey(agent), String(now));
  await endRun(env.DB, turn, now, true, ran && ok && !left); // the container ran, so it cost, whether or not the ask did
  return releaseLease(env.DB, agent, turn, now);
}
