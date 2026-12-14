import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
// @ts-expect-error — plain .mjs ops script, no types
import { pickJobPackages } from "../scripts/ops/mac-cleanup.mjs";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 14);
const dir = (over = {}) => ({ path: "/j/rc_abc1/node_modules", job: "rc_abc1", name: "node_modules", worktree: false, touched_at: NOW - 2 * DAY, ...over });

describe("mac-cleanup clears packages a finished job left, and nothing else of the job", () => {
  it("takes every package folder name the jobs use", () => {
    const dirs = ["node_modules", "validation-node_modules", "node-dependencies", "npm-cache"].map((name) => dir({ name }));
    expect(pickJobPackages(dirs, [], NOW)).toEqual(dirs);
  });
  it("keeps the job's logs, proofs and screenshots", () => {
    expect(pickJobPackages(["logs", "proof", "screenshots", "baseline.f20bjv"].map((name) => dir({ name })), [], NOW)).toEqual([]);
  });
  it("keeps a job whose worktree still exists", () => {
    expect(pickJobPackages([dir({ worktree: true })], [], NOW)).toEqual([]);
  });
  it("keeps a job touched in the last day", () => {
    expect(pickJobPackages([dir({ touched_at: NOW - DAY / 2 })], [], NOW)).toEqual([]);
  });
  it("keeps a job a process names, and everything when processes were not read", () => {
    expect(pickJobPackages([dir()], ["12 node /j/rc_abc1/x.mjs"], NOW)).toEqual([]);
    expect(pickJobPackages([dir()], null, NOW)).toEqual([]);
  });
  it("a dry run finds the finished job's folder, not the live job's, and never a symlink", () => {
    const home = mkdtempSync(join(tmpdir(), "mac-cleanup-jobs-"));
    const jobs = join(home, ".boss-os", "repo-change");
    mkdirSync(join(home, "GitHub"));
    const t = new Date(Date.now() - 3 * DAY);
    for (const j of ["rc_testfinished", "rc_testlive"]) {
      mkdirSync(join(jobs, j, "npm-cache"), { recursive: true });
      utimesSync(join(jobs, j, "npm-cache"), t, t);
    }
    mkdirSync(join(jobs, "wt-rc_testlive"));
    mkdirSync(join(jobs, "rc_testlink"));
    symlinkSync(join(jobs, "rc_testlive", "npm-cache"), join(jobs, "rc_testlink", "node_modules"));
    for (const j of ["rc_testfinished", "rc_testlive", "rc_testlink"]) utimesSync(join(jobs, j), t, t);
    try {
      const r = spawnSync(process.execPath, ["scripts/ops/mac-cleanup.mjs", "--dry-run"], { encoding: "utf8", env: { ...process.env, HOME: home, BOSS_PASSCODE: "" }, timeout: 60_000 });
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.split("\n").filter((l) => l.includes("job packages"))).toEqual([expect.stringContaining("would remove job packages rc_testfinished/npm-cache")]);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
