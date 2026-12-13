/**
 * THE FREE_ONLY COST MODE IS A GUARD, NOT A STAMP (rule gov-free-only, her words 11 Dec 2026: "make sure no
 * paid models are used for it"). Before 12 Dec 2026 `costPolicy("FREE_ONLY")` fell back to NORMAL and the
 * guard never read a task's cost mode. Each refusal below is proven with the spend lever OPEN, so the lever
 * cannot be what refused it.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evaluateBackend, type SpendLeverState } from "../../src/worker/boss/backends/guard";
import { getBackend } from "../../src/worker/boss/backends/registry";
import { COST_MODES, costPolicy } from "../../src/shared/boss/governance";
import { dispatchRunForTask } from "../../src/worker/boss/backends/dispatch";
import { handleTask } from "../../src/worker/boss/queue/consumer";
import { all, apiJson, insertTask, row } from "./helpers";
import { CHAINS } from "../../src/shared/models/chains.mjs";

const OPEN: SpendLeverState = { position: "OPEN", allowanceMicros: 0, uncapped: true, moderateMicros: 0, moderateSource: "absent", label: "Open", remedy: "n/a" };
const lane = { lane: "ops", remaining_micros: 10_000_000, blocked: false, blocked_period: null };

async function verdict(id: string, model: string | null, costMode: string | null) {
  const b = await getBackend(env.DB, id);
  expect(b, `${id} is seeded`).toBeTruthy();
  const enabled = { ...b!, status: "enabled" as const };
  return evaluateBackend({ ...env, ANTHROPIC_API_KEY: "test", GEMINI_API_KEY: "test" } as never, enabled, enabled.allowed_kinds[0] ?? "", { model, costMode, lever: OPEN, laneBudget: lane, estimatedCostMicros: 1000 });
}

describe("FREE_ONLY cost mode (governance + guard)", () => {
  it("is a real cost mode and never falls back to NORMAL", () => {
    expect(COST_MODES).toContain("FREE_ONLY");
    expect(costPolicy("FREE_ONLY").id).toBe("FREE_ONLY");
    expect(costPolicy("FREE_ONLY").maxFallbackHops).toBe(0);
  });

  it("refuses a metered route (Haiku on the Claude API) even with the lever OPEN", async () => {
    const v = await verdict("bk_anthropic", CHAINS.models.claude_api.haiku, "FREE_ONLY");
    expect(v.refused).toBe(true);
    expect((v as any).code).toBe("cost_mode_free_only");
  });

  it("refuses her Claude seat, which the guard otherwise counts as free", async () => {
    const v = await verdict("bk_claude_code", "haiku", "FREE_ONLY");
    expect(v.refused).toBe(true);
    expect((v as any).code).toBe("cost_mode_free_only");
    // Without the mode the same seat is not refused for cost: the refusal is the mode's.
    const normal = await verdict("bk_claude_code", "haiku", "NORMAL");
    expect((normal as any).code).not.toBe("cost_mode_free_only");
  });

  it("refuses a Gemini slug that is not on the free list", async () => {
    const v = await verdict("bk_gemini", "gemini-4-argon", "FREE_ONLY");
    expect((v as any).code).toBe("cost_mode_free_only");
  });

  it("lets the free Gemini slug through", async () => {
    const v = await verdict("bk_gemini", CHAINS.models.gemini_free[0], "FREE_ONLY");
    expect(v.refused).toBe(false);
  });
});

/**
 * THE MAC PATH READS THE STAMP TOO (nightly code check of #884, 13 Dec 2026). The router passed a task's cost mode and
 * `dispatch.ts` did not, so a FREE_ONLY task whose ladder named a seat was parked for her Claude seat.
 */
describe("the cost mode on every way to a seat", () => {
  const SEATS = ["bk_claude_code", "bk_codex"];
  const setMode = (v: string) => env.DB.prepare(`UPDATE settings SET value = ? WHERE key = 'cost_mode'`).bind(v).run();
  beforeEach(async () => { await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', exhausted_until = NULL, spent_micros = 0, window_started_at = NULL WHERE id IN ('bk_claude_code','bk_codex')`).run(); });
  afterEach(async () => { await setMode("NORMAL"); });
  const dispatch = (costMode: string | null, backendId: string) => insertTask({ intake_kind: "research" }).then((taskId) => dispatchRunForTask(env as never, {
    taskId, lane: "ops", backendId, title: "T", prompt: "x", kind: "research", envelopeId: null, costMode }));

  it("a dispatch refuses both of her seats under FREE_ONLY, and PLAN_ONLY or NORMAL work still runs on them", async () => {
    for (const seat of SEATS) {
      const no = await dispatch("FREE_ONLY", seat);
      expect(no.refused, seat).toMatch(/FREE_ONLY/);
      const rec = await row<any>(`SELECT status, refusal_reason FROM backend_runs WHERE id = ?`, no.run_id);
      expect(rec.status).toBe("refused"); expect(JSON.parse(rec.refusal_reason).code).toBe("cost_mode_free_only");
      for (const mode of ["PLAN_ONLY", "NORMAL"]) expect((await dispatch(mode, seat)).refused, `${mode} on ${seat}`).toBeNull();
    }
  });
  it("the queue never parks a FREE_ONLY task for a seat; the same task stamped PLAN_ONLY is parked", async () => {
    const run = async (cost_mode: string) => {
      const taskId = await insertTask({ status: "queued", intake_kind: "document", cost_mode, input: JSON.stringify({ prompt: "Write the TEST page.", backend_ladder: SEATS }) });
      await handleTask(env as never, { taskId, lane: "ops" } as never);
      return {
        refusedBy: (await all<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'ladder_step' ORDER BY rowid`, taskId)).map((e) => JSON.parse(e.detail)).filter((d) => /FREE_ONLY/.test(d.refused)).map((d) => d.backend_id),
        parked: await all<any>(`SELECT backend_id FROM backend_runs WHERE task_id = ? AND status = 'running'`, taskId),
      };
    };
    expect(await run("FREE_ONLY")).toEqual({ refusedBy: SEATS, parked: [] });
    expect((await run("PLAN_ONLY")).parked).toHaveLength(1);
  });
  it("a dispatch by hand and the backend check read it too", async () => {
    const body = { title: "T", prompt: "x", backend_id: "bk_claude_code", kind: "research" };
    await setMode("FREE_ONLY");
    const no = await apiJson("/api/backends/dispatch", { method: "POST", body });
    expect(no.status).toBe(409); expect(JSON.stringify(no.body)).toMatch(/FREE_ONLY/);
    await setMode("NORMAL");
    expect((await apiJson("/api/backends/dispatch", { method: "POST", body })).status).toBe(201);
    const task_id = await insertTask({ cost_mode: "FREE_ONLY" });
    const check = await apiJson("/api/backends/bk_claude_code/check", { method: "POST", body: { task_kind: "research", task_id } });
    expect(JSON.stringify(check.body)).toMatch(/cost_mode_free_only/);
  });
  it("PLAN_ONLY still refuses a billed route with the lever OPEN, and is not a mode she sets for the system", async () => {
    expect(((await verdict("bk_anthropic", CHAINS.models.claude_api.haiku, "PLAN_ONLY")) as any).code).toBe("cost_mode_free_only");
    expect((await apiJson("/api/system/settings/cost_mode", { method: "PUT", body: { value: "PLAN_ONLY" } })).status).toBe(400);
  });
});
