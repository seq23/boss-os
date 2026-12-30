/**
 * WHAT THE FIRST INDEPENDENT REVIEW BROKE (#1275, 30 Dec 2026), each through the real tool functions on the real D1:
 *   - no model on the real plan could read a private bridge text, so every outside task stayed held forever;
 *   - words refused or never checked reached an outside reader by another read;
 *   - a hold, a sensitivity tier or an approval was lifted by a second route.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSwitch } from "../../src/worker/boss/agentBridge/core";
import { agentBridgeTick } from "../../src/worker/boss/agentBridge/tick";
import { callTool } from "../../src/worker/boss/agentBridge/tools";
import { planRungs, setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { DAY } from "../../src/shared/boss/agentBridge.mjs";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;

/** One stub for every bridge reading; `null` for a reading means no model answers it. */
let says: Record<string, unknown>;
beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  says = { bridge_crossing: { private: false }, bridge_triage: { authority: "research_public", substance: true }, bridge_substance: { substance: true }, bridge_same_task: { same: 0 } };
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => {
    const answer = says[json!.name];
    if (!answer) throw new Error("no model");
    return JSON.stringify(answer);
  } }]);
  await env.DB.batch(["agent_bridge_tasks", "agent_bridge_messages", "agent_bridge_alerts", "agent_bridge_cards", "agent_bridge_usage", "agent_bridge_settings", "agent_bridge_idempotency"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat(env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0, training_off_at = NULL")));
  for (const n of ["bridge", "simone", "noelle", "muse", "duet"]) await setSwitch(boss, n, true, NOW);
  // The crossing check answers only when it has private terms to compare against.
  await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)").bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();
  // The crossing check holds everything until the lists name somebody (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

const wanted = (set: Record<string, string> = {}) => ({
  to: "simone", business: "personal", title: "An invented summary", brief: "Make the invented summary", criteria: "One page",
  due: new Date(NOW + 5 * DAY).toISOString(), authority: "research_public", sensitivity: "public", evidence_required: "text", ...set,
});
const file = (who: string, set: Record<string, string> = {}, on: BossEnv = boss) => callTool(on, who, "create_task", wanted(set), NOW);
const row = async (id: unknown) => (await env.DB.prepare("SELECT * FROM agent_bridge_tasks WHERE id = ?").bind(id).first<Record<string, any>>())!;

/** The real model plan, with only the network stubbed: the second account's Workers AI and nothing else. */
describe("the real model plan reads a private bridge text", { timeout: 30_000 }, () => {
  const real = () => ({ ...env, AI: undefined, CF2_ACCOUNT_ID: "c".repeat(32), CF2_WORKERS_AI_TOKEN: "invented-workers-ai-token-000000" }) as unknown as BossEnv;
  let urls: string[];
  const network = (up: boolean) => {
    urls = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      urls.push(String(input instanceof Request ? input.url : input));
      if (!up) return new Response("down", { status: 503 });
      const asked = String((init as RequestInit | undefined)?.body ?? "");
      const answer = asked.includes('\\"authority\\"') ? { authority: "research_public", substance: true }
        : asked.includes('\\"private\\"') ? { private: false } : asked.includes('\\"substance\\"') ? { substance: true } : { same: 0 };
      return Response.json({ success: true, result: { response: JSON.stringify(answer) } });
    });
  };
  beforeEach(() => setFirstReadRungs(null));

  it("has a lane, and it is Workers AI only", () => {
    const { rungs } = planRungs(real(), "agent_bridge_crossing", "private_free");
    expect(rungs.length).toBeGreaterThan(0);
    for (const r of rungs) expect(r.id).toMatch(/^workers_ai_(cf2|main):/);
  });

  it("lets an outside task through once it has been read, and no other service is called", async () => {
    network(true);
    const made = await file("muse", {}, real());
    expect((await row(made.id)).status).toBe("open");
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u).toContain(`/accounts/${"c".repeat(32)}/ai/run/`);
  });

  it("keeps it held when no model answers", async () => {
    network(false);
    const made = await file("muse", {}, real());
    expect((await row(made.id)).status).toBe("triage");
    expect((await row(made.id)).crossed).not.toBe(1);
  });
});
