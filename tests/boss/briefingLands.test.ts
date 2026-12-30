import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureTodaysBriefing } from "../../src/worker/boss/duties/briefingFreeLane";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { readBriefingMorning } from "../../src/worker/boss/duties/briefingMorning";
import { reapSilentRuns } from "../../src/worker/boss/backends/reap";
import { all, insertTask, row, uid } from "./helpers";

const at = (hours: number, minutes = 0) => Date.UTC(2026, 11, 11, hours + 6, minutes);
const day = "2026-12-11";
const briefing = JSON.stringify({ delivers: "executive_reports" });
const latest = () => row("SELECT status, task_id, written_by, summary FROM executive_reports WHERE day_id = ?", day);
const tasks = () => all("SELECT id, status FROM tasks WHERE input LIKE '%executive_reports%'");

/** Every call out of the Worker is counted and refused: the briefing has no writer but a plan seat. */
let outward: ReturnType<typeof vi.fn>;
let send: ReturnType<typeof vi.fn>;
const local = () => ({ ...env, TASKS: { send } }) as never;

beforeEach(() => {
  send = vi.fn(async () => {});
  outward = vi.fn(async () => { throw new Error("no call out is allowed here"); });
  vi.stubGlobal("fetch", outward);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function tick(when: number) {
  vi.spyOn(Date, "now").mockReturnValue(when);
  await ensureTodaysBriefing(local(), when);
}

async function task(status: string, created = at(4)) {
  const id = await insertTask({ input: briefing, status });
  await env.DB.prepare("UPDATE tasks SET created_at = ? WHERE id = ?").bind(created, id).run();
  return id;
}

async function run(taskId: string, claimed: number | null) {
  const id = uid("brn");
  await env.DB.prepare(
    `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, claimed_at, status)
     VALUES (?, ?, 'bk_claude_code', '{}', ?, ?, 'running')`,
  ).bind(id, taskId, at(4), claimed).run();
  return id;
}

const macSeen = (when: number) => env.DB.prepare(
  `INSERT INTO sync_device (device_id, kind, label, last_seen_at) VALUES (?, 'private', 'Fixture Mac', ?)`,
).bind(uid("dev"), when).run();

const spend = (backend: string, until: number) =>
  env.DB.prepare("UPDATE execution_backends SET exhausted_until = ? WHERE id = ?").bind(until, backend).run();

describe("the five-minute briefing guarantee", () => {
  it("leaves the existing seat's report and an in-flight seat alone", async () => {
    const id = await task("running");
    await run(id, at(4, 5));
    await tick(at(4, 10));
    await env.DB.prepare(
      `INSERT INTO executive_reports (id, day_id, generated_at, task_id, status)
       VALUES ('xr_ready', ?, ?, ?, 'complete')`,
    ).bind(day, at(4, 20), id).run();
    await tick(at(5, 15));
    expect(send).not.toHaveBeenCalled();
    expect(await tasks()).toHaveLength(1);
    expect(await latest()).toMatchObject({ status: "complete", task_id: id });
  });

  it("asks a plan seat again after a seat failure, once across two ticks at once", async () => {
    await task("failed");
    await macSeen(at(6, 55));
    vi.spyOn(Date, "now").mockReturnValue(at(6, 55));
    await Promise.all([ensureTodaysBriefing(local(), at(6, 55)), ensureTodaysBriefing(local(), at(6, 55))]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await tasks()).toHaveLength(2);
    expect(outward).not.toHaveBeenCalled();
  });

  it("goes back to a plan seat after an unclaimed seat, never a free one", async () => {
    const claimed = null; const when = at(4, 25);
    const id = await task("running");
    const backend = await run(id, claimed);
    await macSeen(when);
    vi.spyOn(Date, "now").mockReturnValue(when);
    const reaped = await reapSilentRuns(local(), when);
    expect(reaped.reaped).toContain(backend);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await all("SELECT 1 FROM task_events WHERE event = 'briefing_free_lane'")).toEqual([]);
    expect(outward).not.toHaveBeenCalled();
  });

  it("does not dispatch a second full write after a claimed seat stops silently", async () => {
    const id = await task("running");
    const backend = await run(id, at(4, 5));
    const when = at(5, 10);
    await macSeen(when);
    vi.spyOn(Date, "now").mockReturnValue(when);
    const reaped = await reapSilentRuns(local(), when);
    expect(reaped.reaped).toContain(backend);
    expect(send).not.toHaveBeenCalled();
    expect(await latest()).toMatchObject({ status: "failed", summary: expect.stringContaining("No automatic full rewrite") });
  });

  it("keeps an early partial without starting another writer on any tick", async () => {
    const id = await task("failed");
    await env.DB.prepare(
      `INSERT INTO executive_reports (id, day_id, generated_at, task_id, status, sections, floor)
       VALUES ('xr_partial', ?, ?, ?, 'partial', '[{"key":"top_5_headlines","items":[{"headline":"Invented headline"}]}]', '{"pass":false,"misses":["Depth"]}')`,
    ).bind(day, at(4, 20), id).run();
    for (const when of [at(4, 25), at(5, 10), at(6, 35), at(10, 5)]) {
      await macSeen(when);
      await tick(when);
    }
    expect(send).not.toHaveBeenCalled();
    expect(await tasks()).toHaveLength(1);
    expect(await latest()).toMatchObject({ status: "partial", task_id: id });
  });

  it("a late scheduled clock and recovery can admit only one initial task across simultaneous ticks", async () => {
    await env.DB.prepare("UPDATE standing_duties SET suspended = 1 WHERE id != 'duty_exec_intel'").run();
    await env.DB.prepare("UPDATE standing_duties SET next_due_at = ?, last_run_at = NULL, last_task_id = NULL WHERE id = 'duty_exec_intel'").bind(at(4)).run();
    const when = at(4, 20);
    vi.spyOn(Date, "now").mockReturnValue(when);
    await Promise.all([materialiseDueDuties(local(), when), ensureTodaysBriefing(local(), when)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await tasks()).toHaveLength(1);
    expect(outward).not.toHaveBeenCalled();
  });

  it("asks a seat for a briefing whose duty never fired, once the claim grace has passed", async () => {
    await env.DB.prepare("UPDATE standing_duties SET last_run_at = ?, last_task_id = NULL, next_due_at = ? WHERE id = 'duty_exec_intel'")
      .bind(at(4), at(4) + 86_400_000).run();
    await tick(at(4, 15));
    expect(send).not.toHaveBeenCalled();
    await tick(at(4, 20));
    expect(send).toHaveBeenCalledTimes(1);
    expect(await tasks()).toHaveLength(1);
  });

  it("asks the seat that has room when the other is out", async () => {
    await task("failed");
    await macSeen(at(4, 30));
    await spend("bk_codex", at(20));
    await tick(at(4, 30));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("waits with every seat out, takes the first one back, and writes nothing meanwhile", async () => {
    await task("failed");
    await macSeen(at(4, 30));
    await spend("bk_claude_code", at(9));
    await spend("bk_codex", at(20));
    await spend("bk_antigravity", at(20));
    await tick(at(4, 30));
    expect(send).not.toHaveBeenCalled();
    expect(await readBriefingMorning(env as never, at(4, 30))).toMatchObject({
      decision: { action: "none", why: expect.stringContaining("Every plan seat is out of room") },
    });
    // 07:00 to 10:00 her Mac claims nothing, so nothing is queued and the reason says so.
    await macSeen(at(9, 5));
    await tick(at(9, 5));
    expect(send).not.toHaveBeenCalled();
    expect(await readBriefingMorning(env as never, at(9, 5))).toMatchObject({
      decision: { why: expect.stringContaining("Your Mac takes no work from 07:00 Central to 10:00 Central") },
    });
    await macSeen(at(10, 5));
    await tick(at(10, 5));
    expect(send).toHaveBeenCalledTimes(1);
    expect(outward).not.toHaveBeenCalled();
  });

  it("says once why there is no briefing when no seat came back by 11:30", async () => {
    await task("failed");
    await spend("bk_claude_code", at(20));
    await spend("bk_codex", at(20));
    await spend("bk_antigravity", at(20));
    await tick(at(11, 25));
    expect(await latest()).toBeNull();
    await tick(at(11, 30));
    await tick(at(11, 35));
    const report = await latest();
    expect(report).toMatchObject({ status: "failed", written_by: null });
    expect(report.summary.match(/No plan seat wrote today's briefing by 11:30 Central\./g)).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
    expect(outward).not.toHaveBeenCalled();
  });

  it("never queues a second write while one is already waiting for its seat", async () => {
    await task("queued", at(4));
    await macSeen(at(6));
    await tick(at(6));
    expect(send).not.toHaveBeenCalled();
    expect(await tasks()).toHaveLength(1);
  });

  it("never dispatches a third task after two no-claim attempts", async () => {
    await task("failed", at(4));
    await task("failed", at(4, 25));
    await macSeen(at(4, 40));
    await tick(at(4, 40));
    expect(send).not.toHaveBeenCalled();
    await macSeen(at(5, 15));
    await tick(at(5, 15));
    expect(send).not.toHaveBeenCalled();
  });

  it("records the two-attempt cap", async () => {
    for (let i = 0; i < 2; i++) await task("failed", at(4, i));
    await macSeen(at(8));
    await tick(at(8));
    expect(send).not.toHaveBeenCalled();
    expect(await latest()).toMatchObject({ status: "failed", summary: expect.stringContaining("2 attempts") });
  });

  it("starts nothing after the writing window or during an owner stop", async () => {
    await task("failed");
    await macSeen(at(13));
    await tick(at(13));
    await env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('owner_operating_stop', 'stopped', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).bind(at(5)).run();
    await macSeen(at(5));
    await tick(at(5));
    expect(send).not.toHaveBeenCalled();
    expect(await tasks()).toHaveLength(1);
  });
});
