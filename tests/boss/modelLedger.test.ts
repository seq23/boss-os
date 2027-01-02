/**
 * THE MODEL LEDGER, WORKER SIDE (model plan draft 3; her words 4 Dec 2026: "claude api fallback is last resort but
 * cap it"). HOW IT BREAKS, each proven on the real D1 and the real Anthropic adapter:
 *   - at $200 no request leaves, with no setting at all; under it, the call goes and its cents are written;
 *   - at $200 the router's ladder refuses the capped API and the next lane runs; one Notices line, never two;
 *   - a path with no ledger, a model with no price, or a ledger that cannot be read: refused;
 *   - $150: one Notices line a month, never two; the month is the credit month in Central (from 00:00 on the 27th);
 *   - the Mac's POSTs are treated as lies: negative, huge, future, Worker-sourced or unsigned rows change nothing;
 *   - Workers AI: both accounts counted, the main lane off past $25 or with no reading in 2 days, one Notices line;
 *   - Monday: one usage line, calls per lane per kind and how many reached the Claude API.
 */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anthropic, creditOut } from "../../src/worker/boss/router/anthropic";
import { claudeApiGate, claudeApiState, cloudflareMonth, herKeyEmergency, mayOptionalCloudflareWorkRun, putCloudflareMonth, recordClaudeApiSpend, runModelUsageWeekly } from "../../src/worker/boss/router/modelLedger";
import { cappedClaudeApi } from "../../src/worker/boss/router/claudeApi";
import { fileRefusedReads } from "../../src/worker/boss/alarms/kendra";
import { classifyReply } from "../../src/worker/boss/outreach/classify";
import { readWorkerSource } from "../../src/worker/boss/router/freeModel";
import { readLadder, setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { handleRequest } from "../../src/worker/index";
import { modelLedger } from "../../src/worker/boss/routes/modelLedger";
import { Hono } from "hono";
import { cloudflareCycle } from "../../src/shared/models/ledger.mjs";
import type { Env } from "../../src/worker/env";

const NOW = Date.parse("2026-12-10T18:00:00Z");
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
} as unknown as Env;

const notices = async () => {
  const row = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'notices'`).first<{ body: string }>();
  return row ? (JSON.parse(row.body).lines as { key: string; text: string }[]) : [];
};
// One row is never more than $100 (MAX_ROW_CENTS), so a large seed is several rows.
const seed = (cents: number, at = Date.now(), id = `seed:${crypto.randomUUID()}`) =>
  recordClaudeApiSpend(env.DB, Array.from({ length: Math.ceil(cents / 10_000) }, (_, i) => ({ id: `${id}:${i}`, at, source: "ai-run", cents: Math.min(10_000, cents - i * 10_000) })));
const answer = { id: "msg_0123456789", content: [{ type: "text", text: "yes" }], usage: { input_tokens: 1000, output_tokens: 100 } };
const req = { modelSlug: "claude-sonnet-4-5-20250929", messages: [{ role: "user" as const, content: "hi" }], maxOutputTokens: 50, temperature: 0 };
const ctx = (db: D1Database = env.DB) => ({ baseUrl: "https://api.anthropic.com/v1", apiKey: "k", claudeApiLedger: { db, source: "worker" as const, caller: "test:route" } });

beforeEach(async () => {
  await env.DB.exec("DELETE FROM claude_api_ledger; DELETE FROM model_calls; DELETE FROM cloudflare_month; DELETE FROM morning_sections WHERE section = 'notices'; DELETE FROM settings WHERE key LIKE 'claude_api%' OR key LIKE 'cloudflare_over:%' OR key LIKE 'model_usage_week:%';");
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("the cap on the Worker's Anthropic adapter", () => {
  it("the setting claude_api_cap_dollars moves the stop with no code change: at \"300\", $250 goes and $300 stops", async () => {
    await setSetting(env.DB, "claude_api_cap_dollars", "300");
    const fetch = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", fetch);
    await seed(25000);
    await expect(anthropic.complete(req, ctx())).resolves.toMatchObject({ text: "yes" });
    expect(await claudeApiGate(env.DB)).toMatchObject({ stopCents: 30000, warnCents: 25000, capFrom: "setting", allow: true });
    await seed(5000);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CAP\]/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("at $200, with no setting at all, no request leaves; at $199.99 it goes and its cents are written", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", fetch);
    await seed(19999);
    await expect(anthropic.complete(req, ctx())).resolves.toMatchObject({ text: "yes", inTokens: 1000, outTokens: 100 });
    expect(fetch).toHaveBeenCalledTimes(1);
    // 1000 in × $3/M + 100 out × $15/M = $0.0045 → 0.45 cents.
    const row = await env.DB.prepare(`SELECT source, caller, model, cents FROM claude_api_ledger WHERE id = 'msg_0123456789'`).first();
    expect(row).toEqual({ source: "worker", caller: "test:route", model: req.modelSlug, cents: 0.45 });
    await seed(1);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CAP\]/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("no setting switches the cap off: at $210 the call is refused, a stale switch row included", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", fetch);
    await seed(21000);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CAP\]/);
    await setSetting(env.DB, "claude_api_cap_enforced", "false");
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CAP\]/);
    expect(fetch).not.toHaveBeenCalled();
    await env.DB.prepare(`DELETE FROM settings WHERE key = 'claude_api_cap_enforced'`).run();
  });

  it("the stop writes one Notices line a month, however many calls are refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(answer)));
    await seed(20000);
    const { month } = await claudeApiState(env.DB);
    for (let i = 0; i < 3; i++) await expect(anthropic.complete(req, ctx())).rejects.toThrow(/CLAUDE_API_CAP/);
    const stops = (await notices()).filter((l) => l.key === `claude-api:stop:${month}`);
    expect(stops).toHaveLength(1);
    expect(stops[0]!.text).toMatch(/\$200.* cap and no more calls/);
    // The morning email takes the day's Notices; a later refusal in the same month never writes the line again.
    await env.DB.prepare(`DELETE FROM morning_sections WHERE section = 'notices'`).run();
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/CLAUDE_API_CAP/);
    expect(await notices()).toEqual([]);
  });

  it("a stop note that cannot be written never changes the refusal, and the next refusal writes it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(answer)));
    await seed(20000);
    const noNotes = new Proxy(env.DB, {
      get(db, prop) {
        if (prop === "prepare") return (sql: string) => {
          if (/INSERT INTO settings/.test(sql)) throw new Error("disk full");
          return db.prepare(sql);
        };
        const value = Reflect.get(db, prop);
        return typeof value === "function" ? value.bind(db) : value;
      },
    });
    await expect(anthropic.complete(req, ctx(noNotes))).rejects.toThrow(/CLAUDE_API_CAP/);
    expect((await notices()).filter((l) => l.key.startsWith("claude-api:stop:"))).toHaveLength(0);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/CLAUDE_API_CAP/);
    expect((await notices()).filter((l) => l.key.startsWith("claude-api:stop:"))).toHaveLength(1);
  });

  it("through the router's ladder: below the cap the Claude API answers; at the cap it is refused and the next lane runs", async () => {
    setFirstReadRungs(null); // the real chain, not the suite's stand-in reader (tests/boss/setup.ts)
    const e = { ...env, ANTHROPIC_API_KEY: "test", OPENROUTER_API_KEY: "test", GEMINI_API_KEY: "test", AI: { run: async () => ({ response: "" }) } } as any;
    const hosts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      const host = new URL(String(url)).host;
      hosts.push(host);
      const text = '{"answer":"ok"}';
      if (host === "api.anthropic.com") return Response.json({ ...answer, id: `msg_${crypto.randomUUID()}`, stop_reason: "end_turn", content: [{ type: "text", text }] });
      if (host === "openrouter.ai") return Response.json({ choices: [{ message: { content: text } }] });
      return new Response("{}", { status: 500 });
    }));
    const ask = () => readLadder<{ answer: string }>(e, {
      prompt: "Say ok.", caller: "test:ladder", herMail: true,
      json: { name: "say_ok", schema: { type: "object", properties: { answer: { type: "string" } }, required: ["answer"], additionalProperties: false } },
      read: (text) => (text.includes("ok") ? { answer: "ok" } : `not ok: ${String(text).slice(0, 80)}`),
    });

    await seed(19000);
    const under = await ask();
    expect(under.reader, under.tried.join("\n")).toMatch(/^claude_api/);
    expect(hosts).toEqual(["api.anthropic.com"]);

    await seed(1000);
    hosts.length = 0;
    const atCap = await ask();
    expect(hosts, "no paid request leaves at the cap").not.toContain("api.anthropic.com");
    expect(atCap.tried.join(" | ")).toMatch(/claude_api[^|]*NAMED STOP \[CLAUDE_API_CAP\]/);
    expect(atCap.value).toEqual({ answer: "ok" });
    expect(atCap.reader).not.toMatch(/^claude_api/);
    expect((await notices()).filter((l) => l.key.startsWith("claude-api:stop:"))).toHaveLength(1);
  });

  it("no ledger, no price, or a ledger that cannot be read: refused before any request", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", fetch);
    await expect(anthropic.complete(req, { baseUrl: "https://api.anthropic.com/v1", apiKey: "k" })).rejects.toThrow(/CLAUDE_API_LEDGER_UNREAD/);
    await expect(anthropic.complete({ ...req, modelSlug: "claude-unpriced-9" }, ctx())).rejects.toThrow(/CLAUDE_API_UNPRICED/);
    const broken = { prepare: () => { throw new Error("D1 down"); }, batch: async () => { throw new Error("D1 down"); } } as unknown as D1Database;
    await expect(anthropic.complete(req, ctx(broken))).rejects.toThrow(/CLAUDE_API_LEDGER_UNREAD/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an answer with no text is still counted: the API was paid", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ...answer, id: "msg_emptyanswer1", content: [] })));
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/no text/);
    expect(await env.DB.prepare(`SELECT cents FROM claude_api_ledger WHERE id = 'msg_emptyanswer1'`).first("cents")).toBe(0.45);
  });
});

describe("the $150 line and the month", () => {
  it("crossing $150 writes one Notices line that month, never a second", async () => {
    await seed(14999);
    expect(await notices()).toEqual([]);
    const r = await seed(1);
    expect(r.warned).toBe(true);
    await seed(100);
    const lines = await notices();
    expect(lines).toHaveLength(1);
    expect(lines[0]!.key).toMatch(/^claude-api:warn:\d{4}-\d{2}$/);
    expect(lines[0]!.text).toBe(`The Claude API has used $150.00 of its $200.00 this credit month; it stops by itself at $200.00 until it renews on the 27th.`);
  });

  it("the month is the credit month in Central: 23:59 on 26 Dec in Memphis is November's, 00:00 on 27 Dec is December's", async () => {
    const lastNov = Date.parse("2026-12-27T05:59:00Z"); // 23:59 CST on the 26th
    const firstDec = Date.parse("2026-12-27T06:00:00Z"); // 00:00 CST on the 27th
    await recordClaudeApiSpend(env.DB, [{ id: "edge:nov-last", at: lastNov, source: "talk", cents: 4000 }, { id: "edge:dec-first", at: firstDec, source: "talk", cents: 7 }], firstDec);
    const months = await env.DB.prepare(`SELECT id, month FROM claude_api_ledger WHERE id LIKE 'edge:%' ORDER BY id`).all();
    expect(months.results).toEqual([{ id: "edge:dec-first", month: "2026-12" }, { id: "edge:nov-last", month: "2026-11" }]);
    expect((await claudeApiGate(env.DB, firstDec)).totalCents).toBe(7);
  });
});

describe("POST /api/boss/model-ledger (the Mac's way in)", () => {
  async function session() {
    const res = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/auth/unlock", {
      method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE }),
    }), outer);
    return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
  }
  const post = (path: string, body: unknown, cookie?: string) => handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/model-ledger${path}`, {
    method: "POST", headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  }), outer);
  const total = async () => Number(await env.DB.prepare(`SELECT COALESCE(SUM(cents), 0) AS t FROM claude_api_ledger`).first("t"));
  const row = (over: Record<string, unknown> = {}) => ({ id: `airun:${crypto.randomUUID()}`, at: Date.now() - 1000, source: "ai-run", caller: "post-land-check", cents: 8.26, ...over });

  it("without her session: 401 and nothing written", async () => {
    expect((await post("/claude-api/spend", { rows: [row()] })).status).toBe(401);
    expect(await total()).toBe(0);
  });

  it("a row that would lower, hide or forge spend is refused whole; a replayed row counts once", async () => {
    const cookie = await session();
    for (const bad of [{ cents: -500 }, { cents: 10_001 }, { at: Date.now() + 3_600_000 }, { source: "worker" }, { id: "x" }, { cents: "5" }]) {
      expect((await post("/claude-api/spend", { rows: [row(), row(bad)] }, cookie)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await total()).toBe(0);
    const once = row({ id: "airun:replayed-line-1" });
    expect((await post("/claude-api/spend", { rows: [once] }, cookie)).status).toBe(201);
    expect((await post("/claude-api/spend", { rows: [once] }, cookie)).status).toBe(201);
    expect(await total()).toBe(8.26);
    const gate = await (await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/model-ledger/claude-api", { headers: { cookie } }), outer)).json<any>();
    expect(gate.data).toMatchObject({ totalCents: 8.26, stopCents: 20000, warnCents: 15000, enforced: true, allow: true });
    expect((await post("/calls", { rows: [{ id: "call:unknown-lane", at: Date.now(), lane: "gpt_paid", kind: "3", source: "any-model" }] }, cookie)).status).toBe(400);
    const good = { cycle: cloudflareCycle().first, usedCents: 137, projectedCents: 411, unread: [] };
    for (const bad of [{ cycle: "2020-01-12" }, { usedCents: -1 }, { usedCents: "0" }, { projectedCents: null }, { unread: "none" }, { unread: ["x".repeat(121)] }]) {
      expect((await post("/cloudflare-month", { ...good, ...bad }, cookie)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await post("/cloudflare-month", good)).status).toBe(401);
    expect(await cloudflareMonth(env.DB)).toBeNull();
    expect((await post("/cloudflare-month", good, cookie)).status).toBe(201);
    const read = await (await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/model-ledger/cloudflare-month", { headers: { cookie } }), outer)).json<any>();
    expect(read.data).toMatchObject({ month: { usedCents: 137, projectedCents: 411, unread: [] }, optionalWork: { run: true } });
  });
});

describe("the machine door (West Peek Network OS: Bearer BOSS_LEDGER_TOKEN, priced here)", () => {
  const TOKEN = "t".repeat(16) + "0123456789abcdef0123456789abcdef";
  const withToken = { ...outer, BOSS_LEDGER_TOKEN: TOKEN } as unknown as Env;
  const call = (path: string, init: RequestInit = {}, e: Env = withToken) =>
    handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/model-ledger${path}`, init), e);
  const spend = (rows: unknown[], token = TOKEN, e: Env = withToken) =>
    call("/claude-api/spend", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ rows }) }, e);
  const nrow = (over: Record<string, unknown> = {}) => ({ id: `call-${crypto.randomUUID()}`, at: Date.now() - 1000, model: "claude-haiku-5-5", inTokens: 10_000, outTokens: 2_000, caller: "intake.text", kind: "3", ...over });
  const rows = async () => (await env.DB.prepare(`SELECT id, source, model, cents FROM claude_api_ledger ORDER BY id`).all<any>()).results;

  it("the right token reads the gate and writes a row priced from chains.json, its own cents ignored, source and id forced", async () => {
    const gate = await call("/claude-api", { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(gate.status).toBe(200);
    // No scope: the machine is Network OS, which holds only West Peek's key, so it reads that key's $100 cap.
    expect((await gate.json<any>()).data).toMatchObject({ scope: "network-os", key: "westpeek", totalCents: 0, stopCents: 10000, warnCents: 7500, allow: true });
    // 10,000 in x 0.1 + 2,000 out x 0.5 = 2,000 micros of a dollar = 0.2 cents (Haiku 5.5 in chains.json).
    expect((await spend([nrow({ id: "call-priced-1", cents: 0, source: "ai-run" })])).status).toBe(201);
    expect(await rows()).toEqual([{ id: "network-os:call-priced-1", source: "network-os", model: "claude-haiku-5-5", cents: 0.2 }]);
    expect((await spend([nrow({ id: "call-priced-1" })])).status).toBe(201);
    expect(await rows()).toHaveLength(1);
  });

  it("a wrong, short or missing token, or a token on any other ledger path, is 401 and writes nothing", async () => {
    expect((await spend([nrow()], TOKEN.slice(0, -1) + "x")).status).toBe(401);
    expect((await spend([nrow()], "short")).status).toBe(401);
    expect((await spend([nrow()], TOKEN, outer)).status).toBe(401); // the Worker has no token set: the door stays shut
    const weak = { ...outer, BOSS_LEDGER_TOKEN: "short-token" } as unknown as Env; // a configured token under 32 characters never opens it
    expect((await spend([nrow()], "short-token", weak)).status).toBe(401);
    // The router's own check, below index.ts's session wall: a right token on any non-machine path is still 401.
    const router = new Hono<any>().onError((e) => new Response(null, { status: (e as { status?: number }).status ?? 500 })).route("/", modelLedger);
    const res = await router.request("/calls", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ rows: [{ id: "call:token-on-calls", at: Date.now() - 1000, lane: "claude_api", kind: "3", source: "network-os" }] }) }, withToken);
    expect(res.status, "router /calls").toBe(401);
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM model_calls`).first("n")).toBe(0);
    expect((await call("/claude-api", { headers: { authorization: "Bearer " } })).status).toBe(401);
    for (const path of ["/calls", "/cloudflare-month"]) {
      expect((await call(path, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ rows: [] }) })).status, path).toBe(401);
    }
    expect(await rows()).toEqual([]);
  });

  it("a row with an unpriced model, forged token counts or a bad id is refused whole", async () => {
    const unpriced = await spend([nrow({ model: "claude-3-5-haiku-latest" })]);
    expect([unpriced.status, JSON.stringify(await unpriced.json())]).toEqual([400, expect.stringContaining("model has no price in chains.json")]);
    for (const bad of [{ model: "claude-3-5-haiku-latest" }, { inTokens: -1 }, { outTokens: 2_000_001 }, { inTokens: 1.5 }, { inTokens: "9" }, { id: "x" }, { id: "bad id" }, { at: Date.now() + 3_600_000 }, { caller: "x".repeat(500) }]) {
      expect((await spend([nrow(), nrow(bad)])).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await rows()).toEqual([]);
  });

  it("one machine request adds little: at most 5 rows of real-sized calls, and $10 a day before the gate says no", async () => {
    expect((await spend([1, 2, 3, 4, 5, 6].map(() => nrow()))).status).toBe(400);
    expect((await spend([nrow({ inTokens: 300_001 })])).status).toBe(400);
    expect((await spend([nrow({ outTokens: 64_001 })])).status).toBe(400);
    expect(await rows()).toEqual([]);
    // $9.99 already written by this source in the last 24 hours (by write time), plus $1 from another source.
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-day", at: Date.now() - 1000, source: "network-os", cents: 999 }, { id: "airun:other-day", at: Date.now() - 1000, source: "ai-run", cents: 100 }]);
    const over = await spend([nrow({ id: "call-over-day", model: "claude-opus-5-5", inTokens: 100_000, outTokens: 10_000 })]);
    expect(over.status).toBe(429);
    expect((await rows()).map((r: any) => r.id)).not.toContain("network-os:call-over-day");
    expect((await spend([nrow({ id: "call-tiny-1", inTokens: 0, outTokens: 0 })])).status).toBe(201);
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-day-2", at: Date.now() - 1000, source: "network-os", cents: 1 }]);
    const gate = await (await call("/claude-api", { headers: { authorization: `Bearer ${TOKEN}` } })).json<any>();
    expect(gate.data).toMatchObject({ allow: false, stop: "MACHINE_DAY_CEILING" });
  });

  it("a machine whose day total cannot be read is told no and writes nothing", async () => {
    // Every statement that reads the day total fails, in .first() and in a batch, as a D1 outage would.
    const down = { broken: true, bind() { return this; }, first: async () => { throw new Error("d1 down"); } };
    const db = env.DB as any;
    const broken = { ...withToken, WP_OS_DB: {
      prepare: (sql: string) => (/created_at >/.test(sql) ? down : db.prepare(sql)),
      batch: async (stmts: any[]) => { if (stmts.some((x) => x?.broken)) throw new Error("d1 down"); return db.batch(stmts); },
    } } as unknown as Env;
    const gate = await (await call("/claude-api", { headers: { authorization: `Bearer ${TOKEN}` } }, broken)).json<any>();
    expect(gate.data).toMatchObject({ allow: false, stop: "MACHINE_DAY_UNKNOWN" });
    expect((await spend([nrow()], TOKEN, broken)).status).toBe(503);
    expect(await rows()).toEqual([]);
  });

  it("two requests at the same moment never both pass the day ceiling: one statement writes all rows or none", async () => {
    // 0.3 cents of room: one Haiku row (0.2) fits, two do not.
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-race", at: Date.now() - 1000, source: "network-os", cents: 999.7 }]);
    const both = await Promise.all([spend([nrow({ id: "call-race-a" })]), spend([nrow({ id: "call-race-b" })])]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 429]);
    expect((await rows()).filter((r: any) => /call-race/.test(r.id))).toHaveLength(1);
    // A request of several rows that would cross the ceiling writes none of them.
    await env.DB.prepare(`DELETE FROM claude_api_ledger`).run();
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-multi", at: Date.now() - 1000, source: "network-os", cents: 999.5 }]);
    expect((await spend([nrow({ id: "call-multi-a" }), nrow({ id: "call-multi-b" }), nrow({ id: "call-multi-c" })])).status).toBe(429);
    expect((await rows()).map((r: any) => r.id)).toEqual(["network-os:seed-multi"]);
    // One row fits; its resend writes nothing new (same id), and is still answered 201.
    expect((await spend([nrow({ id: "call-multi-a" })])).status).toBe(201);
    const again = await spend([nrow({ id: "call-multi-a" })]);
    expect(again.status).toBe(201);
    expect((await again.json<any>()).data.inserted).toBe(0);
    expect(await rows()).toHaveLength(2);
  });

  it("the day is 24 hours of write time: a row written just over a day ago is free room, a forged old `at` is not", async () => {
    const day = 86_400_000;
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-old", at: Date.now() - day - 5000, source: "network-os", cents: 1000 }], Date.now() - day - 1);
    expect((await spend([nrow({ id: "call-after-day" })])).status).toBe(201);
    await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-forged", at: Date.now() - 30 * day, source: "network-os", cents: 999.9 }], Date.now() - 60_000);
    expect((await spend([nrow({ id: "call-forged-at", at: Date.now() - 30 * day })])).status).toBe(429);
  });

  it("a machine row can never pre-empt another source's row: its id is always prefixed", async () => {
    expect((await spend([nrow({ id: "airun:line-7" })])).status).toBe(201);
    await recordClaudeApiSpend(env.DB, [{ id: "airun:line-7", at: Date.now() - 1000, source: "ai-run", cents: 50 }]);
    expect((await rows()).map((r: any) => r.id).sort()).toEqual(["airun:line-7", "network-os:airun:line-7"]);
  });
});

describe("optional Cloudflare work against her $30 month (every charge, both accounts)", () => {
  const binding = () => ({ run: vi.fn(async () => ({ response: "yes" })) });
  const input = { worker: "monique" as const, instruction: "Answer yes or no.", source: "x", maxOutputTokens: 16 };
  const put = (usedCents: number, projectedCents: number, unread: string[] = [], now = Date.now()) => putCloudflareMonth(env.DB, { usedCents, projectedCents, unread }, now);

  it("runs only with a whole reading under $25 of usage; at $25 the extra lane is off and one line says so", async () => {
    expect((await mayOptionalCloudflareWorkRun(env.DB)).why).toMatch(/not all been read yet/);
    expect(await mayOptionalCloudflareWorkRun(undefined)).toMatchObject({ run: false });
    await put(1200, 2499);
    expect(await mayOptionalCloudflareWorkRun(env.DB)).toEqual({ run: true, why: null });
    const ai = binding();
    await expect(readWorkerSource(input, { AI: ai, DB: env.DB })).resolves.toMatchObject({ status: "ok", provider: "workers-ai" });
    expect(ai.run).toHaveBeenCalledTimes(1);
    // $25.00 of usage projected, with only $12 used so far.
    expect((await put(1200, 2500)).told).toBe(true);
    expect((await mayOptionalCloudflareWorkRun(env.DB)).why).toMatch(/\$25\.00 of per-use charges against \$25/);
    const off = binding();
    await expect(readWorkerSource(input, { AI: off, DB: env.DB })).resolves.toEqual({ status: "unavailable" });
    expect(off.run).not.toHaveBeenCalled();
    expect((await put(2600, 2700)).told).toBe(false);
    const lines = (await notices()).filter((l) => l.key.startsWith("cloudflare:over:"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text).toContain("$30");
  });

  it("what is used counts even when the projection is lower", async () => {
    await put(2500, 900);
    expect((await mayOptionalCloudflareWorkRun(env.DB)).run).toBe(false);
  });

  it("a part-read month is never stored as inside the budget; a part already at $25 stops at once", async () => {
    expect(await put(0, 0, ["Workers AI (main account)"])).toMatchObject({ stored: false, told: false });
    expect((await mayOptionalCloudflareWorkRun(env.DB)).run).toBe(false);
    await put(100, 100);
    // A later part-read does not refresh the whole one: it ages out after 2 days.
    await put(0, 0, ["R2 files (main account)"]);
    expect(await cloudflareMonth(env.DB)).toMatchObject({ usedCents: 100, unread: [] });
    expect(await put(2500, 2500, ["R2 files (main account)"])).toMatchObject({ stored: true, told: true });
    expect((await mayOptionalCloudflareWorkRun(env.DB)).run).toBe(false);
  });

  it("a reading older than 2 days turns it off: an unread month is never treated as inside", async () => {
    // Noon on the 20th: both readings sit in one bill month.
    const now = Date.parse("2027-01-20T12:00:00Z");
    await put(100, 100, [], now - 49 * 3_600_000);
    expect((await mayOptionalCloudflareWorkRun(env.DB, now)).why).toMatch(/last 2 days/);
    await put(100, 100, [], now - 47 * 3_600_000);
    expect((await mayOptionalCloudflareWorkRun(env.DB, now)).run).toBe(true);
  });

  it("a new bill month starts unread, and comes back on its first whole reading after a month that was over", async () => {
    const last = Date.parse("2027-01-11T23:00:00Z"), next = Date.parse("2027-01-12T01:00:00Z");
    await put(3000, 3000, [], last);
    expect((await mayOptionalCloudflareWorkRun(env.DB, last)).run).toBe(false);
    // The 12th: last month's total is not this month's, in either direction.
    expect((await mayOptionalCloudflareWorkRun(env.DB, next)).why).toMatch(/not all been read yet/);
    await put(0, 0, [], next);
    expect((await mayOptionalCloudflareWorkRun(env.DB, next)).run).toBe(true);
  });

  it("a ledger that cannot be read refuses", async () => {
    const broken = { prepare: () => { throw new Error("D1_ERROR"); } } as unknown as D1Database;
    expect(await mayOptionalCloudflareWorkRun(broken)).toMatchObject({ run: false, why: expect.stringMatching(/could not be read/) });
  });
});

describe("the Monday usage line", () => {
  const ins = (lane: string, kind: string, n: number, at: number) => env.DB.batch(Array.from({ length: n }, (_, i) =>
    env.DB.prepare(`INSERT INTO model_calls (id, day, lane, kind, source, at) VALUES (?,?,?,?,?,?)`).bind(`c:${lane}:${kind}:${i}:${at}`, new Date(at - 6 * 3_600_000).toISOString().slice(0, 10), lane, kind, "worker", at)));

  it("Monday from 05:00 Central, once: calls per lane per kind and how many reached the Claude API", async () => {
    const monday = Date.parse("2026-12-07T12:00:00Z"); // 06:00 CST, a Monday
    await ins("gemini_free", "3", 12, monday - 2 * 86_400_000);
    await ins("claude_api", "3", 2, monday - 3 * 86_400_000);
    await ins("codex_seat", "worker", 5, monday - 86_400_000);
    await ins("gemini_free", "3", 9, monday - 9 * 86_400_000); // last week but one: not counted
    expect((await runModelUsageWeekly(env.DB, monday - 86_400_000)).reason).toBe("not Monday");
    expect((await runModelUsageWeekly(env.DB, Date.parse("2026-12-07T10:30:00Z"))).reason).toBe("before 05:00 Central");
    expect((await runModelUsageWeekly(env.DB, monday)).ran).toBe(true);
    expect((await runModelUsageWeekly(env.DB, monday + 3_600_000)).ran).toBe(false);
    const lines = (await notices()).filter((l) => l.key.startsWith("model-usage:week"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.text).toBe("Models last week: 19 calls, 2 of them reached the Claude API (gemini_free kind 3 12; codex_seat worker 5; claude_api kind 3 2).");
  });
});

describe("the two-key pool (her ask 9 Dec 2026: her own $200 key and West Peek's $100 key, each capped on its own)", () => {
  const TOKEN = "p".repeat(16) + "0123456789abcdef0123456789abcdef";
  const WP_TOKEN = "w".repeat(16) + "fedcba9876543210fedcba9876543210";
  const withToken = { ...outer, BOSS_LEDGER_TOKEN: TOKEN, BOSS_LEDGER_TOKEN_WESTPEEK: WP_TOKEN } as unknown as Env;
  const call = (path: string, init: RequestInit = {}) =>
    handleRequest(new Request(`https://boss.sequoiataylor.com/api/boss/model-ledger${path}`, init), withToken);
  const gate = async (scope?: string, token = TOKEN) => (await (await call(`/claude-api${scope ? `?scope=${scope}` : ""}`, { headers: { authorization: `Bearer ${token}` } })).json<any>());
  // West Peek OS reads its pool with its OWN token; its scope is pinned by that token (10 Dec 2026).
  const wpGate = () => gate("west-peek", WP_TOKEN);
  const spend = (rows: unknown[], token = TOKEN, extra: Record<string, unknown> = {}) =>
    call("/claude-api/spend", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ rows, ...extra }) });
  const seedKey = (key: string, cents: number, at = Date.now()) =>
    recordClaudeApiSpend(env.DB, Array.from({ length: Math.ceil(cents / 10_000) }, (_, i) => ({ id: `seed:${key}:${crypto.randomUUID()}:${i}`, at, source: "any-model", cents: Math.min(10_000, cents - i * 10_000), key })), at);
  const stops = async () => (await env.DB.prepare(`SELECT key_id, stop, cents FROM claude_api_ledger WHERE stop IS NOT NULL ORDER BY id`).all<any>()).results;

  it("each key is counted on its own: West Peek spend never moves her own key's total, nor hers West Peek's", async () => {
    // 28 Dec: both keys' credit months are "2026-12", so only the key keeps their totals apart.
    const AT = Date.parse("2026-12-28T18:00:00Z");
    await seedKey("westpeek", 9000, AT);
    await seedKey("seq", 1234, AT);
    expect((await claudeApiState(env.DB, AT, "seq")).month).toBe((await claudeApiState(env.DB, AT, "westpeek")).month);
    expect((await claudeApiState(env.DB, AT, "seq")).totalCents).toBe(1234);
    expect((await claudeApiState(env.DB, AT, "westpeek")).totalCents).toBe(9000);
    // A row with no key is her own key's (every row before the pool was): it can only make hers stop sooner.
    await seed(100, AT);
    expect((await claudeApiState(env.DB, AT, "seq")).totalCents).toBe(1334);
    expect((await claudeApiState(env.DB, AT, "westpeek")).totalCents).toBe(9000);
  });

  it("Boss OS at her key's $200 is refused, never moved onto the West Peek key it does not hold, and no request leaves", async () => {
    const fetch = vi.fn(async () => Response.json(answer));
    vi.stubGlobal("fetch", fetch);
    await seedKey("seq", 20000);
    const g = await claudeApiGate(env.DB, Date.now(), "boss-os");
    expect(g).toMatchObject({ allow: false, key: null, stop: "CLAUDE_API_CAP", unreachable: ["westpeek"] });
    expect(g.line).toMatch(/CLAUDE_API_KEY_UNREACHABLE/);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CAP\]/);
    expect(fetch).not.toHaveBeenCalled();
    // The cap stop is written to the ledger once that month, however many calls meet it.
    expect(await stops()).toEqual([{ key_id: "seq", stop: "CLAUDE_API_CAP", cents: 0 }]);
  });

  it("West Peek never reaches her key while her emergency switch is off (her ask 26 Dec 2026)", async () => {
    await seedKey("westpeek", 10000);
    expect((await wpGate()).data).toMatchObject({ allow: false, key: null, stop: "CLAUDE_API_CAP", failover: null });
    await setSetting(env.DB, "claude_api_emergency_her_key_until", String(Date.now() - 1000));
    expect((await wpGate()).data).toMatchObject({ allow: false, key: null, failover: null });
  });

  it("West Peek uses its own key first; with her emergency switch on, at its $100 it moves to her key as a named, logged failover; both full is refused", async () => {
    await setSetting(env.DB, "claude_api_emergency_her_key_until", String(Date.now() + 3_600_000));
    expect(await wpGate()).toMatchObject({ data: { scope: "west-peek", key: "westpeek", allow: true, stop: null, stopCents: 10000, warnCents: 7500 } });
    await seedKey("westpeek", 10000);
    const moved = (await wpGate()).data;
    expect(moved).toMatchObject({ key: "seq", allow: true, stop: "CLAUDE_API_KEY_FAILOVER", failover: { from: "westpeek", to: "seq", why: "CLAUDE_API_CAP" } });
    expect(moved.keys.westpeek).toMatchObject({ totalCents: 10000, allow: false, stop: "CLAUDE_API_CAP" });
    await wpGate();
    expect(await stops()).toEqual([
      { key_id: "westpeek", stop: "CLAUDE_API_CAP", cents: 0 },
      { key_id: "seq", stop: "CLAUDE_API_KEY_FAILOVER", cents: 0 },
    ]);
    await seedKey("seq", 20000);
    expect((await wpGate()).data).toMatchObject({ allow: false, key: null, stop: "CLAUDE_API_CAP" });
  });

  it("the West Peek key's month runs from the 9th in Central, and its $75 line is written once, apart from hers", async () => {
    const before = Date.parse("2026-12-09T05:59:00Z"); // 23:59 on 8 Dec in Memphis
    await recordClaudeApiSpend(env.DB, [{ id: "wp-month-1", at: before, source: "any-model", cents: 5, key: "westpeek" }], before);
    await recordClaudeApiSpend(env.DB, [{ id: "wp-month-2", at: before + 60_000, source: "any-model", cents: 7, key: "westpeek" }], before + 60_000);
    expect((await env.DB.prepare(`SELECT month FROM claude_api_ledger WHERE id IN ('wp-month-1','wp-month-2') ORDER BY id`).all<any>()).results.map((r: any) => r.month)).toEqual(["2026-11", "2026-12"]);
    await env.DB.exec("DELETE FROM claude_api_ledger;");
    await seedKey("westpeek", 7500);
    await seedKey("westpeek", 1);
    const lines = (await notices()).filter((l) => l.key.startsWith("claude-api:warn:"));
    expect(lines).toHaveLength(1);
    expect(lines[0]!.key).toMatch(/^claude-api:warn:westpeek:/);
    expect(lines[0]!.text).toContain("$100.00");
  });

  it("Anthropic's credit-out answer marks her key out for the month: the next call is refused before any request", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }), { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/NAMED STOP \[CLAUDE_API_CREDIT_OUT\]/);
    expect(await stops()).toEqual([{ key_id: "seq", stop: "CLAUDE_API_CREDIT_OUT", cents: 0 }]);
    await expect(anthropic.complete(req, ctx())).rejects.toThrow(/CLAUDE_API_CREDIT_OUT/);
    expect(fetch).toHaveBeenCalledTimes(1);
    // An ordinary 400 is not a credit stop.
    expect(creditOut(400, JSON.stringify({ error: { type: "invalid_request_error", message: "max_tokens too large" } }))).toBe(false);
    expect(creditOut(500, "credit balance")).toBe(false);
  });

  it("West Peek OS marks its own key out of credit through the machine door, and with her emergency switch on its gate moves to her key", async () => {
    await setSetting(env.DB, "claude_api_emergency_her_key_until", String(Date.now() + 3_600_000));
    expect((await spend([{ id: "wp-credit-out-1", at: Date.now() - 1000, key: "westpeek", stop: "CLAUDE_API_CREDIT_OUT" }], WP_TOKEN, { scope: "west-peek" })).status).toBe(201);
    expect((await wpGate()).data).toMatchObject({ key: "seq", stop: "CLAUDE_API_KEY_FAILOVER", failover: { from: "westpeek", why: "CLAUDE_API_CREDIT_OUT" } });
  });

  it("Network OS (its Pages secret is the West Peek key) counts on West Peek's $100 cap, never hers, and at it is refused, not moved", async () => {
    const base = { at: Date.now() - 1000, model: "claude-haiku-5-5", inTokens: 10_000, outTokens: 2_000 };
    expect((await spend([{ ...base, id: "nos-nokey-001" }])).status).toBe(201);
    expect(await env.DB.prepare(`SELECT key_id FROM claude_api_ledger WHERE id = 'network-os:nos-nokey-001'`).first("key_id")).toBe("westpeek");
    expect((await claudeApiState(env.DB, Date.now(), "seq")).totalCents).toBe(0);
    expect((await claudeApiState(env.DB, Date.now(), "westpeek")).totalCents).toBe(0.2);
    // A credit-out row with no key marks West Peek's key, never hers.
    expect((await spend([{ id: "nos-credit-001", at: Date.now() - 1000, stop: "CLAUDE_API_CREDIT_OUT" }])).status).toBe(201);
    expect((await claudeApiState(env.DB, Date.now(), "seq")).creditOut).toBe(false);
    expect((await gate()).data).toMatchObject({ scope: "network-os", allow: false, key: null, stop: "CLAUDE_API_CREDIT_OUT" });
    await env.DB.exec("DELETE FROM claude_api_ledger;");
    await seedKey("westpeek", 10000);
    // Her key is free, but Network OS does not hold it: refused, never a call on her key.
    expect((await gate()).data).toMatchObject({ scope: "network-os", allow: false, key: null, stop: "CLAUDE_API_CAP", failover: null });
  });

  it("the machine is treated as lying: an unknown key, any other stop, or an unknown scope is refused and writes nothing", async () => {
    const base = { at: Date.now() - 1000, model: "claude-haiku-5-5", inTokens: 10, outTokens: 10 };
    expect((await spend([{ ...base, id: "bad-key-0001", key: "free" }])).status).toBe(400);
    expect((await spend([{ id: "bad-stop-001", at: Date.now() - 1000, key: "seq", stop: "CLAUDE_API_CAP" }])).status).toBe(400);
    // A machine never chooses its scope: any scope but its own pinned one is 403, before the scope list is read.
    expect((await call("/claude-api?scope=everyone", { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(403);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM claude_api_ledger`).first("n"))).toBe(0);
    // A priced row names its key, and lands on that key alone.
    expect((await spend([{ ...base, id: "wp-priced-001", key: "westpeek" }])).status).toBe(201);
    expect(await env.DB.prepare(`SELECT key_id FROM claude_api_ledger WHERE id = 'network-os:wp-priced-001'`).first("key_id")).toBe("westpeek");
  });

  describe("each machine caller is pinned to its own scope (10 Dec 2026)", () => {
    const base = { at: Date.now() - 1000, model: "claude-haiku-5-5", inTokens: 10_000, outTokens: 2_000 };
    const count = async () => Number(await env.DB.prepare(`SELECT COUNT(*) AS n FROM claude_api_ledger`).first("n"));

    it("Network OS's token cannot read another scope's pool: west-peek or boss-os is 403", async () => {
      for (const scope of ["west-peek", "boss-os"]) {
        const res = await call(`/claude-api?scope=${scope}`, { headers: { authorization: `Bearer ${TOKEN}` } });
        expect(res.status, scope).toBe(403);
        expect(JSON.stringify(await res.json())).not.toMatch(/totalCents/);
      }
      expect((await gate()).data.scope).toBe("network-os");
    });

    it("West Peek OS's token reads west-peek with or without asking, and never boss-os or network-os", async () => {
      expect((await gate(undefined, WP_TOKEN)).data).toMatchObject({ scope: "west-peek", key: "westpeek" });
      for (const scope of ["boss-os", "network-os"]) {
        expect((await call(`/claude-api?scope=${scope}`, { headers: { authorization: `Bearer ${WP_TOKEN}` } })).status, scope).toBe(403);
      }
    });

    it("Network OS cannot count spend on her key, or mark it out of credit: refused whole, nothing written", async () => {
      expect((await spend([{ ...base, id: "nos-on-seq-01", key: "seq" }])).status).toBe(400);
      expect((await spend([{ id: "nos-seq-out-01", at: Date.now() - 1000, key: "seq", stop: "CLAUDE_API_CREDIT_OUT" }])).status).toBe(400);
      expect((await spend([{ ...base, id: "nos-ok-00001" }, { ...base, id: "nos-on-seq-02", key: "seq" }])).status).toBe(400);
      expect(await count()).toBe(0);
      expect((await claudeApiState(env.DB, Date.now(), "seq")).creditOut).toBe(false);
    });

    it("a body scope that is not the caller's own is 403 and writes nothing", async () => {
      expect((await spend([{ ...base, id: "nos-scope-001" }], TOKEN, { scope: "west-peek" })).status).toBe(403);
      expect((await spend([{ ...base, id: "wp-scope-0001" }], WP_TOKEN, { scope: "boss-os" })).status).toBe(403);
      expect(await count()).toBe(0);
    });

    it("West Peek OS sends key westpeek and scope west-peek: its own source; a failover row on her key counts on hers", async () => {
      expect((await spend([{ ...base, id: "wp-call-00001", key: "westpeek" }], WP_TOKEN, { scope: "west-peek" })).status).toBe(201);
      expect((await spend([{ ...base, id: "wp-call-00002", key: "seq" }], WP_TOKEN, { scope: "west-peek" })).status).toBe(201);
      expect((await env.DB.prepare(`SELECT id, source, key_id FROM claude_api_ledger ORDER BY id`).all<any>()).results).toEqual([
        { id: "west-peek:wp-call-00001", source: "west-peek", key_id: "westpeek" },
        { id: "west-peek:wp-call-00002", source: "west-peek", key_id: "seq" },
      ]);
      expect((await spend([{ ...base, id: "wp-call-00003" }], WP_TOKEN)).status).toBe(201);
      expect(await env.DB.prepare(`SELECT key_id FROM claude_api_ledger WHERE id = 'west-peek:wp-call-00003'`).first("key_id")).toBe("westpeek");
    });

    it("each caller's day ceiling counts its own source only: Network OS past both ceilings does not stop West Peek OS", async () => {
      await recordClaudeApiSpend(env.DB, [{ id: "network-os:seed-full", at: Date.now() - 1000, source: "network-os", cents: 3000 }]);
      expect((await gate()).data).toMatchObject({ allow: false, stop: "MACHINE_DAY_CEILING" });
      expect((await wpGate()).data).toMatchObject({ allow: true, scope: "west-peek" });
      expect((await spend([{ ...base, id: "wp-after-nos1" }], WP_TOKEN)).status).toBe(201);
    });

    describe("her emergency switch, flipped from West Peek OS (26 Dec 2026)", () => {
      const KEY = "claude_api_emergency_her_key_until";
      const DAY = 24 * 3_600_000;
      const flip = (body: unknown, token = WP_TOKEN, e: Env = withToken) => handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/model-ledger/claude-api/emergency", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body),
      }), e);
      const stored = () => env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(KEY).first<string>("value");
      beforeEach(async () => { await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(KEY).run(); });

      it("on ends exactly 24 hours out by this server's clock, whatever the caller sends, opens her key, and is audited", async () => {
        const before = Date.now();
        const res = await flip({ on: true, until: before + 100 * DAY, value: "9999999999999", hours: 400 });
        expect(res.status).toBe(200);
        const until = Number(await stored());
        expect(until).toBeGreaterThanOrEqual(before + DAY);
        expect(until).toBeLessThanOrEqual(Date.now() + DAY);
        expect((await res.json<any>()).data.emergency).toMatchObject({ on: true, until, cents: 0 });
        expect((await wpGate()).data.keys.seq).toMatchObject({ allow: true });
        const logged = await env.DB.prepare(`SELECT actor, detail FROM audit_log WHERE entity_id = ? ORDER BY ts DESC LIMIT 1`).bind(KEY).first<any>();
        expect(logged.actor).toBe("west-peek");
        expect(logged.detail).toContain(String(until));
      });

      it("a second on never pushes the end out; off closes her key at once and keeps what was spent", async () => {
        const first = Date.now() + 3_600_000;
        await setSetting(env.DB, KEY, String(first));
        await flip({ on: true });
        expect(Number(await stored())).toBe(first);
        expect((await spend([{ ...base, id: "wp-em-0000001", key: "seq", outTokens: 60_000 }], WP_TOKEN)).status).toBe(201);
        const off = await (await flip({ on: false })).json<any>();
        expect(await stored()).toBe("0");
        expect(off.data.emergency).toMatchObject({ on: false, until: 0 });
        expect(off.data.emergency.cents).toBeGreaterThan(0);
        expect((await wpGate()).data.keys.seq).toMatchObject({ allow: false });
      });

      it("the gate tells West Peek OS what was spent on her key since it asks, its own rows only; an old or forged since is refused", async () => {
        const now = Date.now();
        await recordClaudeApiSpend(env.DB, [
          { id: "west-peek:em-1", at: now - 1000, source: "west-peek", cents: 7, key: "seq" },
          { id: "west-peek:em-old", at: now - 2 * DAY, source: "west-peek", cents: 90, key: "seq" },
          { id: "west-peek:em-own", at: now - 1000, source: "west-peek", cents: 50, key: "westpeek" },
          { id: "seed:boss-em", at: now - 1000, source: "worker", cents: 40, key: "seq" },
        ]);
        const read = async (q: string) => await call(`/claude-api${q}`, { headers: { authorization: `Bearer ${WP_TOKEN}` } });
        expect((await (await read(`?since=${now - 3_600_000}`)).json<any>()).data.emergency).toMatchObject({ on: false, cents: 7 });
        expect((await (await read(`?since=${now - 3 * DAY}`)).json<any>()).data.emergency.cents).toBe(97);
        for (const q of [`?since=${now - 8 * DAY}`, "?since=0", "?since=abc", `?since=${now + DAY}`]) {
          expect((await read(q)).status, q).toBe(400);
        }
        expect((await gate(undefined, TOKEN)).data.emergency).toBeUndefined();
      });

      it("only West Peek OS: Network OS's token, a session and a bare call are refused and change nothing", async () => {
        expect((await flip({ on: true }, TOKEN)).status).toBe(403);
        expect((await flip({ on: true }, "wrong".repeat(10))).status).toBe(401);
        expect((await call("/claude-api/emergency", { method: "POST", body: JSON.stringify({ on: true }) })).status).toBe(401);
        const app = new Hono<any>().route("/", modelLedger);
        app.onError((e, c) => c.json({ error: e.message }, ((e as any).status ?? 500)));
        const asSession = await app.request("/claude-api/emergency", { method: "POST", body: JSON.stringify({ on: true }) }, withToken as any);
        expect(asSession.status).toBe(403);
        expect(await stored()).toBeNull();
      });

      it("anything but a plain true or false is refused and changes nothing", async () => {
        for (const body of [{}, { on: "true" }, { on: 1 }, { on: null }, null, "on"]) {
          expect((await flip(body)).status, JSON.stringify(body)).toBe(400);
        }
        expect(await stored()).toBeNull();
      });

      it("a switch or a spend that cannot be read is unknown, never off or $0, and on is refused", async () => {
        const broken = (match: RegExp) => ({
          prepare: (sql: string) => { if (match.test(sql)) throw new Error("D1 down"); return env.DB.prepare(sql); },
          batch: (s: D1PreparedStatement[]) => env.DB.batch(s),
        }) as unknown as D1Database;
        expect(await herKeyEmergency(broken(/FROM settings/), "west-peek", Date.now())).toMatchObject({ on: null, until: null });
        expect((await herKeyEmergency(broken(/claude_api_ledger/), "west-peek", Date.now())).cents).toBeNull();
        const res = await flip({ on: true }, WP_TOKEN, { ...withToken, WP_OS_DB: broken(/SELECT value FROM settings/) } as unknown as Env);
        expect(res.status).toBe(503);
        expect(await stored()).toBeNull();
      });
    });

    it("an unset or short West Peek token opens nothing", async () => {
      const url = "https://boss.sequoiataylor.com/api/boss/model-ledger/claude-api";
      expect((await handleRequest(new Request(url, { headers: { authorization: `Bearer ${WP_TOKEN}` } }), { ...outer, BOSS_LEDGER_TOKEN: TOKEN } as unknown as Env)).status).toBe(401);
      expect((await handleRequest(new Request(url, { headers: { authorization: "Bearer short" } }), { ...outer, BOSS_LEDGER_TOKEN: TOKEN, BOSS_LEDGER_TOKEN_WESTPEEK: "short" } as unknown as Env)).status).toBe(401);
    });
  });
});

describe("a paid read Anthropic refuses for good is never silent", () => {
  const call = (caller = "outreach_reply") => {
    const api = cappedClaudeApi({ ...env, ANTHROPIC_API_KEY: "k" }, { db: env.DB, caller, kind: "first_read" });
    if (!api.ready) throw new Error(api.detail);
    return api.call({ model: "claude-sonnet-5-5", prompt: "hi", maxOutputTokens: 50 });
  };
  const alarms = async () => (await env.DB.prepare(`SELECT status, seen, text FROM system_alarms WHERE alarm_key = 'output:claude-api-refused:outreach_reply'`).all()).results;
  const says = (status: number, body: unknown) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status }));

  it("one alarm however often it is refused, closed by the next answer; an outage or no credit raises none", async () => {
    says(529, { error: { message: "overloaded" } });
    await expect(call()).rejects.toThrow("529");
    says(429, { error: { message: "rate limited" } });
    await expect(call()).rejects.toThrow("429");
    says(400, { error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } });
    await expect(call()).rejects.toThrow("NAMED STOP");
    expect(await alarms()).toEqual([]);
    await env.DB.exec("DELETE FROM claude_api_ledger");
    says(400, { error: { message: "tool_choice: not supported" } });
    await expect(call()).rejects.toThrow("400");
    await expect(call()).rejects.toThrow("400");
    expect(await alarms()).toMatchObject([{ status: "open", seen: 2, text: expect.stringContaining("outreach_reply") }]);
    says(200, answer);
    expect(await call()).toBe("yes");
    expect(await alarms()).toMatchObject([{ status: "closed" }]);
  });

  const open = async () => (await env.DB.prepare(`SELECT alarm_key, hers, task_id FROM system_alarms WHERE status = 'open' AND alarm_key LIKE 'output:claude-api-refused:%' ORDER BY alarm_key`).all()).results;

  it("an alarm that cannot be written changes nothing: a good read keeps its answer, a refused one its own error", async () => {
    const real = env.DB;
    const noAlarms = new Proxy(real as any, { get: (db, k) => (k === "prepare" ? (sql: string) => { if (sql.includes("system_alarms")) throw new Error("alarm store down"); return db.prepare(sql); } : typeof db[k] === "function" ? db[k].bind(db) : db[k]) });
    (env as any).DB = noAlarms;
    try {
      says(200, answer);
      expect(await call()).toBe("yes");
      says(400, { error: { message: "tool_choice: not supported" } });
      await expect(call()).rejects.toThrow("400");
    } finally {
      (env as any).DB = real;
    }
  });

  it("the refused read asks Anthropic once and files nothing itself; the daily run files one repair", async () => {
    const fetched = vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400 }));
    vi.stubGlobal("fetch", fetched);
    await expect(call()).rejects.toThrow("400");
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(await open()).toEqual([{ alarm_key: "output:claude-api-refused:outreach_reply", hers: 0, task_id: null }]);
    expect(await fileRefusedReads(env as any)).toHaveLength(1);
    expect((await open())[0]?.task_id).toBeTruthy();
    expect(await fileRefusedReads(env as any)).toEqual([]);
  });

  it("a key Anthropic does not accept is one alarm for every caller, hers, with no repair; a good answer closes it", async () => {
    says(401, { error: { message: "invalid x-api-key" } });
    await expect(call()).rejects.toThrow("401");
    await expect(call("first_read")).rejects.toThrow("401");
    expect(await open()).toEqual([{ alarm_key: "output:claude-api-refused:every-read", hers: 1, task_id: null }]);
    expect(await fileRefusedReads(env as any)).toEqual([]);
    says(200, answer);
    await call();
    expect(await open()).toEqual([]);
  });

  it("an outreach reply that is cut or refused is final, never paid for again each hour; an outage is still retried", async () => {
    const mail = { id: "m1", threadId: "t1", body: "Please tell me more", headers: { from: "a@example.com", subject: "Re: hi" } } as any;
    const read = () => classifyReply(mail, [mail], { ...env, ANTHROPIC_API_KEY: "k" } as any);
    for (const stop_reason of ["max_tokens", "refusal"]) {
      says(200, { ...answer, id: `msg_${crypto.randomUUID()}`, stop_reason });
      expect(await read()).toEqual({ status: "uncertain" });
    }
    says(529, { error: { message: "overloaded" } });
    expect(await read()).toEqual({ status: "unavailable" });
  });
});
