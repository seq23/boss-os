import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { superviseJobs } from "../../src/worker/boss/agents/supervision";
import { recordMacRun } from "../../src/worker/boss/agents/macRun";
import { api } from "./helpers";

/**
 * A MAC JOB SAYS WHAT WORK IT OWED AND DID (25 Dec 2026). `scripts/ops/mac-run-record.mjs` posts one launchd run; the
 * Worker joins the label to its Schedule row and the daily check reads the record. All data here is invented.
 */

const NOW = Date.UTC(2026, 11, 26, 18, 0);
const HOUR = 3_600_000;
const JOB = "tz-watch";
const LABEL = "com.seq.tz-watch";

const item = async (now = NOW, id = JOB) => (await superviseJobs(env, [], now)).items.find((i) => i.id === id)!;
const rows = async () => (await env.DB.prepare(`SELECT key, owed_count, output_count, outcome, wait_until FROM cloud_job_dispatches WHERE job = ? ORDER BY finished_at`).bind(JOB).all<any>()).results;
const post = (body: Record<string, unknown>) => api("/api/duties/mac-run", { method: "POST", body });
const run = (body: Record<string, unknown>, now = NOW) => recordMacRun(env.DB, { label: LABEL, exit_code: 0, ...body }, now);

beforeEach(async () => {
  await env.DB.exec("DELETE FROM cloud_job_dispatches WHERE event = 'own-run';");
});

describe("the report is taken only for a job the Schedule lists", () => {
  it("keeps a listed label's run and refuses an unknown label or a report with no exit code", async () => {
    expect((await post({ label: LABEL, exit_code: 0, owed_count: 2, output_count: 2 })).status).toBe(200);
    expect(await rows()).toHaveLength(1);
    expect((await post({ label: "com.invented.job", exit_code: 0 })).status).toBe(400);
    expect((await post({ label: LABEL, owed_count: 0 })).status).toBe(400);
    expect(await rows()).toHaveLength(1);
  });

  it("writes nothing for a job that reports on its duty's run", async () => {
    expect(await recordMacRun(env.DB, { label: "com.seq.boss-credentials", exit_code: 0, owed_count: 1, output_count: 1 }, NOW))
      .toEqual({ recorded: false, job: "credentials" });
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM cloud_job_dispatches WHERE event = 'own-run'`).first<{ n: number }>())!.n).toBe(0);
  });

  it("stores a count that is not a sound number as unknown, never 0", async () => {
    await run({ owed_count: "0", output_count: -3 });
    expect((await rows())[0]).toMatchObject({ owed_count: null, output_count: null });
    expect((await item()).state).not.toMatch(/^(done|nothing_owed)$/);
  });

  it("says the record was not kept when the write fails", async () => {
    const down = { prepare: () => ({ bind: () => ({ run: async () => { throw new Error("invented outage"); } }) }) } as unknown as D1Database;
    await expect(recordMacRun(down, { label: LABEL, exit_code: 0 }, NOW)).rejects.toThrow("invented outage");
  });
});

describe("the daily check reads a Mac run as what it says", () => {
  it("no record is never done; all done is done; work left and a failed run are stopped", async () => {
    expect((await item()).state).not.toMatch(/^(done|nothing_owed)$/);
    await run({ owed_count: 2, output_count: 2 });
    expect((await item()).state).toBe("done");
    await run({ owed_count: 3, output_count: 1 }, NOW + 24 * HOUR);
    expect(await item(NOW + 24 * HOUR)).toMatchObject({ state: "stopped", code: "WORK_LEFT" });
    await run({ exit_code: 1, why: "NAMED STOP [INVENTED] it broke", owed_count: 1, output_count: 1 }, NOW + 48 * HOUR);
    const broke = await item(NOW + 48 * HOUR);
    expect(broke).toMatchObject({ state: "stopped", code: "INVENTED" });
    expect(broke.proof).toContain("INVENTED");
  });

  it("a job that has never said its work: a failed run shows, and a later good run is not called unread", async () => {
    await run({ exit_code: 2 });
    expect(await item()).toMatchObject({ state: "stopped", code: "FAILED" });
    await run({}, NOW + 24 * HOUR);
    expect((await item(NOW + 24 * HOUR)).state).toBe("unproven");
  });

  it("an unread count is never done", async () => {
    await run({ owed_count: -1 });
    expect((await item()).state).toBe("unread");
  });

  it("work left at a clean window stop is a wait until its restart time, then stopped", async () => {
    await run({ owed_count: 4, output_count: 1, wait_until: NOW + HOUR / 2, wait_for: "the night window" });
    expect((await item()).state).toBe("waiting");
    expect(await item(NOW + HOUR)).toMatchObject({ state: "stopped", code: "WAIT_OVERDUE" });
  });

  it("a restart time weeks out is no restart time: the work left stays stopped", async () => {
    await run({ owed_count: 4, output_count: 1, wait_until: NOW + 30 * 24 * HOUR, wait_for: "someday" });
    expect(await item()).toMatchObject({ state: "stopped", code: "WORK_LEFT" });
  });

  it("a window stop that said no counts is never done", async () => {
    await run({ wait_until: NOW + 10 * HOUR, wait_for: "the night window" });
    expect((await item()).state).toBe("unproven");
  });

  it("two runs a day are one record, and a quiet second run keeps the first count", async () => {
    await run({ owed_count: 2, output_count: 2 });
    await run({ owed_count: 0, output_count: 0 }, NOW + HOUR);
    expect(await rows()).toEqual([expect.objectContaining({ owed_count: 2, output_count: 2 })]);
  });

  it("a run past midnight Central is the next day's record, across a clock change too", async () => {
    // 23:59 and 00:01 Central around 8 Mar 2027 (clocks go forward that night).
    await run({ owed_count: 1, output_count: 1 }, Date.UTC(2027, 2, 14, 5, 59));
    await run({ owed_count: 1, output_count: 1 }, Date.UTC(2027, 2, 14, 6, 1));
    await run({ owed_count: 1, output_count: 1 }, Date.UTC(2027, 2, 15, 4, 59));
    await run({ owed_count: 1, output_count: 1 }, Date.UTC(2027, 2, 15, 5, 1));
    expect((await rows()).map((r: any) => r.key)).toEqual([`${JOB}:own:2027-03-13`, `${JOB}:own:2027-03-14`, `${JOB}:own:2027-03-15`]);
  });
});
