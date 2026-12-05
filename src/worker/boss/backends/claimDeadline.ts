import { CENTRAL, MAC_POLL_CLASS, MAC_POLL_EVERY_MS, formatIn, macLooksAt, wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { claimWait } from "../../../shared/boss/alarms/rules.mjs";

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
 *  - Other work held for its seat's usage reset is a wait, never a failure (30 Nov 2026).
 *  - Every deadline counts from when the run became claimable (`claimWait`, alarms/rules.mjs, 4 Dec
 *    2026): the parking, or the seat's usage reset when that came later. "Tools worth knowing about"
 *    parked 23 hours on a spent bk_codex and would have been failed an hour after the reset as "288
 *    chances to claim it"; the claimer had had one.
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
  const wait = claimWait(run, now);
  if (!morningWork(run.input)) {
    if (wait.held) return null;
    return wait.waited > UNCLAIMED_ALLOWED_MS ? "a_day" : null;
  }
  const passedAt = wait.from + MORNING_CLAIM_ALLOWED_MS;
  if (now < passedAt) return null;
  if (wait.held) return "seat_out";
  return macSeenAt !== null && macSeenAt >= passedAt ? "passed_over" : "mac_silent";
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

/** The sentence the failed run and its task carry: facts, not a guess. Pure. */
export function unclaimedSentence(reason: UnclaimedReason, run: ParkedRun, macSeenAt: number | null, now: number): string {
  const central = (ms: number) => formatIn(ms, { hour: "2-digit", minute: "2-digit", hour12: false, month: "short", day: "numeric" });
  const seen = macSeenAt === null
    ? "Her Mac has never been seen polling."
    : `Her Mac was last seen polling at ${central(macSeenAt)} Central.`;
  const wait = claimWait(run, now);
  const since = wait.since_reset ? `its seat's usage reset at ${central(wait.from)} Central` : "it was parked";
  const head = `No device claimed this run in the ${waited(wait.waited)} since ${since} (${claimChances(wait.from, now)} chances to claim it). ${seen}`;
  if (reason === "passed_over") {
    return `${head} The claimer on her Mac (com.seq.boss-agent-poll) is polling but not taking this work; it is written on the free Google lane instead.`;
  }
  if (reason === "seat_out") {
    return `${head} Every seat that writes it is out of usage; it is written on the free Google lane instead.`;
  }
  if (reason === "mac_silent") {
    return `${head} Her Mac did not check for work in that time; it is written on the free Google lane instead.`;
  }
  return `${head} The claimer on her Mac (com.seq.boss-agent-poll) is not picking work up; the work did not happen.`;
}
