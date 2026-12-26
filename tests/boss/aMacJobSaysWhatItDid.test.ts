import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { superviseJobs } from "../../src/worker/boss/agents/supervision";
import { recordMacRun } from "../../src/worker/boss/agents/macRun";
import { runsFor } from "../../src/worker/boss/alarms/kendra";
import { floorVerdict } from "../../src/shared/boss/alarms/rules.mjs";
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

describe("a duty whose script writes no duty run (the marketplace listings)", () => {
  const DUTY = "duty_pnp_marketplace";
  const SHOP = (body: Record<string, unknown>, now = NOW) => recordMacRun(env.DB, { label: "com.seq.boss-fb-renew", exit_code: 0, ...body }, now);
  const due = { owed_count: 1, output_count: 1 };
  const quiet = { owed_count: 0, owed_why: "no weekly renewal is due" };
  const kept = async () => (await env.DB.prepare(`SELECT outcome, owed_count, output_count, reason, source FROM duty_runs WHERE duty_id = ? ORDER BY finished_at, rowid`).bind(DUTY).all<any>()).results;

  beforeEach(async () => {
    // The live duty row was made by hand, not by a migration.
    await env.DB.prepare(`INSERT OR IGNORE INTO standing_duties (id, name, employee_id, lane, local_hour, local_minute, timezone, cadence,
      next_due_at, executor, task_kind, task_title, success_criteria, suspended, output_floor, output_runs, output_metric, output_since)
      VALUES (?, 'Marketplace listings', 'emp_research', 'ops', 13, 40, 'America/Chicago', 'daily', ?, 'local_job', 'ops', 'Renew the listings', 'Every listing checked', 0, 1, 2, 'listings checked', 0)`)
      .bind(DUTY, NOW).run();
    await env.DB.prepare(`DELETE FROM duty_runs WHERE duty_id = ?`).bind(DUTY).run();
  });

  it("keeps the report as the duty's run, and the daily check reads it", async () => {
    expect(await SHOP(due)).toEqual({ recorded: true, job: "pnp-marketplace" });
    expect(await kept()).toEqual([{ outcome: "ok", owed_count: 1, output_count: 1, reason: null, source: "launchd" }]);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM cloud_job_dispatches WHERE job = 'pnp-marketplace'`).first<{ n: number }>())!.n).toBe(0);
    expect((await item(Date.now(), "pnp-marketplace")).state).toBe("done");
    await SHOP(quiet);
    expect((await kept())[1]).toMatchObject({ outcome: "ok", owed_count: 0, output_count: null, reason: "NOTHING OWED because no weekly renewal is due" });
  });

  it("keeps a failed run as failed and an unsaid count as empty", async () => {
    await SHOP({ exit_code: 1 });
    expect((await kept())[0]).toMatchObject({ outcome: "failed", owed_count: null, output_count: null, reason: "the job exited 1" });
  });

  it("moves the duty's clock on a good run, and leaves it where it was on a failed one", async () => {
    const stamp = () => env.DB.prepare(`SELECT last_run_at, last_outcome, last_failure_reason, next_due_at FROM standing_duties WHERE id = ?`).bind(DUTY).first<any>();
    await env.DB.prepare(`UPDATE standing_duties SET last_run_at = NULL, last_outcome = NULL, next_due_at = ? WHERE id = ?`).bind(NOW - 86_400_000, DUTY).run();
    await SHOP({ exit_code: 1 });
    expect(await stamp()).toEqual({ last_run_at: null, last_outcome: "failed", last_failure_reason: "the job exited 1", next_due_at: NOW - 86_400_000 });
    await SHOP(due);
    const after = await stamp();
    expect(after).toMatchObject({ last_run_at: NOW, last_outcome: "ok", last_failure_reason: null });
    expect(after.next_due_at).toBeGreaterThan(NOW);
  });

  it("days that owed nothing are neither low runs nor the run that clears the floor", async () => {
    const floor = async () => runsFor(env, (await env.DB.prepare(`SELECT * FROM standing_duties WHERE id = ?`).bind(DUTY).first<any>())!);
    const verdict = async () => floorVerdict({ output_floor: 1, output_runs: 2 } as never, await floor());
    await SHOP(quiet);
    await SHOP(quiet);
    expect(await verdict()).toMatchObject({ alarm: false, clear: null });
    await SHOP({ owed_count: 1, output_count: 0 });
    await SHOP(quiet);
    expect((await verdict()).alarm).toBe(false);
    await SHOP({ owed_count: 1, output_count: 0 });
    await SHOP(quiet);
    expect((await verdict()).alarm).toBe(true);
  });
});
