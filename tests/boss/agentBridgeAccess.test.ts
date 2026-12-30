/**
 * WHO MAY DO WHAT on the bridge. HOW IT BREAKS, each on the real D1:
 *   - an empty cell of the who-may table lets a call through;
 *   - someone who is not the named role on a task claims, answers, finishes or closes it;
 *   - two claims both win, a lapsed or dropped claim still finishes, one key does the work twice;
 *   - a task runs on a colour nobody approved, on words changed after approval, or with no model to read them;
 *   - private words cross, a bad proof is stored, or the audit keeps what an agent wrote.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crossing } from "../../src/worker/boss/agentBridge/checks";
import { agentOn, setSwitch } from "../../src/worker/boss/agentBridge/core";
import { publicLink, readLink } from "../../src/worker/boss/agentBridge/evidence";
import { callTool } from "../../src/worker/boss/agentBridge/tools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { AGENTS, DAY, LIFT_REASONS, LIMITS, MAY_TARGET, TOOL_AGENTS, TOOL_NAMES, leaseMs, mayUse } from "../../src/shared/boss/agentBridge.mjs";
import { credentialValues } from "../../src/shared/boss/service/secretLines.mjs";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const boss = env as unknown as BossEnv;
const MAY = MAY_TARGET as unknown as Record<string, Record<string, readonly string[]>>;

/** One stub for every bridge reading; `null` for a reading means no model answers it. */
let says: Record<string, unknown>;
beforeEach(async () => {
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  says = { bridge_crossing: { private: false }, bridge_triage: { authority: "research_public", substance: true }, bridge_substance: { substance: true }, bridge_same_task: { same: 0 }, bridge_hold: { same: false } };
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => {
    const answer = says[json!.name];
    if (!answer) throw new Error("no model");
    return JSON.stringify(answer);
  } }]);
  await env.DB.batch(["agent_bridge_tasks", "agent_bridge_messages", "agent_bridge_alerts", "agent_bridge_cards", "agent_bridge_usage", "agent_bridge_settings", "agent_bridge_idempotency"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`)).concat(env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0, training_off_at = NULL")));
  for (const n of ["bridge", "simone", "noelle", "muse", "duet", "dot"]) await setSwitch(boss, n, true, NOW);
  await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)").bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();
  // The crossing check holds everything until the lists name somebody (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

let filed = 0;
const wanted = (set: Record<string, string> = {}) => ({
  to: "simone", business: "personal", title: `An invented summary ${++filed}`, brief: `Make invented summary ${filed}`, criteria: "One page",
  due: new Date(NOW + 30 * DAY).toISOString(), authority: "research_public", sensitivity: "public", evidence_required: "text", ...set,
});
/** Noelle directs only her own businesses. */
const hers = (set: Record<string, string> = {}) => wanted({ business: "porch-and-party", ...set });
const call = (who: string, tool: string, args: unknown = {}, now = NOW) => callTool(boss, who, tool, args, now);
const refused = (code: string) => expect.objectContaining({ code });
const all = async <T>(sql: string) => (await env.DB.prepare(sql).all<T>()).results;
const count = async (from: string) => (await all<{ n: number }>(`SELECT COUNT(*) AS n FROM ${from}`))[0]!.n;
const row = async (id: unknown) => (await env.DB.prepare("SELECT * FROM agent_bridge_tasks WHERE id = ?").bind(id).first<Record<string, unknown>>())!;
const make = async (who: string, tool: string, set: Record<string, string>) => String((await call(who, tool, set.business ? wanted(set) : wanted(set))).id);
const proof = (set: Record<string, unknown> = {}) => ({ output: "The invented summary.", evidence: [{ kind: "text", value: "Invented proof." }], ...set });

describe("the who-may table", { timeout: 60_000 }, () => {
  it("every agent is on for these tests", async () => {
    for (const a of AGENTS) expect(await agentOn(boss, a), a).toBe(true);
  });

  it("every tool an agent does not hold is refused, and every tool it holds gets past that refusal", async () => {
    let empty = 0;
    for (const who of AGENTS) {
      for (const tool of TOOL_NAMES) {
        const code = await call(who, tool).then(() => "ran", (e: { code: string }) => e.code);
        if (mayUse(who, tool)) expect(["ran", "bad_input"], `${who} ${tool}`).toContain(code);
        else { empty++; expect(code, `${who} ${tool}`).toBe("not_allowed"); }
      }
    }
    expect(empty).toBeGreaterThan(30);
  });

  it("an outside agent holds no tool that directs work, and only Muse holds the hold and alert tools", () => {
    const of = (a: string) => TOOL_NAMES.filter((t) => TOOL_AGENTS[t as keyof typeof TOOL_AGENTS]!.includes(a)).sort();
    const worker = ["claim_task", "complete_task", "create_task", "get_task", "list_inbox", "reply_task", "send_message"];
    expect(of("duet")).toEqual(worker);
    expect(of("dot")).toEqual(worker);
    expect(of("muse")).toEqual([...worker, "clear_hold", "hold_task", "raise_alert", "read_board"].sort());
  });

  it("every target outside the table is refused and nothing is written", async () => {
    let empty = 0;
    for (const tool of Object.keys(MAY_TARGET)) {
      for (const who of AGENTS.filter((a) => mayUse(a, tool))) {
        for (const to of AGENTS.filter((a) => !MAY[tool]![who]!.includes(a))) {
          empty++;
          const args = tool === "send_message" ? { to, text: "An invented note." } : hers({ to });
          await expect(call(who, tool, args), `${who} ${tool} ${to}`).rejects.toEqual(refused("not_allowed"));
        }
      }
    }
    expect(empty).toBeGreaterThan(20);
    expect(await count("agent_bridge_tasks")).toBe(0);
    expect(await count("agent_bridge_messages")).toBe(0);
  });

  it("every target inside the table is taken", async () => {
    for (const tool of Object.keys(MAY_TARGET)) {
      for (const [who, targets] of Object.entries(MAY[tool]!)) {
        for (const to of targets) {
          const business = who === "simone" || to === "simone" ? "personal" : "porch-and-party";
          const args = tool === "send_message" ? { to, text: `An invented note from ${who} to ${to}.` } : wanted({ to, business });
          await expect(call(who, tool, args), `${who} ${tool} ${to}`).resolves.toBeTruthy();
        }
      }
    }
  });
});

describe("only the named role acts on a task", { timeout: 30_000 }, () => {
  it("an outside agent that is no party cannot see, claim, answer or finish it", async () => {
    const id = await make("sequoia", "delegate_task", hers({ to: "duet" }));
    await expect(call("dot", "get_task", { id })).rejects.toEqual(refused("no_task"));
    await expect(call("dot", "claim_task", { id })).rejects.toEqual(refused("no_task"));
    await expect(call("dot", "reply_task", { id, kind: "progress", text: "Invented." })).rejects.toEqual(refused("no_task"));
    await expect(call("dot", "complete_task", { id, ...proof() })).rejects.toEqual(refused("no_task"));
  });

  it("Muse reads every checked task but cannot work one that is not its own, and sees no output of it", async () => {
    const id = await make("sequoia", "delegate_task", hers({ to: "duet" }));
    await call("duet", "claim_task", { id });
    await expect(call("muse", "claim_task", { id })).rejects.toEqual(refused("not_assignee"));
    await expect(call("muse", "reply_task", { id, kind: "progress", text: "Invented." })).rejects.toEqual(refused("not_assignee"));
    await expect(call("muse", "complete_task", { id, ...proof() })).rejects.toEqual(refused("not_your_claim"));
    await call("duet", "complete_task", { id, ...proof() });
    const seen = await call("muse", "get_task", { id });
    expect(seen).toHaveProperty("title");
    for (const k of ["output", "evidence", "return_reason", "blocked_reason", "hold_reason"]) expect(seen).not.toHaveProperty(k);
    expect(await call("duet", "get_task", { id })).toHaveProperty("output");
  });

  it("the one who does the work cannot accept, send back, withdraw or move it", async () => {
    const id = await make("simone", "delegate_task", wanted({ to: "noelle" }));
    await call("noelle", "claim_task", { id });
    await call("noelle", "complete_task", { id, ...proof() });
    for (const [tool, args] of [["accept_task", { id }], ["return_task", { id, reason: "Invented." }], ["withdraw_task", { id }],
      ["reassign_task", { id, to: "duet" }], ["answer_hold", { id, answer: "withdraw" }]] as const) {
      await expect(call("noelle", tool, args), tool).rejects.toEqual(refused("not_delegator"));
    }
    expect(await row(id)).toMatchObject({ status: "submitted", assignee: "noelle" });
    expect(await call("simone", "accept_task", { id })).toMatchObject({ status: "accepted" });
  });

  it("an assignee lead cannot claim or finish another agent's task", async () => {
    const id = await make("noelle", "delegate_task", hers({ to: "duet" }));
    await expect(call("simone", "claim_task", { id })).rejects.toEqual(refused("not_assignee"));
    await expect(call("simone", "reply_task", { id, kind: "progress", text: "Invented." })).rejects.toEqual(refused("not_assignee"));
    await expect(call("simone", "complete_task", { id, ...proof() })).rejects.toEqual(refused("not_your_claim"));
  });

  it("Simone triages nothing she sent", async () => {
    const id = await make("simone", "delegate_task", wanted({ to: "duet" }));
    await env.DB.prepare("UPDATE agent_bridge_tasks SET status = 'triage', approval = 'needs_simone' WHERE id = ?").bind(id).run();
    await expect(call("simone", "triage", { id, approve: true })).rejects.toEqual(refused("own_task"));
    expect(await row(id)).toMatchObject({ approval: "needs_simone" });
  });

  it("Simone lifts no hold on a task of her own", async () => {
    const id = await make("simone", "delegate_task", wanted({ to: "duet" }));
    await call("muse", "hold_task", { id, reason: "An invented concern." });
    await expect(call("simone", "lift_hold", { id, reason: LIFT_REASONS[0] })).rejects.toEqual(refused("own_hold"));
    expect(await row(id)).toMatchObject({ status: "held" });
  });
});

describe("claims and leases", { timeout: 30_000 }, () => {
  const forDuet = () => make("sequoia", "delegate_task", hers({ to: "duet" }));
  const LEASE = leaseMs(LIMITS.pollHours);

  it("two claims at once: one wins", async () => {
    const id = await forDuet();
    const both = await Promise.allSettled([call("duet", "claim_task", { id }), call("duet", "claim_task", { id })]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(await row(id)).toMatchObject({ status: "claimed", attempts: 1 });
  });

  it("a lapsed claim can neither answer nor finish", async () => {
    const id = await forDuet();
    await call("duet", "claim_task", { id });
    const late = Number((await row(id)).lease_expires_at);
    await expect(call("duet", "reply_task", { id, kind: "progress", text: "Invented." }, late)).rejects.toEqual(refused("not_your_claim"));
    await expect(call("duet", "complete_task", { id, ...proof() }, late)).rejects.toEqual(refused("not_your_claim"));
    expect(await row(id)).toMatchObject({ status: "claimed", output: null });
  });

  it("progress renews the claim", async () => {
    const id = await forDuet();
    await call("duet", "claim_task", { id });
    const first = Number((await row(id)).lease_expires_at);
    await call("duet", "reply_task", { id, kind: "progress", text: "Half of the invented summary is written." }, NOW + 1000);
    expect(Number((await row(id)).lease_expires_at)).toBeGreaterThan(first);
    expect(first).toBeLessThanOrEqual(NOW + LEASE);
  });

  it("switching an agent off drops its claim, and switching it on again does not give it back", async () => {
    const id = await forDuet();
    await call("duet", "claim_task", { id });
    await setSwitch(boss, "duet", false, NOW);
    await expect(call("duet", "complete_task", { id, ...proof() })).rejects.toEqual(refused("agent_off"));
    expect(await row(id)).toMatchObject({ status: "open", lease_holder: null, lease_expires_at: null });
    await setSwitch(boss, "duet", true, NOW);
    await expect(call("duet", "complete_task", { id, ...proof() })).rejects.toEqual(refused("not_your_claim"));
  });

  it("the whole bridge off refuses every tool", async () => {
    await setSwitch(boss, "bridge", false, NOW);
    for (const who of AGENTS) await expect(call(who, "send_message", { to: "simone", text: "Invented." }), who).rejects.toEqual(refused("bridge_off"));
  });
});

describe("one key, one piece of work", { timeout: 30_000 }, () => {
  it("the same call again answers the same and files nothing more; other words under that key are refused", async () => {
    const args = { ...wanted(), idempotency_key: "invented-1" };
    const first = await call("muse", "create_task", args);
    says.bridge_same_task = null;
    expect(await call("muse", "create_task", args)).toEqual(first);
    await expect(call("muse", "create_task", { ...args, title: "Another invented title" })).rejects.toEqual(refused("key_reused"));
    expect(await count("agent_bridge_tasks")).toBe(1);
  });

  it("a key still being worked on is not run a second time", async () => {
    const args = { ...wanted(), idempotency_key: "invented-2" };
    const both = await Promise.allSettled([call("muse", "create_task", args), call("muse", "create_task", args)]);
    expect(both.filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(["in_progress"]);
    expect(await count("agent_bridge_tasks")).toBe(1);
  });

  it("a refused call gives its key back", async () => {
    const args = { ...wanted(), idempotency_key: "invented-3" };
    await expect(call("muse", "create_task", { ...args, due: new Date(NOW - DAY).toISOString() })).rejects.toEqual(refused("due_past"));
    await expect(call("muse", "create_task", args)).resolves.toHaveProperty("id");
  });
});

describe("triage", { timeout: 30_000 }, () => {
  const file = (who: string, authority: string, set: Record<string, string> = {}) => make(who, "create_task", wanted({ authority, ...set }));

  it.each([
    ["research_public", { status: "open", approval: "approved", stop_code: null }],
    ["internal_totals", { status: "triage", approval: "needs_simone" }],
    ["private_data", { status: "triage", approval: "needs_sequoia" }],
    ["delete", { status: "refused", stop_code: "red" }],
    ["spend", { status: "refused", stop_code: "outward" }],
  ])("an outside request for %s ends where its colour says", async (authority, end) => {
    says.bridge_triage = { authority, substance: true };
    const id = await file("muse", authority);
    expect(await row(id)).toMatchObject(end);
    if (authority !== "research_public") await expect(call("simone", "claim_task", { id })).rejects.toEqual(refused("not_approved"));
  });

  it("the model's stricter reading wins over what was asked, and its looser one never does", async () => {
    says.bridge_triage = { authority: "spend", substance: true };
    expect(await row(await file("muse", "research_public"))).toMatchObject({ status: "refused", stop_code: "outward" });
    says.bridge_triage = { authority: "research_public", substance: true };
    expect(await row(await file("muse", "private_data"))).toMatchObject({ approval: "needs_sequoia", authority: "private_data" });
  });

  it("asks of nothing are refused, and with no model a task waits unapproved", async () => {
    says.bridge_triage = { authority: "research_public", substance: false };
    expect(await row(await file("muse", "research_public"))).toMatchObject({ status: "refused", stop_code: "empty" });
    says.bridge_triage = null;
    const id = await file("muse", "research_public");
    expect(await row(id)).toMatchObject({ status: "triage", approval: "unread", stop_code: "no_model", crossed: 0 });
    await expect(call("simone", "claim_task", { id })).rejects.toEqual(refused("not_approved"));
  });

  it("Simone approves hers to approve", async () => {
    says.bridge_triage = { authority: "internal_totals", substance: true };
    const id = await file("muse", "internal_totals");
    expect(await call("simone", "triage", { id, approve: true })).toMatchObject({ status: "open" });
    await expect(call("simone", "claim_task", { id })).resolves.toHaveProperty("lease_expires");
  });

  it("an approval lasts seven days and covers only the words it read", async () => {
    const old = await file("muse", "research_public");
    await expect(call("simone", "claim_task", { id: old }, NOW + LIMITS.approvalDays * DAY + 1)).rejects.toEqual(refused("approval_expired"));
    const changed = await file("muse", "research_public");
    await env.DB.prepare("UPDATE agent_bridge_tasks SET brief = 'Something else entirely' WHERE id = ?").bind(changed).run();
    await expect(call("simone", "claim_task", { id: changed })).rejects.toEqual(refused("not_approved"));
  });
});

describe("the crossing check", { timeout: 30_000 }, () => {
  it("stops a secret, a confidential block, a private term and a person we keep", async () => {
    await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('lp_invented', 'Ptolemy Vance', ?, ?)").bind(NOW, NOW).run();
    const secret = credentialValues(boss as never)[0]!;
    expect(secret).toBeTruthy();
    for (const text of [`The key is ${secret}`, "A note <!-- confidential -->hidden<!-- /confidential -->", "Ask Zorblat Quimby", "Ask Ptolemy Vance"]) {
      expect(await crossing(boss, text), text).toBe("private");
    }
    expect(await crossing(boss, "An invented public note")).toBe("ok");
    await env.DB.prepare("DELETE FROM lps WHERE id = 'lp_invented'").run();
  });

  it("takes the model's word that something is private, and holds it when no model answers", async () => {
    says.bridge_crossing = { private: true };
    expect(await crossing(boss, "An invented public note")).toBe("private");
    says.bridge_crossing = null;
    expect(await crossing(boss, "An invented public note")).toBe("unknown");
  });

  it("holds everything when there is nothing to compare against", async () => {
    await env.DB.prepare("DELETE FROM brains").run();
    expect(await crossing(boss, "An invented public note")).toBe("unknown");
    // Brains that hold nothing private give the check no list either: that is unread, not clean.
    await env.DB.prepare("INSERT INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', 'Public words.', ?)").bind(NOW).run();
    expect(await crossing(boss, "An invented public note")).toBe("unknown");
  });
});

describe("proof of a finished task", { timeout: 30_000 }, () => {
  const claimed = async (evidence_required: string) => {
    const id = await make("sequoia", "delegate_task", hers({ to: "duet", evidence_required }));
    await call("duet", "claim_task", { id });
    return id;
  };

  it("is refused when the kind asked for is missing, a number has no source or a link is not public", async () => {
    const link = await claimed("link");
    await expect(call("duet", "complete_task", { id: link, ...proof() })).rejects.toEqual(refused("evidence_missing"));
    await expect(call("duet", "complete_task", { id: link, ...proof({ evidence: [{ kind: "link", value: "https://127.0.0.1/x" }] }) })).rejects.toEqual(refused("link_refused"));
    const number = await claimed("number_with_source");
    await expect(call("duet", "complete_task", { id: number, ...proof({ evidence: [{ kind: "number_with_source", value: "12" }] }) })).rejects.toEqual(refused("source_missing"));
    for (const id of [link, number]) expect(await row(id)).toMatchObject({ status: "claimed", output: null, evidence: null });
  });

  it("holding private words is not stored", async () => {
    const id = await claimed("text");
    await expect(call("duet", "complete_task", { id, ...proof({ output: "Ask Zorblat Quimby" }) })).rejects.toEqual(refused("private_content"));
    expect(await row(id)).toMatchObject({ status: "claimed", output: null });
  });

  it("no model can read waits, and nobody has it as done", async () => {
    const id = await claimed("text");
    says.bridge_crossing = null;
    expect(await call("duet", "complete_task", { id, ...proof() })).toMatchObject({ status: "checking" });
    expect(await row(id)).toMatchObject({ status: "checking", closed_at: null });
  });

  it.each([
    "http://example.org/a", "https://user:pw@example.org/a", "https://example.org:8443/a", "https://10.0.0.1/a", "https://[::1]/a",
    "https://localhost/a", "https://printer.local/a", "https://db.internal/a", "https://boss.sequoiataylor.com/a", "not a link",
  ])("%s is not a public link", (value) => {
    expect(publicLink(value, ["boss.sequoiataylor.com"])).toBeNull();
  });

  it("follows a redirect only to another public address, a few times at most", async () => {
    const to = (location: string) => new Response(null, { status: 302, headers: { location } });
    const seen: string[] = [];
    const fetcher = (answer: (url: string) => Response) => (async (url: string) => { seen.push(url); return answer(url); }) as unknown as typeof fetch;
    expect(await readLink("https://public.example.org/a", [], fetcher(() => to("https://127.0.0.1/secret")))).toBeNull();
    expect(seen).toEqual(["https://public.example.org/a"]);
    seen.length = 0;
    expect(await readLink("https://public.example.org/a", [], fetcher(() => to("https://public.example.org/b")))).toBeNull();
    expect(seen.length).toBeLessThanOrEqual(4);
    expect(await readLink("https://public.example.org/a", [], fetcher(() => new Response("Invented page.", { headers: { "content-type": "text/plain" } })))).toContain("Invented page.");
    expect(await readLink("https://public.example.org/a", [], (async () => { throw new Error("down"); }) as unknown as typeof fetch)).toBe("");
  });
});

describe("the audit", { timeout: 30_000 }, () => {
  it("records each act with ids and codes, and none of what an agent wrote", async () => {
    const from = (await all<{ n: number }>("SELECT COALESCE(MAX(id), 0) AS n FROM agent_bridge_audit"))[0]!.n;
    const id = await make("sequoia", "delegate_task", hers({ to: "duet", title: "Marmalade title", brief: "Marmalade brief", criteria: "Marmalade criteria" }));
    await call("duet", "claim_task", { id });
    await call("duet", "send_message", { to: "noelle", text: "Marmalade message." });
    await call("duet", "reply_task", { id, kind: "progress", text: "Marmalade progress." });
    await call("muse", "hold_task", { id, reason: "Marmalade concern." });
    await call("muse", "clear_hold", { id });
    await call("muse", "raise_alert", { flag: "map_conflict", task_id: id, line: "Marmalade alert." });
    await call("duet", "complete_task", { id, output: "Marmalade output.", evidence: [{ kind: "text", value: "Marmalade proof." }] });
    await call("noelle", "return_task", { id, reason: "Marmalade reason." });
    await call("duet", "claim_task", { id });
    await call("duet", "reply_task", { id, kind: "named_stop", text: "Marmalade stop." });
    const rows = await all<{ tool: string }>(`SELECT * FROM agent_bridge_audit WHERE id > ${from}`);
    expect(new Set(rows.map((r) => r.tool))).toEqual(new Set(["delegate_task", "triage_read", "claim_task", "send_message", "reply_task", "hold_task", "clear_hold", "raise_alert", "complete_task", "deliver", "return_task"]));
    expect(JSON.stringify(rows)).not.toMatch(/marmalade/i);
  });
});
