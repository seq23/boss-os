/**
 * THE BRIDGE'S THREE HOUSE RULES (design 13). HOW IT BREAKS, each on the real D1:
 *   - the same work filed twice becomes two tasks, or an agent is handed another sender's task as "already open";
 *   - empty thanks are delivered, renew a claim, or slip through while no model can read them; a named stop is refused as empty;
 *   - an agent answers an alert about itself.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSwitch } from "../../src/worker/boss/agentBridge/core";
import { agentBridgeTick } from "../../src/worker/boss/agentBridge/tick";
import { callTool } from "../../src/worker/boss/agentBridge/tools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { DAY } from "../../src/shared/boss/agentBridge.mjs";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;

/** One stub for every bridge reading; `null` for a reading means no model answers it. */
let says: Record<string, unknown>;
let asked: string[];
beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  says = { bridge_crossing: { private: false }, bridge_triage: { authority: "research_public", substance: true }, bridge_substance: { substance: true }, bridge_same_task: { same: 0 } };
  asked = [];
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => {
    asked.push(json!.name);
    const answer = says[json!.name];
    if (!answer) throw new Error("no model");
    return JSON.stringify(answer);
  } }]);
  await env.DB.batch(["agent_bridge_tasks", "agent_bridge_messages", "agent_bridge_alerts", "agent_bridge_cards", "agent_bridge_usage", "agent_bridge_settings", "agent_bridge_idempotency"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat(env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0, training_off_at = NULL")));
  for (const n of ["bridge", "simone", "muse", "duet"]) await setSwitch(boss, n, true, NOW);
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
const file = (who: string, set: Record<string, string> = {}) => callTool(boss, who, "create_task", wanted(set), NOW);
const all = async <T>(sql: string) => (await env.DB.prepare(sql).all<T>()).results;
const count = async (from: string) => (await all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from}`))[0]!.n;

describe("a near-same open task", { timeout: 20_000 }, () => {
  it("is returned instead of filed again when a model reads it as the same work", async () => {
    const first = await file("muse");
    says.bridge_same_task = { same: 1 };
    const again = await file("muse", { title: "The invented summary, please", brief: "Please write that invented summary" });
    expect(again).toMatchObject({ id: first.id, already_open: true });
    expect(await count("agent_bridge_tasks")).toBe(1);
  });

  it("is filed when the model reads different work", async () => {
    await file("muse");
    const other = await file("muse", { title: "An invented chart" });
    expect(other.already_open).toBeUndefined();
    expect(await count("agent_bridge_tasks")).toBe(2);
  });

  it("with no model, only the same words are the same", async () => {
    says = { bridge_crossing: { private: false } };
    const first = await file("muse");
    expect(await file("muse")).toMatchObject({ id: first.id, already_open: true });
    await file("muse", { brief: "Another invented piece" });
    expect(await count("agent_bridge_tasks")).toBe(2);
  });

  it("never hands over another sender's task, a closed one or another business's", async () => {
    const first = await file("muse");
    says.bridge_same_task = { same: 1 };
    expect((await file("duet")).id).not.toBe(first.id);
    await env.DB.prepare("UPDATE agent_bridge_tasks SET status = 'accepted' WHERE sender = 'muse'").run();
    expect((await file("muse")).id).not.toBe(first.id);
    asked = [];
    await file("muse", { business: "spry", to: "simone" }).catch(() => undefined);
    expect(asked).not.toContain("bridge_same_task");
  });

  it("outside words no crossing check has read are not shown to the same-work model", async () => {
    await file("muse");
    says.bridge_crossing = null;
    asked = [];
    await file("muse", { brief: "A different invented brief" });
    expect(asked).not.toContain("bridge_same_task");
  });
});

const send = (who: string, to: string, set: Record<string, string> = {}) => callTool(boss, who, "send_message", { to, text: "thanks so much!", ...set }, NOW);
const messages = () => all<{ verdict: string; body: string }>("SELECT verdict, body FROM agent_bridge_messages");

describe("empty thanks", { timeout: 20_000 }, () => {
  it("are refused and not stored, between our own agents and from outside", async () => {
    says.bridge_substance = { substance: false };
    await expect(send("simone", "sequoia")).rejects.toMatchObject({ code: "empty_message" });
    await expect(send("muse", "simone")).rejects.toMatchObject({ code: "empty_message" });
    expect(await messages()).toEqual([]);
  });

  it("do not renew a claim, while a named stop with few words still gives the task back", async () => {
    const t = await file("muse", { to: "simone" });
    await env.DB.prepare("UPDATE agent_bridge_tasks SET status = 'claimed', lease_holder = 'simone', lease_expires_at = ? WHERE id = ?").bind(NOW + 1000, t.id).run();
    says.bridge_substance = { substance: false };
    await expect(callTool(boss, "simone", "reply_task", { id: t.id, kind: "progress", text: "ok!" }, NOW)).rejects.toMatchObject({ code: "empty_message" });
    expect((await all<{ lease_expires_at: number }>("SELECT lease_expires_at FROM agent_bridge_tasks"))[0]!.lease_expires_at).toBe(NOW + 1000);
    await callTool(boss, "simone", "reply_task", { id: t.id, kind: "named_stop", text: "stuck" }, NOW);
    expect((await all<{ status: string }>("SELECT status FROM agent_bridge_tasks"))[0]!.status).toBe("blocked");
  });

  it("with no model, are held unread, then refused by the hourly pass once one can read them", async () => {
    says.bridge_substance = null;
    expect(await send("simone", "sequoia")).toMatchObject({ delivery: "checking" });
    await agentBridgeTick(boss, NOW);
    expect(await messages()).toEqual([{ verdict: "checking", body: "thanks so much!" }]);
    says.bridge_substance = { substance: false };
    await agentBridgeTick(boss, NOW);
    expect(await messages()).toEqual([{ verdict: "refused", body: "" }]);
  });
});

const raise = (set: Record<string, string>) => callTool(boss, "muse", "raise_alert", { flag: "stale", line: "An invented line.", ...set }, NOW);

describe("an alert about an agent", { timeout: 20_000 }, () => {
  it("about Simone goes to Noelle and Sequoia, and Simone cannot answer it", async () => {
    const a = await raise({ about: "simone" });
    expect(a.sent_to).toEqual(["noelle", "sequoia"]);
    await expect(send("simone", "sequoia", { alert_id: String(a.id), mark: "changed", text: "fixed it" })).rejects.toMatchObject({ code: "no_alert" });
    expect(await count("agent_bridge_cards WHERE kind = 'alert'")).toBe(1);
  });

  it("about a task Simone holds goes past her too; one about nobody goes to both leads", async () => {
    const t = await file("muse");
    expect((await raise({ task_id: String(t.id) })).sent_to).toEqual(["noelle", "sequoia"]);
    expect((await raise({ about: "noelle" })).sent_to).toEqual(["simone", "sequoia"]);
    expect((await raise({ about: "dot" })).sent_to).toEqual(["noelle", "simone"]);
  });

  it("is not closed by an answer no model has read", async () => {
    const a = await raise({ about: "noelle" });
    says.bridge_substance = null;
    await expect(send("simone", "sequoia", { alert_id: String(a.id), mark: "changed", text: "fixed it" })).rejects.toMatchObject({ code: "not_checked" });
    expect((await all<{ state: string; answers: string }>("SELECT state, answers FROM agent_bridge_alerts"))[0]).toEqual({ state: "open", answers: "{}" });
  });
});
