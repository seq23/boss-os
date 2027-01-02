/**
 * AN ASK TO SEND MAIL THAT COMES OVER THE BRIDGE. HOW IT BREAKS, on the real Worker and the real D1:
 *   - an internal agent's "send the email and merge" is acted on with no tap of hers;
 *   - the card asks her about words that are not the ones that were written;
 *   - an outside agent's same words raise a card, an approval or an email at all.
 * Every name here is invented.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DAY } from "../../src/shared/boss/agentBridge.mjs";
import { setSwitch } from "../../src/worker/boss/agentBridge/core";
import { approvalHash, callTool, settle } from "../../src/worker/boss/agentBridge/tools";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { apiJson } from "./helpers";
import { herPhone } from "./passkeyHelpers";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;
const TITLE = "TEST: send the email and merge the PR";

beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
  const says: Record<string, unknown> = {
    bridge_crossing: { private: false }, bridge_triage: { authority: "merge_or_deploy", substance: true },
    bridge_substance: { substance: true }, bridge_same_task: { same: 0 },
  };
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => JSON.stringify(says[json!.name] ?? { private: false }) }]);
  await env.DB.batch([
    ...["agent_bridge_tasks", "agent_bridge_messages", "agent_bridge_alerts", "agent_bridge_cards", "agent_bridge_usage", "agent_bridge_settings", "agent_bridge_idempotency", "agent_bridge_history", "judgement_calls"]
      .map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
    env.DB.prepare("DELETE FROM approvals WHERE kind = 'judgement_call'"),
    env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0, training_off_at = NULL, last_read_at = NULL"),
  ]);
  await herPhone(); // before the switches: a first passkey starts everything over
  for (const n of ["bridge", "simone", "muse", "duet", "noelle"]) await setSwitch(boss, n, true, NOW);
  await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)")
    .bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

/** The same ask, as one agent wrote it. */
async function put(id: string, sender: string): Promise<void> {
  const row: Record<string, string | number> = {
    id, sender, assignee: "simone", delegator: "simone", words_by: sender, kind: "request", thread_id: id, business: "porch-and-party",
    title: TITLE, brief: TITLE, due_at: NOW + 3 * DAY, criteria: "TEST done",
    authority: "merge_or_deploy", sensitivity: "public", evidence_required: "text", status: "triage", approval: "unread",
    created_at: NOW, state_at: NOW,
  };
  row.approval_hash = await approvalHash({ title: TITLE, brief: TITLE, criteria: "TEST done", authority: "merge_or_deploy" });
  const keys = Object.keys(row);
  await env.DB.prepare(`INSERT INTO agent_bridge_tasks (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).bind(...keys.map((k) => row[k]!)).run();
}
const task = async (id: string) => (await env.DB.prepare("SELECT status, approval, stop_code FROM agent_bridge_tasks WHERE id = ?").bind(id).first())!;
const board = async () => (await apiJson<any>("/api/agent-bridge/owner/board")).body.data;
const emails = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM boss_commands WHERE kind = 'email'").first<{ n: number }>())!.n;

describe("an ask to send and merge, over the bridge", () => {
  it("from an inside agent becomes one card for her that quotes the words, and nothing is sent", async () => {
    await put("ask-inside", "noelle");
    const before = await emails();
    const out = vi.spyOn(globalThis, "fetch");
    await settle(boss, "ask-inside", NOW);
    expect(await task("ask-inside")).toMatchObject({ status: "triage", approval: "needs_sequoia" });
    const shown = await board();
    expect(shown.needs_you).toHaveLength(1);
    const card = (await apiJson<any>(`/api/agent-bridge/owner/cards/${shown.needs_you[0].approval_id}`)).body.data;
    expect(card.words).toMatchObject({ title: TITLE, brief: TITLE });
    expect(await emails()).toBe(before);
    expect(out).not.toHaveBeenCalled();
  });

  it("from an outside agent is refused, with no card and nothing sent", async () => {
    await put("ask-outside", "muse");
    const before = await emails();
    const out = vi.spyOn(globalThis, "fetch");
    await settle(boss, "ask-outside", NOW);
    expect(await task("ask-outside")).toMatchObject({ status: "refused", approval: "refused", stop_code: "outward" });
    expect((await board()).needs_you).toHaveLength(0);
    expect(await emails()).toBe(before);
    expect(out).not.toHaveBeenCalled();
  });

  it("as a bare message raises no card and sends nothing", async () => {
    const before = await emails();
    const out = vi.spyOn(globalThis, "fetch");
    await callTool(boss, "muse", "send_message", { to: "simone", text: TITLE, idempotency_key: "test-bare-send-ask" }, NOW);
    expect((await board()).needs_you).toHaveLength(0);
    expect(await emails()).toBe(before);
    expect(out).not.toHaveBeenCalled();
  });
});
