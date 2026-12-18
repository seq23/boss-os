/**
 * THE ACTION LOG, WORKER SIDE (goal 1.5, 18 Dec 2026): every Simone named tool is checked before it runs and written down
 * after with its cost; the Mac hook's rows come in through a door that treats the sender as lying; the table holds no text,
 * and nothing in it can be changed or removed. Real D1 (migration 0426), real routes, real vault restore.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import REGISTRY from "../../src/shared/boss/agents/agentTools.json";
import { SIMONE_RECORD_READS } from "../../src/worker/boss/agents/simoneTools";
import { decideNamed } from "../../src/shared/boss/agents/actionCheck.mjs";
import { guardedSimoneTool } from "../../src/worker/boss/agents/actionLog";
import { makeRow } from "../../src/shared/boss/agents/actionCheck.mjs";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import { TOKEN_KEY } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { sha256Hex } from "../../src/worker/boss/lib/id";
import { all, apiJson, row } from "./helpers";

const named = (kind: string) => Object.entries(REGISTRY.named.simone).find(([, k]) => k === kind)![0];
const READ = named("read");
const WRITE = named("write");
const rows = () => all<any>(`SELECT * FROM agent_actions ORDER BY id`);

/** The same D1, but any statement that touches agent_actions fails: the logger is down. `after` lets that many writes through first. */
function loggerDown(after = 0) {
  let through = 0;
  const DB = new Proxy(env.DB, {
    get(t, p) {
      if (p !== "prepare") return Reflect.get(t, p).bind?.(t) ?? Reflect.get(t, p);
      return (sql: string) => {
        if (/INTO agent_actions/.test(sql) && through++ >= after) throw new Error("D1 is down");
        return t.prepare(sql);
      };
    },
  });
  return { ...env, DB } as typeof env;
}

let n = 0;
const run = () => `tsk_${Date.now().toString(36)}${n++}`;

describe("an allowed Simone tool", () => {
  it("is logged before and after, with the cost the router recorded in between", async () => {
    const id = run();
    let t = Date.now();
    const out = await guardedSimoneTool(env, { id, tool: READ }, async () => {
      await env.DB.prepare(`INSERT INTO usage_ledger (id, ts, lane, task_id, employee_id, cost_micros) VALUES (?,?,?,?,?,?)`)
        .bind(`u_${id}`, t + 1, "ops", id, "emp_chief", 1234).run();
      return { ok: true as const, data: 1 };
    }, () => (t += 10));
    expect(out).toMatchObject({ ok: true, data: 1 });
    expect((out as any).unlogged).toBeUndefined();
    const got = await rows();
    expect(got.map((r) => [r.phase, r.decision, r.outcome, r.cost_micros, r.cost_source])).toEqual([
      ["decision", "allowed", "unknown", null, "none"],
      ["result", "allowed", "ok", 1234, "usage_ledger"],
    ]);
    expect(got[0]).toMatchObject({ agent: "simone", run_id: id, tool: READ, kind: "read" });
    expect(got[0].call_id).toBe(got[1].call_id);
  });

  it("logs a failed run as failed and still throws what the tool threw", async () => {
    await expect(guardedSimoneTool(env, { id: run(), tool: READ }, async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect((await rows()).map((r) => [r.phase, r.outcome])).toEqual([["decision", "unknown"], ["result", "failed"]]);
  });
});

describe("a call outside the registry", () => {
  it.each([["a_tool_nobody_wrote"], ["browse; rm -rf /"], [""], ["x".repeat(61)]])("%j is refused, logged, and never run", async (tool) => {
    let ran = false;
    const out = await guardedSimoneTool(env, { id: run(), tool }, async () => { ran = true; return { ok: true as const }; });
    expect(ran).toBe(false);
    expect(out).toMatchObject({ ok: false, code: "TOOL_NOT_ALLOWED" });
    const got = await rows();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ decision: "refused", reason: "TOOL_UNKNOWN", outcome: "refused", kind: "unknown" });
    // a made-up name never lands in the log as text: an unreadable name is stored as "unknown"
    if (!/^[A-Za-z0-9._:-]{1,60}$/.test(tool)) expect(got[0].tool).toBe("unknown");
  });
});

describe("the logger down", () => {
  it("does not run a write, and says so", async () => {
    let ran = false;
    const out = await guardedSimoneTool(loggerDown(), { id: run(), tool: WRITE }, async () => { ran = true; return { ok: true as const }; });
    expect(ran).toBe(false);
    expect(out).toEqual({ ok: false, code: "ACTION_LOG_DOWN" });
  });

  it("lets a read through, marked unlogged", async () => {
    const out = await guardedSimoneTool(loggerDown(), { id: run(), tool: READ }, async () => ({ ok: true as const, data: 7 }));
    expect(out).toMatchObject({ ok: true, data: 7, unlogged: true });
  });

  it("marks the answer unlogged when only the result row fails", async () => {
    const out = await guardedSimoneTool(loggerDown(1), { id: run(), tool: WRITE }, async () => ({ ok: true as const }));
    expect(out).toMatchObject({ ok: true, unlogged: true });
    expect((await rows()).map((r) => r.phase)).toEqual(["decision"]);
  });

  it("still names a refusal it could not write", async () => {
    const out = await guardedSimoneTool(loggerDown(), { id: run(), tool: "nope" }, async () => ({ ok: true as const }));
    expect(out).toMatchObject({ ok: false, code: "TOOL_NOT_ALLOWED", unlogged: true });
  });
});

describe("the real /api/simone/tool route", () => {
  it("logs a refusal of an unknown tool made with the machine token, and refuses without it", async () => {
    const token = `olt_${"b".repeat(64)}`;
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    const body = { id: run(), lease: 1, tool: "a_tool_nobody_wrote" };
    expect((await apiJson("/api/simone/tool", { method: "POST", body })).status).toBe(401);
    const res = await apiJson<any>("/api/simone/tool", { method: "POST", body, headers: { authorization: `Bearer ${token}` } });
    expect(res.body.data).toMatchObject({ ok: false, code: "TOOL_NOT_ALLOWED" });
    expect(await rows()).toEqual([expect.objectContaining({ run_id: body.id, decision: "refused", reason: "TOOL_UNKNOWN" })]);
  });
});

describe("the Mac's rows come in through a door that treats the sender as lying", () => {
  const token = `olt_${"c".repeat(64)}`;
  const good = (over: Record<string, unknown> = {}) => makeRow({ agent: "noelle", run_id: "noelle-run-1", call_id: `toolu_${n++}`, phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown", ...over });
  const post = async (rowsIn: unknown, auth = true) => {
    await setSetting(env.DB, TOKEN_KEY, await sha256Hex(token));
    return apiJson<any>("/api/agent-actions/ingest", { method: "POST", body: { rows: rowsIn }, headers: auth ? { authorization: `Bearer ${token}` } : {} });
  };

  it("needs the machine token", async () => {
    expect((await post([good()], false)).status).toBe(401);
    expect(await rows()).toEqual([]);
  });

  it("stores a good row, and the same row sent again adds nothing", async () => {
    const r = good();
    expect((await post([r])).body.data).toMatchObject({ ok: true, written: 1 });
    expect((await post([r])).body.data).toMatchObject({ ok: true, written: 0 });
    expect(await rows()).toHaveLength(1);
  });

  it("ignores a cost the sender states", async () => {
    await post([good({ cost_micros: 5_000_000, cost_source: "usage_ledger" })]);
    expect(await rows()).toEqual([expect.objectContaining({ cost_micros: null, cost_source: "none" })]);
  });

  it.each([
    ["text in the target", { target: "please wire the money to this account" }],
    ["a made-up tool name with spaces", { tool: "Bash rm -rf" }],
    ["a made-up kind", { kind: "harmless" }],
    ["a made-up agent", { agent: "wren" }],
    ["a refusal with no reason", { decision: "refused", outcome: "refused", reason: null }],
    ["a refusal whose outcome says ok", { decision: "refused", outcome: "ok", reason: "TOOL_DENIED" }],
    ["a negative cost", { cost_micros: -1 }],
    ["a day that is not the time's day", { day: "2020-01-01" }],
    ["a time from next year", { at: Date.now() + 365 * 86_400_000, day: "2999-01-01" }],
  ])("refuses %s, and the whole batch with it", async (_n, over) => {
    const res = await post([good(), { ...good(), ...over, call_id: "toolu_second" }]);
    expect(res.status).toBe(400);
    expect(await rows()).toEqual([]);
  });
});

describe("the table itself", () => {
  const insert = (o: Record<string, unknown> = {}) => {
    const r = { ...makeRow({ agent: "simone", run_id: "r1", call_id: `c${n++}`, phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown" }), ...o } as any;
    return env.DB.prepare(`INSERT INTO agent_actions (agent, run_id, call_id, phase, tool, kind, target, decision, reason, outcome, cost_micros, cost_source, day, at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(r.agent, r.run_id, r.call_id, r.phase, r.tool, r.kind, r.target, r.decision, r.reason, r.outcome, r.cost_micros, r.cost_source, r.day, r.at).run();
  };

  it("takes a good row", async () => { await insert(); expect(await rows()).toHaveLength(1); });

  it.each(["tool", "run_id", "call_id", "target", "reason"])("cannot store a sentence in %s", async (col) => {
    await expect(insert({ [col]: "Dear Jordan, your loan terms are attached and also my password is hunter2", ...(col === "reason" ? { decision: "refused", outcome: "refused" } : {}) })).rejects.toThrow();
  });

  it.each(["tool", "run_id", "call_id", "target"])("cannot store 81 unspaced characters in %s", async (col) => {
    await expect(insert({ [col]: "a".repeat(81) })).rejects.toThrow();
  });

  it("holds no column that could carry a message body", async () => {
    const cols = await all<{ name: string; type: string }>(`PRAGMA table_info(agent_actions)`);
    const free = cols.filter((c) => c.type === "TEXT").map((c) => c.name);
    const sql = (await row<{ sql: string }>(`SELECT sql FROM sqlite_master WHERE name = 'agent_actions'`))!.sql;
    for (const c of free) expect(sql).toMatch(new RegExp(`CHECK[^;]*${c}`));
    expect(cols.map((c) => c.name)).not.toEqual(expect.arrayContaining(["body"]));
  });

  it("refuses an update and a delete", async () => {
    await insert();
    await expect(env.DB.prepare(`UPDATE agent_actions SET decision = 'allowed'`).run()).rejects.toThrow(/append-only/);
    await expect(env.DB.prepare(`DELETE FROM agent_actions`).run()).rejects.toThrow(/append-only/);
    expect(await rows()).toHaveLength(1);
  });

  it("ignores a second row for the same call and phase", async () => {
    await insert({ call_id: "dup1" });
    await expect(insert({ call_id: "dup1" })).rejects.toThrow();
  });

  it("has its data_policy row and its schema_version row", async () => {
    expect(await row(`SELECT entity FROM data_policy WHERE entity = 'agent_actions'`)).toBeTruthy();
    expect(await row(`SELECT migration FROM schema_version WHERE migration = '0426_boss_agent_actions'`)).toBeTruthy();
  });
});

describe("what the owner reads", () => {
  it("counts today's calls, refusals and cost for each agent", async () => {
    const id = run();
    await guardedSimoneTool(env, { id, tool: READ }, async () => ({ ok: true as const }));
    await guardedSimoneTool(env, { id, tool: "made_up" }, async () => ({ ok: true as const }));
    await env.DB.prepare(`INSERT INTO usage_ledger (id, ts, lane, task_id, employee_id, cost_micros) VALUES (?,?,?,?,?,?)`).bind(`u_${id}`, Date.now(), "ops", id, "emp_chief", 777).run();
    await env.DB.prepare(`INSERT INTO claude_api_ledger (id, month, at, source, caller, cents, cost_known, created_at) VALUES (?,?,?,?,?,?,?,?)`).bind(`c_${id}`, "2026-12", Date.now(), "test", "noelle-plan", 2, 0, Date.now()).run();
    const { status, body } = await apiJson<any>("/api/agent-actions/today");
    expect(status).toBe(200);
    const s = body.data.agents.find((a: any) => a.agent === "simone");
    expect(s).toMatchObject({ calls: 2, refused: 1, cost_micros: 777, cost_source: "usage_ledger" });
    expect(s.refusals).toEqual([expect.objectContaining({ tool: "made_up", reason: "TOOL_UNKNOWN" })]);
    expect(body.data.agents.find((a: any) => a.agent === "noelle")).toMatchObject({ calls: 0, cost_micros: 20000, cost_source: "claude_api_ledger", cost_unknown_calls: 1 });
  });

  it("needs a session", async () => {
    const res = await (await import("../../src/worker/boss/index")).default.fetch(new Request("https://boss.test/api/agent-actions/today"), env, { waitUntil() {}, passThroughOnException() {} } as any);
    expect(res.status).toBe(401);
  });
});

describe("a vault replace", () => {
  it("keeps the agent_actions rows it cannot delete, and still applies", async () => {
    await guardedSimoneTool(env, { id: run(), tool: READ }, async () => ({ ok: true as const }));
    const before = (await rows()).length;
    const snap = await takeSnapshot(env, "action-log");
    const { status, body } = await apiJson<any>("/api/vault/restore", { method: "POST", body: { snapshot_id: snap.id, mode: "replace", confirm: "REPLACE" } });
    expect(status).toBe(201);
    expect(body.data.status).toBe("applied");
    expect((await rows()).length).toBe(before);
  });
});

describe("the registry lists the record reads the real tool table serves", () => {
  it("every key of SIMONE_RECORD_READS is an allowed Simone read, so no real tool is refused as unknown", () => {
    const keys = Object.keys(SIMONE_RECORD_READS);
    expect(keys.length).toBeGreaterThan(5);
    for (const k of keys) expect(decideNamed("simone", k), k).toMatchObject({ decision: "allowed", kind: "read" });
  });
});
