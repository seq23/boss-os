import type { Env } from "../env";
import { dayIdInZone, startOfDayId } from "@shared/boss/timezone";
import { BRIEFING_WRITE_UNTIL_MINUTE, morningMinute, morningRecovery, type MorningDecision } from "@shared/boss/briefing/morning.mjs";
import { claimerTakesWorkAt, MORNING_CLAIM_ALLOWED_MS, silenceAllowedMs } from "../backends/claimDeadline";
import { OPERATIONS_ENABLED } from "../lib/operatingStop";
import { macLastSeen, MAC_SEEN_MS } from "../queue/freeRung";
import { isPlanSpent } from "../backends/spent";
import { BRIEFING_LADDER_IDS } from "./briefingLadder";
import { newId } from "../lib/id";

export const BRIEFING_DUTY = "duty_exec_intel";
export const FREE_LANE_EVENT = "briefing_free_lane";
/** How long one recovery holds the lease, so the reaper and the tick never act at once. */
export const FREE_LANE_RESUME_AFTER_MS = 20 * 60_000;

const RECOVERY_LEASE = "briefing_morning_recovery";
/** The first clock tick and the recovery tick use the same D1 lease, even across Worker isolates. */
export async function claimBriefingAdmission(env: Env, now: number): Promise<string | null> {
  const token = newId("brf");
  const lease = await env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
     WHERE settings.updated_at <= ?`
  ).bind(RECOVERY_LEASE, token, now, now - FREE_LANE_RESUME_AFTER_MS).run();
  return lease.meta.changes ? token : null;
}

export async function releaseBriefingAdmission(env: Env, token: string) {
  await env.DB.prepare(`UPDATE settings SET updated_at = 0 WHERE key = ? AND value = ?`).bind(RECOVERY_LEASE, token).run();
}


type MorningTask = { id: string; status: string; created_at: number; held: number };

/** `failedTaskId` is the task whose failed run is being delivered: it is over, whatever its row still says. */
export async function readBriefingMorning(env: Env, now: number, failedTaskId?: string): Promise<{
  decision: MorningDecision; task: MorningTask | null; liveUntil: number | null; recordStop?: boolean;
}> {
  const dayId = dayIdInZone(now);
  const dayStart = startOfDayId(dayId);
  const nowMinute = morningMinute(now);
  const duty = await env.DB.prepare(
    `SELECT d.local_hour, d.local_minute, d.suspended, r.status AS report_status, ${OPERATIONS_ENABLED} AS enabled
       FROM standing_duties d LEFT JOIN executive_reports r ON r.day_id = ?
      WHERE d.id = ?`,
  ).bind(dayId, BRIEFING_DUTY).first<{ local_hour: number; local_minute: number; suspended: number; enabled: number; report_status: string | null }>();
  if (!duty) return { decision: { action: "nothing_lands", why: "The briefing duty is missing." }, task: null, liveUntil: null };

  if (duty.report_status === "complete" || duty.report_status === "partial") {
    return { decision: morningRecovery({ reportStatus: duty.report_status, nowMinute, dueMinute: 0 }), task: null, liveUntil: null };
  }
  const dueMinute = duty.local_hour * 60 + duty.local_minute;
  if (!duty.enabled || duty.suspended || nowMinute < dueMinute) {
    return { decision: morningRecovery({ nowMinute, dueMinute, suspended: !duty.enabled || Boolean(duty.suspended) }), task: null, liveUntil: null };
  }
  const [tasks, runs, seats] = await env.DB.batch([
    env.DB.prepare(
      `SELECT t.id, t.status, t.created_at,
              (CASE WHEN json_valid(t.input) THEN
                (COALESCE(json_extract(t.input, '$.held_by_her'), 0) OR COALESCE(json_extract(t.input, '$.taken_over'), 0)) ELSE 0 END) AS held
         FROM tasks t WHERE t.created_at >= ? AND t.input LIKE '%"delivers":"executive_reports"%'
        ORDER BY t.created_at DESC, t.id DESC`,
    ).bind(dayStart),
    env.DB.prepare(
      `SELECT r.task_id, r.started_at, r.claimed_at, r.requested, r.status, r.finished_at
         FROM backend_runs r JOIN tasks t ON t.id = r.task_id
        WHERE t.created_at >= ? AND t.input LIKE '%"delivers":"executive_reports"%'`,
    ).bind(dayStart),
    env.DB.prepare(
      `SELECT exhausted_until FROM execution_backends WHERE status = 'enabled' AND id IN (${BRIEFING_LADDER_IDS.map(() => "?").join(",")})`,
    ).bind(...BRIEFING_LADDER_IDS),
  ]);
  const todaysTasks = (tasks!.results as MorningTask[]).map((t) => (t.id === failedTaskId ? { ...t, status: "failed" } : t));
  const dayRuns = runs!.results as { task_id: string; started_at: number; claimed_at: number | null; requested: string | null; status: string; finished_at: number | null }[];
  const hadClaimedAttempt = dayRuns.some((r) => r.claimed_at !== null && r.status !== "cancelled"
    && (r.finished_at !== null || r.task_id === failedTaskId));
  const active = dayRuns.filter((r) => r.task_id !== failedTaskId && r.status === "running" && r.finished_at === null);
  const task = todaysTasks[0] ?? null;
  const recoveryMinute = dueMinute + MORNING_CLAIM_ALLOWED_MS / 60_000;
  const liveSeatUntil = Math.max(0, ...active.map((r) => r.claimed_at === null
    ? r.started_at + MORNING_CLAIM_ALLOWED_MS
    : r.claimed_at + silenceAllowedMs(r.requested)));
  // A task may be between admission and dispatch. It gets the same grace as a parked run.
  const dispatchUntil = task && ["queued", "running"].includes(task.status) && !active.length
    ? task.created_at + MORNING_CLAIM_ALLOWED_MS : 0;
  const liveUntil = Math.max(liveSeatUntil, dispatchUntil);
  if (task?.held || task?.status === "awaiting_approval") {
    return { decision: { action: "nothing_lands", why: "The briefing task is held." }, task: null, liveUntil: null };
  }
  const seen = task && claimerTakesWorkAt(now) ? await macLastSeen(env) : null;
  const decision = morningRecovery({
    reportStatus: duty.report_status, taskStatus: task?.status, attemptsToday: todaysTasks.length, hadClaimedAttempt,
    seatReady: (seats!.results as { exhausted_until: number | null }[]).some((seat) => !isPlanSpent(seat, now)),
    liveRunUntil: liveUntil > now ? nowMinute + Math.ceil((liveUntil - now) / 60_000) : null,
    macClaiming: seen !== null && now - seen < MAC_SEEN_MS, nowMinute, dueMinute, recoveryMinute,
  });
  return { decision, task, liveUntil: liveUntil > now ? liveUntil : null, recordStop: decision.action === "nothing_lands" };
}

/** Stop making automatic dispatch decisions once the writing window has closed and its stop is recorded. */
export function withinBriefingRecoveryDay(now: number) {
  return morningMinute(now) <= BRIEFING_WRITE_UNTIL_MINUTE + 15;
}
