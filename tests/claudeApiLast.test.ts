import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { CHAINS, apiLastProblems, chainFor } from "../src/shared/models/chains.mjs";

/**
 * the Claude API is the last resort (her ruling 11 Dec 2026: "claude api credit should be a last resort when everything
 * is out nothing should run on it"). Every kind and step-up ends with claude_api, and only the chain walkers named in
 * scripts/validate/claude-api-last.mjs reach it.
 */
describe("the Claude API is the last resort", () => {
  it("every kind that holds claude_api holds it last, first_read included; the agents never hold it", () => {
    expect(apiLastProblems(CHAINS)).toEqual([]);
    for (const k of Object.keys(CHAINS.kinds)) {
      const lanes = chainFor(k).map((s) => s.lane);
      if (k === "agents") { expect(lanes).not.toContain("claude_api"); continue; }
      expect(lanes.at(-1), k).toBe("claude_api");
      expect(lanes.filter((l) => l === "claude_api"), k).toHaveLength(1);
    }
  });

  it("a chain file with the API before another lane is named, kind and place", () => {
    const bad = structuredClone(CHAINS);
    const fr = bad.kinds.first_read.order;
    fr.splice(2, 0, fr.pop()!); // the 9 Dec order: the API before Antigravity Gemini and Codex
    expect(apiLastProblems(bad)).toEqual(["kinds.first_read.order[2]: claude_api is step 3 of 5; it must be last"]);
  });

  it("the source scan passes the tree and catches a stray caller (its own self-test)", () => {
    const run = (...a: string[]) => spawnSync(process.execPath, ["scripts/validate/claude-api-last.mjs", ...a], { encoding: "utf8" });
    const tree = run();
    expect(tree.status, tree.stderr).toBe(0);
    const self = run("--self-test");
    expect(self.status, self.stderr).toBe(0);
  });
});
