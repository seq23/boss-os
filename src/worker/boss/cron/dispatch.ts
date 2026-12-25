/**
 * BOSS OS'S OWN CLOCK FOR ITS GITHUB JOBS (21 Nov 2026, Kendra's alarm mail:morning-email).
 *
 * GitHub's `schedule` event is best effort, and from about 2026-11-17 20:40Z it fired this account's
 * workflows once every 6-9 hours: on 21 Nov no tick of the morning email reached 06:40-09:00 Central,
 * so nothing was built or sent. The clock is now this Worker's five-minute Cloudflare cron. GitHub
 * stays the runner: each job is fired by a repository_dispatch on seq23/boss-os, at the times its
 * Schedule row's own crons say (src/shared/boss/schedule/clock.mjs, `trigger.clock: "worker"`).
 *
 * ONE DISPATCH PER SLOT. The slot's key is claimed in D1 (`cloud_job_dispatches`, migration 0370)
 * before the call. Accepted slots are final. Temporary refusals back off and stay in the ledger
 * until their retry deadline. Terminal refusals and expired retries raise the Kendra alarm
 * (`mail:cloud-clock`), which the next accepted dispatch closes.
 *
 * ACCEPTED IS NOT RAN (22 Nov 2026). That morning the 06:40 slot was accepted on time, sat in GitHub's
 * queue for 65 minutes and sent at 07:46; the 07:30 and 07:50 starts were replaced in the job's
 * one-pending concurrency group, and nobody was told. The runner now reports each slot's start and end
 * (`recordSlot`, from scripts/ops/cloud-slot.mjs), and every tick reads each job's first slot of the
 * day (`slotCheck`): not started 20 minutes after it was due, started late, or ended badly is ONE
 * Updates notice per job per day, counted in the next morning email (noticeGate PAGE_KINDS), naming
 * what each later slot of that day did. No email of its own and no repair: GitHub's queue is not a
 * code fault, and the morning email's own 09:00 check still alarms when it has not gone.
 */
import type { Env } from "../env";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { CATCH_UP_MINUTES, clockRows, dueJobs, formatIn, type DueJob } from "../../../shared/boss/schedule/clock.mjs";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { logEvent } from "../lib/log";
import { newId } from "../lib/id";
import { appToken } from "./githubApp";
import { centralDay } from "../../../shared/boss/alarms/rules.mjs";
import { isContainerEvent } from "../../../shared/boss/schedule/runner.mjs";
import { startOnRunner } from "./jobsRunner";
import { heldRowIds } from "../../../shared/boss/schedule/heldDuties.mjs";

/** One repository on one fixed host: never read from a request. */
export const DISPATCH_URL = "https://api.github.com/repos/seq23/boss-os/dispatches";
export const CLOCK_ALARM_KEY = "mail:cloud-clock";
/** A claim older than this was a tick that died mid-call; the next tick may take the slot again. */
export const RECLAIM_MS = 4 * 60_000;
export const TIMEOUT_MS = 10_000;
export const MINUTE_MS = 60_000;
export const TICK_MS = 5 * MINUTE_MS;
/** A watched slot that has not started this long after it was due is late. */
export const SLOT_LATE_MS = 20 * MINUTE_MS;
export const SLOT_NOTICE_KIND = "slot_missed";
const SLOT_KEY_RE = /^[a-z0-9-]{1,60}:\d{4}-\d{2}-\d{2}:\d{2}:\d{2}$/;
const SLOT_OUTCOMES = new Set(["ok", "failed", "cancelled"]);
/**
 * Runner reports exist from here (review S1, 22 Nov 2026): a slot dispatched before its job's runner
 * could report has no start or end, which is not "never started". A job's own first report moves this
 * earlier; with no report at all, slots from this moment on are judged, so a runner that never reports
 * is still told.
 */
export const SLOT_REPORTS_FROM = Date.parse("2026-11-25T00:00:00-06:00");

/** GitHub's primary or secondary rate limit: a wait, never a fault. Pure. */
export function rateLimited(status: number, headers: Headers, body: string): boolean {
  return (status === 403 || status === 429) &&
    (status === 429 || headers.get("x-ratelimit-remaining") === "0" ||
      headers.has("retry-after") || /rate limit/i.test(body));
}

/** How long a slot stays retryable: until the quota frees or the catch-up ends, never past 90 minutes. Pure. */
export function retryUntil(dueAt: number, freeAt: number): number {
  return Math.min(dueAt + 90 * MINUTE_MS, Math.max(dueAt + CATCH_UP_MINUTES * MINUTE_MS, freeAt));
}

function retryAfter(headers: Headers, now: number): number {
  const delay = headers.get("retry-after");
  const reset = headers.get("x-ratelimit-remaining") === "0" ? headers.get("x-ratelimit-reset") : null;
  const hinted = delay === null ? 0 : /^\d+$/.test(delay) ? now + Number(delay) * 1000 : Date.parse(delay);
  return Math.max(now + MINUTE_MS, hinted || 0, Number(reset) * 1000 || 0);
}

export type Slot = Pick<DueJob, "id" | "event" | "due_at" | "key">;
type PendingSlot = Slot & { detail: string; retry_until: number; retry_after: number };
export type DispatchResult = { status: string; detail: string; retryAfter?: number };

export interface CloudClockResult {
  due: number;
  dispatched: string[];
  already: string[];
  waiting: string[];
  /** Slots of rows the business map holds paused or parked: no container is started for them. */
  held: string[];
  failed: Array<{ key: string; status: string; detail: string }>;
  stop: string | null;
  output: string;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

async function claim(env: Env, j: Slot, now: number): Promise<boolean> {
  const r = await env.DB.prepare(
    `INSERT INTO cloud_job_dispatches (key, job, event, due_at, claimed_at, status, attempts)
     VALUES (?1, ?2, ?3, ?4, ?5, 'claimed', 1)
     ON CONFLICT(key) DO UPDATE SET status = 'claimed', claimed_at = excluded.claimed_at, attempts = cloud_job_dispatches.attempts + 1
      WHERE ((cloud_job_dispatches.status IN ('refused', 'no_token', 'error')
               AND (cloud_job_dispatches.retry_until IS NULL OR cloud_job_dispatches.retry_after <= ?5))
             OR (cloud_job_dispatches.status = 'claimed' AND cloud_job_dispatches.claimed_at < ?6))
        AND (cloud_job_dispatches.retry_until IS NULL OR cloud_job_dispatches.retry_until >= ?5)`,
  ).bind(j.key, j.id, j.event, j.due_at, now, now - RECLAIM_MS).run();
  return (r.meta.changes ?? 0) > 0;
}

async function dispatch(j: Slot, token: string | undefined, now: number, fetchImpl: Fetch): Promise<DispatchResult> {
  if (!token) {
    return { status: "no_token", detail: "the Worker holds neither the boss-os-clock app keys nor GITHUB_SEQ23_PAT, so it cannot fire the job on GitHub" };
  }
  try {
    const res = await fetchImpl(DISPATCH_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "boss-os-clock",
        "content-type": "application/json",
      },
      body: JSON.stringify({ event_type: j.event, client_payload: { key: j.key, due_at: new Date(j.due_at).toISOString() } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return { status: "accepted", detail: `GitHub accepted it (${res.status})` };

    const body = await res.text().catch(() => "");
    const said = body.replace(/\s+/g, " ").slice(0, 160);
    const detail = `GitHub refused the dispatch with ${res.status}${said ? `: ${said}` : ""}`;
    if (rateLimited(res.status, res.headers, body) || res.status >= 500) {
      return { status: "refused", detail, retryAfter: retryAfter(res.headers, now) };
    }
    return { status: "refused", detail };
  } catch (err) {
    const detail = `the call to GitHub failed: ${String(err instanceof Error ? err.message : err).slice(0, 160)}`;
    return { status: "error", detail, retryAfter: now + MINUTE_MS };
  }
}

export async function runCloudClock(env: Env, now = Date.now(), fetchImpl: Fetch = fetch): Promise<CloudClockResult> {
  const out: CloudClockResult = { due: 0, dispatched: [], already: [], waiting: [], held: [], failed: [], stop: null, output: "" };
  if (clockRows(schedule).length === 0) {
    // Rule 0: a clock with nothing to fire is a clock that silently fires nothing.
    out.stop = "NAMED STOP [CLOUD_CLOCK_NO_JOBS] the Schedule has no row with trigger.clock \"worker\"";
    out.output = `OUTPUT 0 cloud_dispatches (${out.stop})`;
    console.error(out.output);
    return out;
  }
  // Read pending rows even when a newer slot of the same job is due or the catch-up window has passed.
  const { results: pending } = await env.DB.prepare(
    `SELECT key, job AS id, event, due_at, detail, retry_until, retry_after FROM cloud_job_dispatches
     WHERE retry_after IS NOT NULL ORDER BY due_at`,
  ).all<PendingSlot>();
  // A row the business map holds paused or parked would only skip itself inside the container (map-gate.mjs), so no
  // container is started for its new slots, and that is not a failure. A retry already pending still runs and skips.
  const held = heldRowIds();
  const due = new Map<string, Slot>();
  for (const j of dueJobs(schedule, now)) {
    if (held.has(j.id)) out.held.push(j.key);
    else due.set(j.key, j);
  }
  for (const j of pending) due.set(j.key, j);
  const byKey = new Map(pending.map((j) => [j.key, j]));
  out.due = due.size;
  const faults: typeof out.failed = [];

  for (const j of due.values()) {
    const previous = byKey.get(j.key);
    if (previous && previous.retry_until < now) {
      const expired = await env.DB.prepare(
        `UPDATE cloud_job_dispatches SET status = 'error', retry_after = NULL
         WHERE key = ? AND retry_until < ? AND retry_after IS NOT NULL
           AND (status <> 'claimed' OR claimed_at < ?)`,
      ).bind(j.key, now, now - RECLAIM_MS).run();
      if (expired.meta.changes) {
        faults.push({ key: j.key, status: "expired", detail: previous.detail });
      }
      continue;
    }
    if (previous && previous.retry_after > now) {
      out.waiting.push(j.key);
      continue;
    }
    if (!(await claim(env, j, now))) { out.already.push(j.key); continue; }

    // Boss OS's own GitHub quota first (4 Dec 2026, githubApp.ts); her PAT only when the app cannot mint.
    let result: DispatchResult;
    if (isContainerEvent(j.event)) {
      // Private jobs start in the Cloudflare Container runner, never on public GitHub (runner.mjs).
      result = await startOnRunner(j, env.JOBS_RUNNER, now);
    } else {
      const app = await appToken(env, now, fetchImpl);
      result = await dispatch(j, app.token ?? env.GITHUB_SEQ23_PAT, now, fetchImpl);
      // An app token GitHub refuses (401/403/404: key rotated, app lost the repo) falls back to her PAT, so the clock
      // never stops on the app alone (engineering check on #660). The mint failure reason is kept in the detail.
      if (app.token && env.GITHUB_SEQ23_PAT && result.status === "refused" && /dispatch with (401|403|404)\b/.test(result.detail)) {
        const viaPat = await dispatch(j, env.GITHUB_SEQ23_PAT, now, fetchImpl);
        result = { ...viaPat, detail: `app token refused (${result.detail.slice(0, 80)}); PAT: ${viaPat.detail}` };
      } else if (!app.token && result.status !== "accepted") {
        result = { ...result, detail: `${result.detail} (app: ${app.why})` };
      }
    }
    // Leave two five-minute ticks after the quota frees (a tick can land seconds late), within the
    // absolute 90-minute slot cap.
    const next = result.retryAfter;
    const until = next === undefined ? null : retryUntil(j.due_at, next + 2 * TICK_MS);
    const exhausted = until !== null && now >= until;
    await env.DB.prepare(
      `UPDATE cloud_job_dispatches SET status = ?, detail = ?, dispatched_at = ?, retry_until = ?, retry_after = ?
       WHERE key = ? AND status = 'claimed' AND claimed_at = ?`,
    ).bind(result.status, result.detail.slice(0, 300), result.status === "accepted" ? now : null,
      until, exhausted ? null : next ?? null, j.key, now).run();

    if (result.status === "accepted") {
      out.dispatched.push(j.key);
    } else {
      const failure = { key: j.key, status: exhausted ? "expired" : result.status, detail: result.detail };
      out.failed.push(failure);
      if (next === undefined || exhausted) faults.push(failure);
      else out.waiting.push(j.key);
    }
  }

  if (faults.length) {
    const slot = (key: string) => {
      const [job, day, hour, minute] = key.split(":");
      return `${job} for ${day} at ${hour}:${minute} Central`;
    };
    const first = faults[0]!;
    const cause = first.status === "expired" ? `the retry window ended after ${first.detail}` : first.detail;
    const tag = faults.some((f) => f.status === "no_token") ? "CLOUD_CLOCK_NO_TOKEN" : "CLOUD_CLOCK_REFUSED";
    out.stop = `NAMED STOP [${tag}] ${first.detail}`;
    await raiseAlarm(env, {
      key: CLOCK_ALARM_KEY, kind: "owner_mail",
      text: `Boss OS's clock could not start ${faults.map((f) => slot(f.key)).join(", ")} on GitHub or the cloud runner. ${cause}. The next accepted dispatch closes this alarm.`,
    }, now).catch((err) => console.error("cloud clock: the alarm could not be raised", err));
    await logEvent(env.DB, { level: "error", scope: "cloud_clock", event: "cloud_clock_stop", lane: "ops", detail: { stop: out.stop, failed: faults } }).catch(() => undefined);
  } else if (out.dispatched.length) {
    await clearAlarm(env, CLOCK_ALARM_KEY, "the next start on GitHub was accepted", now).catch(() => false);
  }
  await slotCheck(env, now).catch((err) => console.error("cloud clock: the slot check could not run", err));
  out.output = `OUTPUT ${out.dispatched.length} cloud_dispatches (due ${out.due}, already started ${out.already.length}, failed ${out.failed.length}, waiting ${out.waiting.length}, held by the business map ${out.held.length})${out.stop ? ` ${out.stop}` : ""}`;
  if (out.due || out.held.length) console.log(out.output);
  return out;
}

// ─── A container job started by hand ────────────────────────────────────────────

/**
 * Start one container job NOW, on its own slot row, so its run reports like a scheduled one (her ask 15 Dec 2026: every
 * moved job gets a real first run read before its Mac copy is switched off, not a day's wait). Only a job that has a
 * container row in the reviewed Schedule can start; the key is the current Central minute, so a second press in the same
 * minute is `already`, and a job still running answers 409 from the runner and is refused by name. The row is the clock's
 * own table: a forged job id changes nothing, and a start the runner did not accept is never recorded as accepted.
 */
export async function startByHand(env: Env, job: string, now = Date.now()): Promise<{ ok: boolean; key: string; detail: string }> {
  const row = (schedule.rows as Array<{ id: string; trigger?: { event?: string } }>).find((r) => r.id === job);
  const event = row?.trigger?.event ?? "";
  if (!row || !isContainerEvent(event)) return { ok: false, key: "", detail: `NAMED STOP [NOT_A_CONTAINER_JOB] "${job.slice(0, 60)}" has no container row in the Schedule` };
  const day = formatIn(now, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/(\d+)\/(\d+)\/(\d+)/, "$3-$1-$2");
  const hm = formatIn(now, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const key = `${job}:${day}:${hm}`;
  const slot: Slot = { id: job, event, due_at: now, key };
  if (!(await claim(env, slot, now))) return { ok: false, key, detail: "NAMED WAIT [ALREADY_STARTED] this minute's slot for the job is already taken; wait a minute and press again" };
  const result = await startOnRunner(slot, env.JOBS_RUNNER, now);
  await env.DB.prepare(
    `UPDATE cloud_job_dispatches SET status = ?, detail = ?, dispatched_at = ?, retry_until = NULL, retry_after = NULL
     WHERE key = ? AND status = 'claimed' AND claimed_at = ?`,
  ).bind(result.status, `by hand: ${result.detail}`.slice(0, 300), result.status === "accepted" ? now : null, key, now).run();
  return { ok: result.status === "accepted", key, detail: result.detail };
}

// ─── Did the accepted slot run? ─────────────────────────────────────────────────────────────

/** A job with a duty row already reports its work on the duty's run; a second record on the slot would be two for one run. */
const hasDuty = (job: string): boolean => (schedule.rows as Array<{ id: string; trigger?: { duty?: string } }>).some((r) => r.id === job && Boolean(r.trigger?.duty));

const count = (v: unknown, least = 0): number | null => (typeof v === "number" && Number.isInteger(v) && v >= least && v <= 999_999_999 ? v : null);
const words = (v: unknown, most: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, most) : null);

/**
 * The runner's report on one slot. Only a slot the clock itself dispatched can be marked, so a forged
 * key changes nothing; the first start stands. Returns whether a row was marked.
 */
export async function recordSlot(env: Env, r: { key: unknown; phase: unknown; outcome?: unknown; why?: unknown; work?: unknown }, now = Date.now()): Promise<boolean | string> {
  const key = typeof r.key === "string" ? r.key : "";
  if (!SLOT_KEY_RE.test(key)) return "not a slot key";
  if (r.phase === "start") {
    const u = await env.DB.prepare(`UPDATE cloud_job_dispatches SET started_at = COALESCE(started_at, ?) WHERE key = ? AND status = 'accepted'`).bind(now, key).run();
    return (u.meta.changes ?? 0) > 0;
  }
  if (r.phase === "end") {
    const outcome = String(r.outcome ?? "");
    if (!SLOT_OUTCOMES.has(outcome)) return "outcome is not ok, failed or cancelled";
    const why = outcome !== "ok" ? words(r.why, 300) : null;
    // A value that is not a sound count is stored as none (unknown), never as 0.
    const w = (!hasDuty(key.split(":")[0]!) && r.work && typeof r.work === "object" ? r.work : {}) as Record<string, unknown>;
    // "by hand:" stays on the front of a failed hand start, so a hand start is never read as a clock run.
    const u = await env.DB.prepare(
      `UPDATE cloud_job_dispatches SET finished_at = ?1, outcome = ?2,
         detail = CASE WHEN ?3 IS NULL THEN detail WHEN detail LIKE 'by hand:%' THEN substr('by hand: ' || ?3, 1, 300) ELSE ?3 END,
         owed_count = ?4, output_count = ?5, owed_why = ?6, wait_until = ?7, wait_for = ?8
       WHERE key = ?9 AND status = 'accepted'`,
    ).bind(now, outcome, why, count(w.owed_count, -1), count(w.output_count), words(w.owed_why, 160), count(w.wait_until), words(w.wait_for, 120), key).run();
    return (u.meta.changes ?? 0) > 0;
  }
  return "phase is not start or end";
}

export interface SlotRow { key: string; job: string; due_at: number; status: string; dispatched_at: number | null; started_at: number | null; finished_at: number | null; outcome: string | null; detail?: string | null }

/** The job's own reason for a bad end, without its code word; empty when it gave none. */
const whyOf = (s: SlotRow): string => {
  const said = /NAMED STOP/.test(s.detail ?? "") ? (s.detail ?? "").replace(/^.*?NAMED STOP(?: \[[A-Z0-9_]+\])?\s*[:—-]?\s*/, "").trim() : "";
  return said ? ` (the reason it gave: ${said.replace(/\.$/, "")})` : "";
};

const hhmm = (ms: number): string =>
  formatIn(ms, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/**
 * What went wrong with a job's first slot of the day, or null when it ran on time. `day` is every
 * slot of that job that day, first first. Pure.
 *   · accepted and neither started nor finished SLOT_LATE_MS after it was due → it never started;
 *   · started more than SLOT_LATE_MS after it was due → it started late;
 *   · finished with an outcome other than ok → it ended badly.
 * A run whose start report did not reach Boss OS but whose end did is judged by its end alone.
 */
export function slotVerdict(day: SlotRow[], now: number, name = day[0]?.job ?? "", reportsFrom = SLOT_REPORTS_FROM): string | null {
  const first = day[0];
  if (!first || first.status !== "accepted") return null;
  const late = first.due_at + SLOT_LATE_MS;
  let what: string | null = null;
  if (first.started_at == null && first.finished_at == null) {
    if (now < late) return null;
    // Dispatched before this job's runner could report: no report is not a missed run.
    if ((first.dispatched_at ?? first.due_at) < reportsFrom) return null;
    what = `was accepted by GitHub but had not started by ${hhmm(late)}`;
  } else if (first.started_at != null && first.started_at > late) {
    what = first.dispatched_at != null && first.dispatched_at > late
      ? `was started late by Boss OS's clock, at ${hhmm(first.dispatched_at)}, and began at ${hhmm(first.started_at)}`
      : `waited in GitHub's queue and started late, at ${hhmm(first.started_at)}`;
  }
  if (first.finished_at != null && first.outcome !== "ok") {
    what = `${what ? `${what}, and ` : ""}ended ${first.outcome ?? "without a result"} at ${hhmm(first.finished_at)}${whyOf(first)}`;
  }
  if (!what) return null;
  const later = day.slice(1).filter((s) => s.due_at <= now).map((s) => {
    const at = hhmm(s.due_at);
    if (s.status !== "accepted") return `${at} was not accepted by GitHub (${s.status})`;
    if (s.finished_at != null) return `${at} ran${s.started_at != null ? ` from ${hhmm(s.started_at)}` : ""} and ended ${s.outcome} at ${hhmm(s.finished_at)}`;
    if (s.started_at != null) return `${at} started at ${hhmm(s.started_at)} and is still running`;
    return `${at} has not started (GitHub keeps one waiting run per job, so a newer start replaces a waiting one)`;
  });
  return [
    `The ${hhmm(first.due_at)} Central run of ${name} ${what}.`,
    later.length ? `Later runs today: ${later.join("; ")}.` : "No later run of it was due yet.",
  ].join(" ");
}

/** Jobs at fixed times of day (not every-N-minutes): the ones whose first slot is worth watching. Pure. */
export function watchedJobs(manifest: unknown): string[] {
  return clockRows(manifest as never)
    .filter((r: { trigger: { crons?: string[] } }) => (r.trigger.crons ?? []).length > 0 &&
      (r.trigger.crons ?? []).every((c) => /^\d+$/.test(c.replace(/^CRON_TZ=\S+\s+/, "").split(/\s+/)[0] ?? "")))
    .map((r: { id: string }) => r.id);
}

/**
 * Each watched job's first slot today: ONE notice per job per day on the Updates page, its words kept
 * current as the later slots report. Returns the jobs told about.
 */
/** What she calls a job: its Schedule name ("Your morning email"), never its id. Pure. */
export function jobName(manifest: unknown, job: string): string {
  const row = ((manifest as { rows?: Array<{ id: string; name?: string }> }).rows ?? []).find((r) => r.id === job);
  return row?.name?.trim() || job;
}

export async function slotCheck(env: Env, now = Date.now(), jobs = watchedJobs(schedule)): Promise<string[]> {
  const day = centralDay(now);
  const told: string[] = [];
  for (const job of jobs) {
    const firstReport = await env.DB.prepare(
      `SELECT MIN(COALESCE(dispatched_at, due_at)) AS at FROM cloud_job_dispatches
       WHERE job = ? AND (started_at IS NOT NULL OR finished_at IS NOT NULL)`,
    ).bind(job).first<{ at: number | null }>();
    const reportsFrom = Math.min(SLOT_REPORTS_FROM, firstReport?.at ?? Infinity);
    const name = jobName(schedule, job);
    const { results } = await env.DB.prepare(
      `SELECT key, job, due_at, status, dispatched_at, started_at, finished_at, outcome, detail FROM cloud_job_dispatches
       WHERE job = ? AND key LIKE ? ORDER BY due_at`,
    ).bind(job, `${job}:${day}:%`).all<SlotRow>();
    const body = slotVerdict(results ?? [], now, name, reportsFrom);
    if (!body) continue;
    const taskId = `slot-${job}-${day}`;
    // Late is late, and a bad end is a bad end: one subject for both told her the wrong thing (14 Dec 2026).
    const first = (results ?? [])[0];
    const subject = first?.finished_at != null && first.outcome !== "ok" ? `${name}: today's first run did not finish its work` : `${name}: the first run today did not go on time`;
    const kept = await env.DB.prepare(
      `UPDATE boss_task_notices SET body = ?, subject = ? WHERE task_id = ? AND kind = ? AND body <> ?`,
    ).bind(body, subject, taskId, SLOT_NOTICE_KIND, body).run();
    const added = await env.DB.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
       SELECT ?, ?, 'ops', 'Kendra', ?, ?, ?, ?, 0
       WHERE NOT EXISTS (SELECT 1 FROM boss_task_notices WHERE task_id = ? AND kind = ?)`,
    ).bind(newId("tnt"), taskId, SLOT_NOTICE_KIND, subject, body, now, taskId, SLOT_NOTICE_KIND).run();
    if ((added.meta.changes ?? 0) > 0 || (kept.meta.changes ?? 0) > 0) told.push(job);
  }
  return told;
}
