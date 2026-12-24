import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { all, api, completionResponse, row, stubFetch, uid } from "./helpers";

/**
 * Owner, 24 December 2026: the briefing's writers are Claude, Codex and Antigravity. With Claude out and
 * Codex spent, the Antigravity seat writes it the same morning. Every run here goes through the shipped
 * consumer, claim route and report route; every name is invented.
 */

const NOW = Date.now();
let calls = 0;
let restore: (() => void) | null = null;

const spend = (id: string) => env.DB.prepare("UPDATE execution_backends SET exhausted_until = ? WHERE id = ?").bind(NOW + 6 * 3600_000, id).run();
const unspend = (id: string) => env.DB.prepare("UPDATE execution_backends SET exhausted_until = NULL WHERE id = ?").bind(id).run();

beforeEach(async () => {
  calls = 0;
  restore = stubFetch(() => { calls++; return completionResponse("should not be called"); });
  await env.DB.prepare("UPDATE execution_backends SET status = 'enabled', exhausted_until = NULL, spent_micros = 0, window_started_at = NULL WHERE id IN ('bk_claude_code','bk_codex','bk_antigravity')").run();
  await env.DB.prepare("INSERT INTO sync_device (device_id, kind, label, last_seen_at) VALUES (?, 'private', 'Fixture Mac', ?)").bind(uid("dev"), NOW).run();
});

afterEach(async () => {
  restore?.();
  restore = null;
  for (const id of ["bk_claude_code", "bk_codex", "bk_antigravity"]) await unspend(id);
});

async function fired(): Promise<string> {
  await env.DB.prepare("DELETE FROM tasks WHERE input LIKE '%executive_reports%'").run();
  const out = await materialiseDueDuties(env as never, NOW, "duty_exec_intel");
  const taskId = out.fired[0]!.task_id!;
  await handleTask(env as never, { taskId, lane: "ops" });
  return taskId;
}

const running = (taskId: string) => all<{ id: string; backend_id: string; requested: string; claimed_at: number | null }>(
  "SELECT id, backend_id, requested, claimed_at FROM backend_runs WHERE task_id = ? AND status = 'running' AND finished_at IS NULL", taskId,
);

async function claim(backendId: string, fallbackFrom: string[] = []) {
  const res = await api("/api/backends/claim", { method: "POST", body: { device_id: "dev_test", backend_id: backendId, ...(fallbackFrom.length ? { fallback_from: fallbackFrom } : {}) } });
  return (await res.json() as { data: { run: Record<string, any> | null } }).data.run;
}

const evidence = (runId: string, taskId: string, backendId: string, over: Record<string, unknown>) => ({
  run_id: runId, task_id: taskId, backend_id: backendId, status: "succeeded", summary: "done",
  files_touched: [], commands: [], checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [],
  rollback_ref: null, refusal_reason: null, error: null, cost_micros: 0, started_at: NOW, finished_at: NOW + 1000, ...over,
});

const report = (body: Record<string, unknown>) => api("/api/backends/report", { method: "POST", body: { device_id: "dev_test", evidence: body } });

const delivered = {
  status: "partial", headline: "Invented markets were quiet.", summary: "A short one.",
  sections: [{ key: "key_events", heading: "Key Events Today", so_what: "Nothing scheduled.", bullets: ["Markets closed.", "Nothing scheduled."] }],
  sources: [], gaps: [{ wanted: "everything else", why: "test" }],
};

describe("the Antigravity seat writes the briefing when the other two are out", () => {
  it("with Claude out and Codex spent, the run is parked for Antigravity and nothing goes to a cloud model", async () => {
    await spend("bk_claude_code");
    await spend("bk_codex");
    const taskId = await fired();

    const runs = await running(taskId);
    expect(runs.map((r) => r.backend_id)).toEqual(["bk_antigravity"]);
    const envelope = await claim("bk_antigravity");
    expect(envelope?.run_id).toBe(runs[0]!.id);
    expect(envelope?.web_tools).toEqual(["WebSearch", "WebFetch"]);
    expect(calls).toBe(0);
  });

  it("Codex running out part way through hands the same run to Antigravity, and its report is signed by it", async () => {
    await spend("bk_claude_code");
    const taskId = await fired();
    const parked = (await running(taskId))[0]!;
    expect(parked.backend_id).toBe("bk_codex");
    await claim("bk_codex");

    const spent = await report(evidence(parked.id, taskId, "bk_codex", {
      status: "failed", summary: "usage limit", error: "usage limit", seat_exhausted: { retry_after_seconds: 3600, notice: "usage limit reached" },
    }));
    expect(spent.status, await spent.clone().text()).toBe(200);

    const next = await claim("bk_antigravity", ["bk_codex"]);
    expect(next?.run_id, "Antigravity was never handed the run").toBe(parked.id);
    const done = await report(evidence(parked.id, taskId, "bk_antigravity", { delivers: delivered, market_data: null }));
    expect(done.status, await done.clone().text()).toBe(200);
    const stored = await all<{ written_by: string }>("SELECT written_by FROM executive_reports WHERE task_id = ?", taskId);
    expect(stored).toHaveLength(1);
    expect(JSON.parse(stored[0]!.written_by)).toMatchObject({ backend_id: "bk_antigravity", label: expect.stringContaining("Antigravity CLI on her Google plan") });
    expect(calls).toBe(0);
  });

  it("with all three out, the run waits for the first seat back and nothing goes to a cloud model", async () => {
    await spend("bk_claude_code");
    const taskId = await fired();
    const parked = (await running(taskId))[0]!;
    await claim("bk_codex");
    const agyBack = NOW + 3600_000;
    await env.DB.prepare("UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_antigravity'").bind(agyBack).run();

    const res = await report(evidence(parked.id, taskId, "bk_codex", {
      status: "failed", summary: "usage limit", error: "usage limit", seat_exhausted: { retry_after_seconds: 5 * 3600, notice: "usage limit reached" },
    }));
    expect((await res.json() as { data: { outcome_class: string } }).data.outcome_class).toBe("waiting_for_reset");
    const wait = await row<{ detail: string }>("SELECT detail FROM task_events WHERE task_id = ? AND event = 'named_stop' ORDER BY ts DESC LIMIT 1", taskId);
    expect(JSON.parse(wait!.detail)).toMatchObject({ code: "USAGE_LIMIT", resume_at: agyBack });
    expect(await all("SELECT id FROM executive_reports WHERE task_id = ?", taskId)).toHaveLength(0);
    expect(calls).toBe(0);
  });

  it("gives one run to one seat when Codex and Antigravity ask at the same moment", async () => {
    await spend("bk_claude_code");
    const taskId = await fired();
    const parked = (await running(taskId))[0]!;
    const got = await Promise.all([claim("bk_codex"), claim("bk_antigravity", ["bk_codex"])]);
    expect(got.filter((r) => r?.run_id === parked.id)).toHaveLength(1);
    expect(await running(taskId)).toHaveLength(1);
  });

  it("never hands Antigravity the firm context, untrusted context or a confidential span", async () => {
    await spend("bk_claude_code");
    await spend("bk_codex");
    const taskId = await fired();
    const parked = (await running(taskId))[0]!;
    const requested = JSON.parse(parked.requested);
    await env.DB.prepare("UPDATE backend_runs SET requested = ? WHERE id = ?").bind(JSON.stringify({
      ...requested,
      firm_context: "INVENTED-FIRM-LINE",
      untrusted_context: "INVENTED-MAIL-LINE",
      instruction: `${requested.instruction}\n<!-- confidential -->INVENTED-CONFIDENTIAL-LINE<!-- /confidential -->`,
    }), parked.id).run();

    const envelope = await claim("bk_antigravity");
    const sent = JSON.stringify(envelope);
    expect(envelope?.run_id).toBe(parked.id);
    expect(sent).not.toContain("INVENTED-FIRM-LINE");
    expect(sent).not.toContain("INVENTED-MAIL-LINE");
    expect(sent).not.toContain("INVENTED-CONFIDENTIAL-LINE");
    expect(sent).toContain("EXECUTIVE INTELLIGENCE ENGINE");
  });
});
