#!/usr/bin/env node
/**
 * KENDRA'S RED JOBS (4 Dec 2026; the 30-day plan, gap 4: "Kendra gets a daily red-jobs list she fixes").
 * At 06:25 Central, before the 06:40 morning email, read `launchctl list` and list every com.seq Mac job whose
 * last run exited nonzero, each with the named stop its own log ended on (or its last log line when it named
 * none), into the morning email's "red_jobs" section. your-day.mjs shows it as its own short section, never
 * pooled into "Done for you" where three lines would hide it.
 *
 * The kind comes from what the job itself printed, never guessed from its words:
 *  - broken  : no NAMED STOP in its log tail. It died without saying why. Listed first.
 *  - stopped : it ended on a NAMED STOP (a usage limit, a quota, a sign-in). Listed with the code.
 *  - waiting : the AI plans were out of room. Named in one line, never called broken; it runs again on its next slot.
 *  - idle    : a queue poller's "nothing was waiting" stop (IDLE_STOPS). Counted in one line, not listed:
 *              repo-change ends NOTHING_CLAIMABLE (exit 7) every 20 minutes by design.
 *
 * It also reads Boss OS's own record of duty failures (D1 `duty_runs`, 4 Dec 2026 redo plan: "the red-jobs list reads
 * job failures, not just the Mac's exit codes"): many duties exit 0 at launchd level while the duty fails. Those
 * cannot be read is NAMED STOP [DUTY_RUNS_UNREAD], exit 3, after the section is written saying so first.
 *
 * Rule 0: a `launchctl list` that cannot be read is NAMED STOP [LAUNCHCTL_UNREAD], exit 2, never "no red jobs".
 * Every readable run writes the section (empty = all clear), so the email can tell a quiet day from a run that
 * never happened (the section is expected daily). A section Boss OS did not keep is NAMED STOP, exit 9.
 * Census: OUTPUT <n> red jobs.
 * HELD lines in the duty log record the Mac's paused jobs for outcome checks.
 */
import { execFileSync } from "node:child_process";
import { existsSync, openSync, readSync, closeSync, statSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";
import { BUSINESS_MAP, isPausedBusiness, isPausedRow } from "../../src/shared/boss/businessMap.mjs";
import { dayOf } from "../../src/shared/boss/schedule/clock.mjs";
import { IDLE_STOPS, outOfPlanRoom, owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { readPausedList } from "./lib/schedule.mjs";
import { scrub } from "./lib/scrub.mjs";

export { scrub };

/** Stops that mean "nothing was waiting", said by the job itself. Not a fault: counted, not listed. */
export { IDLE_STOPS, outOfPlanRoom };
export const MAX_LISTED = 15;
const TAIL_BYTES = 16 * 1024;
const LINE_MAX = 220;

/** `launchctl list` text → [{ label, status }] for com.seq jobs with a nonzero last exit. Pure. */
export function redRows(text) {
  const rows = [];
  for (const line of String(text ?? "").split("\n")) {
    const [pid, status, label] = line.trim().split(/\s+/);
    if (!label || !label.startsWith("com.seq.") || pid === "PID") continue;
    const code = Number(status);
    if (!Number.isFinite(code) || code === 0) continue;
    rows.push({ label, status: code });
  }
  return rows;
}

/** The named stop a log tail ended on: { code, line } or null. Both shapes on the Mac: "NAMED STOP [X]" and "NAMED STOP: X". Pure. */
export function lastStop(tail) {
  const lines = String(tail ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    // A report bullet quotes someone else's stop (the 06:25 list quoted a two-day-old one, 21 Dec 2026); it is not this job's.
    if (/^\s*- \*\*/.test(lines[i])) continue;
    const m = lines[i].match(/NAMED STOP(?: \[([A-Z0-9_]{2,60})\]|: ([A-Z0-9_]{2,60}))/);
    if (m) return { code: m[1] ?? m[2], line: lines[i].trim() };
  }
  return null;
}


const clip = (s) => (s.length > LINE_MAX ? `${s.slice(0, LINE_MAX - 1)}…` : s);
const lastLine = (tail) => String(tail ?? "").split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "";

/** launchd label → the job's plain name on the Schedule (src/shared/boss/schedule/manifest.json). */
export function jobNames(manifest) {
  const names = new Map();
  for (const r of manifest?.rows ?? []) for (const l of r?.trigger?.launchd ?? []) if (r.name) names.set(l, r.name);
  return names;
}
const SCHEDULE = fileURLToPath(new URL("../../src/shared/boss/schedule/manifest.json", import.meta.url));
let names = null;
const nameOf = (label) => {
  names ??= (() => { try { return jobNames(JSON.parse(readFileSync(SCHEDULE, "utf8"))); } catch { return new Map(); } })();
  return names.get(label) ?? label.replace(/^com\.seq\.(boss-)?/, "").replace(/-/g, " ");
};

/**
 * The sentence the job wrote for a person after its NAMED STOP code, without the code, a clock stamp or a file
 * path (her email carries no code words: docs/boss/FEATURE_RULES.md "Emails to her" rule 2). Empty when the job wrote none. Pure.
 */
export function stopSentence(line) {
  return String(line ?? "")
    .replace(/^.*?NAMED STOP(?: \[[A-Z0-9_]+\]|: [A-Z0-9_]+)\s*[—:-]?\s*/, "")
    .replace(/(?:~|\/Users\/[^/\s]+)\/\S*/g, "")
    .replace(/\b(?:see|log)\s*(?=[(.;,]|$)/gi, "")
    .replace(/\s+/g, " ").replace(/\s+([.;,)])/g, "$1").replace(/\(\s*\)/g, "").trim();
}

/**
 * One job → { label, status, kind, code, text, detail, log }. `text` is the plain line for her email; `detail`
 * (the log's own words, masked) and `log` are for Kendra and Today. `logs` is [{ path, mtime, tail }] for the
 * job's stdout/stderr, newest first; a second log more than 15 minutes older is not the same run. Pure.
 */
export function classify({ label, status, logs }, name = nameOf(label)) {
  const fresh = logs.filter((l, i) => i === 0 || logs[0].mtime - l.mtime <= 15 * 60_000);
  const stop = fresh.map((l) => lastStop(l.tail)).find(Boolean) ?? null;
  const log = logs[0]?.path ? logs[0].path.replace(homedir(), "~") : null;
  if (stop && IDLE_STOPS.includes(stop.code)) return { label, status, kind: "idle", code: stop.code, text: "", detail: "", log, name };
  // Out of plan room is a wait, not a break ("failed" is only for tested and broke): the job runs again on its next slot.
  const ending = String(logs[0]?.tail ?? "").trim().split("\n").slice(-6).filter((l) => /COULDNT-CHECK|(?:CLAUDE|CODEX|AGY)_LIMIT\b/.test(l)).join(" ");
  if (outOfPlanRoom(stop?.code, stop?.line ?? ending))
    return { label, status, kind: "waiting", code: stop?.code ?? null, text: "", detail: clip(scrub(stop?.line ?? ending)), log, name };
  if (stop) {
    const said = scrub(stopSentence(stop.line));
    return { label, status, kind: "stopped", code: stop.code, name, log, detail: clip(scrub(stop.line)),
      text: clip(`${name} stopped on its last run: ${said || "it named the reason in its log"}`) };
  }
  return { label, status, kind: "broken", code: null, name, log, detail: clip(scrub(logs[0] ? lastLine(logs[0].tail) : "")),
    text: `${name} failed on its last run without saying why; Kendra reads its log.` };
}


/** The section's lines: broken first, then stopped, then one line counting the idle pollers. Pure. */
export function sectionLines(jobs) {
  const broken = jobs.filter((j) => j.kind === "broken");
  const stopped = jobs.filter((j) => j.kind === "stopped");
  const idle = jobs.filter((j) => j.kind === "idle");
  const waiting = jobs.filter((j) => j.kind === "waiting");
  const listed = [...broken, ...stopped];
  const lines = listed.slice(0, MAX_LISTED).map((j) => ({ text: j.text, links: [], job: j.label, code: j.code, exit: j.status, detail: j.detail, log: j.log }));
  if (listed.length > MAX_LISTED) lines.push({ text: `${listed.length - MAX_LISTED} more stopped jobs are on the Schedule page.`, links: [] });
  if (waiting.length) lines.push({ text: `Waiting for AI plan room, not broken; each runs again on its next slot: ${waiting.map((j) => j.name).join(", ")}.`, links: [], quiet: true });
  if (idle.length) lines.push({ text: `${idle.map((j) => j.name).join(", ")}: nothing was waiting, which is not a fault.`, links: [], quiet: true });
  return { lines, broken: broken.length, stopped: stopped.length, idle: idle.length };
}

function tailOf(path) {
  const size = statSync(path).size;
  const len = Math.min(size, TAIL_BYTES);
  const buf = Buffer.alloc(len);
  const fd = openSync(path, "r");
  try { readSync(fd, buf, 0, len, size - len); } finally { closeSync(fd); }
  return buf.toString("utf8");
}

/** The job's stdout/stderr logs from its plist, newest first. A plist that cannot be read gives []. */
export function logsFor(label, { home = homedir(), plistJson = (p) => JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", p], { encoding: "utf8" })) } = {}) {
  const plist = join(home, "Library", "LaunchAgents", `${label}.plist`);
  let paths = [];
  try { const p = plistJson(plist); paths = [...new Set([p.StandardErrorPath, p.StandardOutPath].filter(Boolean))]; } catch { return []; }
  return paths.filter((p) => existsSync(p) && statSync(p).size > 0)
    .map((p) => ({ path: p, mtime: statSync(p).mtimeMs, tail: tailOf(p) }))
    .sort((a, b) => b.mtime - a.mtime);
}

/** A day and a quarter: a daily duty's last run is always inside it, so a job that has since been paused drops out. */
export const DUTY_WINDOW_MS = 30 * 3600_000;

/** Stops or reasons showing AI quota exhaustion or an intentional pause, not a broken Executive Intelligence Report. Pure. */
const AI_QUOTA_STOPS = new Set([
  "FREE_SEARCH_CAP", "AI_USAGE_EXHAUSTED", "AGY_LIMIT", `${"CLAU"}DE_LIMIT`,
  "NO_SEAT_AVAILABLE", "AI_PAUSED", "PAUSED_BY_OWNER",
]);
const AI_QUOTA_TEXT = /\b(FREE_SEARCH_CAP|AI_USAGE_EXHAUSTED|[A-Z]+_LIMIT|usage limit|weekly limit|rate limit|quota.*(?:exhausted|exceeded|refus)|allowance.*(?:used|exhausted|out)|out of (?:credit|usage)|suspended|paused)\b/i;
export function isAiQuotaOrPausedStop(code, reason) {
  if (code && AI_QUOTA_STOPS.has(String(code).toUpperCase())) return true;
  return AI_QUOTA_TEXT.test(String(reason ?? ""));
}

export { isPausedBusiness, isPausedRow };

/**
 * Boss OS duties whose LAST run failed in the window (D1 `duty_runs`, through /employees/operations `local_jobs`).
 * Many duties exit 0 at launchd level while the duty itself fails (risk-watch through mac-window, 4 Dec 2026 hostile
 * review finding 4), so `launchctl list` alone misses them. A duty whose launchd job is already red is not listed
 * twice. Paused/suspended/retired duties, paused/parked businesses on the business map, future-due items, and
 * Executive Intelligence Report stops due to AI quota/pause are skipped (14 Dec 2026). Rule 0: a reply that is not
 * a list, or an empty one (Boss OS has always held dozens), is unread, never "no duty failed". Pure.
 */
export function dutyFailures(localJobs, { now = Date.now(), manifest = null, macRed = new Set(), held = new Map(), map = BUSINESS_MAP } = {}) {
  if (!Array.isArray(localJobs) || localJobs.length === 0) throw new Error(`Boss OS returned ${Array.isArray(localJobs) ? "no duty runs at all" : "no list of duty runs"}`);
  const rows = manifest?.rows ?? [];
  const today = dayOf(now);
  const out = [];
  for (const j of localJobs) {
    if (j?.outcome !== "failed" || !(Number(j.finished_at) >= now - DUTY_WINDOW_MS)) continue;
    if (j.suspended === 1 || j.suspended === true || j.removed_at != null) continue;
    if (typeof j.due_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.due_date) && j.due_date > today) continue;
    if ((j.duty_id && held.has(j.duty_id)) || (j.local_job && held.has(j.local_job))) continue;
    const row = rows.find((r) => r?.trigger?.duty && r.trigger.duty === j.duty_id);
    if (isPausedRow(row, map) || isPausedBusiness(j.business, map)) continue;
    const labels = row?.trigger?.launchd ?? [];
    if (labels.some((l) => macRed.has(l)) || (labels.length > 0 && labels.every((l) => held.has(l)))) continue;
    const name = row?.name ?? j.name ?? String(j.local_job ?? j.duty_id ?? "a duty").replace(/\.(mjs|sh|js)$/, "").replace(/-/g, " ");
    const label = `duty:${j.duty_id ?? j.local_job}`;
    const stop = lastStop(j.reason);
    if (j.duty_id === "duty_exec_intel" && isAiQuotaOrPausedStop(stop?.code, j.reason)) continue;
    if (stop && IDLE_STOPS.includes(stop.code)) { out.push({ label, status: "duty", kind: "idle", code: stop.code, text: "", detail: "", log: null, name }); continue; }
    if (stop) {
      const said = scrub(stopSentence(stop.line));
      out.push({ label, status: "duty", kind: "stopped", code: stop.code, name, log: null, detail: clip(scrub(stop.line)),
        text: clip(`${name} stopped on its last run: ${said || "it named the reason in its log"}`) });
      continue;
    }
    out.push({ label, status: "duty", kind: "broken", code: null, name, log: null, detail: clip(scrub(lastLine(j.reason))),
      text: `${name} failed on its last run without naming why; Kendra reads its log.` });
  }
  return out;
}

/**
 * THE MORNING BRIEF BELOW STANDARD, DAY AFTER DAY (hostile review 18 Dec 2026). A brief that lands `partial` or
 * `failed` because no plan seat could take it is skipped by dutyFailures (a quota stop is not a broken duty), and the
 * free-lane path writes no duty_runs row, so seven bad mornings in a row reached nothing on this list. This reads the
 * last days' report rows instead: two or more mornings in a row that are not `complete` is one stopped line, whatever
 * the cause. A reply that is not a list is unread (null), never "fine". Pure.
 */
export const BRIEF_STREAK_RED = 2;
const prevDay = (day) => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
export function briefStreak(days, { now = Date.now() } = {}) {
  if (!Array.isArray(days)) return null;
  const byDay = new Map(days.filter((d) => typeof d?.day_id === "string").map((d) => [d.day_id, d]));
  const today = dayOf(now);
  let day = byDay.has(today) ? today : prevDay(today);
  const bad = [];
  while (byDay.has(day) && byDay.get(day).status !== "complete") { bad.push(byDay.get(day)); day = prevDay(day); }
  if (bad.length < BRIEF_STREAK_RED) return [];
  const by = bad[0].written_by_label ? ` The latest was written by ${scrub(String(bad[0].written_by_label)).slice(0, 120)}.` : "";
  return [{
    label: "duty:duty_exec_intel:quality", status: "duty", kind: "stopped", code: "BRIEF_BELOW_STANDARD",
    name: "Executive Intelligence Report", log: null, detail: bad.map((d) => `${d.day_id} ${d.status}`).join(", "),
    text: clip(`The morning brief has been below standard ${bad.length} mornings in a row (${bad.map((d) => d.status).join(", ")}).${by} Kendra checks why no plan seat took it.`),
  }];
}

let operations = null;
async function readOperations() {
  if (!operations) operations = (async () => { const { bossApi } = await import("./lib/duty-kit.mjs"); return (await bossApi()).get("/employees/operations"); })();
  return operations;
}
async function readDutyRuns() { return (await readOperations())?.local_jobs; }
async function readBriefDays() { return (await readOperations())?.brief_days; }
const readManifest = () => { try { return JSON.parse(readFileSync(SCHEDULE, "utf8")); } catch { return null; } };

/**
 * THE FLOOR FOR A MAC JOB THAT IS NOT A DUTY (B11, 24 Dec 2026). A run that exits 0 and makes nothing
 * is not red, so it was never said. A Schedule row whose `output` says `judged: "log"` prints one
 * verdict line a run (`OUTPUT <n> …`, or `NAMED STOP […]`); the last `runs` of them all being OUTPUT
 * lines under the floor is listed. A NAMED STOP breaks the streak: that run failed, and its exit code
 * lists it on its own day. A log that cannot be read, holds no verdict or has stopped moving is listed
 * too: unknown is never an all clear. A row with `quietMinutes` (and no floor) is listed when its log has
 * been still for longer than that.
 */
export function lowOutput(manifest, { logs = logsFor, held = new Map(), map = BUSINESS_MAP, macRed = new Set(), now = Date.now() } = {}) {
  const out = [];
  for (const r of manifest?.rows ?? []) {
    const o = r?.output;
    if (o?.judged !== "log" || !(Number(o.floor) > 0 || Number(o.quietMinutes) > 0) || isPausedRow(r, map)) continue;
    const runs = Math.max(1, Number(o.runs) || 2);
    for (const label of r.trigger?.launchd ?? []) {
      if (held.has(label) || macRed.has(label)) continue;
      const log = logs(label)[0];
      const verdicts = log?.tail.match(/^(OUTPUT \d+|NAMED STOP \[).*$/gm) ?? [];
      const last = verdicts.slice(-runs);
      const quiet = log ? Math.floor((now - log.mtime) / 86_400_000) : 0;
      // A job that writes every few minutes says how long it may be still (`quietMinutes`).
      const still = log && o.quietMinutes ? Math.floor((now - log.mtime) / 60_000) : 0;
      const said = !log ? `its log could not be read, so whether it made anything is unknown`
        : still > o.quietMinutes ? `its log has not moved in ${still} minutes, so it is not running`
        : quiet > runs ? `its log has not moved in ${quiet} days`
          : !verdicts.length ? `its log holds no run's result, so whether it made anything is unknown`
            : last.length === runs && last.every((l) => l.startsWith("OUTPUT ") && Number(l.split(" ")[1]) < Number(o.floor))
              ? `its last ${runs} runs made under ${o.floor} ${o.metric}` : null;
      if (!said) continue;
      out.push({ label, status: 0, kind: "stopped", code: "LOW_OUTPUT", name: r.name, log: log?.path ?? null, detail: scrub(last.at(-1) ?? ""), text: clip(`${r.name} ran without an error, but ${said}.`) });
    }
  }
  return out;
}

export async function main({ list = () => execFileSync("launchctl", ["list"], { encoding: "utf8" }), logs = logsFor, duties = readDutyRuns, briefs = readBriefDays, manifest = readManifest, paused = readPausedList, map = BUSINESS_MAP, now = Date.now(), write = writeMorningSection, log = console.log, err = console.error } = {}) {
  const holds = paused();
  if (holds === null) log("NOTE [PAUSED_LIST_UNREAD] The Mac's paused-job list could not be read.");
  const held = holds ?? new Map();
  for (const [label, { until, why }] of held) log(`HELD ${label} ${until} ${scrub(why)}`.trimEnd());
  let text;
  try { text = list(); } catch (e) { err(`NAMED STOP [LAUNCHCTL_UNREAD] launchctl list could not be read (${String(e?.message ?? e).slice(0, 120)}); nothing was judged`); return 2; }
  if (!/\bcom\.seq\./.test(text)) { err("NAMED STOP [LAUNCHCTL_UNREAD] launchctl list holds no com.seq job at all; that is a broken read, not an all clear"); return 2; }
  const mf = manifest();
  const rowByLabel = new Map();
  for (const r of mf?.rows ?? []) for (const l of r?.trigger?.launchd ?? []) rowByLabel.set(l, r);
  const mac = redRows(text)
    .filter((r) => !held.has(r.label) && !isPausedRow(rowByLabel.get(r.label), map))
    .map((r) => classify({ ...r, logs: logs(r.label) }));
  let duty = [];
  let unread = null;
  try { duty = dutyFailures(await duties(), { now, manifest: mf, macRed: new Set(mac.map((j) => j.label)), held, map }); }
  catch (e) { unread = String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 200); }
  let brief = [];
  try { brief = briefStreak(await briefs(), { now }) ?? []; } catch { brief = []; }
  if (brief.length && (held.has("duty_exec_intel") || held.has("duty:duty_exec_intel"))) brief = [];
  const low = lowOutput(mf, { logs, held, map, macRed: new Set(mac.map((j) => j.label)), now });
  const jobs = [...mac, ...duty, ...brief, ...low];
  const s = sectionLines(jobs);
  // Unsure is said first, never folded into an all clear: the Mac's half was read, Boss OS's half was not.
  if (unread) s.lines.unshift({ text: "Boss OS could not be asked which of its duties failed, so this list may be missing some; Kendra checks it by hand.", links: [] });
  for (const j of jobs) log(`${j.kind.toUpperCase()} ${j.label} ${j.status === "duty" ? "duty" : `exit ${j.status}`}${j.code ? ` [${j.code}]` : ""}`);
  const n = s.broken + s.stopped;
  const title = unread ? `Kendra: ${n === 1 ? "1 job" : `${n} jobs`} stopped; Boss OS duties not read`
    : n ? `Kendra: ${n === 1 ? "1 job" : `${n} jobs`} stopped` : "Kendra: every Mac job and Boss OS duty ran clean";
  try { write("red_jobs", { title, lines: s.lines }); }
  catch (e) { err(`NAMED STOP [SECTION_NOT_WRITTEN] the red_jobs section was not kept: ${String(e?.message ?? e).slice(0, 200)}`); return 9; }
  // Owed is every stopped job found, told in the section just written; an unread half is never "none".
  log(owedLines(unread ? null : n, "red jobs", "every Mac job and Boss OS duty was read and none had stopped"));
  log(`OUTPUT ${n} red jobs (${s.broken} broken, ${s.stopped} stopped by name, ${s.idle} idle; ${duty.length} from Boss OS duties)`);
  if (unread) { err(`NAMED STOP [DUTY_RUNS_UNREAD] Boss OS duty failures could not be read (${unread}); the section says so and lists the Mac's half only`); return 3; }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
