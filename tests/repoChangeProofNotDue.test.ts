/**
 * A POST-LAND CHECK THAT IS NOT DUE YET IS NOT TESTED, NOT FAILED. The real runner (scripts/ops/repo-change.mjs) is run
 * against a local stand-in for Boss OS with a stub `claude` that writes the land result. The step's exit code decides:
 * 75 is not tested (no rework, run again later), any other non-zero is a failure. Nothing here calls a model, the
 * network or a mailer.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { phaseCount } from "../scripts/ops/repo-change.mjs";
import { workLines } from "../src/shared/boss/supervision/owed.mjs";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const STEP = "bin/prove-live";
const claimRow = {
  id: "rc_notdue", task_id: "tsk_notdue", phase: "land", repo: "how-we-know", instruction: "Invented change.", rework_count: 0,
  origin: "repair", repair_kind: "red_check", constraints: [], asks: [], decided: [], post_land_command: STEP,
  pr_url: "https://github.com/seq23/how-we-know/pull/1", pr_number: 1, checks_green_at: 1, answered_at: 1, answers_text: "approved",
  publish_ready: 1, model: "test-model", max_turns: 5,
};

/** A second change in the same run, which stops: its session leaves no result behind. */
const stoppedRow = { ...claimRow, id: "rc_stopped", task_id: "tsk_stopped", pr_number: 2, pr_url: "https://github.com/seq23/how-we-know/pull/2" };

/**
 * One tick of the real runner on a land claim whose post-land step exits `rc`. Returns what it posted. With
 * `besideAStop` that change lands from the CI watch (never on the claimable list) and the second change then stops.
 */
async function tick(home: string, rc: unknown, output: string, { besideAStop = false, nextCheckAt = Date.UTC(2030, 0, 1) as unknown, noStep = false } = {}) {
  const bin = path.join(home, "bin");
  const work = path.join(home, "work", claimRow.id);
  mkdirSync(bin, { recursive: true });
  // The runner knows a checkout by its .git folder.
  mkdirSync(path.join(home, "repos", "how-we-know", ".git"), { recursive: true });
  writeFileSync(path.join(home, "repos", "how-we-know", "RUNBOOK.md"), "# Invented runbook\n");
  const row = noStep ? { ...claimRow, post_land_command: null } : claimRow;
  const result = { merge_sha: "abc1234", needs_secrets: [], live_proof: {}, ...(noStep ? {} : { post_land: { command: STEP, rc, output_tail: output, proof: null } }) };
  writeFileSync(path.join(home, "result.json"), JSON.stringify(result));
  writeFileSync(path.join(bin, "claude"), `#!/bin/bash\nprintf '%s' "$2" > "${home}/prompt.txt"\ncp "${home}/result.json" "${work}/land.json"\n`);
  chmodSync(path.join(bin, "claude"), 0o755);
  writeFileSync(path.join(bin, "gh"), `#!/bin/bash\n[ "$1 $2" = "pr checks" ] && { echo '[{"name":"ci","state":"SUCCESS","bucket":"pass"}]'; exit 0; }\n[ "$1 $2" = "pr view" ] && { echo '{"state":"MERGED","mergeCommit":{"oid":"abc1234"}}'; exit 0; }\nexit 1\n`);
  chmodSync(path.join(bin, "gh"), 0o755);

  const posts: { path: string; body: any }[] = [];
  let claimed = false;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const url = req.url ?? "";
      if (req.method === "POST" && url.includes("/repo-changes/")) posts.push({ path: url.split("/").pop()!, body: JSON.parse(raw || "{}") });
      const data = url.endsWith("/claimable")
        ? besideAStop ? { claimable: [{ id: stoppedRow.id, phase: "land" }], waiting: [{ id: claimRow.id, phase: "landing" }] }
          : { claimable: claimed ? [] : [{ id: claimRow.id, phase: "land" }], waiting: [] }
        : url.endsWith(`/${claimRow.id}`) ? { ...row, phase: "landing" }
        : url.endsWith("/checks") ? { phase: "land" }
        : url.endsWith(`/${stoppedRow.id}/claim`) ? stoppedRow
        : url.endsWith("/claim") ? (claimed = true, row)
        : url.endsWith("/not-tested") ? { times_not_tested: 1, next_check_at: nextCheckAt } : {};
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  let out = "";
  try {
    const child = spawn(process.execPath, ["scripts/ops/repo-change.mjs"], {
      env: {
        HOME: home, PATH: `${bin}:/usr/bin:/bin`, BOSS_OS_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        BOSS_PASSCODE: "test", BOSS_OS_DEVICE_ID: "mac-test", NODE_ENV: "test", CLAUDE_CODE_OAUTH_TOKEN: "test",
        REPO_CHANGE_WORK_DIR: path.join(home, "work"), REPO_CHANGE_GITHUB_DIR: path.join(home, "repos"),
      },
    });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    await new Promise((r) => child.on("close", r));
  } finally {
    server.close();
  }
  const sent = posts.filter((p) => p.path !== "claim");
  return { sent, paths: sent.map((p) => p.path), out };
}

const temp = () => { const d = mkdtempSync(path.join(tmpdir(), "rc-notdue-")); dirs.push(d); return d; };

describe("the runner's post-land step", () => {
  it("a check that exits 75 is recorded as not tested, spends no rework, and only the step runs on the next claim", async () => {
    const home = temp();
    // The words say FAILED on purpose: the exit code decides, not the words.
    const first = await tick(home, 75, "FAILED to find the page; the proof is not due until tomorrow");
    expect(first.paths, first.out).toEqual(["not-tested"]);
    expect(first.sent[0]!.body).toMatchObject({ merge_sha: "abc1234", rc: 75 });
    // The job's own report: put off with a time, never work left with nothing to restart it.
    expect(first.out).toMatch(/^REPO_CHANGE_COUNT 1 0$/m);
    expect(workLines(first.out)).toMatchObject({ wait_until: Date.UTC(2030, 0, 1), wait_for: "the next check after going live" });

    const later = await tick(home, 0, "seen live");
    expect(later.paths, later.out).toEqual(["land"]);
    expect(workLines(later.out).wait_until).toBeNull();
    expect(readFileSync(path.join(home, "prompt.txt"), "utf8")).toContain("YES — merged as abc1234 on a previous tick.");
  }, 60_000);

  it("any other non-zero exit is still a failure and goes to rework, whatever the words say", async () => {
    const run = await tick(temp(), 1, "not tested yet, pending");
    expect(run.paths, run.out).toEqual(["rework"]);
    expect(run.sent[0]!.body).toMatchObject({ merge_sha: "abc1234", rc: 1 });
    expect(workLines(run.out).wait_until).toBeNull();
  }, 60_000);

  it("a step that reports no exit code is never passed", async () => {
    for (const rc of [null, ""]) {
      const run = await tick(temp(), rc, "all good");
      expect(run.paths, run.out).toEqual(["failed"]);
      expect(run.sent[0]!.body.failure).toContain("POST_LAND_STEP_NOT_RUN");
    }
  }, 60_000);

  it("a put-off check never hides another change that stopped in the same run", async () => {
    const run = await tick(temp(), 75, "not due until tomorrow", { besideAStop: true });
    expect(run.paths, run.out).toEqual(expect.arrayContaining(["not-tested", "failed"]));
    expect(run.out).toMatch(/^REPO_CHANGE_COUNT 2 0$/m);
    expect(workLines(run.out).wait_until).toBeNull();
  }, 60_000);

  it("a next check time that is missing or not a date claims no time and does not end the run", async () => {
    for (const nextCheckAt of [null, "soon"]) {
      const run = await tick(temp(), 75, "not due", { nextCheckAt });
      expect(run.paths, run.out).toEqual(["not-tested"]);
      expect(run.out).toMatch(/^REPO_CHANGE_COUNT 1 0$/m);
      expect(run.out).not.toMatch(/LANE FAILED|1970/);
      expect(workLines(run.out).wait_until).toBeNull();
    }
  }, 60_000);

  it("the wrapper carries out only the WAITING said with the last count", () => {
    const line = readFileSync("scripts/ops/repo-change.sh", "utf8").split("\n").find((l) => l.includes("WAITING until ") && l.includes("$RUN_LOG"))!;
    const carried = (log: string) => {
      const file = path.join(temp(), "run.log");
      writeFileSync(file, log);
      return spawnSync("bash", ["-c", line], { env: { PATH: "/usr/bin:/bin", RUN_LOG: file }, encoding: "utf8" }).stdout.trim();
    };
    const waiting = "WAITING until 2030-01-01T00:00:00.000Z for the next check after going live";
    expect(carried(`REPO_CHANGE_COUNT 1 0\n${waiting}\n`)).toBe(waiting);
    expect(carried(`REPO_CHANGE_COUNT 1 0\n${waiting}\nREPO_CHANGE_COUNT 2 0\n`)).toBe("");
  });
});

describe("the job's own count over several passes", () => {
  const at = Date.UTC(2030, 0, 1);
  const waiting = "WAITING until 2030-01-01T00:00:00.000Z for the next check after going live";
  it("a change built, landed and put off in one run is waiting, never stopped", () => {
    const count = phaseCount();
    count.owe("a:build"); count.start("a:build"); count.putOff("a:land", at); count.finish("a:build");
    expect(count.lines()).toEqual(["REPO_CHANGE_COUNT 2 1", waiting]);
  });
  it("a phase that ran to its end on an earlier pass and is then put off, or stops, is not done", () => {
    const count = phaseCount();
    count.owe("a:land"); count.start("a:land"); count.finish("a:land");
    expect(count.lines()).toEqual(["REPO_CHANGE_COUNT 1 1"]);
    count.owe("a:land"); count.start("a:land"); count.putOff("a:land", at); count.finish("a:land");
    expect(count.lines()).toEqual(["REPO_CHANGE_COUNT 1 0", waiting]);
    count.start("a:land"); // and this pass it stops
    expect(count.lines()).toEqual(["REPO_CHANGE_COUNT 1 0"]);
  });
});

describe("a landed change is called live only when a live check was recorded", () => {
  it("an empty proof is not yet proven, and a passing post-land step is proof", async () => {
    const bare = await tick(temp(), null, "", { noStep: true });
    expect(bare.paths, bare.out).toEqual(["land"]);
    expect(bare.sent[0]!.body.done_line).toMatch(/^Danielle made a fix, not yet proven:/);
    expect(bare.out).toContain("done: abc1234, not yet proven live: no check recorded");
    const checked = await tick(temp(), 0, "seen live");
    expect(checked.sent[0]!.body.done_line).toMatch(/^Danielle fixed it:/);
    expect(checked.out).toContain("done: abc1234, proven live");
  }, 60_000);
});
