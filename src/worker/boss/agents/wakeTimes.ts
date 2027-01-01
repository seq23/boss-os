/**
 * WHEN SIMONE AND NOELLE ARE WOKEN: EVERY NUMBER IN ONE PLACE (her words 1 Jan 2027: "why dont u pick what cadence is
 * best dont jsut default to what i said"). Events ring at once; a one-minute code check with no model picks up anything
 * waiting; a full model look only after 4 hours with no finished turn. Every wake records its reason and what it found
 * (`recordWake`), so these numbers are judged on the record on 8 Jan 2027.
 * Switches, no deploy needed (settings table): `agent_wake_fast` = "off" (no 2-minute handoff: everything waits 10
 * minutes, and her Mac is away after 10), `agent_look` = "off", `agent_look_after_minutes` (a live test shortens it).
 */
import type { Env } from "../env";
import { getSetting } from "../lib/settings";
import { newId } from "../lib/id";

/** wrangler.toml [triggers]: the Worker's one-minute tick. */
export const WAKE_CRON = "* * * * *";
/** Urgent (her own asks, partner words, high risk): her Mac gets this long, then GitHub. */
export const URGENT_MAC_MS = 2 * 60_000;
export const ROUTINE_MAC_MS = 10 * 60_000;
/** Two one-minute check-ins missed (with launchd's drift): her Mac's agent lane is away, and GitHub goes at once. */
export const MAC_MISSED_MS = 150_000;
/** A GitHub run that has not asked for its call by now never started: the call is given back. */
export const GITHUB_START_MS = 10 * 60_000;
/** After a run GitHub would not take, no new dispatch for this long (a one-minute tick must not hammer it). */
export const DISPATCH_FAILED_WAIT_MS = 5 * 60_000;
/** A call gets one GitHub run an hour, and an unchanged item rings her Mac once an hour. */
export const GITHUB_RETRY_MS = 60 * 60_000;
export const LOOK_AFTER_MS = 4 * 3_600_000;
/** A look that failed is not tried again before this, and a look still waiting this long is dropped. */
export const LOOK_RETRY_MS = 3_600_000;
export const LOOKS_A_DAY = 6;
export const NO_FINISH_ALARM_MS = 8 * 3_600_000;
export const CHECK_SILENT_ALARM_MS = 15 * 60_000;

export type WakeAgent = "simone" | "noelle";
export type WakeReason = "event" | "check" | "look";

/** The Worker's own tick. */
export const TICK_KEY = "agent_wake_tick";
/** Her Mac's one-minute check, stamped only when that agent's Mac job is loaded. */
export const macKey = (agent: WakeAgent) => `agent_wake_mac:${agent}`;
export const rungKey = (agent: WakeAgent) => `agent_wake_rung:${agent}`;
export const dispatchFailedKey = (agent: WakeAgent) => `agent_wake_dispatch_failed:${agent}`;
export const FAST_KEY = "agent_wake_fast";
export const LOOK_SWITCH_KEY = "agent_look";
export const LOOK_AFTER_KEY = "agent_look_after_minutes";

export const fastPickup = async (db: D1Database) => await getSetting(db, FAST_KEY) !== "off";

/** "unknown" = her Mac's check has never been heard: never read as away. A failed read throws (nothing is claimed). */
export async function macLane(db: D1Database, agent: WakeAgent, now: number, missed = MAC_MISSED_MS): Promise<"alive" | "missing" | "unknown"> {
  const raw = await getSetting(db, macKey(agent));
  const at = Number(raw);
  if (raw === null || !Number.isFinite(at)) return "unknown";
  return now - at <= missed ? "alive" : "missing";
}

/** The newest a call may be and still be GitHub's: urgent ones and the rest. Her Mac away = everything is due now. */
export type Due = { urgentBefore: number; routineBefore: number };
export async function githubDue(env: Env, agent: WakeAgent, now: number): Promise<Due> {
  const fast = await fastPickup(env.DB);
  const lane = await macLane(env.DB, agent, now, fast ? MAC_MISSED_MS : ROUTINE_MAC_MS);
  if (lane === "missing") return { urgentBefore: now, routineBefore: now };
  return { urgentBefore: now - (fast ? URGENT_MAC_MS : ROUTINE_MAC_MS), routineBefore: now - ROUTINE_MAC_MS };
}

/** One wake, on the call's own history. A failed write is logged and never stops the wake. */
export async function recordWake(db: D1Database, taskId: string, wake: { reason: WakeReason; lane: "mac" | "github" | "queued"; found: number }, now = Date.now()) {
  try {
    await db.prepare("INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'agent_wake', ?)")
      .bind(newId("tev"), taskId, now, JSON.stringify(wake)).run();
  } catch (e) {
    console.error(`wake: ${taskId} not recorded (${e instanceof Error ? e.message : String(e)})`);
  }
}
