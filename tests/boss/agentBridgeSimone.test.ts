/**
 * SIMONE ON THE AGENT BRIDGE. HOW IT BREAKS, each on the real D1:
 *   - a bridge run, which reads outside agents' words, reaches a tool that sends, spends or changes her things;
 *   - an email, page, voice or repair run reaches a bridge tool that approves or reads agents' words;
 *   - an older runner claims a bridge turn it does not understand, or a bridge turn goes ahead of her own message;
 *   - a bridge turn hands work on the old way, never ends, or keeps a model's words in her records.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSwitch } from "../../src/worker/boss/agentBridge/core";
import { claimSimone, fileSimoneMessage, finishSimoneHandoff, releaseSimone, replySimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { activeRoster } from "../../src/worker/boss/intake/inboundMail";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { DAY, SIMONE_BRIDGE_TOOLS, SIMONE_HAND_OUT_TOOLS, SIMONE_TOOL_PREFIX } from "../../src/shared/boss/agentBridge.mjs";
import { OWNER_ASKED } from "../../src/shared/boss/agents/ownerAuthority.mjs";
import registry from "../../src/shared/boss/agents/agentTools.json";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;
type Source = "agent_bridge" | "boss_page" | "boss_inbound_mail" | "voice" | "tell_simone";

const ALL_TOOLS = Object.keys(registry.named.simone);
const BRIDGE_NAMES = SIMONE_BRIDGE_TOOLS.map((t) => `${SIMONE_TOOL_PREFIX}${t}`);

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  setFirstReadRungs([{ id: "stub", call: async () => JSON.stringify({ private: false }) }]);
  await env.DB.batch(["agent_bridge_tasks", "agent_bridge_cards", "agent_bridge_audit", "agent_bridge_usage", "agent_bridge_settings"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`))
    .concat(env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0"), env.DB.prepare("DELETE FROM tasks WHERE json_extract(input, '$.source') IS NOT NULL")));
  for (const name of ["bridge", "simone", "muse"]) await setSwitch(boss, name, true, NOW);
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

const file = (source: Source, key: string, at = NOW) =>
  fileSimoneMessage(boss, { source, subject: "An invented subject", body: "An invented body" }, key, at);
const claim = (bridge = true, cloud = false) => claimSimone(boss, NOW, cloud, null, false, false, null, false, bridge);
async function run(source: Source) {
  await file(source, `k-${source}`);
  const call = await claim();
  expect(call!.message.source).toBe(source);
  return call!;
}
const use = async (call: { id: string; lease: number }, tool: string, task: unknown = {}, authority?: string) => {
  await env.DB.prepare("UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?").bind(call.id).run();
  return await simoneTool(boss, { id: call.id, lease: call.lease, tool, task: JSON.stringify(task), authority }, NOW) as { ok: boolean; code?: string };
};
const stored = (id: string) => env.DB.prepare("SELECT status, output, input FROM tasks WHERE id = ?").bind(id).first<{ status: string; output: string | null; input: string }>();
const bridgeTasks = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_tasks").first<{ n: number }>())!.n;
const hand = {
  to: "muse", business: "personal", title: "An invented title", brief: "An invented brief", due: new Date(NOW + 30 * DAY).toISOString(),
  criteria: "An invented test", authority: "research_public", sensitivity: "public", evidence_required: "text",
};

describe("her walls", { timeout: 60_000 }, () => {
  it("a bridge run reaches no tool of hers but her bridge tools", async () => {
    const call = await run("agent_bridge");
    const others = ALL_TOOLS.filter((t) => !BRIDGE_NAMES.includes(t));
    expect(others.length).toBeGreaterThan(40);
    expect(others).toEqual(expect.arrayContaining(["helper", "browse", "github"]));
    const reached: string[] = [];
    for (const tool of others) if ((await use(call, tool)).code !== "BRIDGE_RUN_CANNOT_DO_THIS") reached.push(tool);
    expect(reached).toEqual([]);
    expect(await use(call, "bridge_read_board")).toMatchObject({ ok: true });
  });

  it("every other run reaches only the hand-out tools, never one that approves or reads agents' words", async () => {
    const call = await run("boss_page");
    for (const tool of BRIDGE_NAMES.filter((t) => !SIMONE_HAND_OUT_TOOLS.includes(t))) {
      expect([tool, await use(call, tool, { id: "task_any", approve: true })]).toEqual([tool, { ok: false, code: "ONLY_IN_A_BRIDGE_RUN" }]);
    }
  });

  it("a spoken ask hands nothing out", async () => {
    const call = await run("voice");
    for (const tool of SIMONE_HAND_OUT_TOOLS) expect((await use(call, tool, hand)).code).toBe("VOICE_ASK_CANNOT_DO_THIS");
    expect(await bridgeTasks()).toBe(0);
  });

  it("an email hands work out only when the judge found she asked", async () => {
    const call = await run("boss_inbound_mail");
    expect(await use(call, "bridge_delegate_task", hand)).toMatchObject({ ok: false, code: "NOT_IN_HER_WORDS" });
    expect(await bridgeTasks()).toBe(0);
    expect(await use(call, "bridge_delegate_task", hand, OWNER_ASKED)).toEqual(expect.objectContaining({ ok: true }));
    expect(await bridgeTasks()).toBe(1);
  });

  it("a switched-off bridge refuses her too", async () => {
    const call = await run("agent_bridge");
    await setSwitch(boss, "bridge", false, NOW);
    expect(await use(call, "bridge_read_board")).toMatchObject({ ok: false, code: "BRIDGE_BRIDGE_OFF" });
  });
});

describe("her turns", { timeout: 30_000 }, () => {
  it("only a runner that says it knows bridge turns claims one, and never a GitHub run", async () => {
    await file("agent_bridge", "k1");
    expect(await claim(false)).toBeNull();
    expect(await claim(true, true)).toBeNull();
    expect((await claim())!.message.source).toBe("agent_bridge");
  });

  it("her own message goes ahead of a bridge turn that has waited longer", async () => {
    await file("agent_bridge", "k1", NOW - DAY);
    await file("tell_simone", "k2", NOW);
    expect((await claim())!.message.source).toBe("tell_simone");
    expect((await claim())!.message.source).toBe("agent_bridge");
  });

  it("hands nothing on the old way", async () => {
    const call = await run("agent_bridge");
    // A hand-off that would go through from a typed message: her exact words and a real colleague.
    const seat = (await activeRoster(boss)).find((s) => s.id !== "emp_chief")!;
    const assignments = [{ employee: seat.id, words: "An invented body" }];
    expect(await finishSimoneHandoff(boss, { id: call.id, lease: call.lease, assignments })).toEqual({ replied: false, refused: false });
    expect((await stored(call.id))!.status).toBe("running");
  });

  it("stores fixed words, never what the model said", async () => {
    const call = await run("agent_bridge");
    await replySimone(boss, { id: call.id, lease: call.lease, text: "Muse said Zorblat", work: ["read the board"] }, NOW);
    const row = await stored(call.id);
    expect(row!.status).toBe("done");
    expect(row!.output).toContain("Bridge turn done.");
    expect(JSON.stringify(row)).not.toContain("Zorblat");
  });

  it("keeps no model text from a stopped turn, and stops trying", async () => {
    await file("agent_bridge", "k1");
    const first = (await claim())!;
    await releaseSimone(boss, first.id, first.lease, "RUN_STOPPED", { partial: { text: "Muse said Zorblat", work: ["read the board"] } }, NOW);
    expect((await stored(first.id))!.input).not.toContain("Zorblat");
    let tries = 1;
    for (let call = await claim(); call && tries < 20; call = await claim(), tries++) await releaseSimone(boss, call.id, call.lease, "RUN_STOPPED", {}, NOW);
    expect(tries).toBeLessThan(20);
    expect((await stored(first.id))!.status).toBe("failed");
  });
});
