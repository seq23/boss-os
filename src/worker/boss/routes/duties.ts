/**
 * A launchd job on her Mac, reaching the duty row in D1 that says it is work.
 *
 * ─── The defect, in her words ──────────────────────────────────────────────
 *
 *   "I DONT CARE IF ITS LAUNCHD OR D1 — THOSE SHOULD BE LINKED ANYWAY."
 *
 * Monique's duties ran correctly from launchd — `capital.log` shows the buyer work firing and
 * emailing her — while `standing_duties.last_run_at` read NULL, because the D1 cron is not what
 * executes them. A session read the null and reported that the duties had never run. She caught it.
 *
 * CONFIRMED on production, 11 September 2026: ten duties carry `executor = 'local_job'` and only
 * THREE have ever recorded a run. Those three are exactly the three whose launchd job happens to
 * post to an endpoint that hardcodes their duty id — `routes/kdp.ts` does it twice, `routes/lp.ts`
 * once. The other seven have been running for days and read as never having run.
 *
 * ─── Why this is not a second list ─────────────────────────────────────────
 *
 * The obvious fix is a table of "launchd label → duty id", and it would drift the first time
 * anything was renamed, which is this repository's most-produced defect: two components each
 * keeping their own list with no link.
 *
 * THE DUTY ROW ALREADY NAMES ITS SCRIPT. `task_input.$.local_job` has carried it since 0201, and
 * `validate:duty-delivery` has been checking since then that the named script exists and that the
 * installer names it. So the wrapper reports the script it is running — which it must know anyway,
 * because it is running it — and the resolution happens HERE, against the list that already exists.
 * Nothing new is written down and there is nothing new to keep in step.
 *
 * A script that resolves to no duty, or to more than one, is REFUSED rather than guessed at, and
 * `validate:launchd-duty-link` proves both directions offline so the refusal never has to happen.
 *
 * ─── Three rules about what may be written ─────────────────────────────────
 *
 * 1. `last_run_at` MOVES ONLY ON SUCCESS. The tempting shortcut is to stamp it when the scheduler
 *    fires; that makes every screen green and the number meaningless, and it would have hidden the
 *    exact confusion this endpoint exists to end. A duty that did not run still looks like a duty
 *    that did not run.
 *
 * 2. A FAILURE IS RECORDED, NOT SWALLOWED. Before this, a failed run left the previous success
 *    standing and unqualified. `last_outcome` and `last_failure_reason` are written on both paths,
 *    so a failing duty reads as "last succeeded on the 9th, failing since" — a third sentence,
 *    distinct from both "it ran" and "it never ran".
 *
 * 3. `next_due_at` ADVANCES ONLY ON SUCCESS TOO. A failed run leaves the duty due, because it is.
 */

import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { newId } from "../lib/id";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { ok, badRequest, notFound, conflict } from "../lib/http";
import { getSetting, setSetting } from "../lib/settings";
import { materialiseDueDuties } from "../duties/materialise";
import { recordSlot, startByHand } from "../cron/dispatch";
import { recordMacRun } from "../agents/macRun";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { STATE_DIR_RE, runnerStateDirs } from "../../../shared/boss/schedule/runner.mjs";
import { isDue, nextDueAt, EARLY_RUN_GRACE_MS } from "../duties/cadence";
import { effectiveNextDue } from "../duties/clock";
import { claimErrand, settleErrand, isClaimRunner } from "../duties/claim";
export { EARLY_RUN_GRACE_MS };
import {
  dutyBrief, editDuty, employeeDuties, loadDuty, pauseDuty, removeDuty, teamCards, allDuties, undoDuty, type EditInput,
} from "../duties/ownerEdits";
import { routeFixedDutyChange } from "../duties/editByMail";
import { cleanTrace } from "@shared/boss/agents/measured.mjs";

export const duties = new Hono<{ Bindings: Env; Variables: Vars }>();

const OUTCOMES = new Set(["ok", "failed"]);
const MAX_REASON = 600;

const text = (v: unknown, max = MAX_REASON): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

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

/**
 * "This launchd job just finished, and here is how it went."
 *
 * The wrapper posts the SCRIPT NAME, never a duty id. That is the whole of the no-second-list
 * design: the caller knows what it ran, the duty row knows what it wants run, and the join is made
 * here against a column that has existed since 0201.
 */
/** The cloud runner's report on one clock slot: its first step ("start") and its last ("end"). */
duties.post("/slot", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const marked = await recordSlot(c.env, { key: b?.key, phase: b?.phase, outcome: b?.outcome, why: b?.why, work: b?.work });
  if (typeof marked === "string") throw badRequest(`Slot report refused: ${marked}`, "A slot report names a slot the clock dispatched, a phase and, at the end, the job's outcome.");
  if (!marked) throw notFound("No accepted clock slot has that key");
  return ok(c, { marked: true });
});

/**
 * One launchd run of a Mac job: `scripts/ops/mac-run-record.mjs` posts the launchd label, how it ended and what its
 * log said it owed and did. The label is joined to its Schedule row here, so a job no row lists is refused.
 */
duties.post("/mac-run", async (c) => {
  const r = await recordMacRun(c.env.DB, await c.req.json().catch(() => null));
  if (typeof r === "string") throw badRequest(`Mac run report refused: ${r}`, "A report names a launchd label in the Schedule and the run's exit code.");
  return ok(c, r);
});

/**
 * Start a container job by hand (15 Dec 2026): `{ job }` names a Schedule row that runs in the private cloud runner. The
 * runner still looks the command and secrets up itself; this only asks the clock's own start path to begin that one job now.
 */
duties.post("/cloud-run", async (c) => {
  const b = await c.req.json<{ job?: unknown }>().catch(() => null);
  const job = typeof b?.job === "string" ? b.job : "";
  if (!/^[a-z0-9-]{1,60}$/.test(job)) throw badRequest("Cloud run refused: name one job id", "The body is {\"job\": \"<schedule row id>\"}.");
  const r = await startByHand(c.env, job);
  if (!r.ok) throw badRequest(`Cloud run refused: ${r.detail}`, "Nothing was started.");
  return ok(c, { started: true, key: r.key, detail: r.detail });
});

/**
 * R2 state for private container `--state` jobs (`scripts/ops/r2-state.mjs`).
 *
 * Uses Boss OS's existing VAULT R2 binding (`boss-os-documents`, `job-state/dirs/<dir>.tgz`) behind
 * the passcode session — zero new account-wide keys. Only state directories declared on a container
 * row in the reviewed Schedule manifest (`runnerStateDirs`) are permitted.
 */
const STATE_PREFIX = "job-state/dirs";
const allowedStateDir = (dir: string, manifest: unknown = schedule) =>
  STATE_DIR_RE.test(dir) && runnerStateDirs(manifest).includes(dir);

export async function readContainerState(env: Pick<Env, "VAULT">, dir: string, manifest: unknown = schedule): Promise<Response> {
  if (!allowedStateDir(dir, manifest)) throw badRequest(`NAMED STOP [STATE_DIR_REFUSED] "${dir}" is not a declared container state directory.`);
  if (!env.VAULT) throw conflict("NAMED STOP [STATE_NO_BUCKET] VAULT R2 bucket is not bound.");
  const key = `${STATE_PREFIX}/${dir}.tgz`;
  const obj = await env.VAULT.get(key);
  if (!obj) throw notFound(`NAMED STOP [STATE_NOT_SEEDED] ${key} has no copy in R2 yet.`);
  return new Response(obj.body, { status: 200, headers: { "content-type": "application/gzip" } });
}

export async function writeContainerState(
  env: Pick<Env, "VAULT">,
  dir: string,
  bytes: ArrayBuffer,
  manifest: unknown = schedule,
): Promise<{ dir: string; key: string; bytes: number }> {
  if (!allowedStateDir(dir, manifest)) throw badRequest(`NAMED STOP [STATE_DIR_REFUSED] "${dir}" is not a declared container state directory.`);
  if (!env.VAULT) throw conflict("NAMED STOP [STATE_NO_BUCKET] VAULT R2 bucket is not bound.");
  if (bytes.byteLength === 0) throw badRequest("NAMED STOP [STATE_EMPTY] refusing to overwrite R2 state with an empty tarball.");
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) throw badRequest("NAMED STOP [STATE_UNREADABLE] refusing to overwrite R2 state with something that is not a gzip tarball.");
  const key = `${STATE_PREFIX}/${dir}.tgz`;
  await env.VAULT.put(key, bytes, { httpMetadata: { contentType: "application/gzip" } });
  return { dir, key, bytes: bytes.byteLength };
}

duties.get("/state/:dir", async (c) => readContainerState(c.env, c.req.param("dir")));

duties.put("/state/:dir", async (c) => {
  const saved = await writeContainerState(c.env, c.req.param("dir"), await c.req.arrayBuffer());
  return ok(c, saved);
});

/**
 * INBOX CLEAN-OUT SWITCH AND REPORT (18 Dec 2026). The old LIVE switch was a file under ~/.boss-os/inbox-tidy that the
 * cloud container never saw, so the job ran dry for six days. The switch is now the settings row `inbox_tidy_live`
 * ("true" = archive; anything else, or no row, or an unreadable row = a dry run). The run posts what it did, with the
 * threads it archived or would archive, so she can read it here (GET /api/boss/duties/inbox-tidy/report?format=text).
 */
export const INBOX_TIDY_LIVE = "inbox_tidy_live";
export const INBOX_TIDY_REPORT = "inbox_tidy_report";
const REPORT_MAX = 90_000;

duties.get("/inbox-tidy/config", async (c) => ok(c, { live: (await getSetting(c.env.DB, INBOX_TIDY_LIVE)) === "true" }));

duties.post("/inbox-tidy/config", async (c) => {
  const b = await c.req.json<{ live?: unknown }>().catch(() => null);
  if (typeof b?.live !== "boolean") throw badRequest("Inbox clean-out switch refused: send {\"live\": true} or {\"live\": false}", "Nothing was changed.");
  await setSetting(c.env.DB, INBOX_TIDY_LIVE, b.live ? "true" : "false");
  return ok(c, { live: b.live });
});

duties.post("/inbox-tidy/report", async (c) => {
  const b = await c.req.json<{ day?: unknown; mode?: unknown; text?: unknown }>().catch(() => null);
  if (typeof b?.text !== "string" || !b.text.trim() || (b.mode !== "live" && b.mode !== "dry") || typeof b.day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(b.day)) {
    throw badRequest("Inbox clean-out report refused: it needs a day, a mode (live or dry) and its text", "Nothing was saved.");
  }
  await setSetting(c.env.DB, INBOX_TIDY_REPORT, JSON.stringify({ day: b.day, mode: b.mode, at: Date.now(), text: b.text.slice(0, REPORT_MAX) }));
  return ok(c, { saved: true });
});

duties.get("/inbox-tidy/report", async (c) => {
  let r: { day?: string; mode?: string; at?: number; text?: string } | null = null;
  try { r = JSON.parse((await getSetting(c.env.DB, INBOX_TIDY_REPORT)) ?? "null"); } catch { r = null; }
  if (c.req.query("format") === "text") {
    return new Response(r?.text ? `INBOX CLEAN-OUT, ${r.mode === "live" ? "LIVE" : "DRY RUN"} of ${r.day}\n\n${r.text}` : "No inbox clean-out report has been saved yet.", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  return ok(c, { report: r });
});

/**
 * ONE ERRAND, ONE RUNNER (migration 0416, duties/claim.ts). A duty with two runners (the cloud first, her Mac kept
 * as backup) asks here before it runs, through `duty-run.sh --claim <mac|cloud>`, behind the same session as /ran.
 *
 *   { local_job, runner }                         → claim this due period: { claimed: true, key } or a named refusal
 *   { local_job, runner, action: "release", key }  → the run said NAMED WAIT: give the period back
 *
 * A refusal is a 200 with `claimed: false` and who holds it, never an error: being second is a normal answer, and
 * the wrapper turns it into `NAMED SKIP [CLAIMED_BY_<RUNNER>]`. A run that finishes settles its claim through /ran.
 */
duties.post("/claim", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const localJob = text(b?.local_job, 120);
  const runner = String(b?.runner ?? "").trim();
  if (!localJob) throw badRequest("Say which script wants to run", "A claim names the duty's local job.");
  if (!isClaimRunner(runner)) throw badRequest(`"${runner}" is not a runner`, "One of: mac, cloud.");
  if (b?.action === "release") {
    const key = text(b?.key, 200);
    if (!key) throw badRequest("Say which claim to release", "Send the key the claim returned.");
    const released = await settleErrand(c.env, key, runner, "wait");
    return ok(c, { released, key, runner });
  }
  if (b?.action !== undefined && b?.action !== "claim") throw badRequest(`"${String(b.action)}" is not a claim action`, "One of: claim, release.");
  const result = await claimErrand(c.env, localJob, runner);
  await logEvent(c.env.DB, {
    level: "info", scope: "duties", event: result.claimed ? "errand_claimed" : "errand_claim_refused", entityId: result.duty_id,
    detail: result.claimed ? { key: result.key, runner } : { key: result.key, runner, held_by: result.held_by, state: result.state },
  }).catch(() => {});
  return ok(c, result);
});

duties.post("/ran", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const localJob = text(b?.local_job, 120);
  const outcome = String(b?.outcome ?? "").trim();

  if (!localJob) {
    throw badRequest(
      "Say which script ran",
      "A run that cannot name the job it performed cannot be attached to a duty, and an unattached run is one nobody can read.",
    );
  }
  if (!OUTCOMES.has(outcome)) {
    throw badRequest(
      `"${outcome}" is not a run outcome`,
      "One of: ok, failed. There is no third state — a wrapper that cannot say which is itself a failure.",
    );
  }

  /*
   * RESOLVED FROM THE DUTY'S OWN DECLARATION. Not from a mapping table, and not from a duty id the
   * caller carried: a caller that names its own duty can name the wrong one and nothing would know.
   */
  const matches = await c.env.DB
    .prepare(
      `SELECT id, local_hour, local_minute, timezone, cadence, weekday, weekdays, last_run_at, next_due_at, executor
         FROM standing_duties
        WHERE json_extract(task_input, '$.local_job') = ?`,
    )
    .bind(localJob)
    .all<any>();
  const rows = matches.results ?? [];

  if (rows.length === 0) {
    throw badRequest(
      `No standing duty names "${localJob}" as its local job`,
      "Either the script was renamed and the duty row was not, or this job is not duty work at all. " +
        "Refused rather than guessed at: attaching a run to the wrong duty is worse than attaching it to none.",
    );
  }
  if (rows.length > 1) {
    throw badRequest(
      `${rows.length} duties name "${localJob}" as their local job`,
      `They are: ${rows.map((r: any) => r.id).join(", ")}. One script, one duty — otherwise a single run would ` +
        "silently vouch for two pieces of work. validate:launchd-duty-link fails the build on this.",
    );
  }

  const duty = rows[0];
  const now = Date.now();
  const reason = text(b?.reason);
  const exitCode = Number.isFinite(Number(b?.exit_code)) ? Math.trunc(Number(b.exit_code)) : null;
  const startedAt = Number.isFinite(Number(b?.started_at)) ? Math.trunc(Number(b.started_at)) : null;
  const source = b?.source === "manual" ? "manual" : "launchd";
  /*
   * WHAT THE RUN PRODUCED (0350): the wrapper reads the job's `OUTPUT <n> <metric>` line. Absent is
   * NULL, never 0 — "printed nothing" and "produced nothing" are different findings, and both count
   * below the floor in Kendra's check (alarms/kendra.ts).
   */
  const outputCount = b?.output_count === null || b?.output_count === undefined || b?.output_count === ""
    ? null
    : Number.isInteger(Number(b.output_count)) && Number(b.output_count) >= 0 ? Number(b.output_count) : null;
  const outputMetric = outputCount === null ? null : text(b?.output_metric, 80);
  // THE WORK OWED (0433): a value that is not a whole number is not read, never 0.
  const count = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
  const owedCount = b?.owed_count === -1 ? -1 : count(b?.owed_count); // -1 = tried to count and could not
  const waitUntil = count(b?.wait_until);
  const waitFor = waitUntil === null ? null : text(b?.wait_for, 120);
  // THE RUN'S TRACE (0408, agents measured): `STEP` and `MADE` lines from its log, cleaned; malformed is null, never trusted.
  const steps = cleanTrace(b?.steps, "names");
  const outputs = cleanTrace(b?.outputs, "refs");

  if (outcome === "failed" && !reason) {
    throw badRequest(
      "A failed run has to say why",
      "A red row with no sentence on it is one nobody can act on, which is the same as not recording the failure at all.",
    );
  }

  const runId = newId("dr");
  await c.env.DB
    .prepare(
      `INSERT INTO duty_runs (id, duty_id, local_job, started_at, finished_at, outcome, exit_code, reason, source, created_at, output_count, output_metric, steps, outputs, owed_count, wait_until, wait_for)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(runId, duty.id, localJob, startedAt, now, outcome, exitCode, reason, source, now, outputCount, outputMetric,
      steps ? JSON.stringify(steps) : null, outputs ? JSON.stringify(outputs) : null, owedCount, waitUntil, waitFor)
    .run();

  if (outcome === "ok") {
    const next = advance(duty, creditFrom(duty.next_due_at ?? null, now));
    await c.env.DB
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
    await c.env.DB
      .prepare(`UPDATE standing_duties SET last_outcome = 'failed', last_outcome_at = ?, last_failure_reason = ? WHERE id = ?`)
      .bind(now, reason, duty.id)
      .run();
  }

  await logEvent(c.env.DB, {
    level: outcome === "failed" ? "warn" : "info",
    scope: "duties", event: "local_run_recorded", entityId: duty.id,
    detail: { local_job: localJob, outcome, exit_code: exitCode },
  }).catch(() => {});

  await audit(c.env.DB, {
    actor: "system", lane: "ops", entityType: "standing_duty", entityId: duty.id,
    action: outcome === "ok" ? "local_run_ok" : "local_run_failed", detail: { local_job: localJob, run_id: runId },
  });

  /*
   * THE CLAIM THIS RUN HELD (0416), if it ran under one: ok ends the errand, a failure gives it back so the other
   * runner may take it. Only a key for THIS duty is honoured: the key names its duty, and the duty was resolved
   * above from the script, never from the caller.
   */
  const claimKeyIn = text(b?.claim_key, 200);
  const claimRunner = String(b?.runner ?? "").trim();
  let claim: { key: string; settled: boolean } | null = null;
  if (claimKeyIn) {
    if (!claimKeyIn.startsWith(`${duty.id}@`) || !isClaimRunner(claimRunner)) {
      await logEvent(c.env.DB, { level: "warn", scope: "duties", event: "claim_key_refused", entityId: duty.id, detail: { local_job: localJob, claim_key: claimKeyIn, runner: claimRunner } }).catch(() => {});
    } else {
      claim = { key: claimKeyIn, settled: await settleErrand(c.env, claimKeyIn, claimRunner, outcome === "ok" ? "ok" : "failed", now) };
    }
  }

  return ok(c, { run_id: runId, duty_id: duty.id, outcome, output_count: outputCount, last_run_at: outcome === "ok" ? now : duty.last_run_at, claim }, 201);
});

/**
 * IS THIS JOB DUE RIGHT NOW? Read-only, and the answer a launchd job asks before doing any work.
 *
 * ─── Why a scheduled job has to ask ────────────────────────────────────────
 *
 * `com.seq.boss-ahrefs-audit` was installed with a single `StartCalendarInterval` naming Thursday
 * 06:00 and, measured on 13 Sep 2026, had `runs = 0` and "(never exited)" — it had never fired once.
 * The plist was written on 11 Sep at 18:06, which is AFTER that week's Thursday window, so its first
 * occurrence would have been a week later. The calendar entry was not broken; it simply had not
 * come round.
 *
 * That is the benign reading, and it is exactly why the design is wrong. She runs on a laptop that
 * sleeps on battery. A calendar entry that names ONE moment a week — or, now that the cadence is
 * monthly, one moment a MONTH — has one chance to fire, and a machine that is shut down through it
 * loses the whole period. Widening the schedule and hoping is the version of this fix that looks
 * like a fix.
 *
 * ─── The design that survives a sleeping machine ───────────────────────────
 *
 * The calendar entry becomes DAILY and cheap, and the JOB asks whether it is actually due. The
 * duty row's `next_due_at` is the only clock — the one the ingest endpoint already advances — so
 * there is no second schedule to drift. Consequences:
 *
 *   - A missed day costs a day, not a month. The next morning's tick finds the duty still due.
 *   - launchd runs a missed daily calendar entry when the machine wakes, so ordinary sleep is
 *     covered by launchd itself and a full shutdown is covered by tomorrow.
 *   - A day when nothing is due exits 0 having deliberately done nothing AND SAYING SO, which is
 *     the only form of "exit 0 having done nothing" this repository permits.
 *
 * IT RESOLVES BY SCRIPT NAME, like `/ran`, so no second list exists to fall out of step.
 */
duties.get("/due/:local_job", async (c) => {
  const localJob = c.req.param("local_job");
  const matches = await c.env.DB
    .prepare(
      `SELECT *
         FROM standing_duties
        WHERE json_extract(task_input, '$.local_job') = ?`,
    )
    .bind(localJob)
    .all<any>();
  const rows = matches.results ?? [];

  if (rows.length === 0) {
    throw badRequest(
      `No standing duty names "${localJob}" as its local job`,
      "Refused rather than guessed at. A job that cannot find its duty must not decide for itself " +
        "whether it is due — that is a second schedule, which is the thing this design removes.",
    );
  }
  if (rows.length > 1) {
    throw badRequest(
      `${rows.length} duties name "${localJob}" as their local job`,
      `They are: ${rows.map((r: any) => r.id).join(", ")}. validate:launchd-duty-link fails the build on this.`,
    );
  }

  const row = rows[0];
  const now = Date.now();
  // Read through the one clock door, so a clock left ahead of the slot the duty owes answers right.
  const duty = { ...row, next_due_at: await effectiveNextDue(c.env, row, now) };
  const due = duty.next_due_at !== null && isDue(duty.next_due_at, Boolean(duty.suspended), now);

  return ok(c, {
    duty_id: duty.id,
    local_job: localJob,
    due,
    suspended: Boolean(duty.suspended),
    next_due_at: duty.next_due_at,
    last_run_at: duty.last_run_at,
    // The sentence the job prints when it declines to run, so a skip in a log is self-explaining.
    reason: duty.suspended
      ? "the duty is suspended, which is a decision rather than a gap"
      : duty.next_due_at === null
        ? "the duty has no next_due_at, so nothing can say whether it is due"
        : due
          ? `due since ${new Date(duty.next_due_at).toISOString()}`
          : `not due until ${new Date(duty.next_due_at).toISOString()}`,
  });
});

/**
 * What the OS screen and the Mac should now agree about.
 *
 * Every local_job duty, its real last successful run, its last outcome, and — for a duty that has
 * been failing — the sentence the job wrote. A duty that has never reported reads as exactly that
 * rather than as one that never ran, and the two are told apart by `executor`.
 */
/**
 * RUN THIS DUTY NOW.
 *
 * ─── Why this exists ───────────────────────────────────────────────────────
 *
 * There was no way to fire a standing duty except waiting for its clock, and that is fine until
 * something about the duty CHANGES. Migration 0237 rewrote the Executive Intelligence Report's
 * prompt to follow §5's eleven sections; the only way to learn whether the run produced them was to
 * wait for 06:30 and look. "It will work tomorrow" is a promise, and a promise is what this
 * repository has a standing rule against handing her in place of evidence.
 *
 * IT BYPASSES THE CLOCK AND NOTHING ELSE. Suspension still refuses, a `local_job` still refuses —
 * its work needs credentials the agent deliberately does not have — intake may still decline, and
 * the budget and backend guards run exactly as they do at 06:30. The one thing skipped is "is it
 * due", which is the one thing she is overriding.
 *
 * THE CLOCK STILL ADVANCES, because a run is a run. Firing the morning report at lunchtime means
 * the next one is tomorrow morning, not lunchtime plus a day — `materialiseDueDuties` computes the
 * next occurrence from the schedule rather than from now, so an on-demand run cannot drag a duty
 * off its own timetable.
 */
/** One settings row per duty serialises presses. It holds for at most this long if the Worker dies mid-press. */
const RUN_NOW_CLAIM_PREFIX = "run_now_claim:";
const RUN_NOW_CLAIM_MS = 30_000;

/** Take the press for this duty with a conditional write: exactly one concurrent caller gets `true`. */
async function takeRunNowClaim(db: D1Database, key: string, now: number): Promise<boolean> {
  await db.prepare(`INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, '0', ?)`).bind(key, now).run();
  const taken = await db
    .prepare(`UPDATE settings SET value = ?, updated_at = ? WHERE key = ? AND CAST(value AS INTEGER) < ?`)
    .bind(String(now + RUN_NOW_CLAIM_MS), now, key, now)
    .run();
  return (taken.meta.changes ?? 0) > 0;
}

async function releaseRunNowClaim(db: D1Database, key: string): Promise<void> {
  await db.prepare(`UPDATE settings SET value = '0', updated_at = ? WHERE key = ?`).bind(Date.now(), key).run();
}

duties.post("/:id/run-now", async (c) => {
  const id = c.req.param("id");
  const duty = await c.env.DB
    .prepare(`SELECT id, name, suspended, executor FROM standing_duties WHERE id = ?`).bind(id)
    .first<{ id: string; name: string; suspended: number; executor: string | null }>();
  if (!duty) throw notFound("No standing duty with that id");

  /*
   * A PRESS IS RESERVED BEFORE IT IS CHECKED (review of #59). The in-flight read and the task creation are separate operations, so two
   * presses (two tabs) — or a press overlapping another — could both see nothing in flight and both queue a run. One row per duty in
   * `settings` is taken with a conditional write, so only one caller holds it; the other is answered at once. It expires on its own
   * after 30 seconds so a Worker that dies mid-press cannot hold a duty for ever, and it is released as soon as the press is done.
   */
  const claimKey = `${RUN_NOW_CLAIM_PREFIX}${id}`;
  if (!(await takeRunNowClaim(c.env.DB, claimKey, Date.now()))) {
    return ok(c, {
      fired: false,
      duty: duty.id,
      reason: "already_in_flight",
      note: `Another press for "${duty.name}" is being handled right now. Give it a moment, then check Today.`,
    });
  }
  try {
  /*
   * A RUN ALREADY IN FLIGHT IS ANSWERED, NOT DOUBLED (1 Oct 2026). The briefing now has a button, and a second press while the first
   * is queued or running would queue a second run: two spends of her plan, the second overwriting the first's report. ONLY STATUS
   * DECIDES, not age (review of #59): her Mac claims a few times a day, so a task queued at 15:00 legitimately waits until 18:35, and
   * the reaper (`backends/reap.ts`) is what turns a run that never reports into a failed task after `UNCLAIMED_ALLOWED_MS`. A finished
   * or failed run never blocks a retry, which is the whole point of the button.
   */
  const inFlight = await c.env.DB
    .prepare(
      `SELECT t.id, t.status, t.created_at FROM standing_duties d JOIN tasks t ON t.id = d.last_task_id
        WHERE d.id = ? AND t.status IN ('queued','running')`,
    )
    .bind(id)
    .first<{ id: string; status: string; created_at: number }>();
  if (inFlight) {
    await audit(c.env.DB, {
      actor: "boss", lane: "ops", entityType: "standing_duty", entityId: id,
      action: "run_now", detail: { fired: false, reason: "already_in_flight", task_id: inFlight.id },
    });
    return ok(c, {
      fired: false,
      duty: duty.id,
      reason: "already_in_flight",
      task_id: inFlight.id,
      note: `"${duty.name}" already has a run ${inFlight.status === "queued" ? "waiting for your Mac to pick it up" : "in progress"}. Let it finish; if it fails, the Today card says why and you can run it again.`,
    });
  }

  const result = await materialiseDueDuties(c.env, Date.now(), id);
  const fired = result.fired.find((f: { duty: string }) => f.duty === id) ?? null;
  const skipped = result.skipped.find((sk: { duty: string }) => sk.duty === id) ?? null;

  await audit(c.env.DB, {
    actor: "boss", lane: "ops", entityType: "standing_duty", entityId: id,
    action: "run_now", detail: { fired: Boolean(fired), reason: skipped?.reason ?? null },
  });

  if (!fired) {
    return ok(c, {
      fired: false,
      duty: duty.id,
      reason: skipped?.reason ?? "not_materialised",
      /*
       * A REFUSAL IS A REAL OUTCOME AND SAYS WHY. `local_job` is the one people will hit and it is
       * not a fault: that work runs from launchd on her Mac because it needs credentials the agent
       * strips on purpose.
       */
      note:
        skipped?.reason === "local_job"
          ? `"${duty.name}" runs from a scheduled job on your Mac, not from an agent — it needs logins the agent deliberately does not carry. Run it there.`
          : skipped?.reason === "suspended"
            ? `"${duty.name}" is suspended. Un-suspend it first; running it by hand does not override that.`
            : `"${duty.name}" was not queued: ${skipped?.reason ?? "no reason recorded"}.`,
    });
  }

  return ok(c, {
    fired: true,
    duty: duty.id,
    task_id: fired.task_id,
    next_due_at: fired.next_due_at,
    note: `"${duty.name}" is queued. A runner claims it next; its result lands wherever the duty delivers.`,
  }, 201);
  } finally {
    await releaseRunNowClaim(c.env.DB, claimKey);
  }
});

duties.get("/runs", async (c) => {
  const rows = await c.env.DB
    .prepare(
      `SELECT d.id, d.name, d.employee_id, d.executor, d.suspended, d.next_due_at,
              d.last_run_at, d.last_outcome, d.last_outcome_at, d.last_failure_reason,
              json_extract(d.task_input, '$.local_job') AS local_job,
              (SELECT COUNT(*) FROM duty_runs r WHERE r.duty_id = d.id) AS runs_recorded
         FROM standing_duties d
        ORDER BY d.executor, d.id`,
    )
    .all<any>();

  const recent = await c.env.DB
    .prepare(
      `SELECT id, duty_id, local_job, finished_at, outcome, exit_code, reason, source
         FROM duty_runs ORDER BY finished_at DESC LIMIT 40`,
    )
    .all<any>();

  return ok(c, {
    duties: rows.results ?? [],
    recent: recent.results ?? [],
    /*
     * SAID ON THE SCREEN RATHER THAN INFERRED FROM A NULL. The whole confusion was a null being
     * read as "never ran", so the one sentence that would have prevented it is rendered.
     */
    how_to_read:
      "last_run_at is the last time the work actually happened, written by the job itself when it finished. " +
      "A local_job duty with no runs recorded has not reported since this link was built — which is not the " +
      "same as never having run, and the launchd log on her Mac is the other half of the answer.",
  });
});

// ─── Builder U (23 Oct 2026, boards 7 + 8): the owner edits duties on the site ─────────────────
//
// Your team (cards) and one page per employee. Every change is versioned in duty_versions and read
// by the jobs: materialiseDueDuties (Worker duties) and /brief → duty-run.sh (Mac duties). See
// src/worker/boss/duties/ownerEdits.ts.

duties.get("/team", async (c) => ok(c, { team: await teamCards(c.env) }));

// The Team page's duties grid: every employee's standing duties in one list.
duties.get("/all", async (c) => ok(c, { duties: await allDuties(c.env) }));

duties.get("/employee/:id", async (c) => ok(c, await employeeDuties(c.env, c.req.param("id"))));

duties.get("/brief/:local_job", async (c) => ok(c, await dutyBrief(c.env, c.req.param("local_job"))));

duties.post("/:id/edit", async (c) => {
  const b = await c.req.json<EditInput>().catch(() => null);
  if (!b) throw badRequest("Nothing to save", "{ instructions?, schedule?, hour?, minute? }");
  return ok(c, await editDuty(c.env, c.req.param("id"), b));
});

duties.post("/:id/undo", async (c) => ok(c, await undoDuty(c.env, c.req.param("id"))));

duties.post("/:id/pause", async (c) => {
  const b = await c.req.json<{ paused?: boolean }>().catch(() => null);
  if (typeof b?.paused !== "boolean") throw badRequest("Pause or resume?", "{ paused: true|false }");
  return ok(c, await pauseDuty(c.env, c.req.param("id"), b.paused));
});

duties.post("/:id/remove", async (c) => {
  const b = await c.req.json<{ confirm?: boolean }>().catch(() => null);
  return ok(c, await removeDuty(c.env, c.req.param("id"), b?.confirm === true));
});

/**
 * A duty whose steps are fixed in code has no instructions to edit, so her change goes to Danielle,
 * who changes code, as an ordinary task through intake (approval rules and all).
 */
duties.post("/:id/ask-change", async (c) => {
  const b = await c.req.json<{ text?: string }>().catch(() => null);
  const words = String(b?.text ?? "").trim().slice(0, 4000);
  if (words.length < 8) throw badRequest("Say what should change", "A sentence or two in plain words.");
  const d = await loadDuty(c.env, c.req.param("id"));
  // The same shape the mail door opens a fixed-step change as (editByMail.ts): a body naming the
  // repository that holds the duty's steps, so `admitTask`'s repo-change router (R24) finds it and
  // this becomes a real repo change instead of a task no lane can act on.
  const admitted = await routeFixedDutyChange(c.env, d, words, { source: "employee_page" });
  return ok(c, { sent_to: "Danielle", task_id: admitted.task_id ?? null, created: admitted.created, reason: admitted.reason ?? null });
});
