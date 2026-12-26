import { describe, expect, it } from "vitest";
import { judgeJobs } from "../src/worker/boss/agents/supervision";
import manifest from "../src/shared/boss/schedule/manifest.json";
import { workerChecks } from "../scripts/ops/lib/worker-checks.mjs";

/**
 * THE DAILY CHECK'S HALF OF LATE WORK (25 Dec 2026): the real check over the real Schedule, fed the batch the
 * Worker builds (tests/boss/dutyBatch.test.ts), then what supervision says about it. "Tool scout" runs Thursdays.
 * All data here is invented.
 */

const at = (day: string, hour = 14) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
const jobs = manifest.workerJobs as unknown as Record<string, { schedule?: string; source?: { count?: string } }>;
const jobId = Object.entries(jobs).find(([id, job]) => job.source?.count === "duty-input"
  && (manifest.rows as { id: string; trigger?: { duty?: string } }[]).some((r) => r.id === (job.schedule ?? id) && r.trigger?.duty === "duty_tool_scout"))![0];

type Batch = { day: string; source: number; handled: number; open: number; carried: number; waiting: { since: number; until: number } | null };
const filed = (day: string, handled: number, over: Partial<Batch> = {}): Batch =>
  ({ day, source: 1, handled, open: 1 - handled, carried: 0, waiting: null, ...over });

/** The check for the report made at `now` about the day before, and supervision's answer. */
function read(batch: Batch | null, day = "2026-12-25", now = at("2026-12-26", 12)) {
  const inputs = { duties: [], workerEvidence: { day, dutyBatches: batch && { duty_tool_scout: batch } } };
  const rows = workerChecks(manifest as never, inputs as never, { activity: {}, logged: new Set(), disabled: new Set() }) as never as
    { id: string; coverage: string; state: string; evidence: string; work?: { owed: number; done: number; until?: number } }[];
  const row = rows.find((r) => r.id === `worker-check:${jobId}`)!;
  const judged = judgeJobs([], [row], now).find((i) => i.id === (jobs[jobId]?.schedule ?? jobId))!;
  return { row, judged };
}

describe("the daily check of a duty's late work", () => {
  it("counts the last owed run's work, finished a day late, on the days after it", () => {
    const { row, judged } = read(filed("2026-12-24", 1));
    expect(row).toMatchObject({ state: "verified", work: { owed: 1, done: 1 } });
    expect(row.evidence).toContain("filed 2026-12-24");
    expect(judged.state).toBe("done");
  });

  it("work that never finished still reads as short, the older one too", () => {
    expect(read(filed("2026-12-24", 0)).row).toMatchObject({ state: "missing", work: { owed: 1, done: 0 } });
    const { row, judged } = read(filed("2026-12-24", 1, { carried: 1 }));
    expect(row).toMatchObject({ state: "missing", work: { owed: 2, done: 1 } });
    expect(judged.state).toBe("stopped");
  });

  it("a late finish never hides a due day that filed nothing", () => {
    expect(read(filed("2026-12-17", 1), "2026-12-24", at("2026-12-25", 12)).row)
      .toMatchObject({ state: "unknown", evidence: expect.stringContaining("no input task was filed") });
    expect(read(filed("2026-12-17", 1)).row.state).toBe("nothing_due");
    // What the older run never finished is still owed, on a day nothing is due.
    expect(read(filed("2026-12-17", 0)).row).toMatchObject({ state: "missing", work: { owed: 1, done: 0 } });
    // Nor may what that older run did finish cover what it did not.
    expect(read(filed("2026-12-17", 1, { source: 2, open: 1 })).row).toMatchObject({ state: "missing", work: { owed: 1, done: 0 } });
  });

  it("held for AI plan room it is waiting, and past a week's room it is missed", () => {
    const held = filed("2026-12-24", 0, { waiting: { since: at("2026-12-24"), until: at("2027-01-05") } });
    const { row, judged } = read(held);
    expect(row).toMatchObject({ state: "nothing_due", work: { owed: 1, done: 0, until: at("2027-01-05") } });
    expect(judged).toMatchObject({ state: "waiting" });
    expect(judged.proof).toContain("AI plan room");
    expect(read(held, "2027-01-02", at("2027-01-03", 12)).row.state).toBe("missing");
  });

  it("no batch read is couldn't check, never a pass or a zero", () => {
    expect(read(null).row).toMatchObject({ state: "unknown", evidence: expect.stringContaining("couldn't check") });
  });
});
