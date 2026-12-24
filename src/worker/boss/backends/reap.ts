import { ensureTodaysBriefing, recoverTodaysBriefing } from "../duties/briefingFreeLane";
import type { Env } from "../env";
import { audit } from "../lib/audit";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { macLastSeen } from "../queue/freeRung";
import {
  MORNING_CLAIM_ALLOWED_MS, UNCLAIMED_ALLOWED_MS, REAP_FLOOR_MS, silenceAllowedMs, claimChances, morningWork, unclaimedReason, unclaimedSentence, waitedFrom,
} from "./claimDeadline";

export { MORNING_CLAIM_ALLOWED_MS, UNCLAIMED_ALLOWED_MS, REAP_FLOOR_MS, silenceAllowedMs } from "./claimDeadline";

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
 * the same way the report route fails it; both are audited. (A run NOBODY claimed is different: its
 * task goes back in the queue once, below, because the duty clock already moved at fire time.)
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
 * whose seat's `exhausted_until` is still ahead is not reaped; once the reset passes, the 24-hour rule
 * applies again, COUNTED FROM THE RESET (4 Dec 2026, alarm task:tsk_m8y1jj4kpg6265y7): the run carries
 * `claimable_from`, and the one judgement Kendra and Today read too is `parkedWait`
 * (shared/boss/backends/parkedWait.mjs). Counted from the parking, "Backlink prospecting" would have
 * been failed half an hour after its 23-hour hold ended.
 */

/*
 * ─── AND A RUN NOBODY CLAIMED GOES BACK IN THE QUEUE, ONCE, 5 DECEMBER 2026 ──
 *
 * Repair of tsk_m8y1jj4kpg6265y7 ("Backlink prospecting"). The clock above decides WHEN a never-claimed
 * run is judged; nothing decided what happened next, and the answer was "nothing": the task was failed
 * dead, the duty clock had already moved at fire time (duties/materialise.ts writes `next_due_at` before
 * the task exists), so a weekly duty lost its week, and the one path written to put it back
 * (scripts/ops/task-notices.mjs, on a `stopped` notice) could never fire because the reaper writes none.
 *
 * So the reaper does it, where the fact lives: the RUN stays failed with its sentence (it did not
 * happen), and the TASK is put back exactly as POST /tasks/:id/requeue does (queued, error and
 * finished_at cleared, a `requeued` task_event, a message on TASKS). Bounded by the existing
 * `tasks.attempts` (the consumer adds one per start): a task started `UNCLAIMED_REQUEUE_STARTS` times
 * is failed with the reason as before, so a Mac that never comes back cannot loop it. The morning's
 * briefing keeps its free Google lane and is never re-queued for a seat.
 */
export const UNCLAIMED_REQUEUE_STARTS = 2;

/** Does a never-claimed run's task get one more go? Pure. */
export function requeuesUnclaimed(run: { task_id: string | null; input?: string | null; task_status?: string | null; task_attempts?: number | null }): boolean {
  if (!run.task_id || morningWork(run.input)) return false;
  if (run.task_status !== "queued" && run.task_status !== "running") return false;
  return Number(run.task_attempts ?? 0) < UNCLAIMED_REQUEUE_STARTS;
}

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
  /** The parked seat's hold end and kind (execution_backends.exhausted_until/exhausted_by), when it has one. */
  seat_exhausted_until?: number | null;
  seat_exhausted_by?: string | null;
  seat_exhausted_reason?: string | null;
  /** When the run first became claimable, recorded by whoever made it wait (migration 0396). */
  claimable_from?: number | null;
  /** The task's own status and starts (tasks.attempts), read for the one requeue. */
  task_status?: string | null;
  task_attempts?: number | null;
}

/**
 * Pure judgement over a row, so the rule is testable without a clock or a database.
 *
 * A NEVER-CLAIMED RUN IS NOT SILENT, IT IS UNCLAIMED — two different faults with two different
 * places to look, so this refuses to answer for the other one rather than treating a null claim as
 * the epoch and reaping a run parked five minutes ago.
 */
export function isSilent(run: Pick<SilentRun, "claimed_at" | "requested">, now: number): boolean {
  if (run.claimed_at === null || run.claimed_at === undefined) return false;
  return now - run.claimed_at > silenceAllowedMs(run.requested);
}

/**
 * Pure judgement for a run NOBODY claimed, so this rule too is testable without a clock or a
 * database. `macSeenAt` is when her Mac last polled (null: never seen); see claimDeadline.ts.
 */
export function isUnclaimed(
  run: Pick<SilentRun, "claimed_at" | "started_at" | "seat_exhausted_until" | "seat_exhausted_by" | "claimable_from"> & { input?: string | null },
  now: number,
  macSeenAt: number | null = null,
): boolean {
  return unclaimedReason(run, macSeenAt, now) !== null;
}

/*
 * THE MORNING'S FLOOR RIDES THE REAPER (11 Dec 2026, Camille's briefing late for the morning email). The reaper already
 * runs on the five-minute tick, behind the operations stop, in its own waitUntil; the guarantee that today's briefing
 * lands (ensureTodaysBriefing: the shared morning decision, plan seats only since 24 Dec 2026, a duty that never fired
 * included) runs right after it on that same tick. A reaper that throws never stops the guarantee, and the guarantee
 * never hides the reaper's own failure. The tick wiring itself (src/worker/index.ts) is the owner's guard file.
 */
export async function reapSilentRuns(env: Env, now = Date.now()): Promise<{ examined: number; reaped: string[] }> {
  let reaped: { examined: number; reaped: string[] } | undefined;
  let reapError: unknown = null;
  try {
    reaped = await reapRuns(env, now);
  } catch (err) {
    reapError = err;
  }
  await ensureTodaysBriefing(env, now).catch((err) => console.error("boss briefing recovery failed", err));
  if (!reaped) throw reapError;
  return reaped;
}

/** The reaper alone: fails or re-queues runs that went silent or were never claimed. The tick calls reapSilentRuns. */
export async function reapRuns(env: Env, now = Date.now()): Promise<{ examined: number; reaped: string[] }> {
  const rows = await env.DB
    .prepare(
      `SELECT r.id, r.task_id, r.backend_id, r.claimed_by, r.claimed_at, r.started_at, r.claimable_from, r.requested, t.lane, t.input, t.status AS task_status, t.attempts AS task_attempts,
              b.exhausted_until AS seat_exhausted_until, b.exhausted_by AS seat_exhausted_by, b.exhausted_reason AS seat_exhausted_reason
         FROM backend_runs r
    LEFT JOIN tasks t ON t.id = r.task_id
    LEFT JOIN execution_backends b ON b.id = r.backend_id
        WHERE r.status = 'running' AND r.finished_at IS NULL
          AND ( (r.claimed_at IS NOT NULL AND r.claimed_at < ?)
             OR (r.claimed_at IS NULL AND r.started_at < ?
                 AND (MAX(r.started_at, COALESCE(r.claimable_from, 0)) < ? OR t.input LIKE '%"delivers":"executive_reports"%')) )`,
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
    const since = neverClaimed ? waitedFrom(run, now) : run.claimed_at!;
    const hours = Math.round((now - since) / 3_600_000);
    /*
     * TWO FAULTS, TWO SENTENCES. The old one sent her to look at a machine that ran; a run nobody
     * claimed means the claimer never got to it, which is a different place to look. A never-claimed
     * sentence says how long it waited, how many polls went by and when her Mac was last seen.
     */
    const requeue = neverClaimed && requeuesUnclaimed(run);
    const holdKind = run.seat_exhausted_by === "device" ? "device" as const : run.seat_exhausted_by === "report" ? "report" as const : null;
    const error = neverClaimed
      ? unclaimedSentence(reason!, since, macSeenAt, now, since > run.started_at, requeue, {
          seat: run.backend_id, kind: holdKind, reason: run.seat_exhausted_reason ?? null,
        })
      : `${run.claimed_by ?? "a device"} claimed this run ${hours} hour${hours === 1 ? "" : "s"} ago and never reported. ` +
        "The runner most likely stopped with the machine; the work did not happen.";
    const statements = [
      env.DB.prepare(`UPDATE backend_runs SET status = 'failed', finished_at = ?, error = ? WHERE id = ? AND status = 'running' AND finished_at IS NULL AND claimed_at IS ?`)
        .bind(now, error, run.id, run.claimed_at),
    ];
    if (run.task_id && requeue) {
      statements.push(
        env.DB.prepare(`UPDATE tasks SET status = 'queued', error = NULL, finished_at = NULL WHERE id = ? AND status IN ('queued','running') AND changes() > 0`)
          .bind(run.task_id),
        env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, ?, ?, 'requeued', ? WHERE changes() > 0`)
          .bind(newId("tev"), run.task_id, now, JSON.stringify({ by: "reaper", run_id: run.id, reason, why: error })),
      );
    } else if (run.task_id) {
      statements.push(
        env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = COALESCE(finished_at, ?), error = ? WHERE id = ? AND status IN ('queued','running') AND changes() > 0`)
          .bind(now, error, run.task_id),
      );
    }
    const briefing = morningWork(run.input) && run.task_id;
    if (briefing) {
      statements.push(env.DB.prepare(
        `INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, ?, ?, 'briefing_seat_reaped', ? WHERE changes() > 0`,
      ).bind(newId("tev"), run.task_id, now, JSON.stringify({ why: error, run_id: run.id })));
    }
    const [updated, taskUpdated] = await env.DB.batch(statements);
    if (!updated?.meta.changes) continue;
    if (run.task_id && requeue && taskUpdated?.meta.changes) {
      // A queue that refuses the message leaves no task reading `queued` with nothing behind it: it is failed as before.
      await env.TASKS.send({ taskId: run.task_id, lane: run.lane ?? "ops" }).catch(async (err) => {
        const why = `${error.replace(/ It is queued again for one more go\.$/, " The work did not happen.")} The queue refused the retry (${err instanceof Error ? err.message : String(err)}).`;
        await env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = ?, error = ? WHERE id = ? AND status = 'queued'`).bind(now, why, run.task_id).run();
      });
    }
    reaped.push(run.id);
    if (briefing) briefingReaped = true;
    await audit(env.DB, {
      actor: "system", lane: run.lane ?? "ops", entityType: "backend_run", entityId: run.id,
      action: neverClaimed ? "backend_run_never_claimed" : "backend_run_reaped",
      detail: {
        backend_id: run.backend_id, task_id: run.task_id, claimed_by: run.claimed_by, silent_hours: hours,
        ...(neverClaimed ? { reason, waited_minutes: Math.round((now - since) / 60_000), claim_chances: claimChances(since, now), mac_last_seen_at: macSeenAt, parked_at: run.started_at, claimable_from: run.claimable_from ?? null, seat_exhausted_by: holdKind, task_requeued: requeue } : {}),
      },
    }).catch(() => {});
    await logEvent(env.DB, {
      level: "error", scope: "backends", event: neverClaimed ? "run_never_claimed" : "run_silent", lane: run.lane ?? "ops", entityId: run.task_id ?? run.id,
      detail: {
        run_id: run.id, backend_id: run.backend_id, claimed_by: run.claimed_by, silent_hours: hours, never_claimed: neverClaimed,
        ...(neverClaimed ? { reason, waited_minutes: Math.round((now - since) / 60_000), claim_chances: claimChances(since, now), mac_last_seen_at: macSeenAt, parked_at: run.started_at, claimable_from: run.claimable_from ?? null, seat_exhausted_by: holdKind, task_requeued: requeue } : {}),
      },
    }).catch(() => {});
  }
  if (briefingReaped) await recoverTodaysBriefing(env, now);
  return { examined: rows.results?.length ?? 0, reaped };
}
