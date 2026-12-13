/**
 * THE FREE_ONLY COST MODE IS A GUARD, NOT A STAMP (rule gov-free-only, her words 11 Dec 2026: "make sure no
 * paid models are used for it"). Before 12 Dec 2026 `costPolicy("FREE_ONLY")` fell back to NORMAL and the
 * guard never read a task's cost mode. Each refusal below is proven with the spend lever OPEN, so the lever
 * cannot be what refused it.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { evaluateBackend, type SpendLeverState } from "../../src/worker/boss/backends/guard";
import { getBackend } from "../../src/worker/boss/backends/registry";
import { COST_MODES, costPolicy } from "../../src/shared/boss/governance";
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
