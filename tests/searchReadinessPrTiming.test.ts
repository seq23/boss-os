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
type Run = [id: number, conclusion: string | null, head?: string, workflow?: number];
/** A gh that answers the run list (newest first), then each run's jobs by id. */
const gh = (runs: Run[], jobs: Record<number, unknown>) => (args: string[]) => {
  if (args[0] === "run") {
    return { status: 0, stdout: JSON.stringify(runs.map(([databaseId, conclusion, headSha, workflowDatabaseId]) => ({
      databaseId, conclusion, status: conclusion === null ? "in_progress" : "completed",
      headSha: headSha ?? `sha${databaseId}`, workflowDatabaseId: workflowDatabaseId ?? 1,
    }))) };
  }
  const id = Number(args[1]!.match(/runs\/(\d+)\/jobs/)![1]);
  return jobs[id] === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: JSON.stringify(jobs[id]) };
};
const ran = (seconds: number) => ({ total_count: 1, jobs: [job(1, 1, 1 + seconds)] });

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

  it("times a push by its slowest run, not by the short check beside it", () => {
    // local-guides-generator, 23 Dec 2026: a 1.5 min baseline runs beside the 6.5 min validate.
    const runs: Run[] = [], jobs: Record<number, unknown> = {};
    for (let n = 1; n <= 5; n++) {
      runs.push([n * 10, "success", `head${n}`, 1], [n * 10 + 1, "success", `head${n}`, 2]);
      jobs[n * 10] = ran(90);
      jobs[n * 10 + 1] = ran(390);
    }
    const t = timePrRuns(gh(runs, jobs), "seq23/example");
    expect(t.prRunMinutes).toEqual([6.5, 6.5, 6.5, 6.5, 6.5]);
    expect(CHECKS.merge_gate_fast!({ repo: { ok: true, ...t } } as any).status).toBe("fail");
  });

  it("never times a push with a cancelled or still-running check", () => {
    const runs: Run[] = [
      [1, "success", "running", 1], [2, null, "running", 2],
      [3, "success", "cancelled", 1], [4, "cancelled", "cancelled", 2],
      // A newer run of the same workflow replaces the cancelled one, so this push did run its checks.
      [5, "success", "rerun", 2], [6, "cancelled", "rerun", 2], [7, "success", "rerun", 1],
      [8, "skipped", "nothing", 1],
    ];
    const t = timePrRuns(gh(runs, { 1: ran(60), 3: ran(60), 5: ran(300), 7: ran(60) }), "seq23/example");
    expect(t).toMatchObject({ prRunMinutes: [5], prRunWhy: null });
  });

  it("judges five pushes at most, and never the one cut off at the end of a full list", () => {
    const six: Run[] = [1, 2, 3, 4, 5, 6].map((n) => [n, "success"]);
    const jobs = Object.fromEntries(six.map(([n]) => [n, ran(60)]));
    expect(timePrRuns(gh(six, jobs), "seq23/example").prRunMinutes).toEqual([1, 1, 1, 1, 1]);
    // 100 runs: 99 of one push, then one run of a push whose other runs are past the end.
    const full: Run[] = [...Array.from({ length: 99 }, (_, i): Run => [1, "success", "big", i]), [2, "success", "cut"]];
    expect(timePrRuns(gh(full, { 1: ran(60), 2: ran(600) }), "seq23/example").prRunMinutes).toEqual([1]);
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
