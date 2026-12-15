import { describe, it, expect } from "vitest";
import { homedir } from "node:os";
import { join } from "node:path";
import { stateDir } from "../scripts/ops/lib/duty-kit.mjs";

describe("duty-kit stateDir: each container job keeps its own state folder", () => {
  it("the Mac keeps the shared folder; a container job gets duties-<job>; an explicit dir wins", () => {
    expect(stateDir({})).toBe(join(homedir(), ".boss-os", "duties"));
    expect(stateDir({ BOSS_OS_RUNNER: "container", JOB: "scorecard" })).toBe(join(homedir(), ".boss-os", "duties-scorecard"));
    expect(stateDir({ BOSS_OS_STATE_DIR: "/x/y", BOSS_OS_RUNNER: "container", JOB: "scorecard" })).toBe("/x/y");
  });
  it("a job name that could climb out of the folder is never used", () => {
    expect(stateDir({ BOSS_OS_RUNNER: "container", JOB: "../etc" })).toBe(join(homedir(), ".boss-os", "duties"));
    expect(stateDir({ JOB: "scorecard" })).toBe(join(homedir(), ".boss-os", "duties"));
  });
});
