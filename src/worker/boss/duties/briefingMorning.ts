import type { Env } from "../env";
import { dayIdInZone, startOfDayId } from "@shared/boss/timezone";
import schedule from "@shared/boss/schedule/manifest.json";
import { BRIEFING_CAP_MINUTE, FREE_LANE_WORST_MIN, MAX_FREE_ATTEMPTS, morningMinute, morningRecovery, type MorningDecision } from "@shared/boss/briefing/morning.mjs";
import { claimerTakesWorkAt, MORNING_CLAIM_ALLOWED_MS, silenceAllowedMs } from "../backends/claimDeadline";
import { OPERATIONS_ENABLED } from "../lib/operatingStop";
import { macLastSeen, MAC_SEEN_MS } from "../queue/freeRung";

export const BRIEFING_DUTY = "duty_exec_intel";
export const FREE_LANE_EVENT = "briefing_free_lane";
export const FREE_LANE_RESUME_AFTER_MS = (FREE_LANE_WORST_MIN + 5) * 60_000;
const SEAT_WORST_MIN = schedule.rows.find((row) => "duty" in row.trigger && row.trigger.duty === BRIEFING_DUTY)
  ?.worstMin?.minutes ?? Infinity;

type MorningTask = { id: string; status: string; created_at: number; reaped: number; held: number; free_owned: number };

export async function readBriefingMorning(env: Env, now: number): Promise<{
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

  if (duty.report_status === "complete") {
    return { decision: morningRecovery({ reportStatus: "complete", nowMinute, dueMinute: 0 }), task: null, liveUntil: null };
  }
  const dueMinute = duty.local_hour * 60 + duty.local_minute;
  if (!duty.enabled || duty.suspended || nowMinute < dueMinute) {
    return { decision: morningRecovery({ nowMinute, dueMinute, suspended: !duty.enabled || Boolean(duty.suspended) }), task: null, liveUntil: null };
  }
  const [tasks, runs, freeEvents] = await env.DB.batch([
    env.DB.prepare(
      `SELECT t.id, t.status, t.created_at,
              (CASE WHEN json_valid(t.input) THEN
                (COALESCE(json_extract(t.input, '$.held_by_her'), 0) OR COALESCE(json_extract(t.input, '$.taken_over'), 0)) ELSE 0 END) AS held,
              CASE WHEN json_valid(t.input) THEN COALESCE(json_extract(t.input, '$.briefing_free_lane'), 0) ELSE 0 END AS free_owned,
              EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.event = 'briefing_seat_reaped') AS reaped
         FROM tasks t WHERE t.created_at >= ? AND t.input LIKE '%"delivers":"executive_reports"%'
        ORDER BY t.created_at DESC, t.id DESC`,
    ).bind(dayStart),
    env.DB.prepare(
      `SELECT r.task_id, r.started_at, r.claimed_at, r.requested
         FROM backend_runs r JOIN tasks t ON t.id = r.task_id
        WHERE t.created_at >= ? AND t.input LIKE '%"delivers":"executive_reports"%'
          AND r.status = 'running' AND r.finished_at IS NULL`,
    ).bind(dayStart),
    env.DB.prepare(
      `SELECT e.task_id, e.ts, e.detail FROM task_events e
        WHERE e.event = ? AND e.ts >= ? ORDER BY e.ts DESC, e.rowid DESC`,
    ).bind(FREE_LANE_EVENT, dayStart),
  ]);
  const todaysTasks = tasks!.results as MorningTask[];
  const active = runs!.results as { task_id: string; started_at: number; claimed_at: number | null; requested: string | null }[];
  const free = (freeEvents!.results as { task_id: string; ts: number; detail: string }[])
    .map((e) => ({ ...e, detail: JSON.parse(e.detail) as { phase: string; code?: string; why?: string; status?: string } }));
  const task = todaysTasks[0] ?? null;
  const freeAttemptsToday = free.filter((e) => e.detail.phase === "started").length;
  const lastFree = free[0];
  const freeRunning = lastFree?.detail.phase === "started" || lastFree?.detail.phase === "rung";
  const freeStop = lastFree?.detail.phase === "stopped" &&
    (lastFree.detail.code === "FREE_SEARCH_CAP" || freeAttemptsToday >= MAX_FREE_ATTEMPTS)
    ? lastFree.detail.why ?? null
    : lastFree?.detail.phase === "delivered" && lastFree.detail.status !== "failed" ? "The free search lane delivered today's briefing." : null;
  const recoveryMinute = dueMinute + MORNING_CLAIM_ALLOWED_MS / 60_000;
  const liveSeatUntil = Math.max(0, ...active.map((r) => r.claimed_at === null
    ? r.started_at + MORNING_CLAIM_ALLOWED_MS
    : r.claimed_at + silenceAllowedMs(r.requested)));
  // A task may be between admission and dispatch. It gets the same grace as a parked run.
  const dispatchUntil = task && !task.free_owned && ["queued", "running"].includes(task.status) && !active.length && !freeRunning
    ? task.created_at + MORNING_CLAIM_ALLOWED_MS : 0;
  const liveUntil = Math.max(liveSeatUntil, dispatchUntil, freeRunning ? lastFree.ts + FREE_LANE_RESUME_AFTER_MS : 0);
  if (task?.held || task?.status === "awaiting_approval") {
    return { decision: { action: "nothing_lands", why: "The briefing task is held." }, task: null, liveUntil: null };
  }
  const retryable = Boolean(task && !task.reaped && !task.free_owned && !freeAttemptsToday &&
    ["failed", "cancelled", "done"].includes(task.status));
  const seen = retryable && claimerTakesWorkAt(now) ? await macLastSeen(env) : null;
  const decision = morningRecovery({
    reportStatus: duty.report_status, taskStatus: task?.status, attemptsToday: todaysTasks.length,
    liveRunUntil: liveUntil > now ? nowMinute + Math.ceil((liveUntil - now) / 60_000) : null,
    freeAttemptsToday, freeStop, macClaiming: seen !== null && now - seen < MAC_SEEN_MS,
    seatWorstMin: Math.max(SEAT_WORST_MIN, silenceAllowedMs(null) / 60_000) + MORNING_CLAIM_ALLOWED_MS / 60_000, nowMinute, dueMinute, recoveryMinute,
  });
  const reusable = todaysTasks.find((t) => t.id === lastFree?.task_id) ??
    (task && !active.some((r) => r.task_id === task.id) && (task.free_owned || ["failed", "cancelled", "done"].includes(task.status)) ? task : null);
  return { decision, task: reusable, liveUntil: liveUntil > now ? liveUntil : null, recordStop: decision.action === "nothing_lands" };
}

/** Stop making automatic dispatch decisions after the morning email cutoff. */
export function withinBriefingRecoveryDay(now: number) {
  return morningMinute(now) <= BRIEFING_CAP_MINUTE;
}
