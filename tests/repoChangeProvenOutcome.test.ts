/**
 * A LIVE-CHECK REPAIR WITH NOTHING TO BUILD SETTLES ONLY WHEN CODE PROVES IT. The real runner is run against a local
 * stand-in for Boss OS, with a stub `claude` that blocks as already proven, a stub `gh` that serves the verdict
 * comment and a stub reader for ~/bin/outcome-read. Nothing here calls a model, the network or a mailer.
 */
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const CHECK = "grep -E 'STARTED .* ahead of [1-9]' ~/Library/Logs/invented.log | wc -l";
const VERDICT = "https://github.com/seq23/seq-bin/pull/7#issuecomment-99";
const INPUT = {
  origin: "repair", repair_kind: "red_check", repair_source: "live_outcome",
  prompt: `Repair the live outcome from https://github.com/seq23/seq-bin after merge abc1234def. The public verdict is ${VERDICT}. Recheck.`,
};
const COMMENT = {
  user: { login: "seq23" }, issue_url: "https://api.github.com/repos/seq23/seq-bin/issues/7",
  created_at: "2027-01-01T05:00:00Z", updated_at: "2027-01-01T05:00:00Z",
  body: `Outcome check (live): FAIL — saw 0, needed at least 1\nOutcome: invented\nCheck: \`${CHECK}\` (expect >=1), on 2026-12-31; no shell.\n`,
};

type Case = {
  tag?: string; input?: unknown; comment?: unknown; output?: string; exit?: number; source?: number;
  row?: Record<string, unknown>; settle?: number;
};

/** One tick of the real runner on a plan claim. Returns what it posted and the check the reader ran. */
async function tick({ tag = "OUTCOME_ALREADY_PROVEN", input = INPUT, comment = COMMENT, output = "1", exit = 0, source = 0, row = {}, settle = 200 }: Case = {}) {
  const home = mkdtempSync(path.join(tmpdir(), "proven-")); dirs.push(home);
  const bin = path.join(home, "bin");
  const claimRow = {
    id: "rc_proven", task_id: "tsk_proven", phase: "plan", repo: "seq-bin", instruction: "Invented repair.", rework_count: 0,
    origin: "repair", repair_kind: "red_check", constraints: [], asks: [], decided: [], task: { input: JSON.stringify(input) },
    model: "test-model", max_turns: 5, ...row,
  };
  mkdirSync(bin, { recursive: true });
  mkdirSync(path.join(home, "repos", "seq-bin", ".git"), { recursive: true });
  writeFileSync(path.join(home, "repos", "seq-bin", "RUNBOOK.md"), "# Invented runbook\n");
  writeFileSync(path.join(home, "result.json"), JSON.stringify({ blocked: { tag, why: "already true" }, needs_secrets: [] }));
  writeFileSync(path.join(home, "comment.json"), JSON.stringify(comment));
  const stub = (name: string, script: string) => { writeFileSync(path.join(bin, name), `#!/bin/bash\n${script}\n`); chmodSync(path.join(bin, name), 0o755); };
  stub("claude", `cp "${home}/result.json" "${home}/work/rc_proven/plan.json"`);
  stub("gh", `[ "$1 $2" = "api repos/seq23/seq-bin/issues/comments/99" ] && exec cat "${home}/comment.json"\nexit 1`);
  stub("outcome-read", `[ "$1" = --provenance ] && exit ${source}\nprintf '%s' "$4" > "${home}/ran.txt"\nprintf '%s\\n' '${output}'\nexit ${exit}`);

  const posts: { path: string; body: any }[] = [];
  let claimed = false;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; });
    req.on("end", () => {
      const url = req.url ?? "";
      if (req.method === "POST" && url.includes("/repo-changes/")) posts.push({ path: url.split("/").pop()!, body: JSON.parse(raw || "{}") });
      const data = url.endsWith("/claimable") ? { claimable: claimed ? [] : [{ id: claimRow.id, phase: "plan" }], waiting: [] }
        : url.endsWith("/claim") ? (claimed = true, claimRow) : {};
      if (url.endsWith("/settle-proven")) res.statusCode = settle;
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
        REPO_CHANGE_OUTCOME_READ: path.join(bin, "outcome-read"),
      },
    });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    await new Promise((r) => child.on("close", r));
  } finally {
    server.close();
  }
  let ran: string | null = null;
  try { ran = readFileSync(path.join(home, "ran.txt"), "utf8"); } catch { /* the check was never run */ }
  return { posts, ran, out, paths: posts.map((p) => p.path).filter((p) => p !== "claim") };
}

describe("a live-check repair that finds its outcome already true", () => {
  it("is settled as done when the recorded check, run again by code, passes", async () => {
    const t = await tick();
    expect(t.paths, t.out).toEqual(["settle-proven"]);
    expect(t.ran).toBe(CHECK);
    const reason = t.posts.find((p) => p.path === "settle-proven")!.body.reason;
    expect(reason).toContain("seq23/seq-bin#7 passed when code ran it again (count 1, needed at least 1)");
    expect(reason).toContain(VERDICT);
  }, 60_000);

  // 409: a folded fault is unproven (tests/boss/repairQueue). 404: a Worker from before the door.
  it.each([409, 404])("stays failed when Boss OS answers %i to the settle", async (settle) => {
    const t = await tick({ settle });
    expect(t.paths, t.out).toEqual(["settle-proven", "failed"]);
  }, 60_000);

  const stays: [string, Case][] = [
    ["the check now fails", { output: "0" }],
    ["the check prints nothing", { output: "" }],
    ["the check is refused as unsafe", { exit: 3 }],
    ["the check cannot be read", { exit: 4 }],
    ["the evidence is inconclusive", { exit: 5 }],
    ["the check reads a foreign target", { source: 6 }],
    ["the check's source is unknown", { source: 7 }],
    ["the verdict comment cannot be read", { input: { ...INPUT, prompt: INPUT.prompt.replace("-99.", "-100.") } }],
    ["no comment holds the check", { input: { ...INPUT, prompt: INPUT.prompt.replace("#issuecomment-99", "#code") } }],
    ["the comment was edited", { comment: { ...COMMENT, updated_at: "2027-01-01T06:00:00Z" } }],
    ["another account wrote the comment", { comment: { ...COMMENT, user: { login: "someone" } } }],
    ["the comment is on another pull request", { comment: { ...COMMENT, issue_url: "https://api.github.com/repos/seq23/seq-bin/issues/8" } }],
    ["the comment records no check", { comment: { ...COMMENT, body: "Outcome check (live): FAIL — saw 0\n" } }],
    ["the repair is not of a live check", { input: { ...INPUT, repair_source: "kendra" } }],
    ["the planner blocked for another reason", { tag: "OUTCOME_PROBABLY_FINE" }],
    ["it is her own request", { row: { origin: "owner", repair_kind: null } }],
    ["the change already has a pull request", { row: { pr_url: "https://github.com/seq23/seq-bin/pull/8" } }],
    ["the change is on a rework", { row: { rework_count: 1 } }],
  ];
  it.each(stays)("stays failed when %s", async (_name, c) => {
    const t = await tick(c);
    expect(t.paths, t.out).toEqual(["failed"]);
  }, 60_000);
});
