/**
 * The detached half of `ship` (ship.mjs): wait for the checks, then `~/bin/land <pr> --owner="<her words>"`, and
 * write the task sheet line `land_status` and `ship_status` read. land merges, deploys and starts post-land-check.
 * `land-after` has no --owner, so this is its counterpart for a land on her words.
 *
 *   node ship-run.mjs <pr> <head sha> <tasks dir> <her words>
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, openSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { HELPER_MARKER, HELPER_REFUSAL } from "../lib/helper-guard.mjs";

export const PROJECT = "seq23/boss-os";

/** Line 1 of the sheet, in land-after's own shape, so one reader serves both. */
export function writeSheet(tasksDir, pr, head, state, step, now = new Date()) {
  mkdirSync(tasksDir, { recursive: true });
  writeFileSync(join(tasksDir, `simone-pr-${pr}.md`),
    `STATUS: ${state} ${PROJECT}#${pr} ${head.slice(0, 12)} ${now.toISOString().slice(0, 10)} — ${step}\n`);
}

/**
 * `run(command, args, timeoutMs)` returns { status, out }. A check that cannot be read, a head that moved and a
 * refusing land all end FAIL: nothing here ends PASS unless land exited 0.
 */
export function shipRun({ pr, head, tasksDir, words }, { run, log, sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) }) {
  const end = (state, step) => { writeSheet(tasksDir, pr, head, state, step); return state; };
  const fail = (step) => end("FAIL", `${step}; log ${log}`);
  // Checks may not be registered in the first moments after a push: ask again for ten minutes.
  let checks;
  for (let tries = 0; tries < 20; tries++) {
    checks = run("gh", ["pr", "checks", String(pr), "--repo", PROJECT, "--watch", "--fail-fast"], 45 * 60_000);
    if (checks.status === 0 || !/no checks reported/i.test(checks.out)) break;
    sleep(30_000);
  }
  if (checks.status !== 0) return fail("the checks are not green");
  const now = run("gh", ["pr", "view", String(pr), "--repo", PROJECT, "--json", "headRefOid", "-q", ".headRefOid"], 60_000);
  if (now.status !== 0 || now.out.trim() !== head) return fail("the pull request's head could not be confirmed");
  const landed = run(join(homedir(), "bin", "land"), [String(pr), `--owner=${words}`], 90 * 60_000);
  if (landed.status === 69) return fail("land is waiting for the Mac test; ship again when it has finished");
  if (landed.status !== 0) return fail("land refused or failed");
  return end("PASS", "landed and deployed on her words; land started post-land-check, its verdict goes on the PR");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // Only Simone's ship starts this, after it reads her yes. Her helper is never ship (25 Dec 2026).
  if (process.env[HELPER_MARKER]) {
    console.error(`REFUSED: ${HELPER_REFUSAL}`);
    process.exit(2);
  }
  const [number, head, tasksDir, words] = process.argv.slice(2);
  const pr = Number(number);
  const logs = join(tasksDir, "logs");
  mkdirSync(logs, { recursive: true });
  const log = join(logs, `simone-pr-${pr}-ship.log`);
  const fd = openSync(log, "a", 0o600);
  const run = (command, args, timeout) => {
    const done = spawnSync(command, args, {
      cwd: join(homedir(), "GitHub", "boss-os"), encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, LAND_TASK: `simone-pr-${pr}`,
        PATH: `${join(homedir(), "bin")}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin` },
    });
    const out = `${done.stdout ?? ""}${done.stderr ?? ""}`;
    writeFileSync(fd, `$ ${command} ${args[0]} ${args[1] ?? ""}\n${out}\n`);
    return { status: done.status ?? 1, out };
  };
  try { shipRun({ pr, head, tasksDir, words }, { run, log }); }
  catch (error) {
    writeFileSync(fd, `ship-run stopped: ${error?.message ?? error}\n`);
    writeSheet(tasksDir, pr, head, "FAIL", `the ship run stopped; log ${log}`);
    process.exitCode = 1;
  }
}
