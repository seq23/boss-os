#!/usr/bin/env node
/**
 * `npm run schedule:check` — the Schedule (src/shared/boss/schedule/manifest.json) against everything
 * that really fires, on her Mac:
 *   - the live Boss OS duties (GET /api/boss/duties/all, through the vault for the passcode);
 *   - every com.seq.*, com.howweknow.* and ventures.westpeek.* plist launchd holds, each Hour moved
 *     back from the Mac's zone to Central (so a plist that bypassed the Central pinning shows up as
 *     an hour early);
 *   - every GitHub Actions and Cloudflare cron on the default branch of every repo of hers that is not
 *     a client's (gh repo list; a repo with no checkout here is read through the GitHub API).
 * Exit 0: every job has a row and every row's time is the real time. Exit 1: problems, by name.
 * Exit 2: nothing could be checked. Lines of the approved week still waiting on another repo's move
 * are printed as WAITING, never passed silently.
 *
 *   npm run schedule:check                 # everything
 *   npm run schedule:check -- --no-duties  # without the Boss OS API (no vault prompt)
 *   npm run schedule:check -- --github     # the repos only, as .github/workflows/job-schedule-check.yml runs it
 *                                          # each day: no duties, no launchd (GitHub cannot see her Mac)
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { categoryOf } from "../../src/shared/boss/repos/categories.mjs";
import { isPublicRepo } from "./landing-times.mjs";
import { readRepoCategories } from "./lib/repo-categories.mjs";
import {
  candidateRepos, chicagoOffset, disabledWorkflows, dutyProblems, installedJobs, launchdProblems, launchdPausedProblems,
  readPausedList, readSchedule, unloadedLabels, repoCronFiles, repoCronFilesApi, repoProblems, scheduleCategoryProblems, scheduleRepoDir,
  shapeProblems, unseenRepoProblems, weekProblems,
} from "./lib/schedule.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const OWNER = "seq23";
const m = readSchedule(ROOT);
const problems = [...shapeProblems(m)];
let checked = 0;
const onGithub = process.argv.includes("--github");
// Without the categories a friends' repo cannot be told from hers, and this run's log may be public: stop first.
const cats = readRepoCategories();
if (cats.problem) {
  console.error(`NAMED STOP [NO_REPO_CATEGORIES] ${cats.problem}; nothing was checked.`);
  process.exit(2);
}

// ─── Duties, live ────────────────────────────────────────────────────────────
/** /duties/all speaks in choices ("weekly:2", "custom" + words); turn one back into a duty row. */
export function dutyFromApi(d) {
  const c = String(d.choice ?? "");
  const base = { id: d.id, name: d.name, local_hour: d.local_hour, local_minute: d.local_minute, removed: d.removed };
  if (c === "monthly") return { ...base, cadence: "monthly" };
  if (c.startsWith("weekly:")) return { ...base, cadence: "weekly", weekday: Number(c.slice(7)) };
  if (c === "weekdays") return { ...base, cadence: "daily", weekdays: "[1,2,3,4,5]" };
  if (c === "custom") {
    const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const days = names.map((n, i) => (new RegExp(n, "i").test(d.schedule_words ?? "") ? i : -1)).filter((i) => i >= 0);
    return { ...base, cadence: "daily", weekdays: JSON.stringify(days) };
  }
  return { ...base, cadence: "daily" };
}
if (!onGithub && !process.argv.includes("--no-duties")) {
  try {
    const { bossApi } = await import("./lib/duty-kit.mjs");
    const api = await bossApi();
    const duties = (await api.get("/duties/all")).duties.map(dutyFromApi);
    problems.push(...dutyProblems(m, duties));
    checked += duties.length;
    console.log(`duties: ${duties.length} live`);
  } catch (e) {
    problems.push(`the live duties could not be read (${String(e?.message ?? e).slice(0, 120)}); run through the vault: npm run vault:run -- npm run schedule:check`);
  }
}

// ─── launchd, as installed ───────────────────────────────────────────────────
if (onGithub) console.log("NOT CHECKED duties and her Mac's launchd jobs: GitHub cannot see them (npm run schedule:check on the Mac)");
else {
  const jobs = installedJobs();
  problems.push(...launchdProblems(m, jobs), ...launchdPausedProblems(m, jobs, readPausedList()));
  const lctl = (...a) => { try { return execFileSync("launchctl", a, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
  for (const u of unloadedLabels(m, jobs, lctl("list"), lctl("print-disabled", `gui/${process.getuid()}`) ?? "")) {
    problems.push(u.state === "unknown"
      ? `launchd ${u.label}: launchctl list could not be read, so whether it is loaded is unknown`
      : `launchd ${u.label} is installed on this Mac and launchd has not loaded it, so it never fires (bash scripts/ops/install-agent-launchd.sh)`);
  }
  checked += Object.keys(jobs).length;
  console.log(`launchd: ${Object.keys(jobs).length} jobs`);
  for (const r of m.rows.filter((row) => row.notInstalled)) console.log(`NOT INSTALLED ${r.id}: ${r.paused}`);
}

// ─── Crons in every repo of hers ─────────────────────────────────────────────
const named = [...new Set(m.rows.map((r) => r.trigger?.repo).filter(Boolean))];
let listed = [];
try { listed = candidateRepos(OWNER, named); } catch (e) { problems.push(`could not check the repos (gh repo list failed: ${String(e?.message ?? e).split("\n")[0].slice(0, 80)})`); }
// A repo in no category may be a friend's: it is named, and nothing inside it is read or printed.
const repos = listed.filter((r) => categoryOf(r, cats));
for (const r of listed) if (!categoryOf(r, cats)) problems.push(`${r} is in no repo category, so it was not read (add it to src/shared/boss/maps/repos.json)`);
const offset = chicagoOffset();
const read = repoProblems(m, repos, {
  offset,
  disabledOf: (repo) => disabledWorkflows(OWNER, repo),
  filesOf: (repo, disabled) => (!onGithub && scheduleRepoDir(repo, ROOT) ? repoCronFiles(repo, ROOT, { disabled }) : repoCronFilesApi(OWNER, repo, { disabled })),
});
problems.push(...read.problems);
const unseen = listed.length ? await unseenRepoProblems(m, listed, { onGithub, isPublic: (repo) => isPublicRepo(OWNER, repo) }) : { problems: [], notes: [] };
problems.push(...unseen.problems);
for (const n of unseen.notes) console.log(n);
problems.push(...scheduleCategoryProblems(m, repos));
checked += read.files;
console.log(`repos: ${repos.length} read, ${read.files} scheduled files (Central is UTC${offset})`);
console.log(owedLines(read.files, "scheduled_files_checked"));
console.log(`OUTPUT ${read.files} scheduled_files_checked`);

// ─── The approved week ───────────────────────────────────────────────────────
const week = weekProblems(m);
problems.push(...week.problems);

if (checked === 0 || (onGithub && read.files === 0)) {
  console.error("NAMED STOP [SCHEDULE_NOTHING_CHECKED] no duty, plist or repo could be read.");
  process.exit(2);
}
for (const p of week.pending) console.log(`  WAITING ${p}`);
if (problems.length) {
  console.error(problems.map((p) => `  ${p}`).join("\n"));
  console.error(`NAMED STOP [SCHEDULE_DRIFT] ${problems.length} problem(s): the Schedule page does not match what runs.`);
  process.exit(1);
}
console.log(`Schedule: ${m.rows.length} rows; ${onGithub || unseen.notes.length ? "every job this run could read" : "every job"} has a row and runs when the page says.${week.pending.length ? ` ${week.pending.length} line(s) of the week wait on another repo's move.` : ""}`);
