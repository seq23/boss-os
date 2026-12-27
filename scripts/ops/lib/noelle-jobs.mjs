#!/usr/bin/env node
/**
 * HER OWN MAC JOBS (27 Dec 2026, rule full-agents; the owner: "ill have noelle turn it back on and itrun under her
 * purview"): `noelle-tool job <status|log|on|off|test> <label> ["why"]`, run by her broker outside her sandbox, so her
 * switch (off or unreadable = refused) holds it like every other verb.
 *
 * Only the labels in NOELLE_JOBS, matched whole. There is no launchctl passthrough: `status` asks launchd about that one
 * label, and `on` / `off` go through ~/bin/pause-job, the one door agents use (the pause list, read back). `test` makes
 * ONE video with the maker, never uploads, holds the maker's own lock so it cannot run beside the Friday batch, and
 * runs on its own so no shell timeout can cut it; its verdict is the last line of the job's log. The uploader has no
 * test: running it would post publicly.
 */
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, rmdirSync, fstatSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const NOELLE_JOBS = Object.freeze({
  "com.seq.yt-comparison-flow": Object.freeze({
    what: "the Local Girl video maker (Google Flow, Fridays)", root: ["Work", "yt-comparison"], log: "flow-weekly.log", lock: ".lock-flow",
    test: Object.freeze([["/bin/bash", "scripts/start-studio-chrome.sh"], ["node", "scripts/run-all-300.mjs", "--skip-youtube", "--limit", "1"]]),
  }),
  "com.seq.yt-comparison-youtube": Object.freeze({
    what: "the Local Girl daily YouTube upload", root: ["Work", "yt-comparison"], log: "youtube-daily.log", lock: ".lock-youtube", test: null,
  }),
});
export const JOB_ACTIONS = Object.freeze(["status", "log", "on", "off", "test"]);
export const LOG_LINES = 80;
export const LOG_CHARS = 6000;
export const TEST_STEP_MS = 40 * 60_000;
const PATH = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin";

const stop = (code, why, exit = 2) => ({ code: exit, out: `NAMED STOP [${code}] ${why}\nOUTPUT 0` });
const ok = (text) => ({ code: 0, out: `${text}\nOUTPUT 1` });
const names = () => Object.keys(NOELLE_JOBS).join(", ");

/** A command run to its end: { code, out }. Never a shell. */
function sh(cmd, args) {
  try { return { code: 0, out: execFileSync(cmd, args, { encoding: "utf8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] }) }; }
  catch (e) { return { code: typeof e.status === "number" ? e.status : 3, out: `${e.stdout ?? ""}${e.stderr ?? ""}` || String(e.code ?? e.message) }; }
}

const paths = (job, home) => {
  const root = join(home, ...job.root);
  return { root, logs: join(root, "logs"), log: join(root, "logs", job.log), lock: join(root, job.lock) };
};

/** The end of the job's own log. A log that resolves outside the job's log folder is never read. */
function tail(job, home) {
  const p = paths(job, home);
  let real, folder;
  try { real = realpathSync(p.log); folder = realpathSync(p.logs); } catch { return null; }
  if (!real.startsWith(folder + sep)) return null;
  const fd = openSync(real, "r");
  try {
    const { size } = fstatSync(fd);
    const want = Math.min(size, LOG_CHARS * 4);
    const buf = Buffer.alloc(want);
    readSync(fd, buf, 0, want, size - want);
    return buf.toString("utf8").split("\n").slice(-LOG_LINES).join("\n").slice(-LOG_CHARS).trim();
  } finally { closeSync(fd); }
}

/** Is this label on the pause list? "unknown" when the list cannot be read: never "running". */
function pauseLine(label, home) {
  const list = join(home, ".config", "paused-jobs.tsv");
  if (!existsSync(list)) return "not on the pause list";
  try {
    const line = readFileSync(list, "utf8").split("\n").filter((l) => l.split("\t")[0] === label).at(-1);
    return line ? `PAUSED (${line.split("\t").slice(1).join(" · ")})` : "not on the pause list";
  } catch { return "unknown: the pause list could not be read"; }
}

function startDetached(label) {
  spawn(process.execPath, [fileURLToPath(import.meta.url), "__test", label], { detached: true, stdio: "ignore" }).unref();
}

/** argv is [action, label, why?]. deps (tests): home, run(cmd, args), start(label). */
export function runJob(argv, { home = homedir(), run = sh, start = startDetached } = {}) {
  const [action, label, why] = argv;
  if (!JOB_ACTIONS.includes(action)) return stop("JOB_ACTION", `job <${JOB_ACTIONS.join("|")}> <label>`);
  if (typeof label !== "string" || !Object.hasOwn(NOELLE_JOBS, label)) return stop("JOB_NOT_YOURS", `"${String(label ?? "").slice(0, 80)}" is not one of your Mac jobs (${names()})`);
  if (why !== undefined && action !== "off") return stop("JOB_SHAPE", `only "off" takes a reason`);
  const job = NOELLE_JOBS[label];
  const p = paths(job, home);

  if (action === "status") {
    const seen = run("/bin/launchctl", ["print", `gui/${process.getuid()}/${label}`]);
    const loaded = seen.code === 0 ? "loaded" : /Could not find service/i.test(seen.out) ? "not loaded" : "unknown (launchd did not answer)";
    return ok(`${label}: ${job.what}\nlaunchd: ${loaded}\npause list: ${pauseLine(label, home)}\nrunning now: ${existsSync(p.lock) ? "yes (its lock is held)" : "no"}`);
  }
  if (action === "log") {
    const text = tail(job, home);
    return text === null ? stop("JOB_LOG_UNREAD", `${job.log} could not be read; that is unknown, not quiet`, 3) : ok(text || "(the log is empty)");
  }
  if (action === "on" || action === "off") {
    const door = join(home, "bin", "pause-job");
    const reason = `Noelle switched it off${why ? `: ${String(why).replace(/\s+/g, " ").trim().slice(0, 200)}` : ""}`;
    const done = run(door, action === "on" ? ["--resume", label] : [label, "manual", reason]);
    const last = done.out.trim().split("\n").slice(-3).join("\n");
    return done.code === 0 ? ok(last || `${label} ${action}`) : stop("JOB_SWITCH_FAILED", `${label} is not proven ${action}: ${last}`, done.code);
  }
  if (!job.test) return stop("JOB_NO_TEST", `a test run of ${job.what} would post publicly; read its log instead`);
  try { mkdirSync(p.lock); } catch (e) {
    return e.code === "EEXIST" ? stop("JOB_BUSY", `${job.what} is already running (${job.lock}); read its log`) : stop("JOB_LOCK", `the lock could not be taken (${e.code}); nothing ran`, 3);
  }
  try { start(label); } catch (e) {
    rmdirSync(p.lock);
    return stop("JOB_TEST_NOT_STARTED", e.message, 3);
  }
  return ok(`one test video started (no upload). It runs on its own; its verdict is the last line of \`job log ${label}\`.`);
}

/**
 * The detached half of `test`: the maker's steps, then one verdict line, then the lock is let go. The maker exits 0
 * when a single video fails, so the exit code alone never passes: a video must have been picked, the summary printed,
 * and no FAIL or NAMED STOP line written.
 */
export function testVerdict(codes, output) {
  if (codes.some((c) => c !== 0) || /^.*\bFAIL \S+:|NAMED STOP/m.test(output)) return "NOELLE TEST FAILED: read the lines above";
  if (!/ALL-300 SUMMARY:/.test(output)) return "NOELLE TEST UNKNOWN: the maker printed no summary";
  if (!/^\[R\d+ /m.test(output)) return "NOELLE TEST MADE NOTHING: no video was left to make";
  return "NOELLE TEST PASSED: one video made, nothing uploaded";
}

export function workTest(label, { home = homedir(), spawnStep } = {}) {
  const job = NOELLE_JOBS[label];
  if (!job?.test) return null;
  const p = paths(job, home);
  const env = { HOME: home, PATH, USER: process.env.USER ?? "", TMPDIR: process.env.TMPDIR ?? "/tmp", LANG: "en_US.UTF-8" };
  const step = spawnStep ?? (([cmd, ...args]) => {
    try { return { code: 0, out: execFileSync(cmd, args, { cwd: p.root, env, encoding: "utf8", timeout: TEST_STEP_MS, maxBuffer: 20_000_000, stdio: ["ignore", "pipe", "pipe"] }) }; }
    catch (e) { return { code: typeof e.status === "number" ? e.status : 3, out: `${e.stdout ?? ""}${e.stderr ?? ""}${e.status == null ? `\n${e.message}` : ""}` }; }
  });
  mkdirSync(dirname(p.log), { recursive: true });
  const say = (text) => appendFileSync(p.log, `${text}\n`);
  const codes = [];
  let output = "";
  let verdict = "NOELLE TEST FAILED: it did not finish";
  try {
    say(`${new Date().toISOString()} NOELLE TEST START (one video, no upload)`);
    for (const command of job.test) {
      const done = step(command);
      codes.push(done.code);
      output += `${done.out}\n`;
      say(done.out.trim());
      if (done.code !== 0) break;
    }
    verdict = testVerdict(codes, output);
  } finally {
    say(`${new Date().toISOString()} ${verdict}`);
    rmdirSync(p.lock);
  }
  return verdict;
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [first, ...rest] = process.argv.slice(2);
  if (first === "__test") workTest(rest[0]);
  else {
    const done = runJob([first, ...rest]);
    console.log(done.out);
    process.exitCode = done.code;
  }
}
