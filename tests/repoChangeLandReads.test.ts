/**
 * THE LANE LANDS WITH AN INDEPENDENT JUDGE'S READS, AND A MERGED PULL REQUEST IS SETTLED AS MERGED. The real runner and
 * the real judge (scripts/ops/lib/agent-land-judge.mjs) run against a local stand-in for Boss OS, with stub `gh`, `git`
 * and `claude`. Nothing here calls a model, the network or a mailer.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { changesTheLander } from "../scripts/ops/lib/agent-land-judge.mjs";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const HEAD = "a".repeat(40);
const row = {
  id: "rc_reads", task_id: "tsk_reads", phase: "land", repo: "how-we-know", instruction: "Invented change.", rework_count: 0,
  origin: "repair", repair_kind: "red_check", constraints: [], asks: [], decided: [], post_land_command: null,
  pr_url: "https://github.com/seq23/how-we-know/pull/1", pr_number: 1, checks_green_at: 1, answered_at: 1, answers_text: "approved",
  publish_ready: 1, model: "test-model", max_turns: 5,
};
const reads = { expert: "the guard is `sound` and $(fully tested)", buyer: "the owner gets a \"working\" list | again", lawyer: "n/a - no data or terms change" };
const verdict = (over: object = {}) => JSON.stringify({ class: "none", reads, ...over });
const BODY = "Review class: none — an internal fix only";

async function tick({ state = "OPEN", unanswered = 0, body = BODY, reply = verdict(), fetched = HEAD, result = { merge_sha: "abc1234", needs_secrets: [], live_proof: {} } as object, step = null as string | null, leftover = false } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), "rc-reads-"));
  dirs.push(home);
  const bin = path.join(home, "bin");
  const work = path.join(home, "work", row.id);
  mkdirSync(bin, { recursive: true });
  mkdirSync(work, { recursive: true });
  if (unanswered) writeFileSync(path.join(work, "land-unanswered.json"), JSON.stringify({ times: unanswered }));
  // An earlier tick on a merged PR that wrote its result and died before reporting it.
  if (leftover) {
    writeFileSync(path.join(work, "land.json"), JSON.stringify(result));
    writeFileSync(path.join(work, "land-merged.json"), JSON.stringify({ sha: "feed123" }));
  }
  mkdirSync(path.join(home, "repos", "how-we-know", ".git"), { recursive: true });
  writeFileSync(path.join(home, "repos", "how-we-know", "RUNBOOK.md"), "# Invented runbook\n");
  writeFileSync(path.join(home, "result.json"), JSON.stringify(result));
  writeFileSync(path.join(home, "answer.json"), JSON.stringify({ type: "result", subtype: "success", is_error: false, result: reply }));
  writeFileSync(path.join(home, "view.json"), JSON.stringify({ state, headRefOid: HEAD, baseRefName: "main", title: "Invented title", body, labels: [], mergeCommit: state === "MERGED" ? { oid: "feed123" } : null }));
  const stub = (name: string, script: string) => { writeFileSync(path.join(bin, name), `#!/bin/bash\n${script}\n`); chmodSync(path.join(bin, name), 0o755); };
  stub("gh", `[ "$1 $2" = "pr view" ] && { cat "${home}/view.json"; exit 0; }\nexit 1`);
  stub("git", `case "$*" in\n rev-parse*) echo ${fetched} ;;\n merge-base*) echo ${"c".repeat(40)} ;;\n *name-status*) printf 'M\\0notes/list.txt\\0' ;;\n diff*) echo "+invented changed line" ;;\nesac`);
  stub("judge", `cat > "${home}/review-prompt.txt"\ncat "${home}/answer.json"; echo`);
  stub("claude", `printf '%s' "$2" > "${home}/prompt.txt"\nprintf '%s' "$LAND_JUDGED_HEAD" > "${home}/judged-head.txt"\ncp "${home}/result.json" "${work}/land.json"`);

  const posts: { path: string; body: any }[] = [];
  let claimed = false;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const url = req.url ?? "";
      if (req.method === "POST" && url.includes("/repo-changes/")) posts.push({ path: url.split("/").pop()!, body: JSON.parse(raw || "{}") });
      const data = url.endsWith("/claimable") ? { claimable: claimed ? [] : [{ id: row.id, phase: "land" }], waiting: [] }
        : url.endsWith("/claim") ? (claimed = true, { ...row, post_land_command: step }) : {};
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
        BOSS_PASSCODE: "test", BOSS_OS_DEVICE_ID: "mac-test", NODE_ENV: "test", CLAUDE_CODE_OAUTH_TOKEN: "test", CLAUDE_BIN: path.join(bin, "judge"),
        REPO_CHANGE_WORK_DIR: path.join(home, "work"), REPO_CHANGE_GITHUB_DIR: path.join(home, "repos"),
      },
    });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    await new Promise((r) => child.on("close", r));
  } finally {
    server.close();
  }
  const read = (f: string) => (existsSync(path.join(home, f)) ? readFileSync(path.join(home, f), "utf8") : null);
  const sent = posts.filter((p) => p.path !== "claim");
  const count = () => JSON.parse(read(`work/${row.id}/land-unanswered.json`) ?? "null");
  return { home, sent, paths: sent.map((p) => p.path), out, read, count, marked: () => existsSync(path.join(work, "land.json.reported")) };
}

const recorded = (home: string) => {
  const dir = path.join(home, "work", "reviews", row.id);
  return JSON.parse(readFileSync(path.join(dir, readdirSync(dir)[0]!), "utf8"));
};

describe("the repo lane's land phase", () => {
  it("passes land the reads an independent judge wrote for that head, and records them against it", async () => {
    const run = await tick();
    const command = /`land 1 --reads="([^"]*)"`/.exec(run.read("prompt.txt") ?? "");
    expect(command, run.out).not.toBeNull();
    expect(command![1]).toBe("expert: the guard is sound and (fully tested) (independent model read) | buyer: the owner gets a working list again (independent model read) | lawyer: n/a - no data or terms change (independent model read)");
    expect(run.read("judged-head.txt")).toBe(HEAD);
    expect(run.read("review-prompt.txt")).toContain("+invented changed line");
    expect(recorded(run.home)).toMatchObject({ head: HEAD, reads: command![1] });
    expect(run.paths, run.out).toEqual(["land"]);
  }, 60_000);

  it("stops by name, saying who owes it, when the judge refuses, and never starts the land phase", async () => {
    for (const [given, code] of [[{ reply: verdict({ class: "money" }) }, "LAND_NEEDS_REVIEW"], [{ body: "No class line." }, "LAND_CLASS_UNDECLARED"]] as const) {
      const run = await tick(given);
      expect(run.paths, run.out).toEqual(["failed"]);
      expect(run.sent[0]!.body.failure).toMatch(new RegExp(`^NAMED STOP \\[READS_REVIEW_OWED\\] a reviewer or Sequoia owes the review.*${code}`));
      expect(run.read("prompt.txt")).toBeNull();
    }
  }, 60_000);

  it("releases by name when there is no review yet: no answer, a read missing, or a head that moved", async () => {
    for (const given of [{ reply: "no verdict" }, { reply: verdict({ reads: { expert: reads.expert } }) }, { fetched: "b".repeat(40) }]) {
      const run = await tick(given);
      expect(run.paths, run.out).toEqual(["release"]);
      expect(run.sent[0]!.body.reason).toMatch(/^NAMED STOP \[READS_REVIEW_OWED\].*The lane's judge owes it/);
      expect(run.read("prompt.txt")).toBeNull();
    }
  }, 60_000);

  it("fails by name after five tries with no answer, and starts the count again after one", async () => {
    const run = await tick({ reply: "no verdict", unanswered: 4 });
    expect(run.paths, run.out).toEqual(["failed"]);
    expect(run.sent[0]!.body.failure).toMatch(/^NAMED STOP \[JUDGE_NO_ANSWER\] asked 5 times/);
    expect((await tick({ unanswered: 4 })).count()).toBeNull();
    expect((await tick({ reply: "no verdict" })).count()).toMatchObject({ times: 1 });
  }, 60_000);

  it("fails by name when the pull request was closed unmerged, and asks no judge", async () => {
    const run = await tick({ state: "CLOSED" });
    expect(run.paths, run.out).toEqual(["failed"]);
    expect(run.sent[0]!.body.failure).toMatch(/^NAMED STOP \[PR_CLOSED_UNMERGED\]/);
    expect(run.read("review-prompt.txt")).toBeNull();
    expect(run.marked(), "a mark with no result would hide the next landing").toBe(false);
  }, 60_000);

  it("finishes an already merged pull request with land itself, asking no review", async () => {
    const run = await tick({ state: "MERGED" });
    expect(run.paths, run.out).toEqual(["land"]);
    expect(run.sent[0]!.body).toMatchObject({ merge_sha: "feed123" });
    expect(run.read("prompt.txt")).toMatch(/already merged as feed123\. Merged is not deployed: run exactly `[^`]*land 1`, with no reads/);
    expect(run.read("judged-head.txt")).toBe("");
    expect(run.read("review-prompt.txt")).toBeNull();
  }, 60_000);

  it("never records a merged change as done when its deploy stopped", async () => {
    const run = await tick({ state: "MERGED", result: { blocked: { tag: "MAIN_RED", why: "merged, nothing was deployed" }, needs_secrets: [], live_proof: { page: "the old page" } } });
    expect(run.paths, run.out).toEqual(["failed"]);
    expect(run.sent[0]!.body.failure).toMatch(/^NAMED STOP \[MAIN_RED\] merged, nothing was deployed/);
  }, 60_000);

  it("keeps a merged change's stopped deploy a land stop when a post-land step is recorded", async () => {
    const result = { merge_sha: "feed123", blocked: { tag: "MAIN_RED", why: "merged, nothing was deployed" }, needs_secrets: [], live_proof: {} };
    for (const leftover of [false, true]) {
      const run = await tick({ state: "MERGED", step: "node push.mjs", result, leftover });
      // No rework and no `landed-post-land-failed.json`, so the retry runs `land` again, and so the deploy.
      expect(run.paths, run.out).toEqual(["failed"]);
      expect(run.sent[0]!.body.failure).toMatch(/^NAMED STOP \[MAIN_RED\] merged, nothing was deployed/);
      expect(run.read(`work/${row.id}/landed-post-land-failed.json`)).toBeNull();
      expect(run.marked()).toBe(true);
    }
  }, 60_000);

  it("logs `land start` only when `land` is going to run, and a different line when it is not", async () => {
    for (const [given, state] of [[{}, "reads"], [{ state: "MERGED" }, "merged"]] as const) {
      const run = await tick(given);
      expect(run.out).toContain(`land start ${row.id}: ${state}`);
      expect(run.out).not.toContain("land not started");
    }
    for (const [given, state] of [[{ reply: verdict({ class: "money" }) }, "refused"], [{ state: "CLOSED" }, "closed"], [{ reply: "no verdict" }, "unread"]] as const) {
      const run = await tick(given);
      expect(run.out).toContain(`land not started ${row.id}: ${state}`);
      expect(run.out).not.toContain("land start");
    }
  }, 60_000);

  it("a change to what lands by itself is never landed by itself", () => {
    for (const path of ["scripts/ops/repo-change.mjs", "scripts/ops/repo-change-prompt.md", "scripts/ops/lib/agent-land-judge.mjs", "scripts/validate/the-repo-lane-lands-only-on-green.mjs"]) expect(changesTheLander(path, "boss-os"), path).toBe(true);
    for (const path of ["land", "land-after", "pov-gates.mjs", "quality-gates.mjs", "quiet-lib.sh", "device-gate-merge", "outcome-read", "job-steps", "post-land-check", "default-check", "gha-push-paths", "land-surfaces.json", "live-repos.json", "pr-body-template.md", "gh", "ai-run", "tmm-ship"]) expect(changesTheLander(path, "seq-bin"), path).toBe(true);
    expect(changesTheLander("land", "how-we-know")).toBe(false);
    expect(changesTheLander("src/worker/index.ts", "boss-os")).toBe(false);
  });
});
