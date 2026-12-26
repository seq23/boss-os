/** A duty's clock: what a finished run writes on the standing duty, whichever door the run came through. */
import { nextDueAt, EARLY_RUN_GRACE_MS } from "./cadence";

/**
 * Advance a duty's clock, or leave it alone and say why.
 *
 * An unschedulable duty keeps its old clock rather than being given an invented one. It reads as
 * overdue, which is the honest render of "nobody can say when this runs next".
 */
export function advance(
  duty: { local_hour: number; local_minute: number; timezone: string; cadence: string; weekday: number | null; weekdays: string | null },
  now: number,
): number | null {
  let weekdays: number[] | null = null;
  try { weekdays = duty.weekdays ? (JSON.parse(duty.weekdays) as number[]) : null; } catch { weekdays = null; }
  try {
    return nextDueAt(
      {
        local_hour: duty.local_hour, local_minute: duty.local_minute, timezone: duty.timezone,
        cadence: duty.cadence as "daily" | "weekly" | "monthly", weekday: duty.weekday, weekdays,
      },
      now,
    );
  } catch {
    return null;
  }
}

/**
 * WHICH SLOT A RUN ANSWERS FOR. A run that lands a little BEFORE its due time is that slot's run.
 *
 * 23 Oct 2026: her Mac was on Eastern time. launchd fires on the Mac's wall clock, the duty is kept
 * in Central, so the weekly archive audit fired at 08:40 Eastern = 07:40 Central, an hour before its
 * 08:40 Central slot. The run succeeded, but `advance(now)` found the slot still ahead and left it
 * there; an hour later the slot passed with "no run", and Today said "missed 1 scheduled run" for
 * three days about a duty that had run. (The mailbox sweep, the same evening, fired an hour early
 * too.) A Mac that travels east fires early by the zone difference; EARLY_RUN_GRACE_MS covers
 * Central → Europe. A run more than that early is a genuine extra run and does not consume the slot.
 */

export function creditFrom(nextDueAt: number | null, now: number): number {
  return nextDueAt !== null && nextDueAt > now && nextDueAt - now <= EARLY_RUN_GRACE_MS ? nextDueAt : now;
}

/** The columns a stamp reads. */
export type StampedDuty = Parameters<typeof advance>[0] & { id: string; next_due_at?: number | null };

export async function stampDutyRun(db: D1Database, duty: StampedDuty, outcome: "ok" | "failed", reason: string | null, now: number): Promise<void> {
  if (outcome === "ok") {
    const next = advance(duty, creditFrom(duty.next_due_at ?? null, now));
    await db
      .prepare(
        next === null
          ? `UPDATE standing_duties SET last_run_at = ?, last_outcome = 'ok', last_outcome_at = ?, last_failure_reason = NULL WHERE id = ?`
          : `UPDATE standing_duties SET last_run_at = ?, last_outcome = 'ok', last_outcome_at = ?, last_failure_reason = NULL, next_due_at = ? WHERE id = ?`,
      )
      .bind(...(next === null ? [now, now, duty.id] : [now, now, next, duty.id]))
      .run();
  } else {
    /*
     * `last_run_at` IS NOT TOUCHED, AND `next_due_at` IS NOT ADVANCED.
     *
     * The duty last ran when it last WORKED, and it is still due, because the work did not happen.
     * Writing either of them here would turn a failure into the appearance of a run — which is the
     * "stamp it on schedule" shortcut arriving through a side door.
     */
    await db
      .prepare(`UPDATE standing_duties SET last_outcome = 'failed', last_outcome_at = ?, last_failure_reason = ? WHERE id = ?`)
      .bind(now, reason, duty.id)
      .run();
  }
}
