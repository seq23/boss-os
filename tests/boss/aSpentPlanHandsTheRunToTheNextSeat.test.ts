import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { all, api, insertTask, row } from "./helpers";

/**
 * A SEAT WHOSE PLAN RUNS OUT MID-RUN HANDS THE RUN TO THE OTHER SEAT — AND THE OTHER FOUR DUTIES
 * HAVE AN OTHER SEAT TO HAND IT TO (29 Sep 2026, migrations 0274 and 0275).
 *
 * Before: five duties run on the Claude seat; only the briefing named Codex. So on a day her Claude
 * plan was spent, four of them failed with `bk_codex` enabled, priced and idle beside them, and even
 * the briefing only walked to Codex at DISPATCH (a spent ceiling in this system's own ledger) — never
 * when the plan ran out UNDER a run, because the runner had no idea and the report route had no way
 * to say "put this back".
 *
 * Every step below runs the shipped materialiser, consumer, claim route and report route against the
 * real migrated database. Nothing here starts a CLI or spends anything.
 */

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });

const NOW = Date.now();
const FOUR = ["duty_brokerage_sourcing", "duty_link_prospects", "duty_practice_week", "duty_tool_scout"];

async function seatsReset() {
  await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', spent_micros = 0, window_started_at = NULL, monthly_ceiling_micros = 50000000, ceiling_source = 'stored', exhausted_until = NULL, exhausted_reason = NULL WHERE id = 'bk_claude_code'`).run();
  await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', spent_micros = 0, window_started_at = NULL, monthly_ceiling_micros = 0, exhausted_until = NULL, exhausted_reason = NULL WHERE id = 'bk_codex'`).run();
}
beforeEach(seatsReset);
afterEach(seatsReset);

async function fire(dutyId: string): Promise<{ taskId: string }> {
  const out = await materialiseDueDuties(env as any, NOW, dutyId);
  expect(out.fired, `${dutyId} did not fire: ${JSON.stringify(out.skipped)}`).toHaveLength(1);
  const taskId = out.fired[0]!.task_id;
  expect(taskId).toBeTypeOf("string");
  await handleTask(env as any, { taskId: taskId!, lane: "ops" });
  return { taskId: taskId! };
}

const claim = (backend_id: string, fallback_from: string[] = []) =>
  api("/api/backends/claim", { method: "POST", body: { device_id: "dev_test", backend_id, ...(fallback_from.length ? { fallback_from } : {}) } }).then(async (r) => ({ status: r.status, data: (await r.json() as any).data }));

const spentPacket = (runId: string, taskId: string, backend: string) => ({
  device_id: "dev_test",
  evidence: {
    run_id: runId, task_id: taskId, backend_id: backend, status: "failed", summary: "usage limit reached",
    files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [],
    rollback_ref: null, refusal_reason: null, error: `${backend} has run out of usage and said: usage limit reached`, cost_micros: 0,
    started_at: NOW, finished_at: NOW + 1000,
    seat_exhausted: { notice: "usage limit reached", retry_after_seconds: 3600 },
  },
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("0275 — the four other seat duties walk Claude Code, then Codex", () => {
  it("carries the ladder on each, with each duty's own Claude model kept and Codex left on its default", async () => {
    for (const id of FOUR) {
      const d = await row<any>(`SELECT task_input FROM standing_duties WHERE id = ?`, id);
      const input = JSON.parse(d.task_input);
      expect(input.backend_ladder, id).toEqual(["bk_claude_code", "bk_codex"]);
      expect(input.requested.model_by_backend, id).toEqual({ bk_claude_code: input.requested.model, bk_codex: null });
      expect(input.requested.model, `${id} lost its model`).toBeTruthy();
      // These read the live web and a cloud completion cannot: no cloud rungs beneath the seats.
      expect(input.cloud_fallback, `${id} must not fall to a model that cannot open a page`).toBeUndefined();
    }
  });

  it("leaves every duty that is not a seat duty as it was; the briefing is OpenAI first and never falls to the cloud (0298)", async () => {
    const briefing = JSON.parse((await row<any>(`SELECT task_input FROM standing_duties WHERE id = 'duty_exec_intel'`)).task_input);
    expect(briefing.backend_ladder).toEqual(["bk_codex", "bk_claude_code"]);
    expect(briefing.cloud_fallback).toBe(false);
    // The monthly quality read (0365) is a seat duty born with its ladder: Claude's seat, then Codex's, never the cloud.
    const read = JSON.parse((await row<any>(`SELECT task_input FROM standing_duties WHERE id = 'duty_quality_read'`)).task_input);
    expect(read.backend_ladder).toEqual(["bk_claude_code", "bk_codex"]);
    expect(read.cloud_fallback).toBeUndefined();
    // The weekly briefing (0427) is a seat duty born with the same ladder: Claude's seat, then Codex's.
    const weekly = JSON.parse((await row<any>(`SELECT task_input FROM standing_duties WHERE id = 'duty_exec_weekly'`)).task_input);
    expect(weekly.backend_ladder).toEqual(["bk_claude_code", "bk_codex"]);
    const SEATED = ["duty_exec_intel", "duty_quality_read", "duty_exec_weekly", ...FOUR];
    const others = await all<any>(`SELECT id, task_input FROM standing_duties WHERE id NOT IN (${SEATED.map(() => "?").join(",")})`, ...SEATED);
    expect(others.length).toBeGreaterThan(10);
    for (const d of others) expect(JSON.parse(d.task_input ?? "{}").backend_ladder, d.id).toBeUndefined();
  });

  it("owner, 3 Nov 2026: a fired seat duty parks for Codex first, on Codex's own default, marked to wait out a Codex limit", async () => {
    const { taskId } = await fire("duty_tool_scout");
    const run = await row<any>(`SELECT backend_id, requested FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId);
    expect(run.backend_id).toBe("bk_codex");
    const requested = JSON.parse(run.requested);
    expect(requested.backend_ladder).toEqual(["bk_codex", "bk_claude_code"]);
    expect(requested.model, "a Claude model id reached the Codex seat").toBeUndefined();
    expect(requested.codex_limit_waits).toBe(true);
  });

  it("the old \"OpenAI first\" switch no longer reorders: OFF, the duty is still Codex first", async () => {
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('seat_order_openai_first','off',?) ON CONFLICT(key) DO UPDATE SET value = 'off'`).bind(Date.now()).run();
    const { taskId } = await fire("duty_tool_scout");
    const run = await row<any>(`SELECT backend_id, requested FROM backend_runs WHERE task_id = ? AND status = 'running' ORDER BY started_at DESC`, taskId);
    expect(run.backend_id).toBe("bk_codex");
    expect(JSON.parse(run.requested).backend_ladder).toEqual(["bk_codex", "bk_claude_code"]);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("a Codex limit UNDER a run: the Claude seat takes it, else it waits for the reset (owner, 6 Nov 2026)", () => {
  it("Codex claims, reports its plan spent → the run waits on Codex, unclaimed; with no Claude claim, Codex takes it after the reset and succeeds", async () => {
    const { taskId } = await fire("duty_tool_scout");
    const first = await claim("bk_codex");
    const runId = first.data.run.run_id as string;

    const rep = await api("/api/backends/report", { method: "POST", body: spentPacket(runId, taskId, "bk_codex") });
    expect(rep.status, await rep.clone().text()).toBe(200);

    // Not failed, not finished, still Codex's: back in the queue, unclaimed.
    const run = await row<any>(`SELECT status, claimed_at, finished_at, backend_id FROM backend_runs WHERE id = ?`, runId);
    expect(run.status).toBe("running");
    expect(run.claimed_at).toBeNull();
    expect(run.finished_at).toBeNull();
    expect(run.backend_id).toBe("bk_codex");
    expect((await rep.clone().json() as any).data.outcome_class).toBe("waiting_for_reset");
    expect(await row(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'codex_limit_wait'`, taskId)).not.toBeNull();
    const stamped = await row<any>(`SELECT exhausted_until FROM execution_backends WHERE id = 'bk_codex'`);
    expect(stamped.exhausted_until).toBeGreaterThan(Date.now());

    // The reset: Codex takes it and finishes it.
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_reason = NULL WHERE id = 'bk_codex'`).run();
    const second = await claim("bk_codex");
    expect(second.data.run?.run_id).toBe(runId);
    const done = await api("/api/backends/report", {
      method: "POST",
      body: {
        device_id: "dev_test",
        evidence: {
          run_id: runId, task_id: taskId, backend_id: "bk_codex", status: "succeeded", summary: "Codex wrote it.",
          files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [],
          rollback_ref: null, refusal_reason: null, error: null, cost_micros: 0, started_at: NOW, finished_at: NOW + 1000, seat_exhausted: null,
          // A run "succeeds" only when what it delivers reaches the floor (13 Nov 2026): three new tools.
          delivers: { tools: [1, 2, 3].map((i) => ({ name: `Tool ${i}`, url: `https://tool-${i}.example.com/`, what_it_does: "Does one thing well.", evidence: "An independent review.", evidence_url: `https://reviews.example.org/tool-${i}` })) },
        },
      },
    });
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, runId)).status).toBe("succeeded");
  });

  it("records a spent run as failed when its ladder has no later seat", async () => {
    const taskId = await insertTask({
      status: "queued", title: "Single-seat deliverable", intake_kind: "research",
      input: JSON.stringify({ backend_id: "bk_codex", cloud_fallback: false, delivers: "tool_suggestions" }),
    });
    await handleTask(env, { taskId, lane: "ops" });
    const run = (await claim("bk_codex")).data.run;
    expect(run).toMatchObject({ task_id: taskId, run_id: expect.any(String) });
    const rep = await api("/api/backends/report", { method: "POST", body: spentPacket(run.run_id, taskId, "bk_codex") });
    expect(rep.status).toBe(200);
    expect(((await rep.json() as any).data).released).not.toBe(true);
    expect(await row(`SELECT status FROM backend_runs WHERE id = ?`, run.run_id)).toEqual({ status: "failed" });
  });

  it("never releases a run that also broke a rule: a violation is a person's problem, not a queue's", async () => {
    const { taskId } = await fire("duty_tool_scout");
    const runId = (await claim("bk_codex")).data.run.run_id as string;
    const packet = spentPacket(runId, taskId, "bk_codex");
    (packet.evidence as any).violations = [{ action: "git push" }];
    const rep = await api("/api/backends/report", { method: "POST", body: packet });
    expect(rep.status).toBe(200);
    expect(((await rep.json() as any).data).released).not.toBe(true);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, runId)).status).toBe("failed");
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("a run waiting on a spent Codex (25 Dec 2026: three Thursday tasks sat there for days)", () => {
  const spendCodex = () => env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'usage limit reached' WHERE id = 'bk_codex'`).bind(Date.now() + 3600_000).run();
  const mark = async (taskId: string, change: Record<string, unknown>) => {
    const run = await row<any>(`SELECT id, requested FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId);
    await env.DB.prepare(`UPDATE backend_runs SET requested = ? WHERE id = ?`).bind(JSON.stringify({ ...JSON.parse(run.requested), ...change }), run.id).run();
    return run.id as string;
  };

  it("is taken by a Claude seat that claims it, and the handoff says Codex is out of usage", async () => {
    await spendCodex();
    const { taskId } = await fire("duty_tool_scout");
    const got = await claim("bk_claude_code", ["bk_codex"]);
    expect(got.data.run?.task_id).toBe(taskId);
    expect((await row<any>(`SELECT backend_id FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId)).backend_id).toBe("bk_claude_code");
    const handoff = await row<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'ladder_handoff'`, taskId);
    expect(JSON.parse(handoff.detail).why).toBe("bk_codex is out of usage on dev_test");
  });

  it("is never taken by Claude when it is public work marked for the free rung", async () => {
    await spendCodex();
    const { taskId } = await fire("duty_tool_scout");
    await mark(taskId, { codex_limit_free_rung: true });
    expect((await claim("bk_claude_code", ["bk_codex"])).data.run).toBeNull();
  });

  it("is never taken by a later seat that is not Claude while Codex is out", async () => {
    await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', exhausted_until = NULL, exhausted_reason = NULL, spent_micros = 0, window_started_at = NULL WHERE id = 'bk_antigravity'`).run();
    await spendCodex();
    const { taskId } = await fire("duty_tool_scout");
    const runId = await mark(taskId, { backend_ladder: ["bk_codex", "bk_antigravity"] });
    expect((await claim("bk_antigravity", ["bk_codex"])).data.run).toBeNull();
    // The control: without the mark the same seat is handed the same run, so the null above is the hold.
    await mark(taskId, { codex_limit_waits: false });
    expect((await claim("bk_antigravity", ["bk_codex"])).data.run?.run_id).toBe(runId);
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("her Mac resting 07:00 to 10:00 Central is not her Mac gone (25 Dec 2026)", () => {
  // Thursday 31 Dec 2026, CST (UTC-6).
  const central = (h: number, m: number) => Date.UTC(2026, 11, 31, h + 6, m);
  afterEach(async () => {
    vi.useRealTimers();
    await env.DB.prepare(`DELETE FROM sync_device WHERE device_id = 'dev_test_mac'`).run();
  });

  async function seatFor(now: number, macSeenAt: number): Promise<string> {
    vi.useFakeTimers({ toFake: ["Date"], now });
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'usage limit reached' WHERE id = 'bk_codex'`).bind(now + 48 * 3600_000).run();
    await env.DB.prepare(`INSERT OR REPLACE INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('dev_test_mac', 'private', 'test mac', ?)`).bind(macSeenAt).run();
    const out = await materialiseDueDuties(env as any, now, "duty_tool_scout");
    const taskId = out.fired[0]!.task_id!;
    await handleTask(env as any, { taskId, lane: "ops" });
    return (await row<any>(`SELECT backend_id FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId)).backend_id;
  }

  it("a 07:30 duty with Codex out parks on Claude when the Mac polled up to the rest", async () => {
    expect(await seatFor(central(7, 30), central(6, 58))).toBe("bk_claude_code");
  });

  it("a Mac that had already stopped polling before the rest is still gone: the duty waits on Codex", async () => {
    expect(await seatFor(central(7, 30), central(5, 0))).toBe("bk_codex");
  });

  it("the rest ends at 10:00: a Mac still silent at 10:40 is gone again", async () => {
    expect(await seatFor(central(10, 40), central(6, 58))).toBe("bk_codex");
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("the next firing with Codex known to be out", () => {
  it("parks on Codex anyway and waits for the reset — no step to Claude", async () => {
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'usage limit reached' WHERE id = 'bk_codex'`).bind(Date.now() + 3600_000).run();
    const { taskId } = await fire("duty_tool_scout");
    const parked = await row<any>(`SELECT backend_id, requested, claimed_at FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId);
    expect(parked.backend_id).toBe("bk_codex");
    expect(parked.claimed_at).toBeNull();
    expect(JSON.parse(parked.requested).codex_limit_waits).toBe(true);
    expect(await row(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'ladder_step'`, taskId)).toBeNull();
  });

  it("owner, 6 Nov 2026: with her Mac seen, a Codex limit hands the duty to the Claude seat — it never waits for the reset", async () => {
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'usage limit reached' WHERE id = 'bk_codex'`).bind(Date.now() + 3600_000).run();
    await env.DB.prepare(`INSERT OR REPLACE INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('dev_test_mac', 'private', 'test mac', ?)`).bind(Date.now()).run();
    try {
      const { taskId } = await fire("duty_tool_scout");
      const runs = await all<any>(`SELECT backend_id, requested FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId);
      expect(runs.map((r) => r.backend_id), "parked on a spent Codex while the Claude seat could run").toEqual(["bk_claude_code"]);
      expect(JSON.parse(runs[0].requested).codex_limit_waits).toBeUndefined();
    } finally {
      await env.DB.prepare(`DELETE FROM sync_device WHERE device_id = 'dev_test_mac'`).run();
    }
  });

  it("a spent Claude seat is not in the way: the duty parks on Codex as usual", async () => {
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'usage limit reached' WHERE id = 'bk_claude_code'`).bind(Date.now() + 3600_000).run();
    const { taskId } = await fire("duty_tool_scout");
    const parked = await row<any>(`SELECT backend_id, requested FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId);
    expect(parked.backend_id).toBe("bk_codex");
    expect(JSON.parse(parked.requested).model, "the duty's Claude model reached Codex").toBeUndefined();
  });
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
describe("the LAST seat runs out mid-run on a duty: it waits for the reset, never fails (owner, 13 Nov 2026)", () => {
  /*
   * tsk_m780ys1fnrjmkvq4, "Backlink prospecting", 13 Nov 2026: Codex gave an unusable answer, the run
   * stepped down to Claude's seat (the last on the ladder), and Claude's packet said its weekly plan
   * was spent. The Worker answered `released: false, next_seat: null` and failed the duty for good.
   * The packet below is that run's own words.
   */
  const unusable = (runId: string, taskId: string) => ({
    device_id: "dev_test",
    evidence: {
      run_id: runId, task_id: taskId, backend_id: "bk_codex", status: "failed", summary: "Changed nothing.",
      files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [],
      rollback_ref: null, refusal_reason: null, error: "Codex answered without running a single web search, so what it wrote was not used.", cost_micros: 0,
      started_at: NOW, finished_at: NOW + 1000, seat_exhausted: null,
    },
  });
  const weeklyLimit = (runId: string, taskId: string) => ({
    device_id: "dev_test",
    evidence: {
      run_id: runId, task_id: taskId, backend_id: "bk_claude_code", status: "failed",
      summary: "You've hit your weekly limit · resets 7am (America/Chicago)",
      files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [],
      rollback_ref: null, refusal_reason: null,
      error: "Claude Code has run out of usage and said: You've hit your weekly limit · resets 7am (America/Chicago)", cost_micros: 0,
      started_at: NOW, finished_at: NOW + 1000,
      seat_exhausted: { notice: "You've hit your weekly limit · resets 7am (America/Chicago)", retry_after_seconds: 82620 },
    },
  });

  it("23 Dec 2026: an unusable answer never re-parks the run on a seat already known to be spent", async () => {
    const { taskId } = await fire("duty_link_prospects");
    const runId = (await claim("bk_codex")).data.run.run_id as string;
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_claude_code'`).bind(Date.now() + 3_600_000).run();
    const answer = (await (await api("/api/backends/report", { method: "POST", body: unusable(runId, taskId) })).json() as any).data;
    expect(answer.next_seat).not.toBe("bk_claude_code");
    expect((await row<any>(`SELECT backend_id FROM backend_runs WHERE id = ?`, runId)).backend_id).toBe("bk_codex");
  });

  it("the last seat out mid-run wakes for the earliest seat back on the ladder", async () => {
    const { taskId } = await fire("duty_link_prospects");
    const runId = (await claim("bk_codex")).data.run.run_id as string;
    await api("/api/backends/report", { method: "POST", body: unusable(runId, taskId) });
    expect((await claim("bk_claude_code")).data.run?.run_id).toBe(runId);
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_codex'`).bind(Date.now() + 3_600_000).run();
    const before = Date.now();
    await api("/api/backends/report", { method: "POST", body: weeklyLimit(runId, taskId) });
    const stop = JSON.parse((await row<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop' ORDER BY ts DESC LIMIT 1`, taskId)).detail);
    expect(stop.resume_at).toBeLessThanOrEqual(before + 3_600_000);
  });

  it("Backlink prospecting: Codex unusable → Claude's weekly limit → the task is queued for the reset, one Updates row, no email; at the reset it runs again", async () => {
    const { taskId } = await fire("duty_link_prospects");
    const runId = (await claim("bk_codex")).data.run.run_id as string;
    const down = await api("/api/backends/report", { method: "POST", body: unusable(runId, taskId) });
    expect((await down.json() as any).data.next_seat).toBe("bk_claude_code");
    expect((await claim("bk_claude_code")).data.run?.run_id).toBe(runId);

    const before = Date.now();
    const rep = await api("/api/backends/report", { method: "POST", body: weeklyLimit(runId, taskId) });
    expect(rep.status, await rep.clone().text()).toBe(200);
    const answer = (await rep.json() as any).data;
    expect(answer.released, "the Mac was told the run failed for good").toBe(true);
    expect(answer.outcome_class).toBe("waiting_for_reset");

    // Not failed: back in the queue under a named stop, resuming at the seat's own reset.
    const t = await row<any>(`SELECT status FROM tasks WHERE id = ?`, taskId);
    expect(t.status, "a duty out of usage was failed for good").toBe("queued");
    const stop = JSON.parse((await row<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop' ORDER BY ts DESC LIMIT 1`, taskId)).detail);
    expect(stop.code).toBe("USAGE_LIMIT");
    expect(stop.resume_at).toBeGreaterThanOrEqual(before + 82620_000);
    expect(stop.resume_at).toBeLessThanOrEqual(Date.now() + 82620_000);
    expect(stop.why).toMatch(/bk_claude_code ran out of usage mid-run: You've hit your weekly limit/);

    // She is not emailed and not asked to restart it: one Updates row, nothing that needs her.
    expect(await all<any>(`SELECT kind, needs_her FROM boss_task_notices WHERE task_id = ?`, taskId)).toEqual([{ kind: "stop:USAGE_LIMIT", needs_her: 0 }]);

    // The seat is stamped spent; the run that produced nothing is closed, not left running.
    expect((await row<any>(`SELECT exhausted_until FROM execution_backends WHERE id = 'bk_claude_code'`)).exhausted_until).toBe(stop.resume_at);
    const run = await row<any>(`SELECT status, finished_at, error FROM backend_runs WHERE id = ?`, runId);
    expect(run.status).toBe("cancelled");
    expect(run.finished_at).not.toBeNull();
    expect(run.error).toMatch(/^NAMED STOP \[USAGE_LIMIT\]/);
    expect(await all<any>(`SELECT 1 FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId)).toHaveLength(0);

    // The reset: the same task is dispatched afresh and its new run finishes.
    await seatsReset();
    await handleTask(env as any, { taskId, lane: "ops" });
    const again = await claim("bk_codex");
    const newRun = again.data.run?.run_id as string;
    expect(newRun, "the waiting task was not dispatched again at the reset").toBeTypeOf("string");
    expect(newRun).not.toBe(runId);
    const done = await api("/api/backends/report", {
      method: "POST",
      body: { device_id: "dev_test", evidence: { ...unusable(newRun, taskId).evidence, status: "succeeded", summary: "Found prospects.", error: null, delivers: { prospects: [{ property: "example.com", url: "https://links.example.org/resources", site_name: "Example Resources", kind: "resource_page", rationale: "Lists sites like hers.", approach: "The contact page." }] } } },
    });
    expect(done.status, await done.clone().text()).toBe(200);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, newRun)).status).toBe("succeeded");
  });
});
