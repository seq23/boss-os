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
 *  - idle    : a queue poller's "nothing was waiting" stop (IDLE_STOPS). Counted in one line, not listed:
 *              repo-change ends NOTHING_CLAIMABLE (exit 7) every 20 minutes by design.
 *
 * Rule 0: a `launchctl list` that cannot be read is NAMED STOP [LAUNCHCTL_UNREAD], exit 2, never "no red jobs".
 * Every readable run writes the section (empty = all clear), so the email can tell a quiet day from a run that
 * never happened (the section is expected daily). A section Boss OS did not keep is NAMED STOP, exit 9.
 * Census: OUTPUT <n> red jobs.
 */
import { execFileSync } from "node:child_process";
import { existsSync, openSync, readSync, closeSync, statSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";

/** Stops that mean "nothing was waiting", said by the job itself. Not a fault: counted, not listed. */
export const IDLE_STOPS = Object.freeze(["NOTHING_CLAIMABLE", "NOTHING_WAITING", "NO_HUNT_QUEUED"]);  // the on-demand buyer hunt polls too (seen 4 Dec 2026)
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
    const m = lines[i].match(/NAMED STOP(?: \[([A-Z0-9_]{2,60})\]|: ([A-Z0-9_]{2,60}))/);
    if (m) return { code: m[1] ?? m[2], line: lines[i].trim() };
  }
  return null;
}

/** Secrets and addresses never reach her email: long tokens and email addresses are masked. Pure. */
export function scrub(text) {
  return String(text ?? "")
    .replace(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g, "[address]")
    .replace(/\b(?:sk|pk|rk|ghp|gho|ghs|github_pat|xox[abpr])[-_][A-Za-z0-9_-]{8,}/g, "[secret]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[secret]");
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
 * path (her email carries no code words: CLAUDE.md "Emails to her" rule 2). Empty when the job wrote none. Pure.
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
  const listed = [...broken, ...stopped];
  const lines = listed.slice(0, MAX_LISTED).map((j) => ({ text: j.text, links: [], job: j.label, code: j.code, exit: j.status, detail: j.detail, log: j.log }));
  if (listed.length > MAX_LISTED) lines.push({ text: `${listed.length - MAX_LISTED} more stopped jobs are on the Schedule page.`, links: [] });
  if (idle.length) lines.push({ text: `${idle.map((j) => j.name).join(", ")}: nothing was waiting, which is not a fault.`, links: [] });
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

export function main({ list = () => execFileSync("launchctl", ["list"], { encoding: "utf8" }), logs = logsFor, write = writeMorningSection, log = console.log, err = console.error } = {}) {
  let text;
  try { text = list(); } catch (e) { err(`NAMED STOP [LAUNCHCTL_UNREAD] launchctl list could not be read (${String(e?.message ?? e).slice(0, 120)}); nothing was judged`); return 2; }
  if (!/\bcom\.seq\./.test(text)) { err("NAMED STOP [LAUNCHCTL_UNREAD] launchctl list holds no com.seq job at all; that is a broken read, not an all clear"); return 2; }
  const jobs = redRows(text).map((r) => classify({ ...r, logs: logs(r.label) }));
  const s = sectionLines(jobs);
  for (const j of jobs) log(`${j.kind.toUpperCase()} ${j.label} exit ${j.status}${j.code ? ` [${j.code}]` : ""}`);
  try { write("red_jobs", { title: s.broken + s.stopped ? `Kendra: ${s.broken + s.stopped === 1 ? "1 Mac job" : `${s.broken + s.stopped} Mac jobs`} stopped` : "Kendra: every Mac job ran clean", lines: s.lines }); }
  catch (e) { err(`NAMED STOP [SECTION_NOT_WRITTEN] the red_jobs section was not kept: ${String(e?.message ?? e).slice(0, 200)}`); return 9; }
  log(`OUTPUT ${s.broken + s.stopped} red jobs (${s.broken} broken, ${s.stopped} stopped by name, ${s.idle} idle)`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(main());
