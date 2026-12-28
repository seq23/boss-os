/**
 * Was the work that was owed really done? One rule for every job (23 Dec 2026, the owner: "simone is their boss so
 * she is responsible bc she should also make sure they are doing their jobs"). Pure.
 *
 * A job says what it did with `OUTPUT <n> <metric>` (the census line it already prints), what it owed with
 * `OWED <n> <metric>`, and, when work is held for later, `WAITING until <ISO time> for <what restarts it>`.
 * Exit 0 and an output floor of 0 say nothing about either, so neither counts as fine.
 */
import { CENTRAL, dayOf } from "../schedule/clock.mjs";

/** Named stops that say the queue was read and empty. red-jobs reads the same list. */
export const IDLE_STOPS = Object.freeze(["NOTHING_CLAIMABLE", "NOTHING_WAITING", "NO_HUNT_QUEUED",  // the on-demand buyer hunt polls too (seen 4 Dec 2026)
  "NO_LIVE_SITES"]);  // Search for Agents is off for every site: the money guard's doing (11 Dec 2026), not a job that broke
/** `owed_count` of a run that tried to count the work owed and could not. Never stored as 0. */
export const OWED_UNREAD = -1;
/** A stop that says the AI plans had no room, by its code or its own words. A pause or a suspended account is neither. Pure. */
const PLAN_ROOM = /\b(?:usage limit|out of usage|plan 7-day use|(?:CLAUDE|CODEX|AGY)_LIMIT\b|WAIT_FOR_CODEX_RESET|AI_USAGE_EXHAUSTED|NO_SEAT_AVAILABLE)/i;
export const outOfPlanRoom = (code, line) => PLAN_ROOM.test(`${code ?? ""} ${line ?? ""}`);
export const OWNER = Object.freeze({ jobs: "emp_continuity", repos: "emp_repo" });
export const OWNER_NAME = Object.freeze({ emp_continuity: "Kendra", emp_repo: "Danielle" });

const COUNT = /^OWED (\d{1,9}) \S.{0,79}$/;
const UNREAD = /^OWED unknown \S.{0,79}$/;
const WAIT = /^WAITING until (\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)) for (\S.{0,119})$/;

const NOTHING = /^NOTHING OWED because (\S.{0,159})$/;

/**
 * What a job prints for the work it owed: `console.log(owedLines(n, "emails due", "no reminder is due today"))`.
 * A count that is not a whole number is "not read", never 0. `why` is said only for 0: fixed words about the queue,
 * never a name, an address or a line of anyone's mail (the repo and its job logs are public).
 */
export function owedLines(count, metric, why) {
  const name = String(metric ?? "").trim().slice(0, 80) || "items";
  if (!Number.isInteger(count) || count < 0 || count > 999_999_999) return `OWED unknown ${name}`;
  return count === 0 && why ? `OWED 0 ${name}\nNOTHING OWED because ${String(why).trim().slice(0, 160)}` : `OWED ${count} ${name}`;
}

/** The last OWED and WAITING lines of a run's log. A count that was not read is OWED_UNREAD, never 0. */
export function workLines(log) {
  let owed = null;
  let wait = null;
  let why = null;
  for (const line of String(log ?? "").split(/\r?\n/)) {
    const count = COUNT.exec(line);
    if (count) owed = { count: Number(count[1]) };
    else if (UNREAD.test(line)) owed = { count: OWED_UNREAD };
    if (count || UNREAD.test(line)) why = null; // a reason belongs to the count just above it
    why = NOTHING.exec(line)?.[1].trim() ?? why;
    const held = WAIT.exec(line);
    if (held && Number.isFinite(Date.parse(held[1]))) wait = { until: Date.parse(held[1]), for: held[2].trim() };
  }
  return { owed_count: owed?.count ?? null, wait_until: wait?.until ?? null, wait_for: wait?.for ?? null,
    ...(owed?.count === 0 && why && { owed_why: why }) };
}

/** A clock job's run: what it owed, waited for and did (its last OUTPUT line). No line is unknown, never 0. */
export function slotWork(log) {
  const said = [...String(log ?? "").matchAll(/^OUTPUT (\d{1,9}) \S/gm)].pop();
  return { ...workLines(log), output_count: said ? Number(said[1]) : null };
}

const DOW = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const HOUR = 3_600_000;

/** The longest a job with these slots may go without a run before it is stopped. */
export function maxQuietMs(slots) {
  const each = (slots ?? []).map((slot) => {
    const first = String(slot).split(" ")[0];
    if (/^(always|every|hourly|daily)$/.test(first)) return 36 * HOUR;
    if (first.startsWith("day")) return 32 * 24 * HOUR;
    const days = first.split(",").map((d) => DOW.indexOf(d)).filter((d) => d >= 0).sort((a, b) => a - b);
    if (!days.length) return null;
    const gap = Math.max(...days.map((d, i) => ((days[(i + 1) % days.length] - d + 7) % 7) || 7));
    return (gap * 24 + 12) * HOUR;
  }).filter((ms) => ms !== null);
  return each.length ? Math.min(...each) : null;
}

const stop = (code, proof) => ({ state: "stopped", code, proof });
export const shortDay = (ms) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: CENTRAL });

/**
 * One job's outcome. `run` is its latest recorded run (or null), `reports` says whether this job has ever been seen
 * to report work owed, `quiet` is `maxQuietMs`, `since` when the job first existed.
 * States: off, nothing_owed, done, waiting, stopped, unread (could not check), unproven (does not report).
 */
export function outcomeOf({ off, run, reports, quiet, since, now, floor = 0, metric = null }) {
  if (off) return { state: "off", proof: "Off by your choice." };
  if (!run) {
    if (reports && quiet !== null && since !== null && now - since > quiet) return stop("NO_RUN", "It was due and no run is recorded.");
    return { state: "unproven", proof: "No run has reported the work owed." };
  }
  if (quiet !== null && now - run.at > quiet) return stop("NO_RUN", `No run since ${new Date(run.at).toISOString().slice(0, 16)}Z.`);
  const named = /NAMED (?:STOP|WAIT) \[([A-Z0-9_]{1,50})\]/.exec(run.reason ?? "")?.[1];
  if (named === "PAUSED_BY_OWNER") return { state: "off", proof: "Off by your choice." };
  if (named && IDLE_STOPS.includes(named)) return { state: "nothing_owed", proof: `It found nothing waiting (${named}).` };
  // Out of AI plan room is a wait, as on Kendra's What's broken, until the job has missed its next slot.
  if (run.outcome !== "ok" && outOfPlanRoom(named, run.reason)) {
    const from = run.downSince ?? run.at;
    const proof = `It is waiting for AI plan room; no good run since ${shortDay(from)}.`;
    return { ...(now - from > (quiet ?? 36 * HOUR) ? stop("PLAN_ROOM", proof) : { state: "waiting", code: "PLAN_ROOM", proof }), since: from };
  }
  if (run.outcome !== "ok") {
    return stop(named ?? "FAILED", named ? `The last run stopped: ${named}.` : "The last run failed.");
  }
  // A producing job (it has an output floor) that ran "ok", produced 0 and never read that nothing was owed: opened the same day.
  const zero = floor > 0 && run.done === 0;
  if (run.owed === OWED_UNREAD || (run.owed === null && reports)) {
    // What could not be read stays "could not check", never a counted zero; the empty run still reaches her that day.
    return { state: "unread", proof: "The last run could not read how much work was owed.", ...(zero && { zero }) };
  }
  if (run.owed === null) {
    return zero
      ? stop("ZERO_OUTPUT", `It ran and produced 0 ${metric || "results"}, and nothing says there was nothing to do.`)
      : { state: "unproven", proof: "It ran, but does not say how much work was owed." };
  }
  if (run.owed === 0) {
    const why = /^NOTHING OWED because (.{1,160}?)\.?$/.exec(run.reason ?? "")?.[1];
    // "today" is the Central day: a run from an earlier day is named by its date.
    const day = dayOf(run.at, CENTRAL) === dayOf(now, CENTRAL) ? "today" : `on ${shortDay(run.at)}`;
    return { state: "nothing_owed", proof: `Nothing owed ${day}: ${why ?? "it read the work owed and found none"}.` };
  }
  if (run.done === null) return { state: "unread", proof: `${run.owed} were owed; what got done was not read.` };
  if (run.done >= run.owed) return { state: "done", proof: `${run.done} of ${run.owed} done.` };
  const left = `${run.done} of ${run.owed} done, ${run.owed - run.done} left`;
  if (run.waitUntil === null) return stop("WORK_LEFT", `${left}, and nothing named restarts it.`);
  const at = `${new Date(run.waitUntil).toISOString().slice(0, 16)}Z`;
  return run.waitUntil > now
    ? { state: "waiting", proof: `${left}; restarts by ${at} on ${run.waitFor}.` }
    : stop("WAIT_OVERDUE", `${left}; it should have restarted by ${at}.`);
}

/** Codes that describe one job's own result; every other named stop is one shared cause. */
const OWN = new Set(["NO_RUN", "FAILED", "WORK_LEFT", "WAIT_OVERDUE", "PAUSED_UNCHOSEN", "ZERO_OUTPUT"]);
export const PROBLEM = new Set(["stopped", "unread"]);

/** The alarm key prefix of a line on Simone's list; the line's jobs are the alarm's subject_id. */
export const OWED_PREFIX = "output:owed:";

/**
 * Has this job had a good run since `since`? Work done, or nothing owed, on a run after it; a job that has never
 * reported work owed counts on the good run alone. A job that is off, waiting, stopped or unread does not.
 */
export const goodRunSince = (item, since) => (item.state === "done" || item.state === "nothing_owed" || (item.state === "unproven" && !item.reports))
  && (item.okAt ?? 0) > since;

/** The one cause a job's problem is filed under, so one broken thing is one line and one owner. */
export function causeOf(item) {
  if (!PROBLEM.has(item.state)) return null;
  // What could not be read is one cause: the reader, not each job.
  if (item.state === "unread") return `${item.group}:UNREAD`;
  if (!OWN.has(item.code)) return `${item.group}:${item.code}`;
  return `${item.group}:${item.id}`;
}

/** Up to three job names, then how many more. */
export function namesOf(jobs) {
  return jobs.slice(0, 3).map((j) => j.name).join(", ") + (jobs.length > 3 ? ` and ${jobs.length - 3} more` : "");
}

/** A line whose jobs have gone quiet: the old proof is no longer what the last run said. */
export function unprovenLine(jobs) {
  return `NOT PROVEN FIXED: ${namesOf(jobs)}. It stopped before, and nothing since says how much work was owed. ${OWNER_NAME[OWNER[jobs[0].group]]} has it.`;
}

/** One line per cause: what, proof, who has it. */
export function causeLines(items) {
  const causes = new Map();
  for (const item of items) {
    const cause = causeOf(item);
    if (cause) causes.set(cause, [...(causes.get(cause) ?? []), item]);
  }
  return [...causes].map(([cause, jobs]) => {
    const owner = OWNER[jobs[0].group];
    const waited = jobs[0].code === "PLAN_ROOM";
    const label = jobs[0].state === "unread" ? "COULDN'T CHECK" : waited ? "STILL WAITING" : "NOT WORKING";
    const proof = waited && jobs.length > 1
      ? `They are waiting for AI plan room; the longest has had no good run since ${shortDay(Math.min(...jobs.map((j) => j.since)))}.`
      : jobs[0].proof;
    return { cause, owner, jobs: jobs.map((j) => j.id), text: `${label}: ${namesOf(jobs)}. ${proof} ${OWNER_NAME[owner]} has it.` };
  });
}

/** True from the next working day's check (Central dates): found Tuesday, hers Wednesday; found Friday, hers Monday. */
export function pastOneWorkingDay(first, now) {
  return pastWorkingDays(first, now, 1);
}

/** The same, `count` working days on. */
export function pastWorkingDays(first, now, count) {
  let days = 0;
  for (let left = count; left > 0; left -= 1) {
    days += 1;
    while ([0, 6].includes(new Date(`${dayOf(first, CENTRAL, days)}T12:00:00Z`).getUTCDay())) days += 1;
  }
  return dayOf(now) >= dayOf(first, CENTRAL, days);
}
