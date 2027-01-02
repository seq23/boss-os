import type { Env } from "../env";
import { newId } from "../lib/id";
import { recordDutyRun } from "../agents/runRecord";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { isDue, nextDueAt, type DutySchedule } from "./cadence";
import { effectiveNextDue } from "./clock";
import { admitTask } from "../tasks/admit";
import { BRIEFING_PROMPT_VERSION, composeBriefingPrompt, ctDayLabel } from "./briefingSpec";
import { briefingAttemptsToday, readTodaysDraft } from "./briefingDraft";
import { composeWeeklyPrompt, mondayOnOrBefore, WEEKLY_PROMPT_VERSION, FIRST_ISSUE_NO } from "./weeklyBriefing";
import { dayIdInZone } from "@shared/boss/timezone";
import { BRIEFING_CLASSIFICATION, BRIEFING_LADDER_IDS, WEEKLY_LADDER_IDS, BRIEFING_CLOUD_FALLBACK, modelBySeat } from "./briefingLadder";
import { runWorkerReader } from "../health/readers";
import { alreadyListed, deliveryRules } from "./floors";
import { composeQualityRead } from "./drift";
import { isIntakeKind } from "../../../shared/boss/governance";
import { BRIEFING_DUTY, claimBriefingAdmission, releaseBriefingAdmission } from "./briefingMorning";
import { BRIEFING_WRITE_UNTIL_MINUTE, morningMinute } from "@shared/boss/briefing/morning.mjs";

/**
 * Turning due duties into queued work.
 *
 * DUTIES NEVER EXECUTE INLINE, which is Phase 10's own instruction and the right shape regardless:
 * this function writes a task and advances a clock. The task is picked up by whatever runs tasks —
 * for Camille's report that is Claude Code on the owner's Mac, reached through the `agent_executed`
 * backend, because a Cloudflare Worker cannot read the news and a model asked to recall it would
 * invent it.
 *
 * SO A CRON TICK CANNOT BE SLOW OR EXPENSIVE. It compares two numbers per duty and, at most, writes
 * one row. Whatever the work costs is charged where the work happens, under the spend lever, not
 * inside a maintenance run that has no envelope of its own.
 */

/** The number of the issue for `forDay`: its own row's when a retry, else one past the newest stored (004 is the first Boss OS wrote). A failed read is null, and the prompt then prints no number (the stored number always comes from the SQL at delivery), never a guessed 004. */
export async function weeklyIssueNo(env: Env, forDay: string): Promise<number | null> {
  try {
    const own = await env.DB.prepare(`SELECT issue_no FROM weekly_briefings WHERE for_day = ?`).bind(forDay).first<{ issue_no: number }>();
    if (own) return Number(own.issue_no);
    const top = await env.DB.prepare(`SELECT MAX(issue_no) AS n FROM weekly_briefings`).first<{ n: number | null }>();
    return Math.max(Number(top?.n ?? FIRST_ISSUE_NO - 1), FIRST_ISSUE_NO - 1) + 1;
  } catch { return null; }
}

export interface DutyRow {
  id: string;
  name: string;
  employee_id: string;
  lane: string;
  local_hour: number;
  local_minute: number;
  timezone: string;
  cadence: "daily" | "weekly" | "monthly";
  weekday: number | null;
  /** JSON array of weekdays a DAILY duty runs on. Null means every day. */
  weekdays: string | null;
  next_due_at: number;
  task_kind: string;
  task_title: string;
  task_input: string | null;
  suspended: number;
  /** 'agent' | 'local_job' | 'worker'. Absent on rows written before 0201, which means agent. */
  executor?: string | null;
  /** Her edited instructions from the employee page (migration 0295). NULL = the repository's prompt. */
  owner_prompt?: string | null;
}

export interface MaterialiseResult {
  considered: number;
  /** `task_id` is null for a `worker` duty: it ran here and wrote its rows; no task exists for it. */
  fired: { duty: string; task_id: string | null; next_due_at: number }[];
  skipped: { duty: string; reason: string }[];
}

/**
 * Materialise the duties whose clock says so — or ONE duty, now, because she asked.
 *
 * ─── Why "now" had to exist ────────────────────────────────────────────────
 *
 * There was no way to fire a standing duty except waiting for its clock. That is fine until
 * something about a duty CHANGES: migration 0237 rewrote the Executive Intelligence Report's prompt
 * to follow §5's eleven sections, and the only way to find out whether the run actually produced
 * them was to wait for 06:30 the next morning and look.
 *
 * "It will work tomorrow" is a promise, and this repository has a standing rule against handing her
 * one of those in place of evidence. A duty you cannot fire is a duty you cannot prove.
 *
 * `only` DOES NOT SKIP THE GATES. It bypasses the CLOCK and nothing else — a suspended duty stays
 * suspended, a `local_job` still refuses, intake may still decline it, and the budget and backend
 * guards all run exactly as they do at 06:30. The difference between this and the scheduled path is
 * one boolean about time.
 */
export async function materialiseDueDuties(
  env: Env,
  now = Date.now(),
  only?: string,
  dispatch?: "briefing_free_lane",
): Promise<MaterialiseResult> {
  const rows = only
    ? await env.DB.prepare(`SELECT * FROM standing_duties WHERE id = ?`).bind(only).all<DutyRow>()
    : await env.DB.prepare(`SELECT * FROM standing_duties ORDER BY next_due_at`).all<DutyRow>();

  const duties = rows.results ?? [];
  const fired: MaterialiseResult["fired"] = [];
  const skipped: MaterialiseResult["skipped"] = [];

  for (const duty of duties) {
    /*
     * A LOCALLY-EXECUTED DUTY IS NEVER MATERIALISED HERE, AND ITS CLOCK IS NOT TOUCHED.
     *
     * Some work has an employee's name on it and cannot be done by an agent, because the Claude
     * Code runner strips every credential from its environment on purpose: reading her mailbox,
     * Search Console, her `gh` login. That work runs from launchd on her Mac and REPORTS BACK,
     * which is what advances `last_run_at` and `next_due_at`.
     *
     * Admitting a task for one of these would be worse than doing nothing. It would queue work the
     * agent cannot perform, the agent would claim it, fail or invent an answer, and the duty would
     * report a run it never had — the exact "runs but inert" shape, dressed as success.
     *
     * The clock is deliberately left alone rather than advanced past the missed slot: a local job
     * that has not reported leaves `next_due_at` in the past, which is precisely the signal Today
     * uses to say so out loud.
     */
    if (duty.executor === "local_job") {
      skipped.push({ duty: duty.id, reason: "local_job" });
      continue;
    }

    /*
     * A SUSPENDED DUTY IS STILL SUSPENDED WHEN SHE ASKS FOR IT BY HAND. Suspension is a decision;
     * "run it now" is about the clock, not about the decision.
     */
    if (only && duty.suspended === 1) {
      skipped.push({ duty: duty.id, reason: "suspended" });
      continue;
    }
    // Read through the one clock door (clock.ts): a clock left ahead of the owed slot is moved back first.
    if (!only) duty.next_due_at = (await effectiveNextDue(env, duty, now)) ?? duty.next_due_at;
    if (!only && !isDue(duty.next_due_at, duty.suspended === 1, now)) {
      skipped.push({ duty: duty.id, reason: duty.suspended === 1 ? "suspended" : "not_due" });
      continue;
    }

    let weekdays: number[] | null = null;
    // A malformed list must not silently become "every day" — that is how a duty triples its cost
    // without anyone editing a schedule. It stays null and the duty runs as it always did.
    try { weekdays = duty.weekdays ? (JSON.parse(duty.weekdays) as number[]) : null; } catch { weekdays = null; }

    const schedule: DutySchedule = {
      local_hour: duty.local_hour,
      local_minute: duty.local_minute,
      timezone: duty.timezone,
      cadence: duty.cadence,
      weekday: duty.weekday,
      weekdays,
    };

    /*
     * ADVANCE THE CLOCK FIRST, AND FROM `now` RATHER THAN FROM THE MISSED TIME.
     *
     * Two failures this avoids, both of which produce a loop rather than an error. Computing from
     * `next_due_at` after a long outage returns a time that is still in the past, so the duty stays
     * due and materialises again on the very next tick — for ever. And writing the task before the
     * clock means a crash between the two leaves the duty due with the task already made, which is
     * the same loop wearing a different hat.
     *
     * A duty that slept through several occurrences therefore fires ONCE and moves on. Four copies
     * of Monday's report on Thursday is not what a missed morning needs, and the owner's own Core
     * Law 3 says it plainly: "Yesterday is closed. The system moves forward only."
     */
    let advanced: number;
    try {
      advanced = nextDueAt(schedule, now);
    } catch (err) {
      // An unschedulable duty is recorded and left alone rather than retried into the ground. It
      // keeps its old next_due_at, so nothing silently changes about when it believes it is due.
      skipped.push({ duty: duty.id, reason: `unschedulable: ${err instanceof Error ? err.message : String(err)}` });
      await logEvent(env.DB, {
        level: "error", scope: "cron", event: "duty_unschedulable", entityId: duty.id,
        detail: { timezone: duty.timezone, cadence: duty.cadence },
      }).catch(() => {});
      continue;
    }

    // A delayed regular clock and the recovery reaper may wake together. The same D1 admission
    // lease makes exactly one of them the first writer. Once today's task/report exists, the
    // regular clock does not submit another; only the bounded recovery or explicit Run Now may.
    if (!only && duty.id === BRIEFING_DUTY) {
      const token = await claimBriefingAdmission(env, now);
      if (!token) { skipped.push({ duty: duty.id, reason: "briefing admission in progress" }); continue; }
      try {
        const report = await env.DB.prepare(`SELECT status FROM executive_reports WHERE day_id = ?`).bind(dayIdInZone(now)).first<{ status: string }>();
        if (report || await briefingAttemptsToday(env, now) > 0 || morningMinute(now) >= BRIEFING_WRITE_UNTIL_MINUTE) {
          // Keep the clock current; this was a duplicate or a late automatic dispatch, not work.
          await env.DB.prepare(`UPDATE standing_duties SET next_due_at = ? WHERE id = ? AND next_due_at = ?`).bind(advanced, duty.id, duty.next_due_at).run();
          skipped.push({ duty: duty.id, reason: "daily briefing already admitted, filed or past its writing window" });
        } else {
          const admitted = await materialiseDueDuties(env, now, duty.id);
          fired.push(...admitted.fired);
          skipped.push(...admitted.skipped);
        }
      } finally {
        await releaseBriefingAdmission(env, token);
      }
      continue;
    }

    /*
     * THE CLOCK ADVANCES BEFORE THE TASK IS MADE, and that ordering is the one this function
     * already argued for above: a crash between the two must not leave a duty still due with its
     * task already written, because that is a loop rather than an error. A duty that fails to be
     * admitted therefore MISSES one occurrence rather than retrying for ever — and it says so, at
     * error level, every single time, so a duty that can never be admitted is loud rather than
     * quietly absent.
     */
    await env.DB
      .prepare(`UPDATE standing_duties SET next_due_at = ?, last_run_at = ? WHERE id = ?`)
      .bind(advanced, now, duty.id).run();

    /*
     * ─── A `worker` DUTY RUNS HERE, ON THE TICK IT COMES DUE (0263) ──────────
     *
     * The two grid health readers the Worker can perform itself — a GET to each canonical domain,
     * and a Search Console read with the key the Worker already holds — need no seat to claim
     * them and no Mac slot. Admitting a task would hand a ten-second read to a runner that claims
     * hours later; running it here lands the reading on the same tick. The outcome is written
     * straight onto the duty row, so the roster's dot means what it means for every other duty:
     * ok with a timestamp, or failed with the sentence.
     *
     * RULE 0 IS INSIDE THE READER: zero rows written throws, and the throw is recorded as a
     * failure by name rather than as a duty that "ran".
     */
    if (duty.executor === "worker") {
      let input: Record<string, unknown> = {};
      try { input = duty.task_input ? (JSON.parse(duty.task_input) as Record<string, unknown>) : {}; } catch { input = {}; }
      const readerName = typeof input.worker_reader === "string" ? input.worker_reader : "";
      // A Worker JOB (not a grid reader): Simone's invitations (0359). Same ok/failed record, same audit
      // row Kendra reads (`written` = the run's OUTPUT count).
      const job = typeof input.worker_job === "string" ? input.worker_job : "";
      try {
        const result = job === "invitations"
          ? await (await import("../invitations/run")).runInvitations(env, now)
          : job === "growth"
          ? await (await import("../growth/noelle")).noelleWatch(env, now)
          : job ? (() => { throw new Error(`No Worker job is called "${job}".`); })()
          : await runWorkerReader(env, readerName, now);
        await env.DB
          .prepare(`UPDATE standing_duties SET last_outcome = 'ok', last_outcome_at = ?, last_failure_reason = NULL WHERE id = ?`)
          .bind(Date.now(), duty.id).run();
        await audit(env.DB, {
          actor: "system", lane: duty.lane, entityType: "standing_duty", entityId: duty.id,
          action: "ran_in_worker", detail: { ...result, next_due_at: advanced },
        });
        fired.push({ duty: duty.id, task_id: null, next_due_at: advanced });
        // The invitations job owes the mail and invitations it found: its duty run says how many it read.
        if (job === "invitations") {
          const r = result as Awaited<ReturnType<typeof import("../invitations/run").runInvitations>>;
          await recordDutyRun(env.DB, { duty: duty.id, job: "invitations", metric: "mail_and_invites", owed: r.owed, done: r.done, why: r.why, manual: Boolean(only) }, now);
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        if (job === "invitations") await recordDutyRun(env.DB, { duty: duty.id, job: "invitations", metric: "mail_and_invites", owed: null, done: 0, failed: reason, manual: Boolean(only) }, now);
        await env.DB
          .prepare(`UPDATE standing_duties SET last_outcome = 'failed', last_outcome_at = ?, last_failure_reason = ? WHERE id = ?`)
          .bind(Date.now(), reason, duty.id).run();
        skipped.push({ duty: duty.id, reason: `worker_reader_failed: ${reason}` });
        await logEvent(env.DB, {
          level: "error", scope: "duties", event: "worker_reader_failed", entityId: duty.id,
          detail: { reader: readerName, error: reason },
        }).catch(() => {});
      }
      continue;
    }

    /*
     * ADMITTED THROUGH THE REAL INTAKE, WHICH IT NEVER USED TO BE.
     *
     * What was here was a bare INSERT of seven columns — no classification, no execution
     * assignment, no permission envelope, no `intake_kind`, and CRUCIALLY no `TASKS.send()`. The
     * duty fired on time, `last_run_at` advanced, a row appeared with status 'queued', and the work
     * never ran. `boss_task_queue` was empty while two tasks sat queued since the 6th, and the
     * Executive Intelligence Report the owner opens Boss OS to read had never been produced once.
     *
     * Every observable signal said this was working. That is what makes "runs but inert" the defect
     * class worth naming: it does not fail, it succeeds at the wrong thing.
     *
     * A `TASKS.send()` bolted on here would have fixed the symptom and left two intake paths to be
     * kept in step by whoever noticed next. `admitTask` is the one path both callers use, so a task
     * a duty creates is now indistinguishable from one created by hand.
     */
    const freeBriefing = dispatch === "briefing_free_lane" && only === "duty_exec_intel";
    let admitted;
    try {
      let input: Record<string, unknown> = duty.task_input ? (JSON.parse(duty.task_input) as Record<string, unknown>) : {};
      /*
       * ── THE BRIEFING'S PROMPT IS COMPOSED HERE, FROM THE MODULE, ON EVERY FIRING ──
       *
       * `duty_exec_intel` no longer carries `$.prompt` in its row (0257). It carries
       * `spec_module: "executive_briefing"`, and the text the run is handed is
       * `composeBriefingPrompt()` from `briefingSpec.ts` — the file's production prompt, versioned,
       * diffable, and read by the same grader that scores what comes back. Eight prior rewrites each
       * landed as a `json_set` in a migration nobody could diff; this is the end of that.
       *
       * The version is stamped on the task so the report row records which specification produced
       * it. `hasMarketData` is true here because the Mac writes MARKETS.json before every claim; the
       * prompt still tells the run what to do if the file is absent.
       */
      if (input.spec_module === "executive_briefing") {
        const requested = typeof input.requested === "object" && input.requested ? { ...(input.requested as Record<string, unknown>) } : {};
        input = {
          ...input,
          prompt: composeBriefingPrompt({ dayLabel: ctDayLabel(now), hasMarketData: true, priorDraft: await readTodaysDraft(env, now) }),
          prompt_version: BRIEFING_PROMPT_VERSION,
          /*
           * THE LADDER IS STAMPED FROM THE MODULE TOO. Her $0 seats in chains.json's order,
           * each with its own model, and nothing below them. See
           * `briefingLadder.ts` for why this was not true before 19 September.
           */
          backend_id: BRIEFING_LADDER_IDS[0],
          backend_ladder: BRIEFING_LADDER_IDS,
          cloud_fallback: BRIEFING_CLOUD_FALLBACK,
          requested: { ...requested, briefing_steps: true, model_by_backend: modelBySeat(await briefingAttemptsToday(env, now)) },
        };
      }
      /*
       * THE WEEKLY IS COMPOSED THE SAME WAY (21 Dec 2026): same ladder, same three steps, its own words from weeklyBriefing.ts.
       * `briefing_steps: "weekly"` makes the claim build the weekly's reader file, last issue and twelve questions. The issue
       * number is the next one after the newest stored (the first Boss OS wrote is 004); a retry of the same Monday reuses it.
       */
      if (input.spec_module === "executive_briefing_weekly") {
        const requested = typeof input.requested === "object" && input.requested ? { ...(input.requested as Record<string, unknown>) } : {};
        const forDay = mondayOnOrBefore(dayIdInZone(now));
        input = {
          ...input,
          prompt: composeWeeklyPrompt({ forDay, issueNo: await weeklyIssueNo(env, forDay) }),
          prompt_version: WEEKLY_PROMPT_VERSION,
          backend_id: WEEKLY_LADDER_IDS[0],
          backend_ladder: WEEKLY_LADDER_IDS,
          cloud_fallback: BRIEFING_CLOUD_FALLBACK,
          requested: { ...requested, briefing_steps: "weekly", model_by_backend: modelBySeat(await briefingAttemptsToday(env, now, "weekly_briefings"), "weekly") },
        };
      }
      /*
       * HER INSTRUCTIONS WIN (Builder U, 23 Oct 2026). An edit saved on the employee page replaces the
       * repository's prompt for this run; with none, the repo prompt above stands. The version is
       * stamped so a run can be traced to the words it was given.
       */
      if (typeof duty.owner_prompt === "string" && duty.owner_prompt.trim()) {
        input = { ...input, prompt: duty.owner_prompt, prompt_source: "owner_edit" };
      }
      /*
       * THE MONTHLY QUALITY READ IS COMPOSED FROM HER RECORDS (drift.ts): the newest real output of
       * each deliverable beside its best one. Nothing on record to read is a named stop, never a task
       * that asks a seat to judge nothing (Rule 0). Her own edit of the prompt does not apply: the
       * outputs are the instruction.
       */
      if (input.spec_module === "quality_read") {
        const ask = await composeQualityRead(env);
        if (!ask) throw new Error("NAMED STOP [NOTHING_TO_READ] no deliverable has an output on record, so there is nothing for the monthly read to judge; it runs again next month");
        input = { ...input, prompt: ask.prompt, expect: ask.expect };
      }
      // The run is told how its delivery is checked (floors.ts), whichever prompt it carries.
      const rules = [deliveryRules(input.delivers), await alreadyListed(env, input.delivers)].filter(Boolean).join("\n\n");
      if (rules && typeof input.prompt === "string" && input.prompt.trim()) input = { ...input, prompt: `${input.prompt}\n\n${rules}` };
      const briefing = input.spec_module === "executive_briefing" || input.spec_module === "executive_briefing_weekly";
      // WHO STARTED IT rides on the task (noticeGate.mjs startedBySystem): a duty's own run is never
      // work she asked for, so its waits and stops are the team's, not her email (13 Nov 2026).
      input = { ...input, duty_id: duty.id, ...(freeBriefing ? { briefing_free_lane: true } : {}) };
      admitted = await admitTask(env, {
        title: duty.task_title,
        lane: duty.lane,
        employee_id: duty.employee_id,
        // The kind the duty was defined with, rather than one inferred from its title every morning.
        // A kind intake does not know ("review", the monthly quality read) is still a standing duty:
        // left undeclared, intake word-matched the outputs the read quotes ("shares", "stock") as
        // trading work, USER_ONLY, and asked the owner (14 Nov 2026). Lane, money and sends still apply.
        intake_kind: isIntakeKind(duty.task_kind) ? duty.task_kind : "recurring_duty",
        input,
        // The briefing declares its axes; a word-match on its own prompt made the cloud rungs
        // unreachable. See BRIEFING_CLASSIFICATION.
        ...(briefing ? BRIEFING_CLASSIFICATION : {}),
      }, freeBriefing ? { id: newId("tsk"), workerOwnsDispatch: true } : undefined);
    } catch (err) {
      skipped.push({ duty: duty.id, reason: `not_admitted: ${err instanceof Error ? err.message : String(err)}` });
      await logEvent(env.DB, {
        level: "error", scope: "cron", event: "duty_not_admitted", entityId: duty.id,
        detail: { lane: duty.lane, task_kind: duty.task_kind, error: err instanceof Error ? err.message : String(err) },
      }).catch(() => {});
      continue;
    }

    /*
     * INTAKE IS ALLOWED TO REFUSE, and a refusal is a real outcome rather than a failure — the
     * system is explicitly permitted to decide that a piece of standing work is not worth doing.
     * It is recorded as a skip with its reason rather than reported as a firing.
     */
    if (!admitted.created || !admitted.task_id) {
      skipped.push({ duty: duty.id, reason: `refused_by_intake: ${admitted.reason ?? "no reason given"}` });
      continue;
    }

    const taskId = admitted.task_id;
    await env.DB
      .prepare(`UPDATE standing_duties SET last_task_id = ? WHERE id = ?`)
      .bind(taskId, duty.id).run();

    await audit(env.DB, {
      actor: "system", lane: duty.lane, entityType: "standing_duty", entityId: duty.id,
      action: "materialised",
      detail: { task_id: taskId, next_due_at: advanced, queued: admitted.queued, kind: admitted.classification.intakeKind },
    });

    if (freeBriefing && !admitted.queued) {
      skipped.push({ duty: duty.id, reason: "intake requires approval" });
      continue;
    }
    fired.push({ duty: duty.id, task_id: taskId, next_due_at: advanced });
  }

  return { considered: duties.length, fired, skipped };
}
