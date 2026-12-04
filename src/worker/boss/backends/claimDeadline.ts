import { CENTRAL, MAC_POLL_CLASS, MAC_POLL_EVERY_MS, MAC_REST, formatIn, instantAt, macLooksAt, morningLastStartAfter, wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { heldForReset } from "../../../shared/boss/alarms/rules.mjs";

/**
 * WHEN WORK NOBODY CLAIMED STOPS BEING "WAITING" AND BECOMES "NOT HAPPENING" (2 Dec 2026).
 *
 * ─── What happened ─────────────────────────────────────────────────────────
 *
 * Camille's briefing had not landed by 07:45 Central, so Simone's morning email went without it. The
 * duty is due at 04:00 (migration 0373) and her Mac polls every five minutes (27 Nov 2026, #586), so a
 * thirty-minute run had three hours and forty-five minutes of margin. It missed because a run parked
 * for her Mac that nobody claimed was judged against one constant, 24 hours, written when the claimer
 * fired five times a day ("longer than the overnight gap between fires"). The 27 Nov repair changed
 * when her Mac looks for work and never touched what happens when nobody looks: for the whole morning
 * the run read `running`, the email waited on it (your-day.mjs `briefingInProgress`), no retry could
 * be queued because the run never ended, and nothing said so.
 *
 * ─── The rule ──────────────────────────────────────────────────────────────
 *
 * The deadline is counted in the claimer's OWN polls (clock.mjs `MAC_POLL_EVERY_MS`), never a hand-
 * picked number, so the next cadence change moves it too (validate:claim-deadline holds the arithmetic).
 *
 *  - Work the morning email waits on (`delivers: executive_reports`) is PASSED OVER once her Mac has
 *    polled after `CLAIM_POLLS` of its polls went by and still not claimed it: the claimer is there and
 *    a retry will be claimed, so fail it now and retry.
 *  - Her Mac NOT seen since then: nothing can claim it, and a retry would be a promise nothing keeps.
 *    The run stays claimable until the claimer's hours close (`MAC_REST[0]`, 07:00 Central, the start of
 *    her Mac's rest), and is failed there, before the email's 07:10 run reads it.
 *  - Everything else keeps a day (`UNCLAIMED_ALLOWED_MS`): a Mac away for a night or a weekend must not
 *    come back to a wall of failed duties; that work has no morning to miss.
 *  - A run held for its seat's usage reset is a wait, never a failure (`heldForReset`, 30 Nov 2026) —
 *    UNLESS it is morning work and the reset lands at or after the morning's last start (clock.mjs
 *    `morningLastStart`, 06:55 Central): then it is `reset_too_late` and failed now, in time for the
 *    morning email to say so (4 Dec 2026: a briefing parked at 04:00 on a seat out until 06:59 read
 *    `running` all morning and the email went at its 07:45 cap without it).
 */

/** Missed polls before work the morning waits on counts as passed over: four is past coincidence. */
export const CLAIM_POLLS = 4;

/** How long the morning's work may sit while her Mac is polling: `CLAIM_POLLS` of the claimer's polls. */
export const MORNING_CLAIM_ALLOWED_MS = CLAIM_POLLS * MAC_POLL_EVERY_MS;

/**
 * How long any other parked run may wait for a claim. Work with no morning to miss tolerates a Mac
 * that was away for a night: the reaper failing it at dawn would only bury her Today in red rows.
 */
export const UNCLAIMED_ALLOWED_MS = 24 * 60 * 60 * 1000;

export type UnclaimedReason = "passed_over" | "hours_closed" | "reset_too_late" | "a_day";

export interface ParkedRun {
  claimed_at: number | null;
  started_at: number;
  /** The task's input JSON; `delivers` names what the run's delivery fills. */
  input?: string | null;
  seat_exhausted_until?: number | null;
}

/** Is this run work the morning email waits on? Malformed input is not. Pure. */
export function morningWork(input: string | null | undefined): boolean {
  try { return JSON.parse(input ?? "{}")?.delivers === "executive_reports"; } catch { return false; }
}

/** The first moment her Mac's claimer stops taking work after `at` (the next 07:00 Central). Pure. */
export function claimerHoursCloseAfter(at: number): number {
  const w = wallClock(at, CENTRAL);
  const h = Math.floor(MAC_REST[0] / 60);
  const min = MAC_REST[0] % 60;
  const today = instantAt(CENTRAL, w.y, w.m, w.d, h, min);
  return today > at ? today : instantAt(CENTRAL, w.y, w.m, w.d + 1, h, min);
}

/** Does her Mac's claimer take work at this instant (its Schedule class's hours)? Pure. */
export function claimerTakesWorkAt(now: number): boolean {
  const w = wallClock(now, CENTRAL);
  return macLooksAt(MAC_POLL_CLASS, w.h * 60 + w.min);
}

/**
 * The judgement over one parked run: null while it may still be claimed, else why it is unclaimed.
 * `macSeenAt` is the last time her Mac polled or claimed (null: never seen). Pure.
 */
export function unclaimedReason(run: ParkedRun, macSeenAt: number | null, now: number): UnclaimedReason | null {
  if (run.claimed_at !== null && run.claimed_at !== undefined) return null;
  const morning = morningWork(run.input);
  const hold = heldForReset({ parked: true, seat_exhausted_until: run.seat_exhausted_until, morning, parked_at: run.started_at }, now);
  if (hold.held) return null;
  if (hold.tooLate) return "reset_too_late";
  if (now - run.started_at > UNCLAIMED_ALLOWED_MS) return "a_day";
  if (!morning) return null;
  const passedAt = run.started_at + MORNING_CLAIM_ALLOWED_MS;
  if (now >= passedAt && macSeenAt !== null && macSeenAt >= passedAt) return "passed_over";
  if (now >= claimerHoursCloseAfter(run.started_at)) return "hours_closed";
  return null;
}

/** How many of her Mac's polls went by while the run waited. Pure. */
export function claimChances(startedAt: number, now: number): number {
  return Math.max(0, Math.floor((now - startedAt) / MAC_POLL_EVERY_MS));
}

function waited(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 120) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.round(mins / 60);
  return `${hours} hours`;
}

const centralWords = (ms: number) => formatIn(ms, { hour: "2-digit", minute: "2-digit", hour12: false, month: "short", day: "numeric" });

/**
 * When a CLAIMED run counts as silent. Twice what it asked for, floor `floorMs` (reap.ts); morning
 * work is also judged by the morning's last start (clock.mjs), never past it unless the floor says
 * so, so a quiet claimed briefing is failed while a retry can still be claimed in time. Pure.
 */
export function silenceDeadline(claimedAt: number, allowedMs: number, floorMs: number, input: string | null | undefined): number {
  if (!morningWork(input)) return claimedAt + allowedMs;
  const cutoff = morningLastStartAfter(claimedAt) - claimedAt;
  return claimedAt + Math.max(floorMs, Math.min(allowedMs, cutoff));
}

/** The sentence the failed run and its task carry: facts, not a guess. Pure. */
export function unclaimedSentence(
  reason: UnclaimedReason, startedAt: number, macSeenAt: number | null, now: number,
  seat: { backend_id?: string | null; until?: number | null } = {},
): string {
  if (reason === "reset_too_late") {
    const until = seat.until != null ? `${centralWords(seat.until)} Central` : "after the morning";
    return `This run was parked on ${seat.backend_id ?? "its seat"}, which is out of usage until ${until}: too late for the morning it was due for, because her Mac stops taking work at ${String(Math.floor(MAC_REST[0] / 60)).padStart(2, "0")}:${String(MAC_REST[0] % 60).padStart(2, "0")} Central. The work did not happen; it was stopped now so the morning does not wait on it.`;
  }
  const seen = macSeenAt === null
    ? "Her Mac has never been seen polling."
    : `Her Mac was last seen polling at ${centralWords(macSeenAt)} Central.`;
  const head = `No device claimed this run in the ${waited(now - startedAt)} since it was parked (${claimChances(startedAt, now)} chances to claim it). ${seen}`;
  if (reason === "passed_over") {
    return `${head} The claimer on her Mac (com.seq.boss-agent-poll) is polling but not taking this work; the work did not happen.`;
  }
  if (reason === "hours_closed") {
    return `${head} Her Mac's hours for taking work closed at ${String(Math.floor(MAC_REST[0] / 60)).padStart(2, "0")}:${String(MAC_REST[0] % 60).padStart(2, "0")} Central with nothing claiming it; the work did not happen.`;
  }
  return `${head} The claimer on her Mac (com.seq.boss-agent-poll) is not picking work up; the work did not happen.`;
}
