/**
 * The agents' one engine order (her ask 9 Dec 2026: "now they should have claude first , agy second and codex 3rd"):
 * chains.json kind "agents", read by Noelle (ai-run --kind agents) and Simone (simone.mjs simoneLanes).
 */
import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CHAINS, agentsChain, apiLastProblems, chainFor } from "../src/shared/models/chains.mjs";
import { FREE_LANES } from "../src/worker/boss/router/freeModel";
import { LANE_LIMIT_MS, agyStop, laneLimits, runSimone, simoneLanes } from "../scripts/ops/simone.mjs";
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

  it("starts on Claude's Sonnet, never Opus (hostile review 18 Dec 2026: Opus is kind 1's); the capped API last is Sonnet too", () => {
    const steps = chainFor("agents");
    expect(steps[0]).toMatchObject({ lane: "claude_seat", modelId: "sonnet" });
    expect(steps.find((s) => s.lane === "agy_claude")?.modelId).toBe("claude-sonnet-5-5-high");
    expect(steps.at(-1)).toMatchObject({ lane: "claude_api", modelId: "claude-sonnet-5-5" });
    expect(JSON.stringify(steps)).not.toMatch(/opus/i);
    expect(chainFor(1)[0]).toMatchObject({ lane: "claude_seat", modelId: "opus" });
  });

  it("noelle.sh reads her model from the chain and types none; an unreadable chain stops her", () => {
    const sh = readFileSync("scripts/ops/noelle.sh", "utf8");
    expect(sh).not.toMatch(/claude-opus-5/);
    expect(sh).toMatch(/chainFor\("agents"\)\[0\]\.modelId/);
    expect(sh).toMatch(/\[ -n "\$MODEL" \] \|\| \{ echo "NAMED STOP \[AGENTS_MODEL_UNREADABLE\]/);
  });

  it("an overnight build or repair walks its own order: Codex, West Peek's Claude, Antigravity, her Claude, the capped API last (her ruling 24 Dec 2026)", () => {
    const night = chainFor(2, { overnight: true });
    expect(night.map((s) => s.lane)).toEqual(["codex_seat", "wp_claude_seat", "agy_gemini", "agy_claude", "claude_seat", "claude_api"]);
    expect(night.every((s) => s.lane === "codex_seat" || Boolean(s.modelId))).toBe(true);
    expect(night[1]!.modelId).toBe(night[4]!.modelId);
    expect(night.map((s) => CHAINS.lanes[s.lane as never]).every((lane: any) => lane.pay !== "free")).toBe(true);
    // the day's order is untouched and never takes West Peek's seat
    expect(chainFor(2)[0]!.lane).toBe("claude_seat");
    expect(Object.keys(CHAINS.kinds).flatMap((id) => chainFor(id).map((s) => s.lane))).not.toContain("wp_claude_seat");
  });

  it("an overnight order that is missing, names an unknown lane or starts off a plan is refused, and so is claude_api out of last place", () => {
    const kind = Object.values(CHAINS.kinds).find((k: any) => k.overnight) as any;
    const saved = kind.overnight;
    try {
      for (const bad of [undefined, [], [{ lane: "no_such_lane" }], [{ lane: "claude_api", model: "sonnet" }], [saved[0], { lane: "no_such_lane" }]]) {
        kind.overnight = bad;
        expect(() => chainFor(2, { overnight: true })).toThrow(/OVERNIGHT_ORDER_MISSING/);
      }
      expect(() => chainFor(1, { overnight: true })).toThrow(/OVERNIGHT_ORDER_MISSING/);
    } finally {
      kind.overnight = saved;
    }
    const chains = structuredClone(CHAINS) as any;
    chains.kinds["2"].overnight.reverse();
    expect(apiLastProblems(chains).join("\n")).toContain("kinds.2.overnight[0]: claude_api");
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

describe("Simone does not relaunch a lane recorded at its limit", () => {
  const api = async (_m: string, path: string) => path === "/claim" ? { call: { id: "tsk_l", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : path === "/reply" ? { replied: true } : { released: true };
  const mk = () => {
    const file = join(mkdtempSync(join(tmpdir(), "lanelim-")), "lane-limits.json");
    let t = 1_000_000;
    return { file, limits: laneLimits(file, () => t), tick: (ms: number) => { t += ms; } };
  };
  const walk = (ran: string[], limited: string[]) => ["claude_seat", "agy_claude", "codex_seat"].map((lane) => ({
    lane, run: async () => { ran.push(lane); return limited.includes(lane) ? { log: "", successful: false, stop: lane === "claude_seat" ? "CLAUDE_LIMIT" : "AGY_LIMIT" } : { log: JSON.stringify({ type: "result", subtype: "success", result: "Done. OUTPUT: 1 done" }), successful: true, receipts: ["x"] }; },
  }));

  it("the second try skips the lanes the first found out, and still reaches the one that answers", async () => {
    const m = mk();
    const first: string[] = []; const second: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: walk(first, ["claude_seat", "agy_claude"]), limits: m.limits } as never);
    await runSimone({ api, lanes: walk(second, ["claude_seat", "agy_claude"]), limits: m.limits } as never);
    expect(first).toEqual(["claude_seat", "agy_claude", "codex_seat"]);
    expect(second).toEqual(["codex_seat"]);
  });

  it("a recorded limit ends after two hours, a lane that answers is cleared, and the last lane is always tried", async () => {
    const m = mk();
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.limits.mark("claude_seat", "CLAUDE_LIMIT");
    expect(m.limits.stopOf("claude_seat")).toBe("CLAUDE_LIMIT");
    m.tick(LANE_LIMIT_MS + 1);
    expect(m.limits.stopOf("claude_seat")).toBeNull();
    m.limits.mark("codex_seat", "CODEX_LIMIT");
    const ran: string[] = [];
    const only = [{ lane: "codex_seat", run: async () => { ran.push("codex_seat"); return { log: "", successful: false, stop: "CODEX_LIMIT" }; } }];
    await runSimone({ api, lanes: only, limits: m.limits } as never);
    expect(ran).toEqual(["codex_seat"]);
    m.limits.mark("agy_claude", "AGY_LIMIT");
    m.limits.clear("agy_claude");
    expect(m.limits.stopOf("agy_claude")).toBeNull();
  });

  it("an unreadable or garbage file remembers nothing: every lane runs", async () => {
    const m = mk();
    writeFileSync(m.file, "{not json");
    expect(m.limits.stopOf("claude_seat")).toBeNull();
    const ran: string[] = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    await runSimone({ api, lanes: walk(ran, ["claude_seat"]), limits: m.limits } as never);
    expect(ran).toEqual(["claude_seat", "agy_claude"]);
  });

  it("a wait stays a wait: all lanes recorded out gives the usage-limit retry, never an empty run", async () => {
    const m = mk();
    vi.spyOn(console, "error").mockImplementation(() => {});
    m.limits.mark("claude_seat", "CLAUDE_LIMIT");
    const ran: string[] = [];
    const lanes = [{ lane: "claude_seat", run: async () => { ran.push("claude_seat"); return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } },
      { lane: "codex_seat", run: async () => { ran.push("codex_seat"); return { log: "", successful: false, stop: "CODEX_LIMIT" }; } }];
    const r = await runSimone({ api, lanes, limits: m.limits } as never);
    expect(ran).toEqual(["codex_seat"]);
    expect(r).toMatchObject({ state: "retry", code: "CLAUDE_LIMIT" });
  });
});
