import { retryFailedBriefing } from "../duties/deliverReport";
import { dayIdInZone } from "../../../shared/boss/timezone";
import type { Env } from "../env";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { macLastSeen } from "../queue/freeRung";
import {
  MORNING_CLAIM_ALLOWED_MS, UNCLAIMED_ALLOWED_MS, claimChances, morningWork, silenceDeadline, unclaimedReason, unclaimedSentence,
} from "./claimDeadline";

export { MORNING_CLAIM_ALLOWED_MS, UNCLAIMED_ALLOWED_MS } from "./claimDeadline";

/**
 * A RUN THE MACHINE CLAIMED AND NEVER REPORTED IS A FAILURE, AND IT IS SAID SO.
 *
 * ─── What was in production, 15 September 2026 ─────────────────────────────
 *
 * `brn_m2ecxghymfgwg7xf` — Camille's Executive Intelligence Report, hand-fired on the 13th at
 * 22:06 — was claimed by `dev_mac_seq` at 22:10 and never reported. Its task read `running` for
 * two days and eleven hours. Nothing anywhere could end it: the report route refuses a run that is
 * not `running` (correct), the claim route skips a run that is claimed (correct), and no third
 * party existed. The runner most likely died with the laptop's lid, which is the ordinary way a
 * Mac process ends and the one this system is documented to expect.
 *
 * A task that reads `running` for ever is worse than one that reads `failed`: it is a card that
 * looks like progress, it holds its seat's health dot amber with no reason, and if it were the
 * duty's latest task, Today would say "fired, but its last task is still running — nothing picked
 * it up", which sends her to the launchd agent when the agent is fine.
 *
 * ─── The rule ──────────────────────────────────────────────────────────────
 *
 * A run is SILENT when it was claimed longer ago than twice the time it asked for — `max_seconds`
 * in its own request, doubled for a slow machine — and never less than an hour, so a run that asked
 * for ninety seconds is not reaped by a tick that arrived while it was still typing. Reaped means:
 * the run is `failed` with a sentence that names the device and the silence; the task is `failed`
 * the same way the report route fails it; both are audited; and the duty that raised it stays
 * exactly where it was, because the work did not happen and the duty is still due.
 *
 * Runs on every five-minute tick (since 2 Dec 2026; it was the hourly one), its own `waitUntil`, so it
 * can neither be swallowed by nor swallow the duty clock and the drain: the tick that moves work is the
 * tick that notices work nobody took.
 */

/*
 * ─── AND A RUN NOBODY EVER CLAIMED, 18 SEPTEMBER 2026 ──────────────────────
 *
 * The rule above governs runs that WERE claimed. `claimed_at IS NOT NULL` in the query below meant
 * a run parked and never picked up at all was outside this reaper's reach entirely — status
 * `running`, `finished_at` null, for ever, with nothing able to end it and nothing saying so.
 *
 * That is not hypothetical. `brn_m2t69hnweb7bw9c0` — the Executive Intelligence Report — was parked
 * at 12:01:38 UTC and never claimed, because the claimer on her Mac was exiting 1 before it claimed
 * anything (see `scripts/sync-agent/agent.mjs`). She opened Boss OS at 7am, got no brief, and had
 * nothing anywhere to tell her why. The claimer is fixed; the silence it left behind is this.
 *
 * THE DEADLINE IS THE CLAIMER'S OWN, 2 DECEMBER 2026. It was one constant, 24 hours, justified by a
 * claimer that fired five times a day; the claimer has polled every five minutes since 27 Nov and the
 * constant stayed, so a briefing nobody claimed at 04:00 read `running` through the whole morning and
 * the email went without it. The deadline is now counted in the claimer's polls and judged by
 * `unclaimedReason` (backends/claimDeadline.ts, where the rule and its story are written).
 *
 * IT SAYS SOMETHING DIFFERENT, BECAUSE IT MEANS SOMETHING DIFFERENT. "A device claimed this and
 * went quiet" sends her to look at a machine that ran. "No device ever claimed this" sends her to
 * the claimer, which is where the fault actually is — the distinction the old single sentence could
 * not draw, because it could not see these runs at all.
 */

/*
 * ─── AND A RUN HELD FOR A USAGE RESET IS NEITHER, 30 NOVEMBER 2026 ────────
 *
 * "Practice — the week ahead" parked on bk_codex on 29 Nov while her Codex plan was out of usage
 * until 4 Dec, and her rule of 3 Nov 2026 keeps a Codex-limited run on Codex's seat. At 24 hours this
 * reaper would have failed it with "the claimer on her Mac is not picking work up" — false; the
 * claimer was skipping the spent seat as told — and thrown away the week's note that runs by itself
 * after the reset. Her rule, 13 Nov 2026: out of usage is a wait, not a failure. A never-claimed run
 * whose seat's `exhausted_until` is still ahead (`heldForReset`, the one judgement Kendra and Today
 * read too) is not reaped; once the reset passes, the 24-hour rule applies again.
 */

/*
 * ─── AND A RESET THAT LANDS AFTER THE MORNING IS NOT A WAIT, 4 DECEMBER 2026 ─
 *
 * The 30 Nov rule above had no morning to miss. Camille's briefing, parked at 04:00 on a seat out of
 * usage until 06:59 Central, was held as a wait all morning: the reset left one minute before her Mac
 * stops taking work, the email went at its 07:45 cap without it, and nothing said so. Morning work
 * whose reset lands at or after the morning's last start (clock.mjs `morningLastStart`) is judged
 * `reset_too_late` by the same `unclaimedReason`, with the seat and its reset in the sentence; a
 * CLAIMED morning run's silence is judged by the same moment (`silenceDeadline`). One rule, every reader.
 */

/** Never reap a run younger than this, whatever it asked for. */
export const REAP_FLOOR_MS = 60 * 60 * 1000;

export interface SilentRun {
  id: string;
  task_id: string | null;
  backend_id: string;
  claimed_by: string | null;
  claimed_at: number | null;
  started_at: number;
  requested: string | null;
  lane: string | null;
  input: string | null;
  /** The parked seat's spent-plan reset (execution_backends.exhausted_until), when it has one. */
  seat_exhausted_until?: number | null;
}

/** How long a run may stay silent after its claim before it is a failure. */
export function silenceAllowedMs(requested: string | null | undefined): number {
  let asked = 0;
  try { asked = Number(JSON.parse(requested ?? "{}")?.max_seconds ?? 0); } catch { asked = 0; }
  return Math.max(REAP_FLOOR_MS, (Number.isFinite(asked) ? asked : 0) * 2 * 1000);
}

/**
 * Pure judgement over a row, so the rule is testable without a clock or a database.
 *
 * A NEVER-CLAIMED RUN IS NOT SILENT, IT IS UNCLAIMED — two different faults with two different
 * places to look, so this refuses to answer for the other one rather than treating a null claim as
 * the epoch and reaping a run parked five minutes ago.
 */
export function isSilent(run: Pick<SilentRun, "claimed_at" | "requested"> & { input?: string | null }, now: number): boolean {
  if (run.claimed_at === null || run.claimed_at === undefined) return false;
  return now > silenceDeadline(run.claimed_at, silenceAllowedMs(run.requested), REAP_FLOOR_MS, run.input);
}

/**
 * Pure judgement for a run NOBODY claimed, so this rule too is testable without a clock or a
 * database. `macSeenAt` is when her Mac last polled (null: never seen); see claimDeadline.ts.
 */
export function isUnclaimed(
  run: Pick<SilentRun, "claimed_at" | "started_at" | "seat_exhausted_until"> & { input?: string | null },
  now: number,
  macSeenAt: number | null = null,
): boolean {
  return unclaimedReason(run, macSeenAt, now) !== null;
}

export async function reapSilentRuns(env: Env, now = Date.now()): Promise<{ examined: number; reaped: string[] }> {
  const rows = await env.DB
    .prepare(
      `SELECT r.id, r.task_id, r.backend_id, r.claimed_by, r.claimed_at, r.started_at, r.requested, t.lane, t.input,
              b.exhausted_until AS seat_exhausted_until
         FROM backend_runs r
    LEFT JOIN tasks t ON t.id = r.task_id
    LEFT JOIN execution_backends b ON b.id = r.backend_id
        WHERE r.status = 'running' AND r.finished_at IS NULL
          AND ( (r.claimed_at IS NOT NULL AND r.claimed_at < ?)
             OR (r.claimed_at IS NULL AND r.started_at < ?
                 AND (r.started_at < ? OR t.input LIKE '%"delivers":"executive_reports"%')) )`,
    )
    .bind(now - REAP_FLOOR_MS, now - MORNING_CLAIM_ALLOWED_MS, now - UNCLAIMED_ALLOWED_MS)
    .all<SilentRun>();
  // Read once, and only when a never-claimed run is in front of us: the five-minute tick usually has none.
  const macSeenAt = (rows.results ?? []).some((r) => r.claimed_at === null) ? await macLastSeen(env) : null;

  const reaped: string[] = [];
  let briefingReaped = false;
  for (const run of rows.results ?? []) {
    const neverClaimed = run.claimed_at === null;
    const reason = neverClaimed ? unclaimedReason(run, macSeenAt, now) : null;
    if (neverClaimed ? reason === null : !isSilent(run, now)) continue;
    const since = neverClaimed ? run.started_at : run.claimed_at!;
    const hours = Math.round((now - since) / 3_600_000);
    /*
     * TWO FAULTS, TWO SENTENCES. The old one sent her to look at a machine that ran; a run nobody
     * claimed means the claimer never got to it, which is a different place to look. A never-claimed
     * sentence says how long it waited, how many polls went by and when her Mac was last seen.
     */
    const error = neverClaimed
      ? unclaimedSentence(reason!, run.started_at, macSeenAt, now, { backend_id: run.backend_id, until: run.seat_exhausted_until ?? null })
      : `${run.claimed_by ?? "a device"} claimed this run ${hours} hour${hours === 1 ? "" : "s"} ago and never reported. ` +
        "The runner most likely stopped with the machine; the work did not happen.";
    const statements = [
      env.DB.prepare(`UPDATE backend_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ? AND status = 'running' AND finished_at IS NULL`)
        .bind(now, error, run.id),
    ];
    if (run.task_id) {
      statements.push(
        env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = COALESCE(finished_at, ?), error = ? WHERE id = ? AND status IN ('queued','running')`)
          .bind(now, error, run.task_id),
      );
    }
    await env.DB.batch(statements);
    reaped.push(run.id);
    if (morningWork(run.input)) briefingReaped = true;
    await audit(env.DB, {
      actor: "system", lane: run.lane ?? "ops", entityType: "backend_run", entityId: run.id,
      action: neverClaimed ? "backend_run_never_claimed" : "backend_run_reaped",
      detail: {
        backend_id: run.backend_id, task_id: run.task_id, claimed_by: run.claimed_by, silent_hours: hours,
        ...(neverClaimed ? { reason, waited_minutes: Math.round((now - run.started_at) / 60_000), claim_chances: claimChances(run.started_at, now), mac_last_seen_at: macSeenAt, seat_exhausted_until: run.seat_exhausted_until ?? null } : {}),
      },
    }).catch(() => {});
    await logEvent(env.DB, {
      level: "error", scope: "backends", event: neverClaimed ? "run_never_claimed" : "run_silent", lane: run.lane ?? "ops", entityId: run.task_id ?? run.id,
      detail: {
        run_id: run.id, backend_id: run.backend_id, claimed_by: run.claimed_by, silent_hours: hours, never_claimed: neverClaimed,
        ...(neverClaimed ? { reason, waited_minutes: Math.round((now - run.started_at) / 60_000), claim_chances: claimChances(run.started_at, now), mac_last_seen_at: macSeenAt, seat_exhausted_until: run.seat_exhausted_until ?? null } : {}),
      },
    }).catch(() => {});
  }
  // Retry once after all failures are recorded, even if several old briefing runs were reaped.
  if (briefingReaped) {
    // A retry only when something can claim it (retryFailedBriefing reads her Mac's last poll itself).
    const retry = await retryFailedBriefing(env, dayIdInZone(now), now);
    await logEvent(env.DB, {
      level: retry.queued ? "info" : "warn", scope: "backends", event: "reaped_briefing_retry",
      entityId: "duty_exec_intel", detail: retry,
    }).catch(() => {});
  }
  return { examined: rows.results?.length ?? 0, reaped };
}
