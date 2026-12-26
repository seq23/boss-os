import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { workerEvidence } from "../../src/worker/boss/agents/workerEvidence";

/**
 * A DUTY'S WORK COUNTS FOR THE RUN IT WAS OWED TO, HOWEVER LATE IT FINISHED (25 Dec 2026). "Tool scout" and
 * "link prospects" waited for AI plan room, finished a day late and read "handled 0 of 1". The database half:
 * what the Worker hands the daily check. The check's half is tests/dutyBatchCheck.test.ts. All data is invented.
 */

const DUTY = "duty_tool_scout";
const at = (day: string, hour = 14) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00Z`);
const SATURDAY = at("2026-12-26", 12);

let made = 0;
async function task(day: string, status: string) {
  const id = `tsk_test_batch_${++made}`;
  await env.DB.prepare(`INSERT INTO tasks (id, lane, employee_id, title, status, created_at, input) VALUES (?, 'ops', 'emp_research', 'TEST duty task', ?, ?, ?)`)
    .bind(id, status, at(day), JSON.stringify({ duty_id: DUTY })).run();
  return id;
}

/** The task is parked, unclaimed, on a seat that is spent until `until`. */
async function park(id: string, until: number, by: "report" | "device", reason: string) {
  await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_by = ?, exhausted_reason = ? WHERE id = 'bk_claude_code'`).bind(until, by, reason).run();
  await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, status) VALUES (?, ?, 'bk_claude_code', '{}', ?, 'running')`)
    .bind(`brn_${id}`, id, at("2026-12-24")).run();
}

const batch = async (now = SATURDAY) => (await workerEvidence(env.DB, now)).dutyBatches?.[DUTY];

beforeEach(async () => {
  await env.DB.exec("DELETE FROM backend_runs WHERE id LIKE 'brn_tsk_test_batch_%';");
  await env.DB.exec("DELETE FROM tasks WHERE id LIKE 'tsk_test_batch_%';");
});

describe("the batch a duty was last owed", () => {
  it("is the latest day filed before today, done however late, and only that day", async () => {
    await task("2026-12-17", "done");
    await task("2026-12-24", "done");
    await task("2026-12-26", "running");
    expect(await batch()).toEqual({ day: "2026-12-24", source: 1, handled: 1, open: 0, carried: 0, waiting: null });
  });

  it("carries an older task never finished, but not one that failed or was finished since", async () => {
    await task("2026-12-03", "running");
    await task("2026-12-10", "failed");
    await task("2026-12-17", "done");
    await task("2026-12-24", "failed");
    expect(await batch()).toMatchObject({ source: 1, handled: 0, open: 0, carried: 1 });
  });

  it("keeps an unfinished task older than the look-back", async () => {
    await task("2026-10-01", "queued");
    expect(await batch()).toMatchObject({ day: "", source: 0, carried: 1 });
  });

  it("says waiting only when every unfinished task is held for AI plan room", async () => {
    await park(await task("2026-12-24", "running"), at("2027-01-05"), "report", "You've hit your usage limit.");
    expect((await batch())?.waiting).toEqual({ since: at("2026-12-24"), until: at("2027-01-05") });
    await task("2026-12-24", "failed");
    expect(await batch()).toMatchObject({ source: 2, waiting: null });
  });

  it("a seat her Mac could not use is waiting only when the words say the plan was out, and only until the hold ends", async () => {
    await park(await task("2026-12-24", "running"), at("2027-01-05"), "device", "invented: signed out of this seat");
    expect((await batch())?.waiting).toBeNull();
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_reason = 'out of usage' WHERE id = 'bk_claude_code'`).run();
    expect((await batch())?.waiting).toMatchObject({ until: at("2027-01-05") });
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_claude_code'`).bind(at("2026-12-25")).run();
    expect((await batch())?.waiting).toBeNull();
  });

  it("an unread task list is null, never an empty batch", async () => {
    await task("2026-12-24", "done");
    const down = { prepare: (sql: string) => (/FROM tasks t\b/.test(sql)
      ? { bind: () => ({ all: async () => { throw new Error("invented outage"); } }) } : env.DB.prepare(sql)) } as unknown as D1Database;
    expect((await workerEvidence(down, SATURDAY)).dutyBatches).toBeNull();
  });
});
