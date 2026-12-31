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
import { crossing } from "../../src/worker/boss/agentBridge/checks";
import { publicLink } from "../../src/worker/boss/agentBridge/evidence";
import { callTool, decide, view } from "../../src/worker/boss/agentBridge/tools";
import { planRungs, setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { DAY, HOUR, LIFT_REASONS, LIMITS } from "../../src/shared/boss/agentBridge.mjs";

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

const call = (who: string, tool: string, args: Record<string, unknown>, at = NOW) => callTool(boss, who, tool, args, at);
const claim = (who: string, id: unknown) => call(who, "claim_task", { id });
const seen = (who: string, id: unknown) => call(who, "get_task", { id });
const done = (who: string, id: unknown, text: string, kind = "text") => call(who, "complete_task", { id, output: text, evidence: [{ kind, value: text }] });
const onBoard = async (who: string) => ((await call(who, "read_board", {})).tasks as { id: string }[]).map((t) => t.id);
const inbox = async (who: string) => ((await call(who, "list_inbox", {})).tasks as { id: string }[]).map((t) => t.id);
/** With Noelle off, Sequoia's hand-offs are led by Simone, who may lead her own matters. */
const noNoelle = () => setSwitch(boss, "noelle", false, NOW);
const refusedWith = (code: string) => expect.objectContaining({ code });
const FIELDS = ["title", "brief", "criteria", "output", "evidence", "return_reason", "blocked_reason", "hold_reason"] as const;

async function seeded(id: string, set: Record<string, string | number | null>) {
  const r: Record<string, string | number | null> = {
    id, sender: "sequoia", assignee: "muse", delegator: "simone", kind: "assignment", thread_id: id, business: "personal", title: "Seeded title",
    brief: "Seeded brief", due_at: NOW + 30 * DAY, criteria: "Seeded test", authority: "research_public", sensitivity: "public", evidence_required: "text",
    status: "open", approval: "approved", approval_at: NOW, crossed: 1, created_at: NOW, state_at: NOW, words_by: "sequoia", ...set,
  };
  const keys = Object.keys(r);
  await env.DB.prepare(`INSERT INTO agent_bridge_tasks (${keys.join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`).bind(...Object.values(r)).run();
  return id;
}
const RUNS = "json_extract(input, '$.source') = 'agent_bridge'";
const runs = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${RUNS}`).first<{ n: number }>())!.n;
const finishRuns = () => env.DB.prepare(`UPDATE tasks SET status = 'done' WHERE ${RUNS}`).run();

describe("words an outside agent may read", { timeout: 30_000 }, () => {
  it("an internal agent's result reaches the outside sender only once it has been read", async () => {
    const made = await file("duet");
    await claim("simone", made.id);
    says.bridge_crossing = null;
    expect((await done("simone", made.id, "Invented unread result")).status).toBe("checking");
    expect(JSON.stringify(await seen("duet", made.id))).not.toContain("Invented unread result");
    says.bridge_crossing = { private: false };
    await agentBridgeTick(boss, NOW);
    expect((await seen("duet", made.id)).output).toContain("Invented unread result");
  });

  it("a reassignment hands over none of the last agent's work, and keeps it for the owner", async () => {
    const made = await call("simone", "delegate_task", wanted({ to: "noelle" }));
    await claim("noelle", made.id);
    await done("noelle", made.id, "Invented internal result");
    await call("simone", "reassign_task", { id: made.id, to: "duet" });
    const shown = await seen("duet", made.id);
    expect([shown.output, shown.evidence]).toEqual([null, null]);
    expect(await row(made.id)).toMatchObject({ assignee: "duet", output: null, evidence: null });
    const kept = await env.DB.prepare("SELECT words, assignee FROM agent_bridge_history WHERE task_id = ?").bind(made.id).first<{ words: string; assignee: string }>();
    expect(kept!.assignee).toBe("noelle");
    expect(kept!.words).toContain("Invented internal result");
  });

  it("new words refused as private are not shown to the sender who can still open the task", async () => {
    const made = await file("duet");
    await call("muse", "hold_task", { id: made.id, reason: "An invented concern" });
    says.bridge_crossing = { private: true };
    await call("simone", "answer_hold", { id: made.id, answer: "change", brief: "An invented confidential figure" });
    const shown = await seen("duet", made.id);
    expect(shown.status).toBe("refused");
    expect(shown.brief).toBeNull();
    expect(JSON.stringify(shown)).not.toContain("invented confidential figure");
  });

  it("no outside agent reads any field that was not checked in these exact words, by any read", async () => {
    await setSwitch(boss, "dot", true, NOW);
    for (const who of ["muse", "duet", "dot"]) {
      const values = Object.fromEntries(FIELDS.map((f) => [f, `Secret ${f} of ${who}`]));
      const stale = JSON.stringify(Object.fromEntries(FIELDS.map((f) => [f, `Older ${f}`])));
      for (const [way, cleared] of [["never checked", "{}"], ["older words checked", stale], ["checked", JSON.stringify(values)]] as const) {
        const id = await seeded(`task_${who}_${way.split(" ")[0]}`, { ...values, assignee: who, status: "blocked", cleared });
        const got = await seen(who, id);
        for (const f of FIELDS) expect([who, way, f, got[f] === null]).toEqual([who, way, f, way !== "checked"]);
        const lists = JSON.stringify([await call(who, "list_inbox", {}), who === "muse" ? await call(who, "read_board", {}) : null]);
        expect([who, way, lists.includes(values.title!)]).toEqual([who, way, way === "checked"]);
        await env.DB.prepare("DELETE FROM agent_bridge_tasks").run();
      }
    }
  });

  it("an assignee from outside sees nothing of a task no model has read", async () => {
    const id = await seeded("task_unread", { assignee: "duet", crossed: 0, status: "triage", approval: "unread" });
    await expect(seen("duet", id)).rejects.toEqual(refusedWith("no_task"));
    expect(await inbox("duet")).not.toContain(id);
  });

  it("Muse reads internal work only once her training is recorded off", async () => {
    const made = await file("sequoia", { sensitivity: "internal" });
    expect((await row(made.id)).crossed).toBe(1);
    await expect(seen("muse", made.id)).rejects.toEqual(refusedWith("no_task"));
    expect(await onBoard("muse")).not.toContain(made.id);
    await env.DB.prepare("UPDATE agent_bridge_agents SET training_off_at = ? WHERE id = 'muse'").bind(NOW).run();
    expect((await seen("muse", made.id)).id).toBe(made.id);
    expect(await onBoard("muse")).toContain(made.id);
  });

  it("only the owner is shown the text read from a proof page", async () => {
    await seeded("task_page", { evidence_page: "Invented page text" });
    const t = (await row("task_page")) as never;
    expect(view(t, "sequoia").evidence_page).toContain("Invented page text");
    expect(JSON.stringify(view(t, "simone"))).not.toContain("Invented page text");
  });

  it("a reader who may train on what it reads is told to the model, and only then", async () => {
    const prompts: string[] = [];
    await noNoelle();
    setFirstReadRungs([{ id: "stub", call: async (p, _s, json) => {
      if (json!.name === "bridge_crossing") prompts.push(p);
      return JSON.stringify(says[json!.name]);
    } }]);
    const asked = async (set: Record<string, string>) => {
      prompts.length = 0;
      await file("sequoia", set);
      return prompts.some((p) => p.includes("may train on what it reads"));
    };
    expect(await asked({ title: "First invented piece" })).toBe(false);
    expect(await asked({ to: "duet", title: "Second invented piece" })).toBe(true);
    await env.DB.prepare("UPDATE agent_bridge_agents SET training_off_at = ? WHERE id = 'duet'").bind(NOW).run();
    expect(await asked({ to: "duet", title: "Third invented piece" })).toBe(false);
  });

  it("knows a name from any list as a whole word, and holds when the lists name nobody", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO prospects (id, email, name, source, created_at, updated_at) VALUES ('invented', 'nobody@example.invalid', 'Ann', 'invented', 0, 0)").run();
    expect(await crossing(boss, "Send the invented note to Ann")).toBe("private");
    expect(await crossing(boss, "The annual invented note")).toBe("ok");
    await env.DB.batch([env.DB.prepare("DELETE FROM prospects"), env.DB.prepare("DELETE FROM lps")]);
    expect(await crossing(boss, "The annual invented note")).toBe("unknown");
  });

  it("outside words found private later are blanked, not kept", async () => {
    says.bridge_crossing = null;
    const made = await file("duet");
    expect((await row(made.id)).status).toBe("triage");
    says.bridge_crossing = { private: true };
    await agentBridgeTick(boss, NOW);
    expect(await row(made.id)).toMatchObject({ status: "refused", title: "", brief: "", criteria: "" });
  });
});

describe("a yes, a hold and an act that no second route gets round", { timeout: 30_000 }, () => {
  it("her lift settles that objection: it holds the task no second time", async () => {
    says.bridge_hold = { same: true };
    const made = await file("sequoia");
    const reason = "An invented concern";
    await call("muse", "hold_task", { id: made.id, reason });
    await call("sequoia", "lift_hold", { id: made.id, reason: LIFT_REASONS[0] });
    await expect(call("muse", "hold_task", { id: made.id, reason })).rejects.toEqual(refusedWith("already_decided"));
  });

  it("words Simone changed on a spending task wait for the owner again", async () => {
    says.bridge_triage = { authority: "spend", substance: true };
    const made = await file("sequoia", { authority: "spend" });
    expect((await row(made.id)).approval).toBe("approved");
    await call("muse", "hold_task", { id: made.id, reason: "An invented concern" });
    await call("simone", "answer_hold", { id: made.id, answer: "change", brief: "A different invented amount" });
    expect(await row(made.id)).toMatchObject({ status: "triage", approval: "needs_sequoia" });
    await expect(claim("simone", made.id)).rejects.toBeTruthy();
  });

  it("reassigning a held task to the same agent does not lift the hold", async () => {
    const made = await call("simone", "delegate_task", wanted({ to: "noelle" }));
    await call("muse", "hold_task", { id: made.id, reason: "An invented concern" });
    await expect(call("simone", "reassign_task", { id: made.id, to: "noelle" })).rejects.toEqual(refusedWith("held"));
    expect((await row(made.id)).status).toBe("held");
    await expect(claim("noelle", made.id)).rejects.toBeTruthy();
  });

  it("an act either the sender or the reading calls outward never goes to an outside agent", async () => {
    says.bridge_triage = { authority: "contact", substance: true };
    await noNoelle();
    const made = await file("sequoia", { to: "duet", authority: "rule_change" });
    expect(made).toMatchObject({ status: "refused", stop: "outward" });
    says.bridge_triage = { authority: "rule_change", substance: true };
    const declared = await file("sequoia", { to: "duet", authority: "contact", title: "Another invented ask", brief: "Another invented brief" });
    expect(declared).toMatchObject({ status: "refused", stop: "outward" });
  });

  it("an expired yes brings the card back", async () => {
    says.bridge_triage = { authority: "merge_or_deploy", substance: true };
    const made = await call("simone", "delegate_task", wanted({ to: "noelle", authority: "merge_or_deploy" }));
    await decide(boss, String(made.id), true, (await row(made.id)).approval_hash, NOW);
    await env.DB.prepare("UPDATE agent_bridge_cards SET decided_at = ?, decision = 'approved' WHERE subject_id = ?").bind(NOW, made.id).run();
    await env.DB.prepare("UPDATE agent_bridge_tasks SET approval_at = ? WHERE id = ?").bind(NOW - (LIMITS.approvalDays + 1) * DAY, made.id).run();
    await agentBridgeTick(boss, NOW);
    expect(await row(made.id)).toMatchObject({ status: "triage", approval: "needs_sequoia" });
    const again = await env.DB.prepare("SELECT decided_at FROM agent_bridge_cards WHERE subject_id = ? AND kind = 'approve'").bind(made.id).first<{ decided_at: number | null }>();
    expect(again!.decided_at).toBeNull();
  });

  it("a change to Noelle's work is told to her and recorded under Decided for you, ids only", async () => {
    const made = await call("noelle", "delegate_task", wanted({ to: "duet", business: "we-keep-you-spry" }));
    expect((await row(made.id)).delegator).toBe("noelle");
    await call("simone", "reassign_task", { id: made.id, to: "muse" });
    const rows = (await env.DB.prepare("SELECT * FROM decision WHERE source = 'agent'").all()).results;
    const mineRow = rows.map((r) => JSON.stringify(r)).find((r) => r.includes(String(made.id)));
    expect(mineRow).toBeTruthy();
    expect(mineRow).not.toContain("invented summary");
    const told = await env.DB.prepare("SELECT body FROM agent_bridge_messages WHERE recipient = 'noelle' AND task_id = ?").bind(made.id).first<{ body: string }>();
    expect(told!.body).toContain("reassigned");
  });

  it("the third lapsed claim blocks the task", async () => {
    await seeded("task_third", { status: "claimed", lease_holder: "muse", lease_expires_at: NOW - 1, lapses: LIMITS.lapses - 1 });
    await agentBridgeTick(boss, NOW);
    expect((await row("task_third")).status).toBe("blocked");
  });

  it("files at most four runs a day for Simone", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE ${RUNS}`).run();
    for (let i = 0; i <= LIMITS.simoneRunsPerDay; i++) {
      await seeded(`task_waiting_${i}`, { state_at: NOW - 10 * DAY });
      await agentBridgeTick(boss, NOW + i * HOUR);
      await finishRuns();
    }
    expect(LIMITS.simoneRunsPerDay).toBe(4);
    expect(await runs()).toBe(4);
  });

  it("does not file the same list twice in a day", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE ${RUNS}`).run();
    await seeded("task_same", { state_at: NOW - 10 * DAY });
    await agentBridgeTick(boss, NOW);
    await finishRuns();
    await agentBridgeTick(boss, NOW + HOUR);
    expect(await runs()).toBe(1);
  });

  it("clears old text while the bridge is off", async () => {
    await seeded("task_old", { status: "accepted", closed_at: NOW - (LIMITS.keepBodiesDays + 1) * DAY });
    await setSwitch(boss, "bridge", false, NOW);
    await agentBridgeTick(boss, NOW);
    expect(await row("task_old")).toMatchObject({ title: "", brief: "", criteria: "" });
  });

  it("an address of this Worker is not proof", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("an invented page"));
    expect(publicLink("https://a1b2c3-boss-os-staging.sample.workers.dev/x")).toBeNull();
    expect(publicLink("https://example.com/x")).not.toBeNull();
    const made = await file("sequoia", { evidence_required: "link" });
    await claim("simone", made.id);
    await expect(done("simone", made.id, "https://boss-os.sample.workers.dev/x", "link")).rejects.toEqual(refusedWith("link_refused"));
  });

  it("a key left behind by a killed call can be used again after ten minutes", async () => {
    const args = wanted({ idempotency_key: "invented-key-0001" });
    const made = await call("sequoia", "create_task", args);
    await env.DB.prepare("UPDATE agent_bridge_idempotency SET response = '', created_at = ? WHERE key = 'invented-key-0001'").bind(NOW - 11 * 60_000).run();
    expect(await call("sequoia", "create_task", args)).toMatchObject({ id: made.id, already_open: true });
  });

  it("a message that cannot be stored moves nothing, for a stop or a finished request", async () => {
    const made = await file("sequoia");
    await claim("simone", made.id);
    const mine = { assignee: "simone", delegator: "sequoia", kind: "request", status: "claimed", lease_holder: "simone", lease_expires_at: NOW + DAY };
    const asked = await seeded("task_asked", mine);
    await env.DB.prepare("CREATE TRIGGER invented_no_message BEFORE INSERT ON agent_bridge_messages BEGIN SELECT RAISE(ABORT, 'invented failure'); END").run();
    try {
      await expect(call("simone", "reply_task", { id: made.id, kind: "named_stop", text: "An invented stop" })).rejects.toBeTruthy();
      expect(await row(made.id)).toMatchObject({ status: "claimed" });
      await expect(done("simone", asked, "An invented answer")).rejects.toBeTruthy();
      expect(await row(asked)).toMatchObject({ status: "claimed" });
    } finally {
      await env.DB.prepare("DROP TRIGGER invented_no_message").run();
    }
  });

  it("a claim's answer is never stored with the task's words", async () => {
    const made = await file("sequoia");
    await call("simone", "claim_task", { id: made.id, idempotency_key: "invented-key-0002" });
    const kept = await env.DB.prepare("SELECT response FROM agent_bridge_idempotency WHERE key = 'invented-key-0002'").first<{ response: string }>();
    expect(kept!.response).toContain(String(made.id));
    expect(kept!.response).not.toContain("invented summary");
    expect((await call("simone", "claim_task", { id: made.id, idempotency_key: "invented-key-0002" })).title).toContain("invented summary");
  });
});

describe("a rerun of a call that died after writing", { timeout: 30_000 }, () => {
  /** As if the run was killed before it could keep its answer, and the key has gone stale. */
  const died = () => env.DB.prepare("UPDATE agent_bridge_idempotency SET response = '', created_at = ?").bind(NOW - HOUR).run();
  const counted = async () => (await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM agent_bridge_messages) AS messages,
    (SELECT COUNT(*) FROM agent_bridge_audit WHERE message_id IS NOT NULL) AS logged`).first())!;

  it("stores a reply or a message once, whichever kind it is, and answers it the same way", async () => {
    const task = await file("muse", { to: "simone" });
    await callTool(boss, "simone", "claim_task", { id: task.id }, NOW);
    for (const [who, tool, args] of [
      ["simone", "reply_task", { id: task.id, kind: "progress", text: "an invented step is done", idempotency_key: "k-progress" }],
      ["muse", "send_message", { to: "simone", text: "an invented line", idempotency_key: "k-message" }],
      // Last: it takes the task out of "claimed", so only the stored reply can answer the rerun.
      ["simone", "reply_task", { id: task.id, kind: "named_stop", text: "an invented login is missing", idempotency_key: "k-stop" }],
    ] as const) {
      const first = await callTool(boss, who, tool, args, NOW);
      const before = await counted();
      await died();
      expect(await callTool(boss, who, tool, args, NOW)).toEqual(first);
      expect(await counted()).toEqual(before);
    }
    expect((await row(task.id)).status).toBe("blocked");
    // Without a key each call is its own message, so the three above were not held back for some other reason.
    const before = await counted();
    for (let i = 0; i < 2; i++) await callTool(boss, "muse", "send_message", { to: "simone", text: "an invented line" }, NOW);
    expect((before as { messages: number }).messages + 2).toBe(((await counted()) as { messages: number }).messages);
  });
});
