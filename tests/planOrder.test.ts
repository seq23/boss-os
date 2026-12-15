/** A router row's plan lane and its place in a kind's order (src/shared/boss/router/planOrder.mjs). */
import { describe, expect, it } from "vitest";
import { planLaneOf, planPosition } from "../src/shared/boss/router/planOrder.mjs";
import { chainFor } from "../src/shared/models/chains.mjs";

describe("planOrder", () => {
  it("maps each backend to its chains.json lane; a metered row is on no plan lane", () => {
    expect(planLaneOf("bk_gemini", "gemini-3.8-flash", false)).toBe("gemini_free");
    expect(planLaneOf("bk_gemini", "gemini-4-argon", true)).toBeNull();
    expect(planLaneOf("bk_workers_ai", "@cf/x", false)).toBe("workers_ai_main");
    expect(planLaneOf("bk_openrouter", "nvidia/nemotron-3-ultra-550b-a55b:free", false)).toBe("openrouter_free");
    expect(planLaneOf("bk_openrouter", "openai/gpt-5-mini", true)).toBeNull();
    expect(planLaneOf("bk_anthropic", "claude-sonnet-4-5-20250929", true)).toBe("claude_api");
    expect(planLaneOf("bk_openai", "gpt-4.1", true)).toBeNull();
  });

  it("kind 3 puts free Gemini, then Workers AI, then OpenRouter free, then the capped API; off-plan rows go last", () => {
    const g = planPosition(3, "gemini_free"), w = planPosition(3, "workers_ai_main"), o = planPosition(3, "openrouter_free"), a = planPosition(3, "claude_api");
    expect(g).toBeLessThan(w);
    expect(w).toBeLessThan(o);
    expect(o).toBeLessThan(a);
    expect(planPosition(3, null)).toBe(chainFor(3).length);
    expect(planPosition(3, null)).toBeGreaterThan(a);
  });

  it("a lane its kind does not use goes after every lane it does; an unknown kind throws", () => {
    expect(planPosition(1, "workers_ai_main")).toBe(chainFor(1).length);
    expect(() => planPosition("nope", "gemini_free")).toThrow(/UNKNOWN_KIND/);
  });
});
