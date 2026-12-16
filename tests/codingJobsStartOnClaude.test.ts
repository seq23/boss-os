/**
 * CODING JOBS START ON CLAUDE (her rulings 15 Dec 2026, "claude can be before codex for builds", and 16 Dec 2026,
 * "make sure my code isnt set to make any coding jobs default to codex —idont want that anymore"). Builds, fixes,
 * repairs and PR work walk kind 2 of the one model order and the HARD row of aiRoles.mjs: both start on Claude.
 * Codex may stay as a later fallback, never first. Rule: coding-jobs-start-on-claude (src/shared/boss/rules.json).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AI_ROLES, CLAUDE, CODEX, HARD, ROUTE_TABLE, jobClassOf, roleFor } from "../src/shared/boss/aiRoles.mjs";

const chains = JSON.parse(readFileSync("src/shared/models/chains.json", "utf8"));

describe("coding jobs start on Claude", () => {
  it("kind 2 (builds, fixes, plans, reviews) starts on Claude's plan seat, and Codex comes only after it", () => {
    const order: { lane: string }[] = chains.kinds["2"].order;
    expect(order[0]?.lane).toBe("claude_seat");
    const codexAt = order.findIndex((s) => s.lane === "codex_seat");
    if (codexAt >= 0) expect(codexAt).toBeGreaterThan(0);
  });
  it("repo changes and repairs are HARD, and the HARD row puts Claude before Codex", () => {
    expect(jobClassOf({ repoChange: true })).toBe(HARD);
    expect(jobClassOf({ repair: true })).toBe(HARD);
    expect(ROUTE_TABLE[HARD][0]).toBe(CLAUDE);
    expect(ROUTE_TABLE[HARD].indexOf(CODEX)).not.toBe(0);
  });
  it("the build and repair roles are the worker role, whose chain is kind 2", () => {
    expect(roleFor("repo_change.build")).toBe("worker");
    expect(roleFor("site_audit.repair")).toBe("worker");
    expect(AI_ROLES["agent_queue.default"]?.why).not.toMatch(/Codex's seat goes first/);
  });
});
