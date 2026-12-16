/**
 * Simone's runner hands her brain block (the operating map among them) to every lane: her Claude seat keeps the
 * private spans, every lane after it gets the same prompt with them cut. The claim half is tests/boss/simoneOperatingMap.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { runSimone, simonePrompt } from "../scripts/ops/simone.mjs";

const PUBLIC = "Simone keeps the whole system together.";
const PRIVATE = "Fixture private line";
const brains = `## Operating map\n${PUBLIC}\n<!-- confidential -->${PRIVATE}<!-- /confidential -->`;
// The claim's block for every other lane, cut before it was summarised (tests/boss/simoneOperatingMap.test.ts).
const brainsPublic = `## Operating map\n${PUBLIC}`;

describe("Simone reads the operating map", () => {
  it("her prompt carries the brain block", () => {
    expect(simonePrompt({ roster: [], message: { body: "TEST", context: "" }, brains } as never)).toContain(PUBLIC);
  });

  it("her Claude seat keeps the private span; every lane after it gets the map with the span cut", async () => {
    const seen: Record<string, string> = {};
    const lane = (name: string) => ({ lane: name, run: async (_c: unknown, prompt: string) => { seen[name] = prompt; return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } });
    const api = async (_m: string, p: string) => (p === "/claim"
      ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" }, brains, brainsPublic } } : { released: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: ["claude_seat", "agy_claude", "codex_seat"].map(lane) } as never);
    quiet.mockRestore();
    expect(seen.claude_seat).toContain(PUBLIC);
    expect(seen.claude_seat).toContain(PRIVATE);
    for (const name of ["agy_claude", "codex_seat"]) {
      expect(seen[name]).toContain(PUBLIC);
      expect(seen[name]).not.toContain(PRIVATE);
    }
  });

  it("a claim with no public block gives the other lanes no brains, never the Claude seat's block cut afterwards", async () => {
    const seen: Record<string, string> = {};
    const lane = (name: string) => ({ lane: name, run: async (_c: unknown, prompt: string) => { seen[name] = prompt; return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } });
    const api = async (_m: string, p: string) => (p === "/claim"
      ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" }, brains } } : { released: true });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: ["claude_seat", "codex_seat"].map(lane) } as never);
    quiet.mockRestore();
    expect(seen.claude_seat).toContain(PUBLIC);
    expect(seen.codex_seat).not.toContain(PUBLIC);
    expect(seen.codex_seat).not.toContain(PRIVATE);
  });
});
