// Her own Mac jobs (scripts/ops/lib/noelle-jobs.mjs): the exact labels, the one pause door, a one-video test that
// never uploads. Everything here runs in a throwaway home with a fake launchctl and pause-job; the real jobs are never
// touched.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs
import { NOELLE_JOBS, runJob, testVerdict, workTest } from "../scripts/ops/lib/noelle-jobs.mjs";
// @ts-expect-error plain .mjs
import { handle, plan } from "../scripts/ops/noelle-broker.mjs";

const FLOW = "com.seq.yt-comparison-flow";
const UPLOAD = "com.seq.yt-comparison-youtube";

function world({ answer = { code: 0, out: "PAUSE-JOB done" } } = {}) {
  const home = mkdtempSync(join(tmpdir(), "noelle-jobs-"));
  mkdirSync(join(home, "Work", "yt-comparison", "logs"), { recursive: true });
  const calls: string[][] = [];
  const started: string[] = [];
  return {
    home, calls, started,
    deps: {
      home,
      run: (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return answer; },
      start: (label: string) => { started.push(label); },
    },
  };
}
const lockOf = (home: string) => join(home, "Work", "yt-comparison", ".lock-flow");
const logOf = (home: string) => join(home, "Work", "yt-comparison", "logs", "flow-weekly.log");

describe("job: only her named jobs, never a free launchctl", () => {
  it("refuses every other label and action, and runs nothing", () => {
    const w = world();
    for (const label of ["com.seq.boss-os-simone", `${FLOW}.plist`, `gui/501/${FLOW}`, "com.seq.yt-comparison-", "constructor", "", "--resume"]) {
      for (const action of ["status", "log", "on", "off", "test"]) {
        const r = runJob([action, label], w.deps);
        expect(r.code, `${action} ${label}`).toBe(2);
        expect(r.out).toContain("JOB_NOT_YOURS");
      }
    }
    expect(runJob(["bootout", FLOW], w.deps).out).toContain("JOB_ACTION");
    expect(runJob(["on", FLOW, "extra"], w.deps).out).toContain("JOB_SHAPE");
    expect(w.calls).toEqual([]);
    expect(w.started).toEqual([]);
  });

  it("switches a job on and off only through ~/bin/pause-job, and says when it did not take", () => {
    const w = world();
    expect(runJob(["on", FLOW], w.deps).code).toBe(0);
    expect(runJob(["off", FLOW, "the\nprofile broke"], w.deps).code).toBe(0);
    const door = join(w.home, "bin", "pause-job");
    expect(w.calls).toEqual([[door, "--resume", FLOW], [door, FLOW, "manual", "Noelle switched it off: the profile broke"]]);
    const bad = world({ answer: { code: 3, out: "NAMED STOP [NOT_LOADED]" } });
    const r = runJob(["on", FLOW], bad.deps);
    expect(r.code).toBe(3);
    expect(r.out).toContain("JOB_SWITCH_FAILED");
  });

  it("says unknown when launchd does not answer, and never reads a log that leads elsewhere", () => {
    const w = world({ answer: { code: 3, out: "boom" } });
    expect(runJob(["status", FLOW], w.deps).out).toContain("launchd: unknown");
    expect(runJob(["log", FLOW], w.deps)).toMatchObject({ code: 3 });
    writeFileSync(join(w.home, "secret"), "do not show");
    symlinkSync(join(w.home, "secret"), logOf(w.home));
    const r = runJob(["log", FLOW], w.deps);
    expect(r.code).toBe(3);
    expect(r.out).not.toContain("do not show");
  });

  it("test: one video, never an upload, under the maker's own lock", () => {
    const w = world();
    expect(NOELLE_JOBS[FLOW].test.at(-1)).toEqual(["node", "scripts/run-all-300.mjs", "--skip-youtube", "--limit", "1"]);
    expect(runJob(["test", UPLOAD], w.deps).out).toContain("JOB_NO_TEST");
    expect(runJob(["test", FLOW], w.deps).code).toBe(0);
    expect(w.started).toEqual([FLOW]);
    expect(runJob(["test", FLOW], w.deps).out).toContain("JOB_BUSY");
    expect(w.started).toEqual([FLOW]);
  });

  it("a test passes only when a video was made: an exit code alone never does", () => {
    const made = "[R1 1/1] a video\nALL-300 SUMMARY: done";
    expect(testVerdict([0, 0], made)).toContain("PASSED");
    expect(testVerdict([0, 0], `${made}\nx FAIL slug: no clip`)).toContain("FAILED");
    expect(testVerdict([0, 1], made)).toContain("FAILED");
    expect(testVerdict([0, 0], "")).toContain("UNKNOWN");
    expect(testVerdict([0, 0], "ALL-300 SUMMARY: nothing")).toContain("MADE NOTHING");
  });

  it("the detached half writes the verdict last and lets the lock go, even when a step fails", () => {
    const w = world();
    mkdirSync(lockOf(w.home));
    const ran: string[] = [];
    workTest(FLOW, { home: w.home, spawnStep: (c: string[]) => { ran.push(c[0] as string); return { code: 1, out: "chrome did not start" }; } });
    expect(ran).toEqual(["/bin/bash"]);
    expect(readFileSync(logOf(w.home), "utf8").trim().split("\n").at(-1)).toContain("NOELLE TEST FAILED");
    expect(existsSync(lockOf(w.home))).toBe(false);
  });
});

describe("the broker carries job under her switch", () => {
  const deps = (state: string, calls: unknown[]) => ({
    source: () => "ordinary", control: async () => ({ state, caps: {} }), count: () => 0, bump() {},
    run: async (cmd: string, args: string[]) => { calls.push([cmd, args]); return { code: 0, out: "ran" }; },
  });
  it("is plain node with no vault, and nothing runs while she is off or the switch is unread", async () => {
    expect(plan("job", ["on", FLOW], { repo: "/repo" })).toEqual(["node", ["scripts/ops/lib/noelle-jobs.mjs", "on", FLOW], "/repo"]);
    for (const state of ["paused", "stopped", "unread"]) {
      const calls: unknown[] = [];
      const r = await handle({ argv: ["job", "on", FLOW] }, deps(state, calls) as never);
      expect(r.code).toBe(2);
      expect(calls).toEqual([]);
    }
    const calls: unknown[] = [];
    expect((await handle({ argv: ["job", "on", FLOW] }, deps("run", calls) as never)).out).toBe("ran");
    expect(calls).toHaveLength(1);
  });
});
