import { wallClock } from "../schedule/clock.mjs";

export const BRIEFING_CAP = Object.freeze({ hour: 7, minute: 45 });
export const BRIEFING_CAP_MINUTE = BRIEFING_CAP.hour * 60 + BRIEFING_CAP.minute;
export const FREE_LANE_WORST_MIN = 15;
export const FREE_LANE_LAST_START = BRIEFING_CAP_MINUTE - FREE_LANE_WORST_MIN;
export const MAX_SEAT_ATTEMPTS = 3;
export const MAX_FREE_ATTEMPTS = 2;

export function morningMinute(now) {
  const { h, min } = wallClock(now);
  return h * 60 + min;
}

export function morningTime(minute) {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")} Central`;
}

/** The morning's decision from observed state, with times in Central minutes from midnight. */
export function morningRecovery({
  reportStatus = null, taskStatus = null, liveRunUntil = null, attemptsToday = 0,
  freeAttemptsToday = 0, macClaiming = false, seatWorstMin = Infinity,
  nowMinute, dueMinute, recoveryMinute = dueMinute, freeStop = null, suspended = false,
}) {
  if (reportStatus === "complete" || (reportStatus === "partial" && freeStop)) {
    return { action: "none", why: "Today's briefing is available." };
  }
  if (suspended) return { action: "nothing_lands", why: "The briefing duty is suspended." };
  if (liveRunUntil !== null && nowMinute < liveRunUntil && nowMinute < BRIEFING_CAP_MINUTE) {
    return { action: "none", why: "Today's briefing is being written." };
  }
  if (nowMinute > FREE_LANE_LAST_START || freeAttemptsToday >= MAX_FREE_ATTEMPTS || freeStop) {
    return {
      action: "nothing_lands",
      why: freeStop || (nowMinute > FREE_LANE_LAST_START
        ? `The briefing missed the last start for the ${morningTime(BRIEFING_CAP_MINUTE)} email cutoff.`
        : "The free Google lane used both recovery attempts without delivering a usable briefing."),
    };
  }
  if (nowMinute < dueMinute || (taskStatus === null && nowMinute < recoveryMinute)) {
    return { action: "none", why: "The scheduled briefing still has time to start." };
  }
  if (["failed", "cancelled", "done"].includes(taskStatus) && macClaiming &&
      attemptsToday < MAX_SEAT_ATTEMPTS && nowMinute + seatWorstMin < FREE_LANE_LAST_START) {
    return { action: "seat_retry", why: "Your Mac has time for another briefing attempt before the free Google lane needs to start." };
  }
  return { action: "free_lane", why: "The free Google lane is next for today's briefing." };
}
