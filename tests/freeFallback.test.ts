import { describe, expect, it } from "vitest";
import { CHAINS, freeFallbackProblems, chainFor } from "../src/shared/models/chains.mjs";

/** Her ask 14 Dec 2026: "im concerned that the model plan doesnt have a plan for every thing to fall back on free open
 *  router models". Every kind falls back to a free Cloudflare lane, OpenRouter free and Gemini free before the capped API. */
describe("every kind falls back to the free models", () => {
  it("the real chain file holds all three free lanes in every kind, before the API", () => {
    expect(freeFallbackProblems(CHAINS)).toEqual([]);
    for (const k of Object.keys(CHAINS.kinds)) {
      const lanes = chainFor(k).map((s) => s.lane);
      expect(lanes, k).toContain("openrouter_free");
      expect(lanes, k).toContain("gemini_free");
    }
  });

  it("a kind with no OpenRouter lane, or a free lane after the API, is named", () => {
    const bad = structuredClone(CHAINS);
    bad.kinds["1"].order = bad.kinds["1"].order.filter((s: { lane: string }) => s.lane !== "openrouter_free");
    const five = bad.kinds["5"].order;
    five.push(five.splice(five.findIndex((s: { lane: string }) => s.lane === "gemini_free"), 1)[0]);
    expect(freeFallbackProblems(bad)).toEqual([
      "kinds.1.order: no openrouter_free lane; every kind falls back to the free models",
      "kinds.5.order: gemini_free comes after claude_api; the free lanes come before the capped API",
    ]);
  });
});
