import { MAC_POLL_CLASS, MAC_REST, macLooksAt, wallClock } from "../schedule/clock.mjs";

export const BRIEFING_CAP = Object.freeze({ hour: 7, minute: 45 });
export const BRIEFING_CAP_MINUTE = BRIEFING_CAP.hour * 60 + BRIEFING_CAP.minute;
/**
 * The briefing is written by plan seats only, never a free model (owner, 24 Dec 2026). A seat that is out is
 * skipped; with every seat out Boss OS keeps trying until this minute, then stops and says why. 11:30 leaves
 * two seats' worth of run time (25 minutes each) before the 12:30 send, the last of the morning.
 */
export const BRIEFING_WRITE_UNTIL_MINUTE = 11 * 60 + 30;
/** One bounded redispatch if the original task never got to a seat; never repeat an actual completed attempt. */
export const MAX_SEAT_ATTEMPTS = 2;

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
  seatReady = false, macClaiming = false, hadClaimedAttempt = false,
  nowMinute, dueMinute, recoveryMinute = dueMinute, suspended = false,
}) {
  const until = morningTime(BRIEFING_WRITE_UNTIL_MINUTE);
  if (reportStatus === "complete") return { action: "none", why: "Today's briefing is available." };
  if (reportStatus === "partial") {
    return { action: "none", why: "Today's best briefing is available with its shortfalls shown. No automatic full rewrite." };
  }
  if (suspended) return { action: "nothing_lands", why: "The briefing duty is suspended." };
  if (liveRunUntil !== null && nowMinute < liveRunUntil) {
    return { action: "none", why: "Today's briefing is being written." };
  }
  if (nowMinute < dueMinute || (taskStatus === null && nowMinute < recoveryMinute)) {
    return { action: "none", why: "The scheduled briefing still has time to start." };
  }
  if (nowMinute >= BRIEFING_WRITE_UNTIL_MINUTE) {
    return { action: "nothing_lands", why: `No plan seat wrote today's briefing by ${until}.` };
  }
  // A queued task is already waiting for its seat; a second one would write the briefing twice.
  if (taskStatus === "queued" || taskStatus === "running") {
    return { action: "none", why: "Today's briefing is queued and waiting for a plan seat." };
  }
  if (hadClaimedAttempt) {
    return { action: "nothing_lands", why: "Today's claimed briefing attempt ended without a usable issue. No automatic full rewrite; the run's failure is recorded." };
  }
  if (attemptsToday >= MAX_SEAT_ATTEMPTS) {
    return { action: "nothing_lands", why: `No plan seat produced a briefing in ${attemptsToday} attempts.` };
  }
  if (!seatReady) {
    return { action: "none", why: `Every plan seat is out of room, so nothing can write it yet. Boss OS keeps trying until ${until}.` };
  }
  if (taskStatus !== null && !macClaiming) {
    const why = macLooksAt(MAC_POLL_CLASS, nowMinute)
      ? `Your Mac has not checked in, so no plan seat can write it yet. Boss OS keeps trying until ${until}.`
      : `Your Mac takes no work from ${morningTime(MAC_REST[0])} to ${morningTime(MAC_REST[1])}. Boss OS asks a plan seat again after that, until ${until}.`;
    return { action: "none", why };
  }
  return { action: "seat_retry", why: "A plan seat has room, so Boss OS is asking it to write today's briefing." };
}
