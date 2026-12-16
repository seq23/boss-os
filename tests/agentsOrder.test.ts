/**
 * The agents' one engine order (her ask 9 Dec 2026: "now they should have claude first , agy second and codex 3rd"):
 * chains.json kind "agents", read by Noelle (ai-run --kind agents) and Simone (simone.mjs simoneLanes).
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CHAINS, agentsChain, chainFor } from "../src/shared/models/chains.mjs";
import { FREE_LANES } from "../src/worker/boss/router/freeModel";
import { agyStop, runSimone, simoneLanes } from "../scripts/ops/simone.mjs";
// @ts-expect-error plain .mjs
import { LANE_AGENTS, herRoots, laneAgent } from "../scripts/ops/lib/noelle-lane.mjs";

describe("the agents' order", () => {
  it("is Claude seat, agy Claude, agy Gemini, Codex, then Gemini free, Cloudflare, OpenRouter, the Claude API last (her ruling 14 Dec 2026: \"claude agy cdx gemini free cloudflare openrouter claude api\")", () => {
    expect(chainFor("agents").map((s) => s.lane)).toEqual(["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "gemini_free", "workers_ai_cf2", "openrouter_free", "claude_api"]);
    for (const s of chainFor("agents").slice(0, -1)) expect(["plan", "free"], s.lane).toContain(CHAINS.lanes[s.lane].pay);
    expect(agentsChain().skipped).toEqual([]);
    expect(CHAINS.kinds.agents.privateLanes).toBeUndefined();
  });

  it("fails closed when an overage lane slips in or the capped API is anywhere but last", () => {
    const order = CHAINS.kinds.agents.order;
    order.push({ lane: "workers_ai_main" });
    try { expect(() => agentsChain()).toThrow(/AGENTS_LANE_NOT_PLAN/); } finally { order.pop(); }
    order.push({ lane: "claude_api", model: "opus" });
    try { expect(() => agentsChain()).toThrow(/AGENTS_LANE_NOT_PLAN/); } finally { order.pop(); }
  });

  it("Noelle walks the same kind through ai-run", () => {
    expect(readFileSync("scripts/ops/noelle.sh", "utf8")).toMatch(/"\$AI_RUN" --role "\$ROLE" --kind agents /);
  });
});

describe("Simone walks the order", () => {
  const fixture = () => {
    const calls: { path: string; body?: unknown }[] = [];
    const api = async (method: string, path: string, body?: unknown) => {
      calls.push({ path, body });
      if (path === "/claim") return { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } };
      if (path === "/reply") return { replied: true };
      return { released: true };
    };
    return { api, calls };
  };

  it("her lanes are the agents order's plan lanes, the Claude API last, and never a free lane (her words: rule private-data-routes)", () => {
    const log = vi.fn();
    const lanes = simoneLanes((lane, model) => async () => ({ log: `${lane}:${model}`, successful: false, stop: null }), log);
    expect(lanes.map((l) => l.lane)).toEqual(["claude_seat", "agy_claude", "agy_gemini", "codex_seat", "claude_api"]);
    expect(lanes.map((l) => l.lane).filter((l) => (FREE_LANES as readonly string[]).includes(l))).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it("a free lane answers from the text alone, through the shared free reader, as Simone", async () => {
    const { runOnFreeLane } = await import("../scripts/ops/simone.mjs");
    const seen: any[] = [];
    const ok = await runOnFreeLane({ lane: "workers_ai_cf2", rules: "R", persona: "P", context: "ASK", env: {},
      read: async (lane: string, input: any) => { seen.push([lane, input]); return { status: "ok", text: "Answer. OUTPUT: 1 done" }; } });
    expect(seen[0][0]).toBe("workers_ai_cf2");
    expect(seen[0][1]).toMatchObject({ worker: "simone", source: "ASK" });
    expect(seen[0][1].instruction).toContain("NO TOOLS");
    expect(ok).toMatchObject({ successful: true, stop: null });
    const out = await runOnFreeLane({ lane: "openrouter_free", rules: "", persona: "", context: "x", env: {}, read: async () => ({ status: "allowance-exhausted" }) });
    expect(out.stop).toBe("FREE_LIMIT");
    const down = await runOnFreeLane({ lane: "gemini_free", rules: "", persona: "", context: "x", env: {}, read: async () => { throw new Error("boom"); } });
    expect(down.stop).toBe("FREE_UNAVAILABLE");
  });

  it("Claude out: the same prompt goes to agy, which answers; Codex never runs; the hand-off is logged", async () => {
    const f = fixture();
    const seen: string[] = [];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const lanes = [
      { lane: "claude_seat", run: async (_c: unknown, p: string) => { seen.push(`claude:${p.length}`); return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } },
      { lane: "agy_claude", run: async (_c: unknown, p: string) => { seen.push(`agy:${p.length}`); return { log: JSON.stringify({ type: "result", subtype: "success", result: "Checked it. TEST\nOUTPUT: 1 done" }), successful: true, receipts: ["read_personal_mail"] }; } },
      { lane: "codex_seat", run: async () => { seen.push("codex"); return { log: "", successful: false, stop: "CODEX_LIMIT" }; } },
    ];
    const r = await runSimone({ api: f.api, lanes } as never);
    const lines = err.mock.calls.map((c) => String(c[0]));
    err.mockRestore();
    expect(seen.map((s) => s.split(":")[0])).toEqual(["claude", "agy"]);
    expect(new Set(seen.map((s) => s.split(":")[1])).size).toBe(1); // the SAME prompt
    expect(lines.some((l) => /NAMED EVENT \[AGENT_FAILOVER\] claude_seat stopped \(CLAUDE_LIMIT\); the same prompt goes to agy_claude/.test(l))).toBe(true);
    expect(r).toMatchObject({ state: "done" });
  });

  it("every lane out ends on the usage limit (a retry), never done", async () => {
    const f = fixture();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const lanes = ["claude_seat", "agy_claude", "codex_seat"].map((lane, i) => ({ lane, run: async () => ({ log: "", successful: false, stop: ["CLAUDE_LIMIT", "AGY_SIGNIN_NEEDED", "CODEX_NOT_SIGNED_IN"][i] }) }));
    const r = await runSimone({ api: f.api, lanes } as never);
    err.mockRestore();
    expect(r).toEqual({ state: "retry", code: "CLAUDE_LIMIT", id: "tsk_fixture" });
  });

  it("a free lane that says the ask needs tools holds it for a seat: no reply narrating tools (14 Dec 2026 TEST research ask)", async () => {
    const { runOnFreeLane } = await import("../scripts/ops/simone.mjs");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const held = await runOnFreeLane({ lane: "openrouter_free", rules: "", persona: "", context: "TEST research ask", env: {},
      read: async () => ({ status: "ok", text: "NEEDS A SEAT" }) });
    expect(held).toMatchObject({ successful: false, stop: "FREE_NEEDS_SEAT" });
    const f = fixture();
    const lanes = [
      { lane: "claude_seat", run: async () => ({ log: "", successful: false, stop: "CLAUDE_LIMIT" }) },
      { lane: "openrouter_free", run: async () => held },
    ];
    const r = await runSimone({ api: f.api, lanes } as never);
    err.mockRestore();
    expect(f.calls.some((c) => c.path === "/reply")).toBe(false);
    expect(r).toMatchObject({ state: "retry", code: "CLAUDE_LIMIT" });
    expect(r).not.toHaveProperty("zero");
  });

  it("a dropped hand-on line already in her reply is said once", async () => {
    const f = fixture();
    const dropped = "I didn’t hand on “TEST thing”: it needs your exact words, a colleague on the team, and a valid delivery time.";
    const text = `HANDOFF: [{"employee":"nobody","words":"TEST thing"}]\nDone the TEST.\n\n${dropped}\nOUTPUT: 1 done`;
    const lanes = [{ lane: "claude_seat", run: async () => ({ log: JSON.stringify({ type: "result", subtype: "success", result: text }), successful: true, receipts: ["read_personal_mail"] }) }];
    await runSimone({ api: f.api, lanes } as never);
    const sent = (f.calls.find((c) => c.path === "/reply")?.body as { text: string })?.text ?? "";
    expect(sent.split("I didn’t hand on").length - 1).toBeLessThanOrEqual(1);
  });
});

describe("Simone's agy lane", () => {
  it("reads agy's own outcome: quota, a lane's named stop, empty, a timeout, an answer", () => {
    expect(agyStop({ code: 1, err: "error: Individual quota reached" })).toBe("AGY_LIMIT");
    expect(agyStop({ code: 70, err: "NAMED STOP [AGY_SIGNIN_NEEDED] her agy lane is not signed in yet" })).toBe("AGY_SIGNIN_NEEDED");
    expect(agyStop({ code: 70, err: "NAMED STOP [AGY_SANDBOX_OPEN] walls" })).toBe("AGY_SANDBOX_OPEN");
    expect(agyStop({ code: 0, out: "  \n" })).toBe("AGY_EMPTY");
    expect(agyStop({ code: null, timedOut: true })).toBe("AGY_TIMEOUT");
    expect(agyStop({ code: 0, out: "Done: TEST" })).toBeNull();
  });

  it("runs in Simone's own walls and agy home; an unknown agent has no walls", () => {
    expect(laneAgent({ LANE_AGENT: "simone" })).toBe(LANE_AGENTS.simone);
    expect(laneAgent({})).toBe(LANE_AGENTS.noelle);
    expect(() => laneAgent({ LANE_AGENT: "mallory" })).toThrow(/not an agent with walls/);
    expect(LANE_AGENTS.simone.home).not.toEqual(LANE_AGENTS.noelle.home);
    const settings = readFileSync("scripts/ops/simone-permissions.json", "utf8").replaceAll("__RUN__", "t").replaceAll("__SOCKET__", "/tmp/t.sock");
    expect(() => herRoots(settings, "/Users/x", LANE_AGENTS.simone.walls)).not.toThrow();
    // her guard copy of the prompt is a wall: a settings file that let her read it is refused
    const opened = settings.replace('"~/Brains"', '"~/.boss-os/simone/guard"');
    expect(() => herRoots(opened, "/Users/x", LANE_AGENTS.simone.walls)).toThrow(/reaches \.boss-os\/simone\/guard/);
  });
});
