/**
 * The detached half of `ship` (ship.mjs): wait for the checks, then `~/bin/land <pr> --owner="<her words>"`, and
 * write the task sheet line `land_status` and `ship_status` read. land merges, deploys and starts post-land-check.
 * `land-after` has no --owner, so this is its counterpart for a land on her words.
 *
 *   node ship-run.mjs <pr> <head sha> <tasks dir> <her words> [repo]
 *
 * Without a repo it is Simone's (boss-os). With one it is Noelle's ship of her own pull request there.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HELPER_MARKER, HELPER_REFUSAL } from "../lib/helper-guard.mjs";
import { HER_REPOS } from "../noelle-guard.mjs";

export const PROJECT = "seq23/boss-os";

/** Whose ship this is: the repository, the task sheet's name and the checkout land runs in. */
export function runOf(pr, repo) {
  return repo ? { project: `seq23/${repo}`, slug: `noelle-${repo}-pr-${pr}`, checkout: repo }
    : { project: PROJECT, slug: `simone-pr-${pr}`, checkout: "boss-os" };
}

/** Line 1 of the sheet, in land-after's own shape, so one reader serves both. */
export function writeSheet(tasksDir, pr, head, state, step, now = new Date(), repo) {
  const { project, slug } = runOf(pr, repo);
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(join(tasksDir, `${slug}.md`),
    `STATUS: ${state} ${project}#${pr} ${head.slice(0, 12)} ${now.toISOString().slice(0, 10)} — ${step}\n`);
}

/**
 * `run(command, args, timeoutMs)` returns { status, out }. A check that cannot be read, a head that moved and a
 * refusing land all end FAIL: nothing here ends PASS unless land exited 0.
 */
export function shipRun({ pr, head, tasksDir, words, repo }, { run, log, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }) {
  const { project } = runOf(pr, repo);
  const end = (state, step) => { writeSheet(tasksDir, pr, head, state, step, new Date(), repo); return state; };
  const fail = (step) => end("FAIL", `${step}; log ${log}`);
  // land takes its repository from the folder it runs in: a checkout of another one would land another PR.
  if (repo) {
    const origin = run("git", ["remote", "get-url", "origin"], 60_000);
    const named = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/.exec(origin.out)?.[1];
    if (origin.status !== 0 || named !== project) return fail(`the checkout for ${project} could not be confirmed`);
  }
  // Checks may not be registered in the first moments after a push: ask again for ten minutes.
  let checks;
  for (let tries = 0; tries < 20; tries++) {
    checks = run("gh", ["pr", "checks", String(pr), "--repo", project, "--watch", "--fail-fast"], 45 * 60_000);
    if (checks.status === 0 || !/no checks reported/i.test(checks.out)) break;
    sleep(30_000);
  }
  if (checks.status !== 0) return fail("the checks are not green");
  const now = run("gh", ["pr", "view", String(pr), "--repo", project, "--json", "headRefOid", "-q", ".headRefOid"], 60_000);
  if (now.status !== 0 || now.out.trim() !== head) return fail("the pull request's head could not be confirmed");
  const landed = run(join(homedir(), "bin", "land"), [String(pr), `--owner=${words}`], 90 * 60_000);
  if (landed.status === 69) return fail("land is waiting for the Mac test; ship again when it has finished");
  if (landed.status !== 0) return fail("land refused or failed");
  return end("PASS", "landed and deployed on her words; land started post-land-check, its verdict goes on the PR");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Only Simone's or Noelle's ship starts this, after it reads her yes. A helper is never ship (25 Dec 2026).
  if (process.env[HELPER_MARKER]) {
    console.error(`REFUSED: ${HELPER_REFUSAL}`);
    process.exit(2);
  }
  const [number, head, tasksDir, words, repo] = process.argv.slice(2);
  const pr = Number(number);
  if (repo !== undefined && !HER_REPOS.includes(repo)) {
    console.error("REFUSED: not a repository Noelle ships in");
    process.exit(2);
  }
  const { slug, checkout } = runOf(pr, repo);
  const logs = join(tasksDir, "logs");
  mkdirSync(logs, { recursive: true });
  const log = join(logs, `${slug}-ship.log`);
  const fd = openSync(log, "a", 0o600);
  const run = (command, args, timeout) => {
    const done = spawnSync(command, args, {
      cwd: join(homedir(), "GitHub", checkout), encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, LAND_TASK: slug,
        PATH: `${join(homedir(), "bin")}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` },
    });
    const out = `${done.stdout ?? ""}${done.stderr ?? ""}`;
    writeFileSync(fd, `$ ${command} ${args[0]} ${args[1] ?? ""}\n${out}\n`);
    return { status: done.status ?? 1, out };
  };
  try { shipRun({ pr, head, tasksDir, words, repo }, { run, log }); }
  catch (error) {
    writeFileSync(fd, `ship-run stopped: ${error?.message ?? error}\n`);
    writeSheet(tasksDir, pr, head, "FAIL", `the ship run stopped; log ${log}`, new Date(), repo);
    process.exitCode = 1;
  }
}
