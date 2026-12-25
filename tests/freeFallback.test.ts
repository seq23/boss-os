import { describe, expect, it } from "vitest";
import { CHAINS, PLAN_ONLY_KINDS, PRIVATE_KINDS, freeFallbackProblems, chainFor } from "../src/shared/models/chains.mjs";

/** Her ask 14 Dec 2026: "im concerned that the model plan doesnt have a plan for every thing to fall back on free open
 *  router models". Every kind falls back to a free Cloudflare lane, OpenRouter free and Gemini free before the capped API. */
describe("every kind falls back to the free models", () => {
  it("the real chain file holds all three free lanes in every kind, before the API", () => {
    expect(freeFallbackProblems(CHAINS)).toEqual([]);
    for (const k of Object.keys(CHAINS.kinds).filter((id) => !PRIVATE_KINDS.includes(id) && !PLAN_ONLY_KINDS.includes(id))) {
      const lanes = chainFor(k).map((s) => s.lane);
      expect(lanes, k).toContain("openrouter_free");
      expect(lanes, k).toContain("gemini_free");
    }
  });

  it("the directory refresh is a plan seat or nothing: a free model, the API or an empty order is named", () => {
    expect(chainFor("directory_refresh").map((s) => s.lane)).toEqual(["claude_seat"]);
    const bad = structuredClone(CHAINS);
    bad.kinds.directory_refresh.order.push({ lane: "openrouter_free" }, { lane: "claude_api", model: "sonnet" });
    expect(freeFallbackProblems(bad)).toEqual([
      "kinds.directory_refresh: openrouter_free is not a plan seat; this kind stops when the plan is spent",
      "kinds.directory_refresh: claude_api is not a plan seat; this kind stops when the plan is spent",
    ]);
    bad.kinds.directory_refresh.order = [];
    expect(freeFallbackProblems(bad)).toEqual(["kinds.directory_refresh.order: empty"]);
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

  it("a kind that carries customer details is Workers AI only: any other lane, or none, is named", () => {
    expect(chainFor("private_free").map((s) => s.lane)).toEqual(["workers_ai_cf2", "workers_ai_main"]);
    const bad = structuredClone(CHAINS);
    bad.kinds.private_free.order.push({ lane: "openrouter_free" }, { lane: "claude_api", model: "sonnet" });
    expect(freeFallbackProblems(bad)).toEqual([
      "kinds.private_free: openrouter_free may not see customer details; Workers AI only",
      "kinds.private_free: claude_api may not see customer details; Workers AI only",
    ]);
    bad.kinds.private_free.order = [];
    expect(freeFallbackProblems(bad)).toEqual(["kinds.private_free.order: empty"]);
  });
});
