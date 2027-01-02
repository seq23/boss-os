/**
 * KENDRA'S ALARMS — THE PURE RULES (owner, 5 Nov 2026: stop "green but did nothing").
 *
 * Why, in the cases that cost us:
 *   - P&P corporate outreach ran green 2-5 Nov and sent 0 emails ("LIVE: 0 sent, 0 planned").
 *   - Wynn's owner emails failed 236 times 2-6 Nov (Resend HTTP 401) and nobody was told.
 *   - The DNA research task read "running" for hours on a spent seat.
 *
 * Shared by the Worker (src/worker/boss/alarms/kendra.ts, the hourly tick) and her Mac
 * (scripts/ops/owner-mail-watch.mjs), so "low", "stale" and "failing" are one rule in one place.
 * No node imports: the Worker bundles this file.
 *
 * Every alarm belongs to Kendra (emp_continuity, Systems). It reaches her Today screen only when
 * she alone can fix it (`hers`), e.g. a credential only she holds.
 */
import { CENTRAL, dayOf } from "../schedule/clock.mjs";
import { NEVER_CLAIMED_POLLING_MS, parkedWait } from "../backends/parkedWait.mjs";

export const KENDRA = "emp_continuity";
export const DEFAULT_OUTPUT_RUNS = 2;

// ─── A. The census line ─────────────────────────────────────────────────────────────────────

/** `OUTPUT <n> <metric>`, on its own line. The last one printed wins. */
const OUTPUT_RE = /^OUTPUT (\d{1,9}) ([^\n]{1,80})$/;

/**
 * Reads the job's census line out of what it printed. `null` when there is none: no line means the
 * output is UNKNOWN, and unknown counts as below the floor. Pure.
 */
export function parseOutputLine(text) {
  let found = null;
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const m = OUTPUT_RE.exec(raw.trim());
    if (m) found = { count: Number(m[1]), metric: m[2].trim() };
  }
  return found;
}

/** The line a job prints. One helper so every job says it the same way. */
export const outputLine = (count, metric) => `OUTPUT ${Math.max(0, Math.trunc(Number(count) || 0))} ${metric}`;

/**
 * Is one run below its floor? A failed run, a run that printed no OUTPUT line, and a count under the
 * floor are all low. A floor of 0 (a job that may honestly find nothing) is never low on its count, but a run
 * that failed, or that never said what it did, is a missed result there too (1 Jan 2027, her "Kendra tracks missed
 * results": the site-audit repair had failed four runs in a row and no alarm could see it). Pure.
 */
export function runIsLow(run, floor) {
  if (!(Number(floor) > 0)) return !!run && (run.outcome === "failed" || run.output_count === null || run.output_count === undefined);
  if (run?.outcome === "failed") return true;
  // An honest zero (16 Nov 2026, alarm output:duty_brokerage_sourcing): the run passed its own
  // delivery floor by filing "nothing new" with its searches and the names it turned down on record.
  if (run?.honest_zero === true) return false;
  if (run?.output_count === null || run?.output_count === undefined) return true;
  return Number(run.output_count) < Number(floor);
}

/**
 * THE FLOOR CHECK. `runs` are the duty's runs since its floor was set, newest first. Alarms when the
 * newest `output_runs` runs are ALL low. One low run is a quiet day; two in a row is a fault. Pure.
 *
 * Returns { alarm, low, needed, newest, clear } where `newest` is the latest run (for the sentence)
 * and `clear` is the plain reason an open alarm for this duty may close, or null when there is none.
 *
 * THE CLEARANCE IS THE RULE'S (5 Dec 2026, alarm output:duty_growth_director). The close used to be
 * decided in the caller from the run list (`runs.length && low === 0`), so a duty whose floor was
 * corrected to 0 (migration 0396, which also moved `output_since` forward) kept its alarm open until
 * a run that proves nothing arrived. A duty with no floor has nothing to miss: that clears with no run.
 * A real floor with NO run on record never clears: that would be a green with nothing behind it.
 * A floor of 0 alarms only on missed results (runIsLow), and its newest good run clears it.
 */
export const CLEAR_NO_FLOOR = "this job has no output floor to miss";
export const CLEAR_HONEST_ZERO = "the newest run found nothing new and filed its searches";
export const CLEAR_MET = "the newest run met its floor";
export const CLEAR_SAID = "the newest run finished and said what it did";

export function floorVerdict(duty, runs) {
  const floor = Number(duty?.output_floor);
  const needed = Math.max(1, Number(duty?.output_runs) || DEFAULT_OUTPUT_RUNS);
  const list = Array.isArray(runs) ? runs : [];
  const newest = list[0] ?? null;
  if (!(floor > 0) && !newest) return { alarm: false, low: 0, needed, newest, clear: CLEAR_NO_FLOOR };
  let low = 0;
  for (const r of list) {
    if (!runIsLow(r, floor)) break;
    low += 1;
  }
  const clear = newest && low === 0 ? (!(floor > 0) ? CLEAR_SAID : newest.honest_zero === true ? CLEAR_HONEST_ZERO : CLEAR_MET) : null;
  return { alarm: low >= needed, low, needed, newest, clear };
}

/** What the newest run produced, in words: a number, or why there is none. Pure. */
export function producedWords(run, metric) {
  if (!run) return `nothing (no run recorded)`;
  if (run.outcome === "failed") {
    return run.output_count == null
      ? `an unknown number of ${metric} (the run failed before it said)`
      : `${run.output_count} ${metric}, and then the run failed`;
  }
  if (run.output_count === null || run.output_count === undefined) return `an unknown number of ${metric} (it printed no OUTPUT line)`;
  if (run.honest_zero === true) return `nothing new, with the searches it ran on record`;
  return `${run.output_count} ${metric}`;
}

/** Kendra's sentence: "<job> ran but produced <n> <metric> (needs <floor>)". Pure. */
export function floorAlarmText(duty, verdict) {
  const metric = duty.output_metric || "results";
  if (!(Number(duty.output_floor) > 0)) {
    const runs = `${verdict.low} run${verdict.low === 1 ? "" : "s"} in a row`;
    return verdict.newest?.outcome === "failed"
      ? `${duty.name} has missed its result ${runs}: the newest run failed.`
      : `${duty.name} has missed its result ${runs}: the newest run finished but never said what it did.`;
  }
  return `${duty.name} ran but produced ${producedWords(verdict.newest, metric)} (needs ${duty.output_floor}), ` +
    `${verdict.low} run${verdict.low === 1 ? "" : "s"} in a row.`;
}

// ─── B. The first-run check ─────────────────────────────────────────────────────────────────

/** YYYY-MM-DD in Central, `days` after `ms`. Pure. */
export function centralDay(ms, days = 0) {
  return dayOf(Number(ms), CENTRAL, days);
}

/** The Open Loops row for a new job. Closes itself on the first above-floor run. Pure. */
export function firstRunLoop(job) {
  const metric = job.output_metric || (Number(job.output_floor) > 0 ? "results" : "a clean run");
  const by = centralDay(job.created_at, 2);
  return {
    source_key: `first-run#${job.id}`,
    title: `Check ${job.name} produced ${metric} by ${by}`.slice(0, 200),
    finish_line: Number(job.output_floor) > 0
      ? `Its first run reports at least ${job.output_floor} ${metric} (an OUTPUT line).`
      : `Its first run finishes cleanly.`,
    next_step: `Read its first run. If it produced nothing, find why and fix it at source.`,
    owner: KENDRA,
    next_date: by,
  };
}

/** Has this run answered the first-run check? Above floor, or (floor 0) a clean finish. Pure. */
export function firstRunMet(run, floor) {
  if (!run || run.outcome === "failed") return false;
  if (!(Number(floor) > 0)) return true;
  if (run.honest_zero === true) return true;
  return run.output_count !== null && run.output_count !== undefined && Number(run.output_count) >= Number(floor);
}

// ─── G2. A task that sits "running" ─────────────────────────────────────────────────────────

export const STALE_ABSOLUTE_MS = 2 * 3_600_000;
/** A usual duration is trusted only from this many finished runs of the same kind. */
export const USUAL_MIN_SAMPLES = 5;
/** Never call a run stale younger than this, whatever its usual is. */
export const STALE_FLOOR_MS = 30 * 60_000;

/** The median of finished durations, or null below USUAL_MIN_SAMPLES. Pure. */
export function usualDuration(durations) {
  const d = (durations ?? []).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  if (d.length < USUAL_MIN_SAMPLES) return null;
  const mid = Math.floor(d.length / 2);
  return d.length % 2 ? d[mid] : Math.round((d[mid - 1] + d[mid]) / 2);
}

/*
 * A PARKED RUN'S WAIT is judged in one place, backends/parkedWait.mjs (4 Dec 2026, alarm
 * task:tsk_m8y1jj4kpg6265y7): the polling hours, the hold for a usage reset and the moment the run
 * became claimable. This file only phrases it.
 */

/**
 * Is a running task stale? The clock is the WORK's, not the task's (9 Nov 2026: "Executive
 * Intelligence Report" read "running 53 min on bk_claude_code" while its run sat parked, unclaimed,
 * on a Mac that was switched off; `tasks.started_at` is stamped a second before the work is parked).
 *   - `parked` (a backend run exists and no machine has claimed it) is waiting, never running: stale
 *     only once the wait passes NEVER_CLAIMED_POLLING_MS counted inside the polling window, the wait
 *     counted from when the run could first be claimed (`parkedWait`: the parking, or a usage hold's
 *     end recorded in `claimable_from`) — and never while its seat is out of usage: then it is
 *     waiting for the reset.
 *   - otherwise: longer than twice its usual duration, or more than two hours with no recorded
 *     progress, both measured from `claimed_at` when there is one, else `started_at`.
 * `last_progress_at` is the newest task event or claim; null = none. Pure.
 */
export function staleTaskVerdict(task, usualMs, now) {
  const started = Number(task?.started_at);
  if (!Number.isFinite(started)) return { stale: false, why: "not started" };
  if (task.parked) {
    const w = parkedWait(task, now);
    const base = { waited: w.waited, polling: w.polling, claimable_from: w.claimable_from, after_hold: w.after_hold };
    if (w.held) {
      /*
       * A HOLD NOTHING CAN LIFT BY ITSELF MUST NOT BE A SILENT WAIT FOR EVER (5 Dec 2026, migration
       * 0400). A plan reset (`report`) ends on its own and stays quiet; a seat her Mac cannot work
       * (`device`, e.g. signed out or locally blocked) past NEVER_CLAIMED_POLLING_MS of her Mac's
       * polling hours is said out loud, naming the seat and the sign-in as the answer.
       */
      if (w.kind === "device" && w.held_polling > NEVER_CLAIMED_POLLING_MS) {
        return {
          stale: true, why: "device_hold", until: w.until, kind: "device",
          waited: w.held_waited, polling: w.held_polling,
          claimable_from: w.claimable_from, after_hold: w.after_hold,
        };
      }
      return { stale: false, why: "waiting_for_reset", until: w.until, kind: w.kind, ...base };
    }
    if (w.polling > NEVER_CLAIMED_POLLING_MS) return { stale: true, why: "never_claimed", ...base };
    return { stale: false, why: "waiting_for_seat", ...base };
  }
  const claimed = Number(task.claimed_at);
  const from = Number.isFinite(claimed) && claimed > 0 ? claimed : started;
  const age = now - from;
  const progress = Number(task.last_progress_at);
  const quiet = Number.isFinite(progress) && progress > from ? now - progress : age;
  if (usualMs && age > Math.max(2 * usualMs, STALE_FLOOR_MS)) return { stale: true, why: "twice_usual", age, usualMs };
  if (age > STALE_ABSOLUTE_MS && quiet > STALE_ABSOLUTE_MS) return { stale: true, why: "no_progress", age, quiet };
  return { stale: false, why: "fine", age };
}

const hm = (ms) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`;
};

/** Kendra's sentence for a stale task, naming the title and the seat. Pure. */
export function staleTaskText(task, verdict) {
  const title = String(task.title).slice(0, 120);
  if (verdict.why === "device_hold") {
    const seat = task.parked_on || "a seat";
    const detail = task.hold_reason ? ` (${String(task.hold_reason).trim().slice(0, 160)})` : "";
    return `"${title}" has been held ${hm(verdict.waited)} because her Mac cannot work ${seat}${detail}. Sign ${seat} back in on her Mac so it can pick up this work.`;
  }
  if (verdict.why === "never_claimed") {
    const seat = task.parked_on || "a seat";
    const since = verdict.after_hold ? " since its seat's usage reset" : "";
    return `"${title}" has been waiting ${hm(verdict.waited)}${since} for ${seat} to pick it up; no machine ever claimed it.`;
  }
  const seat = task.seat || "no seat recorded";
  const why = verdict.why === "twice_usual"
    ? `more than twice its usual ${hm(verdict.usualMs)}`
    : `with no recorded progress for ${hm(verdict.quiet ?? verdict.age)}`;
  return `"${title}" has been running ${hm(verdict.age)} on ${seat}, ${why}.`;
}

// ─── G1. Owner-bound email that fails ───────────────────────────────────────────────────────

export const MAIL_FAILS_IN_A_ROW = 2;

/** The error as a class, never the body: "auth (HTTP 401)", "refused (HTTP 422)", "network". Pure. */
export function errorClass(detail) {
  const s = String(detail ?? "");
  const code = /\b(?:HTTP\s*)?([45]\d\d)\b/.exec(s)?.[1];
  if (code === "401" || code === "403") return `auth (HTTP ${code})`;
  if (code === "429") return "rate limited (HTTP 429)";
  if (code && code.startsWith("4")) return `refused (HTTP ${code})`;
  if (code) return `provider down (HTTP ${code})`;
  if (/timeout|timed out|fetch failed|ENOTFOUND|ECONN/i.test(s)) return "network";
  if (/longer than|too long|size/i.test(s)) return "too long";
  return "other";
}

/** A subject reduced to its kind (reference codes and counts dropped), so a series groups. Pure. */
export function subjectKind(subject) {
  return String(subject ?? "")
    .replace(/\s*·\s*[A-Z0-9]+-[A-Z0-9]+\s*$/u, "")
    .replace(/\d+/g, "N")
    .trim()
    .slice(0, 120);
}

/**
 * THE OWNER-MAIL CHECK. `attempts` are every owner-bound send attempt one app recorded, any order:
 * { app, subject, ok, detail, at }. A send series (app + subject kind) whose newest
 * MAIL_FAILS_IN_A_ROW attempts all failed raises one alarm. A later success clears it. Pure.
 *
 * Returns [{ key, app, subject, errorClass, fails, last_at, hers }].
 */
/** "West Peek OS" → "west-peek-os". Pure. */
export const appSlug = (app) => String(app ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** A short stable hash, so a subject never has to fit an alarm key's characters. Pure. */
export function shortHash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** The series key: `<app slug>#<hash of the subject kind>`. Pure. */
export const mailSeriesKey = (app, subject) => `${appSlug(app)}#${shortHash(subjectKind(subject))}`;

export function ownerMailVerdicts(attempts) {
  const series = new Map();
  for (const a of attempts ?? []) {
    const key = mailSeriesKey(a.app, a.subject);
    if (!series.has(key)) series.set(key, []);
    series.get(key).push(a);
  }
  // A key is the app's, not the series': once any email of the app went after an auth failure, the
  // key works again (6 Nov 2026: Wynn's key was renewed at 15:05 UTC; two series had simply stopped).
  const lastOk = new Map();
  for (const a of attempts ?? []) if (a.ok && String(a.at) > (lastOk.get(a.app) ?? "")) lastOk.set(a.app, String(a.at));
  const out = [];
  for (const [key, list] of series) {
    list.sort((x, y) => String(y.at).localeCompare(String(x.at)));
    let fails = 0;
    for (const a of list) { if (a.ok) break; fails += 1; }
    if (fails < MAIL_FAILS_IN_A_ROW) continue;
    const cls = errorClass(list[0].detail);
    if (cls.startsWith("auth") && (lastOk.get(list[0].app) ?? "") > String(list[0].at)) continue;
    out.push({ key, app: list[0].app, subject: subjectKind(list[0].subject), errorClass: cls, fails, last_at: list[0].at, hers: cls.startsWith("auth") });
  }
  return out;
}

/** Kendra's sentence. App, subject and error class only; never a body or an address. Pure. */
export function ownerMailText(v) {
  return `${v.app}: owner emails "${v.subject}" failed ${v.fails} times in a row (${v.errorClass}).` +
    (v.hers ? " The sending key was refused, which only you can renew." : "");
}
