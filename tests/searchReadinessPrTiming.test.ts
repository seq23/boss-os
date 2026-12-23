/**
 * h5 times a pull request's checks by the jobs' running time, never by the wait for a free machine
 * (owner, 23 Dec 2026: an 85 second validate read as 8 minutes behind a 7 minute queue).
 */
import { describe, it, expect } from "vitest";
import { timeRun, timePrRuns } from "../src/shared/boss/searchReadiness/prTiming.mjs";
import { CHECKS } from "../src/shared/boss/searchReadiness/audit.mjs";

const at = (seconds: number) => new Date(Date.UTC(2026, 11, 23, 12, 0, 0) + seconds * 1000).toISOString();
const job = (created: number, started: number, completed: number, conclusion = "success") => ({
  conclusion, created_at: at(created), started_at: at(started), completed_at: at(completed),
});
/** A gh that answers the run list, then each run's jobs by id. */
const gh = (runs: Array<[number, string]>, jobs: Record<number, unknown>) => (args: string[]) => {
  if (args[0] === "run") return { status: 0, stdout: JSON.stringify(runs.map(([databaseId, conclusion]) => ({ databaseId, conclusion }))) };
  const id = Number(args[1]!.match(/runs\/(\d+)\/jobs/)![1]);
  return jobs[id] === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: JSON.stringify(jobs[id]) };
};

describe("h5 pull-request timing", () => {
  it("leaves the wait for a machine out of the running time and reports it", () => {
    expect(timeRun([job(1, 423, 508)])).toEqual({ runMs: 85_000, waitMs: 422_000 });
  });

  it("adds jobs that need one another, and counts side-by-side jobs once", () => {
    expect(timeRun([job(1, 5, 105)])).toMatchObject({ runMs: 100_000 });
    expect(timeRun([job(1, 5, 105), job(1, 5, 65)])).toMatchObject({ runMs: 100_000 });
    // The second is created when the first finishes (`needs`), then waits 200 s for its own machine.
    expect(timeRun([job(1, 5, 105), job(106, 306, 366)])).toMatchObject({ runMs: 160_000 });
  });

  it("ignores skipped jobs, and refuses a job with a missing time", () => {
    expect(timeRun([job(1, 1, 1, "skipped")])).toEqual({ nothing: true });
    expect(timeRun([{ ...job(1, 5, 105), started_at: null }])).toBeNull();
  });

  it("times the five newest finished runs that ran something, never a cancelled one", () => {
    const runs: Array<[number, string]> = [[1, "cancelled"], [2, "skipped"], [3, "success"], [4, "success"], [5, "failure"], [6, "success"], [7, "success"], [8, "success"], [9, "success"]];
    const jobs: Record<number, unknown> = {};
    for (const [id] of runs.slice(2)) jobs[id] = { total_count: 1, jobs: [job(1, 301, 361)] };
    jobs[4] = { total_count: 1, jobs: [job(1, 1, 1, "skipped")] };
    const t = timePrRuns(gh(runs, jobs), "seq23/example");
    expect(t.prRunMinutes).toEqual([1, 1, 1, 1, 1]);
    expect(t.prWaitMinutes).toEqual([5, 5, 5, 5, 5]);
  });

  it("is unknown, never a shorter list, when a run's jobs cannot be read in full", () => {
    const ok = { total_count: 1, jobs: [job(1, 2, 62)] };
    for (const broken of [undefined, { total_count: 101, jobs: [job(1, 2, 62)] }, { message: "rate limited" }]) {
      const t = timePrRuns(gh([[1, "success"], [2, "success"]], { 1: ok, 2: broken }), "seq23/example");
      expect(t.prRunMinutes).toBeNull();
      expect(t.prRunWhy).toContain("run 2 not read");
    }
    expect(timePrRuns(() => ({ status: 1, stdout: "" }), "seq23/example")).toMatchObject({ prRunMinutes: null, prRunWhy: "pull-request runs not listed" });
  });

  it("judges the gate on running time and says the wait beside it", () => {
    const check = (extra: object) => CHECKS.merge_gate_fast!({ repo: { ok: true, ...extra } } as any);
    expect(check({ prRunMinutes: [1.4, 1.4, 2], prWaitMinutes: [7, 11, 7] })).toMatchObject({
      status: "pass", detail: "median PR check 1.4 min running; median wait for a free machine 7.0 min, not counted",
    });
    expect(check({ prRunMinutes: [6, 6.5, 7], prWaitMinutes: [0, 0, 0] }).status).toBe("fail");
    expect(check({ prRunMinutes: null, prRunWhy: "jobs of run 2 not read" })).toMatchObject({ status: "not_checked" });
  });
});
