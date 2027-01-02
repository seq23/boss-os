/**
 * WHAT WAKES SIMONE AND NOELLE (her ask 1 Jan 2027: "be triggered to awake when an event happens and pinged at least
 * hourly even if no events happen"; the cadence is in wakeTimes.ts). Three ways, no model in any of them:
 *  - an event: a message filed while her Mac is gone goes to GitHub at once (`ringOnEvent`);
 *  - the one-minute check: her Mac asks what is waiting (`wakeCheck`), and the Worker's own tick hands GitHub what her
 *    Mac has not taken (`wakeTick`), so a missed ring is picked up a minute later;
 *  - a look: filed only after 4 hours with no finished turn, on the same work list, behind every real ask (`tendLook`).
 * The third place, a private container (cloud/turns.ts, off unless switched on), takes what GitHub could not start.
 */
import type { Env } from "../env";
import { getSetting, setSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";
import { CALL_SOURCES } from "../growth/noelle";
import { noelleRunning } from "../lib/noelleRunning";
import { BUSINESS_MAP } from "../../../shared/boss/businessMap.mjs";
import { canDispatch } from "./agentTurn";
import { containerCanTake, handOff } from "./cloud/turns";
import { fileSimoneMessage, simoneDayStart, SIMONE, SIMONE_AVAILABLE, SIMONE_LEASE_MS } from "./simone";
import { routeSimoneWhenMacIsDown } from "./simoneFallback";
import { routeNoelleWhenMacIsDown } from "./noelleFallback";
import {
  fastPickup, GITHUB_RETRY_MS, GITHUB_START_MS, GITHUB_START_WITH_BACKUP_MS, LOOK_AFTER_KEY, LOOK_AFTER_MS, LOOK_RETRY_MS, LOOK_SWITCH_KEY, LOOKS_A_DAY,
  countStart, macKey, macLane, recordWake, rungKey, STARTS_AN_HOUR, startsThisHour, TICK_KEY, type WakeAgent,
} from "./wakeTimes";


const NOELLE_ID = "emp_growth";
const OF_SIMONE = "CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'";
const IS_LOOK = "CASE WHEN json_valid(input) THEN json_extract(input, '$.look') END IS 1";
const NOT_LOOK = "CASE WHEN json_valid(input) THEN json_extract(input, '$.look') END IS NOT 1";
/** Her own asks and partner words, and today's code-filed turns: a look never stands in front of one. */
const realAsk = (t = "") => `(json_extract(${t}input, '$.source') IN ('boss_inbound_mail', 'tell_simone', 'boss_page', 'voice')
  OR (json_extract(${t}input, '$.source') IN ('simone_stuck', 'simone_booked') AND ${t}created_at >= ?))`;

/**
 * A GitHub run that never asked for its call (accepted, then nothing): the call goes back, never lost, marked for the
 * container. With the container able to take it the wait is 5 minutes, else 10.
 */
export async function giveBackUnstarted(env: Env, now = Date.now(), map: unknown = BUSINESS_MAP) {
  const rows = (await env.DB.prepare(
    `SELECT id, employee_id, json_extract(input, '$.agent_github_at') AS at FROM tasks WHERE employee_id IN (?, ?) AND status = 'running' AND json_valid(input)
       AND json_extract(input, '$.agent_unstarted') = 1 AND json_extract(input, '$.agent_github_at') <= ? LIMIT 10`,
  ).bind(SIMONE, NOELLE_ID, now - GITHUB_START_WITH_BACKUP_MS).all<{ id: string; employee_id: string; at: number }>()).results ?? [];
  let given = 0;
  for (const { id, employee_id, at } of rows) {
    // A read that fails keeps GitHub its full 10 minutes.
    if (at > now - GITHUB_START_MS && !await containerCanTake(env, employee_id === SIMONE ? "simone" : "noelle", now, map, true).catch(() => false)) continue;
    // `agent_github_at` stays: her Mac or the container takes it now, and GitHub only after its retry wait.
    const back = await env.DB.prepare(
      // The lease number is never handed out twice, so a late report from this run matches nothing; agent_unrun is not a try.
      `UPDATE tasks SET status = 'queued', started_at = NULL,
         input = json_set(json_remove(input, '$.agent_dispatch', '$.agent_unstarted'), '$.agent_unrun', COALESCE(json_extract(input, '$.agent_unrun'), 0) + 1, '$.agent_handoff', ?)
       WHERE id = ? AND status = 'running' AND json_extract(input, '$.agent_unstarted') = 1`,
    ).bind(now, id).run();
    if (!back.meta.changes) continue;
    given++;
    await env.DB.prepare("INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'agent_failover', 'NAMED STOP [AGENT_RUN_NEVER_STARTED]') ON CONFLICT(id) DO NOTHING")
      .bind(`tev_${id}_unstarted_${now}`, id, now).run();
  }
  return given;
}

/** What is waiting on her, by code: ids, state and age only, never a title or a word of anyone's. */
async function lookDigest(env: Env, now: number) {
  const hour = 3_600_000;
  const rows = (await env.DB.prepare(
    `SELECT id, CASE WHEN status = 'failed' THEN 'failed' WHEN status = 'awaiting_approval' THEN 'unanswered'
         WHEN status = 'queued' THEN 'late' ELSE 'stuck' END AS state,
       COALESCE(CASE WHEN status = 'failed' THEN finished_at WHEN status = 'running' THEN started_at END, created_at) AS since
     FROM tasks WHERE ((status = 'failed' AND finished_at > ?) OR (status = 'awaiting_approval' AND created_at <= ?)
       OR (status = 'queued' AND created_at <= ?) OR (status = 'running' AND started_at <= ?)) AND ${NOT_LOOK}
     ORDER BY since LIMIT 20`,
  ).bind(now - 48 * hour, now - 24 * hour, now - hour, now - SIMONE_LEASE_MS).all<{ id: string; state: string; since: number }>()).results ?? [];
  return rows.map((r) => `[[task:${r.id}]] ${r.state} ${Math.max(0, Math.floor((now - r.since) / hour))}h`);
}

const LOOK_BODY = "A short look: none of your turns has finished for a while. Call the duties tool once. If nothing is late, stuck, unanswered, failed or blocked, reply with one short line saying so and stop. Otherwise act where you have authority and record what changed.";

/** Keeps at most one look waiting, and files one only when she has been quiet for 4 hours (Noelle has none). */
export async function tendLook(env: Env, now = Date.now()): Promise<"filed" | "off" | "waiting" | "not_due"> {
  const db = env.DB;
  const off = await getSetting(db, LOOK_SWITCH_KEY) === "off";
  const day = simoneDayStart(now);
  await db.prepare(
    `UPDATE tasks SET status = 'cancelled', error = 'NAMED STOP [LOOK_REPLACED]', finished_at = ?
     WHERE employee_id = ? AND status = 'queued' AND ${IS_LOOK}
       AND (? = 1 OR created_at <= ? OR EXISTS (SELECT 1 FROM tasks r WHERE r.employee_id = ? AND r.status = 'queued'
         AND CASE WHEN json_valid(r.input) THEN json_extract(r.input, '$.agent') = 'simone' AND ${realAsk("r.")} END))`,
  ).bind(now, SIMONE, Number(off), now - LOOK_RETRY_MS, SIMONE, day).run();
  if (off) return "off";

  const waiting = await db.prepare(
    // Open asks only, through (employee_id, status): her finished work is never read by the minute check.
    `SELECT 1 FROM tasks WHERE employee_id = ? AND status IN ('queued', 'running') AND ${OF_SIMONE}
       AND ((status = 'queued' AND (${IS_LOOK} OR (${SIMONE_AVAILABLE} AND ${realAsk()}))) OR (status = 'running' AND ${IS_LOOK} AND started_at > ?)) LIMIT 1`,
  ).bind(SIMONE, day, now - SIMONE_LEASE_MS).first();
  if (waiting) return "waiting";

  const minutes = Number(await getSetting(db, LOOK_AFTER_KEY));
  const after = minutes > 0 ? minutes * 60_000 : LOOK_AFTER_MS;
  // Two bounded reads, each through an index (idx_tasks_done; idx_tasks_employee). One OR over both reads every task she ever had.
  const recent = await db.prepare(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM tasks WHERE employee_id = ? AND status = 'done' AND finished_at > ? AND ${OF_SIMONE})
       OR EXISTS (SELECT 1 FROM tasks WHERE employee_id = ? AND created_at > ? AND ${OF_SIMONE} AND ${IS_LOOK})`,
  ).bind(SIMONE, now - after, SIMONE, now - LOOK_RETRY_MS).first();
  if (recent) return "not_due";
  const today = await db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE employee_id = ? AND ${IS_LOOK} AND created_at >= ?`)
    .bind(SIMONE, day).first<{ n: number }>();
  if ((today?.n ?? 0) >= LOOKS_A_DAY) return "not_due";

  const digest = await lookDigest(env, now);
  const body = `${LOOK_BODY}\n\n${digest.length ? `Waiting on record (counted by code):\n${digest.join("\n")}` : "Code counted nothing late, stuck, unanswered or failed in the task list."}`;
  const id = await fileSimoneMessage(env, { source: "simone_daily", subject: "Simone takes a look", unit: "look", body, look: 1 }, `look:${Math.floor(now / LOOK_RETRY_MS)}`, now);
  await recordWake(db, id, { reason: "look", lane: "queued", found: digest.length }, now);
  return "filed";
}

/** A message just filed while her Mac's check has stopped: GitHub at once, not at the next tick. */
export async function ringOnEvent(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  if (!canDispatch(env) || !await fastPickup(env.DB) || await macLane(env.DB, "simone", now) !== "missing") return null;
  return routeSimoneWhenMacIsDown(env, now, undefined, fetchImpl, { text: false, reason: "event" });
}

const queuedFor = (env: Env, employee: string) => env.DB.prepare("SELECT 1 FROM tasks WHERE employee_id = ? AND status = 'queued' LIMIT 1").bind(employee).first();

/** The Worker's one-minute tick. Each step fails alone; none calls a model. */
export async function wakeTick(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch, map: unknown = BUSINESS_MAP) {
  if (await operatingStopped(env.DB)) return {};
  await setSetting(env.DB, TICK_KEY, String(now));
  const steps: Array<[string, () => Promise<unknown>]> = [
    ["give_back", () => giveBackUnstarted(env, now, map)],
    ["look", () => tendLook(env, now)],
    // Nothing queued: nothing to claim, and the claim's own reads are not paid for every minute.
    ["simone", async () => await queuedFor(env, SIMONE) ? routeSimoneWhenMacIsDown(env, now, undefined, fetchImpl, { text: false }) : "idle"],
    ["noelle", async () => await queuedFor(env, NOELLE_ID) ? await noelleRunning(env) ? routeNoelleWhenMacIsDown(env, now, fetchImpl) : "off" : "idle"],
    // Last: the container, after GitHub has had its go. Each claim is guarded, so it can never double a turn.
    ["simone_container", () => handOff(env, "simone", now, map)],
    ["noelle_container", () => handOff(env, "noelle", now, map)],
  ];
  const done: Record<string, unknown> = {};
  for (const [name, step] of steps) {
    try {
      done[name] = await step();
    } catch (e) {
      done[name] = "unknown";
      console.error(`wake tick: ${name} failed (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  return done;
}

export type MacReport = Partial<Record<WakeAgent, { loaded?: boolean; running?: boolean }>>;

/**
 * Her Mac's one-minute check (scripts/ops/agent-wake.mjs): stamps that each agent's Mac job is loaded, and names whom to
 * start. An unchanged item rings once, then again after GITHUB_RETRY_MS. A failed read throws: never "nothing waiting".
 */
export async function wakeCheck(env: Env, report: MacReport, now = Date.now()): Promise<{ wake: WakeAgent[] }> {
  const wake: WakeAgent[] = [];
  if (await operatingStopped(env.DB)) return { wake };
  for (const agent of ["simone", "noelle"] as const) {
    const job = report[agent];
    // Only a loaded job stamps: a Mac that is on with the agent's job unloaded is a missing agent lane.
    if (job?.loaded !== true) continue;
    await setSetting(env.DB, macKey(agent), String(now));
    if (job.running || (agent === "noelle" && !await noelleRunning(env))) continue;
    const rows = (agent === "simone"
      ? await env.DB.prepare(
        `SELECT id, attempts FROM tasks WHERE employee_id = ? AND ${OF_SIMONE} AND ${SIMONE_AVAILABLE} AND status = 'queued'
           AND (json_extract(input, '$.source') IS NOT 'simone_daily' OR created_at >= ?)
           AND COALESCE(CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_after') END, 0) <= ? ORDER BY created_at LIMIT 50`,
      ).bind(SIMONE, simoneDayStart(now), now).all<{ id: string; attempts: number | null }>()
      : await env.DB.prepare(
        `SELECT id, attempts FROM tasks WHERE employee_id = ? AND status = 'queued' AND json_valid(input)
           AND json_extract(input, '$.source') IN (${CALL_SOURCES.map(() => "?").join(", ")}) AND COALESCE(json_extract(input, '$.noelle_cloud'), 0) = 0
         ORDER BY created_at LIMIT 50`,
      ).bind(NOELLE_ID, ...CALL_SOURCES).all<{ id: string; attempts: number | null }>()).results ?? [];
    let rung: Record<string, number> = {};
    try { rung = JSON.parse(await getSetting(env.DB, rungKey(agent)) ?? "{}"); } catch { /* an unreadable record rings again */ }
    const keys = rows.map((r) => ({ id: r.id, key: `${r.id}:${r.attempts ?? 0}` }));
    const fresh = keys.filter(({ key }) => !(now - (rung[key] ?? 0) < GITHUB_RETRY_MS));
    const starts = fresh.length ? await startsThisHour(env.DB, agent, "mac", now) : [];
    // At the hour's cap nothing is marked rung, so the item goes as soon as the hour frees up.
    if (starts.length >= STARTS_AN_HOUR) continue;
    await setSetting(env.DB, rungKey(agent), JSON.stringify(Object.fromEntries(keys.map(({ key }) => [key, fresh.some((f) => f.key === key) ? now : rung[key]]))));
    if (!fresh.length) continue;
    wake.push(agent);
    await countStart(env.DB, agent, "mac", starts, now);
    await recordWake(env.DB, fresh[0]!.id, { reason: "check", lane: "mac", found: fresh.length }, now);
  }
  return { wake };
}
