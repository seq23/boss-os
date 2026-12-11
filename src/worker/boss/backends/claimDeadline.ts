import { CENTRAL, MAC_POLL_CLASS, MAC_POLL_EVERY_MS, formatIn, macLooksAt, wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { parkedWait, pollingHoursMs } from "../../../shared/boss/backends/parkedWait.mjs";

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
 *  - Work the morning email waits on (`delivers: executive_reports`) gets `CLAIM_POLLS` of her Mac's
 *    polls, then it is judged, WHATEVER kept it: her Mac polled and passed it over (`passed_over`),
 *    every seat on its ladder is out of usage (`seat_out`), or her Mac did not poll (`mac_silent`).
 *    The reaper then has the Worker write it on the free Google lane (duties/briefingFreeLane.ts), so
 *    the briefing never waits on a seat or a Mac (4 Dec 2026 rebuild: from 30 Nov to 4 Dec Claude's
 *    weekly limit and Codex's week-long one held every morning's run "for the reset" until it was
 *    failed, and 3 patches to that wait (#653, #657, #674) never produced a report).
 *  - Everything else keeps a day (`UNCLAIMED_ALLOWED_MS`): a Mac away for a night or a weekend must not
 *    come back to a wall of failed duties; that work has no morning to miss.
 *  - Other work held for its seat's usage reset is a wait, never a failure (30 Nov 2026), and its day
 *    counts from when it could first be claimed (`parkedWait`, shared/boss/backends/parkedWait.mjs;
 *    4 Dec 2026, alarm task:tsk_m8y1jj4kpg6265y7): "Backlink prospecting" parked on bk_codex 23 h 30 min
 *    before her Codex plan reset, and the day counted from the parking would have failed it with "the
 *    claimer is not picking work up" half an hour after the reset, inside her Mac's 07:00-10:00 rest.
 *    The morning's work keeps its own clock from the parking: the briefing never waits on a seat.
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

export type UnclaimedReason = "passed_over" | "seat_out" | "mac_silent" | "a_day";

export interface ParkedRun {
  claimed_at: number | null;
  started_at: number;
  /** The task's input JSON; `delivers` names what the run's delivery fills. */
  input?: string | null;
  seat_exhausted_until?: number | null;
  /** Who set the active hold on this seat ('report' | 'device', migration 0400). */
  seat_exhausted_by?: string | null;
  /** When the run first became claimable, recorded by whoever made it wait (migration 0396). */
  claimable_from?: number | null;
}

/** The parked-run judgement for one never-claimed run, read from the one shared module. Pure. */
export function waitOf(run: ParkedRun, now: number) {
  return parkedWait({
    parked: true, started_at: run.started_at, claimable_from: run.claimable_from,
    seat_exhausted_until: run.seat_exhausted_until, seat_exhausted_by: run.seat_exhausted_by,
  }, now);
}

/** Is this run work the morning email waits on? Malformed input is not. Pure. */
export function morningWork(input: string | null | undefined): boolean {
  try { return JSON.parse(input ?? "{}")?.delivers === "executive_reports"; } catch { return false; }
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
  const w = waitOf(run, now);
  if (!morningWork(run.input)) {
    if (w.held) return null;
    return w.waited > UNCLAIMED_ALLOWED_MS ? "a_day" : null;
  }
  const passedAt = run.started_at + MORNING_CLAIM_ALLOWED_MS;
  if (now < passedAt) return null;
  if (w.held) return "seat_out";
  return macSeenAt !== null && macSeenAt >= passedAt ? "passed_over" : "mac_silent";
}

/**
 * When the run's wait is counted from: the morning's work from its parking (it is judged whatever kept
 * it), any other run from when it could first be claimed. Pure.
 */
export function waitedFrom(run: ParkedRun, now: number): number {
  if (morningWork(run.input)) return run.started_at;
  return waitOf(run, now).claimable_from ?? run.started_at;
}

/**
 * How many of her Mac's polls went by while the run waited: only the polls inside the claimer's own
 * hours (`pollingHoursMs`, the one judgement), never wall-clock / five minutes (5 Dec 2026, repair of
 * tsk_m8y1jj4kpg6265y7: a wait across her Mac's 07:00-10:00 rest counted 36 polls that never happened). Pure.
 */
export function claimChances(startedAt: number, now: number): number {
  return Math.max(0, Math.floor(pollingHoursMs(startedAt, now) / MAC_POLL_EVERY_MS));
}

function waited(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 120) return `${mins} minute${mins === 1 ? "" : "s"}`;
  const hours = Math.round(mins / 60);
  return `${hours} hours`;
}

export interface UnclaimedHoldInfo {
  seat?: string | null;
  kind?: "report" | "device" | null;
  reason?: string | null;
}

/** The sentence the failed run and its task carry: facts, not a guess. Pure. */
export function unclaimedSentence(
  reason: UnclaimedReason,
  startedAt: number,
  macSeenAt: number | null,
  now: number,
  afterHold = false,
  requeued = false,
  hold?: UnclaimedHoldInfo,
): string {
  const seen = macSeenAt === null
    ? "Her Mac has never been seen polling."
    : `Her Mac was last seen polling at ${formatIn(macSeenAt, { hour: "2-digit", minute: "2-digit", hour12: false, month: "short", day: "numeric" })} Central.`;
  const since = afterHold
    ? (hold?.kind === "device" ? "since its seat became usable on her Mac" : "since its seat's usage reset")
    : "since it was parked";
  const head = `No device claimed this run in the ${waited(now - startedAt)} ${since} (${claimChances(startedAt, now)} chances to claim it). ${seen}`;
  if (reason === "passed_over") {
    return `${head} The claimer on her Mac (com.seq.boss-agent-poll) is polling but not taking this work. The morning recovery checks whether the free Google lane still has time.`;
  }
  if (reason === "seat_out") {
    const note = hold?.reason ? ` (${hold.reason.trim().slice(0, 160)})` : "";
    if (hold?.kind === "device") {
      return `${head} ${hold.seat ?? "Its seat"} cannot be worked by her Mac right now${note}. The morning recovery checks whether the free Google lane still has time.`;
    }
    if (hold?.seat) {
      return `${head} ${hold.seat}'s plan is out of usage${note}. The morning recovery checks whether the free Google lane still has time.`;
    }
    return `${head} Every seat that writes it is out of usage${note}. The morning recovery checks whether the free Google lane still has time.`;
  }
  if (reason === "mac_silent") {
    return `${head} Her Mac did not check for work in that time. The morning recovery checks whether the free Google lane still has time.`;
  }
  return `${head} ${dayLongCause(startedAt, macSeenAt)} ${requeued ? "It is queued again for one more go." : "The work did not happen."}`;
}

/**
 * THE DAY-LONG SENTENCE SAYS WHAT THE RECORD SUPPORTS, NEVER A GUESS (5 Dec 2026, failed task
 * tsk_m8y39gk3nx0kc2j7, "Tools worth knowing about"). It used to read "The claimer on her Mac is not
 * picking work up" without ever reading `macSeenAt`, and the repair it opened went looking at a launchd
 * job that was doing exactly what it was told. Three states, from the record: her Mac never seen; seen
 * asking for work after this became claimable (`from`) and not taking it; not seen while it was
 * claimable. Pure.
 */
export function dayLongCause(from: number, macSeenAt: number | null): string {
  if (macSeenAt === null) return "Nothing on record shows a device ever asking for work, so nothing was there to claim it.";
  if (macSeenAt >= from) return "Her Mac asked for work while this was claimable and did not take it (com.seq.boss-agent-poll passed it over).";
  return "Her Mac did not ask for work at any time while this was claimable.";
}

/** Never reap a run younger than this, whatever it asked for. */
export const REAP_FLOOR_MS = 60 * 60 * 1000;

/** How long a run may stay silent after its claim before it is a failure. */
export function silenceAllowedMs(requested: string | null | undefined): number {
  let asked = 0;
  try { asked = Number(JSON.parse(requested ?? "{}")?.max_seconds ?? 0); } catch { asked = 0; }
  return Math.max(REAP_FLOOR_MS, (Number.isFinite(asked) ? asked : 0) * 2 * 1000);
}
