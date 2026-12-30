/**
 * THE AGENT BRIDGE'S HOURLY PASS. HOW IT BREAKS, each on the real D1:
 *   - it runs twice and counts a lapse twice, makes a second card or files a second run for Simone;
 *   - nobody reads the board and a lapsed claim, an unclaimed task or a long hold just sits;
 *   - a switch that is off still moves things, or one that cannot be read passes as off;
 *   - no model answers and unread words are delivered, or the wait leaves no record.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSwitch } from "../../src/worker/boss/agentBridge/core";
import { agentBridgeTick } from "../../src/worker/boss/agentBridge/tick";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { DAY, HOUR } from "../../src/shared/boss/agentBridge.mjs";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;
const model = (answer: () => Promise<string>) => setFirstReadRungs([{ id: "stub", call: answer }]);

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  model(async () => JSON.stringify({ private: false }));
  // The crossing check holds everything until the lists name somebody (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
  await env.DB.batch(["agent_bridge_tasks", "agent_bridge_cards", "agent_bridge_audit", "agent_bridge_usage", "agent_bridge_settings"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`))
    .concat(env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0"), env.DB.prepare("DELETE FROM tasks WHERE json_extract(input, '$.source') = 'agent_bridge'")));
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

async function task(id: string, set: Record<string, string | number | null>) {
  const row: Record<string, string | number | null> = {
    id, sender: "sequoia", assignee: "muse", delegator: "sequoia", kind: "assignment", thread_id: id, business: "personal",
    title: "An invented title", brief: "An invented brief", due_at: NOW + 30 * DAY, criteria: "An invented test", authority: "research",
    sensitivity: "public", evidence_required: "text", status: "open", approval: "approved", approval_at: NOW, created_at: NOW, state_at: NOW, ...set,
  };
  const keys = Object.keys(row);
  await env.DB.prepare(`INSERT INTO agent_bridge_tasks (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).bind(...Object.values(row)).run();
}
const row = (id: string) => env.DB.prepare("SELECT status, lapses, stop_code FROM agent_bridge_tasks WHERE id = ?").bind(id).first<{ status: string; lapses: number; stop_code: string | null }>();
const count = async (sql: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).first<{ n: number }>())!.n;
const runs = () => count("tasks WHERE json_extract(input, '$.source') = 'agent_bridge'");
const on = async (...names: string[]) => { for (const n of names) await setSwitch(boss, n, true, NOW); };

describe("the hourly pass", { timeout: 20_000 }, () => {
  it("with no agent reading, moves a lapsed claim, an unclaimed task and a long hold; twice is once", async () => {
    await on("bridge");
    await task("task_lapsed", { status: "claimed", lease_holder: "muse", lease_expires_at: NOW - 1 });
    await task("task_unclaimed", { state_at: NOW - 10 * DAY });
    await task("task_held", { status: "held", prior_status: "open", held_at: NOW - 3 * DAY, state_at: NOW - 3 * DAY });
    const first = await agentBridgeTick(boss, NOW);
    expect(first.attention).toEqual(expect.arrayContaining(["unclaimed task_unclaimed", "held task_held"]));
    await agentBridgeTick(boss, NOW);
    expect(await row("task_lapsed")).toMatchObject({ status: "open", lapses: 1 });
    expect(await count("agent_bridge_audit WHERE tool = 'lease_lapsed'")).toBe(1);
    expect(await count("agent_bridge_cards WHERE subject_id = 'task_held' AND kind = 'hold'")).toBe(1);
    // Simone is off: the ids are worked out, and nothing is filed for her.
    expect(await runs()).toBe(0);
  });

  it("files one run for Simone however often it ticks, in fixed words and ids", async () => {
    await on("bridge", "simone");
    await task("task_unclaimed", { state_at: NOW - 10 * DAY });
    await agentBridgeTick(boss, NOW);
    await agentBridgeTick(boss, NOW);
    await agentBridgeTick(boss, NOW + HOUR);
    expect(await runs()).toBe(1);
    const filed = await env.DB.prepare("SELECT input FROM tasks WHERE json_extract(input, '$.source') = 'agent_bridge'").first<{ input: string }>();
    expect(filed!.input).toContain("unclaimed task_unclaimed");
    expect(filed!.input).not.toContain("invented");
  });

  it("does nothing while the bridge is off", async () => {
    await task("task_lapsed", { status: "claimed", lease_holder: "muse", lease_expires_at: NOW - 1 });
    expect(await agentBridgeTick(boss, NOW)).toEqual({ skipped: true, attention: [] });
    expect(await row("task_lapsed")).toMatchObject({ status: "claimed", lapses: 0 });
  });

  it("fails, so the lane records it, when the switch cannot be read", async () => {
    await on("bridge");
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      if (sql.includes("agent_bridge_settings")) throw new Error("D1 is down");
      return prepare(sql);
    });
    await expect(agentBridgeTick(boss, NOW)).rejects.toThrow("D1 is down");
  });

  it("with no model, delivers nothing and records the wait once; with one, it delivers", async () => {
    await on("bridge");
    await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)")
      .bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();
    await task("task_checking", { status: "checking", lease_holder: "muse", paused_lease_ms: HOUR, output: "An invented result", evidence: "[]" });
    model(async () => { throw new Error("no model"); });
    await agentBridgeTick(boss, NOW);
    await agentBridgeTick(boss, NOW);
    expect(await row("task_checking")).toMatchObject({ status: "checking", stop_code: "unchecked" });
    expect(await count("agent_bridge_audit WHERE tool = 'check_waiting'")).toBe(1);
    model(async () => JSON.stringify({ private: false }));
    await agentBridgeTick(boss, NOW);
    expect(await row("task_checking")).toMatchObject({ status: "submitted", stop_code: null });
  });
});
