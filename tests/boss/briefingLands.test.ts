import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { ensureTodaysBriefing } from "../../src/worker/boss/duties/briefingFreeLane";
import { FREE_LANE_RESUME_AFTER_MS, readBriefingMorning } from "../../src/worker/boss/duties/briefingMorning";
import { reapSilentRuns } from "../../src/worker/boss/backends/reap";
import { all, insertTask, row, uid } from "./helpers";

const at = (hours: number, minutes = 0) => Date.UTC(2026, 11, 11, hours + 6, minutes);
const day = "2026-12-11";
const briefing = JSON.stringify({ delivers: "executive_reports" });
const latest = () => row("SELECT status, task_id, written_by, summary FROM executive_reports WHERE day_id = ?", day);
const grounded = () => vi.fn(async () => ({
  state: "done" as const,
  model: "gemini-fixture",
  page: {
    status: "partial" as const,
    title: "Public market data",
    summary: "Rates were unchanged [1].",
    markdown: "## 1. Top stories\n- Rates were unchanged [1].",
    sources: [{ title: "Public release", url: "https://example.com/release" }],
    gaps: [],
  },
}));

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

describe("the five-minute briefing guarantee", () => {
  it("leaves the existing seat's report and an in-flight seat alone", async () => {
    const id = await task("running");
    await run(id, at(4, 5));
    const google = grounded();
    await ensureTodaysBriefing(env as never, at(4, 10), google);
    expect(google).not.toHaveBeenCalled();
    await env.DB.prepare(
      `INSERT INTO executive_reports (id, day_id, generated_at, task_id, status)
       VALUES ('xr_ready', ?, ?, ?, 'complete')`,
    ).bind(day, at(4, 20), id).run();
    await ensureTodaysBriefing(env as never, at(5, 15), google);
    expect(google).not.toHaveBeenCalled();
    expect(await latest()).toMatchObject({ status: "complete", task_id: id });
  });

  it.each([
    { label: "unclaimed", claimed: null, tick: at(4, 25) },
    { label: "silent", claimed: at(4, 5), tick: at(5, 10) },
  ])("lands a public briefing after a $label seat", async ({ claimed, tick }) => {
    const id = await task("running");
    const backend = await run(id, claimed);
    const google = grounded();
    // Reaping and the guarantee can run on separate invocations. Here the scheduled guarantee
    // acquires the recovery first, with the provider stub at its public-input boundary.
    const clock = vi.spyOn(Date, "now").mockReturnValue(tick);
    try {
      await ensureTodaysBriefing(env as never, tick, google);
      expect(google).toHaveBeenCalledTimes(1);
      const reaped = await reapSilentRuns(env as never, tick);
      expect(reaped.reaped).toContain(backend);
      expect(await latest()).toMatchObject({ status: "partial", written_by: expect.stringContaining("gemini-fixture") });
    } finally { clock.mockRestore(); }
  });

  it("lands a report after a seat failure and shares a single writer across ticks", async () => {
    const id = await task("failed");
    const google = grounded();
    await Promise.all([
      ensureTodaysBriefing(env as never, at(6, 55), google),
      ensureTodaysBriefing(env as never, at(6, 55), google),
    ]);
    expect(google).toHaveBeenCalledTimes(1);
    expect(await latest()).toMatchObject({ status: "partial", task_id: id, written_by: expect.stringContaining("gemini-fixture") });
    expect(await all("SELECT id FROM tasks WHERE input LIKE '%executive_reports%'")).toHaveLength(1);
  });

  it("uses the seat while it can fail and still leave the free lane time", async () => {
    await task("failed");
    const early = at(4, 30);
    await env.DB.prepare(
      `INSERT INTO sync_device (device_id, kind, label, last_seen_at)
       VALUES ('fixture-seat', 'private', 'Fixture Mac', ?)`,
    ).bind(early).run();
    const google = grounded();
    const send = vi.fn(async () => {});
    const clock = vi.spyOn(Date, "now").mockReturnValue(early);
    try {
      await ensureTodaysBriefing({ ...env, TASKS: { send } } as never, early, google);
      expect(send).toHaveBeenCalledTimes(1);
      expect(google).not.toHaveBeenCalled();
      expect(await all(`SELECT id FROM tasks WHERE input LIKE '%executive_reports%' AND status = 'queued'`)).toHaveLength(1);
    } finally { clock.mockRestore(); }
  });

  it("materialises a missed firing for the free lane without enqueuing another seat", async () => {
    const google = grounded();
    const send = vi.fn(async () => {});
    const local = { ...env, TASKS: { send } };
    const clock = vi.spyOn(Date, "now").mockReturnValue(at(4, 20));
    try {
      await env.DB.prepare("UPDATE standing_duties SET last_run_at = ?, last_task_id = NULL, next_due_at = ? WHERE id = 'duty_exec_intel'")
        .bind(at(4), at(4) + 86_400_000).run();
      await ensureTodaysBriefing(local as never, at(4, 15), google);
      expect(google).not.toHaveBeenCalled();
      await ensureTodaysBriefing(local as never, at(4, 20), google);
      expect(google).toHaveBeenCalledTimes(1);
      expect(send).not.toHaveBeenCalled();
      const duty = await row("SELECT last_task_id FROM standing_duties WHERE id = 'duty_exec_intel'");
      expect(await latest()).toMatchObject({ status: "partial", task_id: duty.last_task_id });
    } finally { clock.mockRestore(); }
  });

  it("keeps the briefing running between rungs and refreshes its live window", async () => {
    const id = await task("running", at(4, 25));
    const event = (idForEvent: string, when: number, detail: object) => env.DB.prepare(
      `INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'briefing_free_lane', ?)`,
    ).bind(idForEvent, id, when, JSON.stringify(detail)).run();
    await event("tev_started", at(4, 25), { phase: "started" });
    await event("tev_google_cap", at(4, 32), { phase: "rung", code: "FREE_SEARCH_CAP", why: "Google capped" });
    expect(await readBriefingMorning(env as never, at(4, 46))).toMatchObject({
      decision: { action: "none" }, liveUntil: at(4, 32) + FREE_LANE_RESUME_AFTER_MS,
    });
  });

  it("resumes a stopped Worker on the same task after its lease expires", async () => {
    const id = await task("running", at(4, 25));
    await env.DB.prepare(
      `INSERT INTO task_events (id, task_id, ts, event, detail)
       VALUES ('tev_crashed', ?, ?, 'briefing_free_lane', '{"phase":"started"}')`,
    ).bind(id, at(4, 25)).run();
    const google = grounded();
    await ensureTodaysBriefing(env as never, at(4, 40), google);
    expect(google).not.toHaveBeenCalled();
    await ensureTodaysBriefing(env as never, at(4, 45), google);
    expect(google).toHaveBeenCalledTimes(1);
    expect(await latest()).toMatchObject({ task_id: id, status: "partial" });
  });

  it("does not start a writer after the last safe minute or during an owner stop", async () => {
    const google = grounded();
    await task("failed");
    await ensureTodaysBriefing(env as never, at(7, 35), google);
    expect(await latest()).toMatchObject({ status: "failed", summary: expect.stringContaining("email cutoff") });
    await env.DB.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES ('owner_operating_stop', 'stopped', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).bind(at(5)).run();
    await ensureTodaysBriefing(env as never, at(5), google);
    expect(google).not.toHaveBeenCalled();
  });
});
