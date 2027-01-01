/**
 * THE AGENT BRIDGE'S DOOR (phase 1a). HOW IT BREAKS, each proven on the real Worker and the real D1:
 *   - a switch that is off, or cannot be read, lets a call through;
 *   - a caller without a live token writes to the database, or is told why in our own words;
 *   - a body too large, a web page's Origin, a batch, a flood: taken;
 *   - an agent reaches another agent's task, a tool it does not hold, or speaks as someone else;
 *   - private words are stored;
 *   - a restore brings a revoked token back or turns a switch on;
 *   - `/.well-known` answers with the app's HTML page.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import worker, { mountedRoutes } from "../../src/worker/boss/index";
import { mintToken, revokeToken, setSwitch } from "../../src/worker/boss/agentBridge/core";
import { approvalHash, callTool } from "../../src/worker/boss/agentBridge/tools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { LIMITS } from "../../src/shared/boss/agentBridge.mjs";
import { api, apiJson } from "./helpers";
import { asHeader, assertion, attest, herPhone, newPhone } from "./passkeyHelpers";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const DOOR = "/api/agent-bridge";

beforeEach(async () => {
  // The crossing check holds everything until the lists name somebody (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  setFirstReadRungs([{ id: "stub", call: async () => JSON.stringify({ private: false }) }]);
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

/** A call with no session, exactly as an outside agent makes it. */
async function call(path: string, init: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}, on: BossEnv = env as unknown as BossEnv) {
  const body = init.body === undefined ? undefined : typeof init.body === "string" || init.body instanceof ReadableStream ? init.body : JSON.stringify(init.body);
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, {
    method: init.method ?? "POST",
    headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
    body,
  }), on, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (text ? JSON.parse(text) : null) as any };
}

async function open(...agents: string[]): Promise<void> {
  await setSwitch(env as unknown as BossEnv, "bridge", true, NOW);
  for (const a of agents) await setSwitch(env as unknown as BossEnv, a, true, NOW);
}
const token = async (agent: string) => (await mintToken(env.DB, agent, NOW)).token;

/** Every statement that is not a read, from here on. */
function watchWrites(): string[] {
  const writes: string[] = [];
  const prepare = env.DB.prepare.bind(env.DB);
  vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
    if (!/^\s*SELECT\b/i.test(sql)) writes.push(sql);
    return prepare(sql);
  });
  return writes;
}
const count = async (table: string) => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())!.n;

describe("the switches", { timeout: 20_000 }, () => {
  it("everything ships off: a good token is refused until she turns the bridge and the agent on", async () => {
    const t = await token("muse");
    expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} })).body.code).toBe("bridge_off");
    await setSwitch(env as unknown as BossEnv, "bridge", true, NOW);
    expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} })).body.code).toBe("agent_off");
    // The door itself refuses: these two paths call no tool, so nothing behind it can do the refusing.
    for (const path of ["/v1/openapi.json", "/mcp"]) {
      expect((await call(`${DOOR}${path}`, { method: "GET", token: t })).body.code, path).toBe("agent_off");
    }
    await setSwitch(env as unknown as BossEnv, "muse", true, NOW);
    expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} })).status).toBe(200);
  });

  it("a database that cannot be read is off, on every door path", async () => {
    await open("muse");
    const t = await token("muse");
    vi.spyOn(env.DB, "prepare").mockImplementation(() => { throw new Error("D1_ERROR: secret detail"); });
    for (const [method, path] of [["POST", "/v1/list_inbox"], ["POST", "/mcp"], ["GET", "/mcp"], ["DELETE", "/mcp"], ["GET", "/v1/openapi.json"]]) {
      const res = await call(`${DOOR}${path}`, { method, token: t, body: method === "POST" ? {} : undefined });
      expect(res.status, path).toBe(503);
      expect(res.text).not.toContain("secret detail");
    }
  });

  it("a switch that cannot be read is off, with everything else working", async () => {
    await open("muse");
    const t = await token("muse");
    const prepare = env.DB.prepare.bind(env.DB);
    for (const [table, code] of [["agent_bridge_settings", "bridge_off"], ["agent_bridge_agents", "agent_off"]] as const) {
      const spy = vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
        if (/^\s*SELECT\b/i.test(sql) && sql.includes(table)) throw new Error("D1_ERROR");
        return prepare(sql);
      });
      const res = await call(`${DOOR}/v1/openapi.json`, { method: "GET", token: t });
      expect([res.status, res.body.code], table).toEqual([503, code]);
      spy.mockRestore();
    }
  });

  it("a token table that cannot be read refuses, and nothing of the error goes out", async () => {
    await open("muse");
    const t = await token("muse");
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      if (sql.includes("agent_bridge_tokens")) throw new Error("D1_ERROR: secret detail");
      return prepare(sql);
    });
    const res = await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} });
    expect([res.status, res.body.code]).toEqual([503, "unavailable"]);
    expect(res.text).not.toContain("secret detail");
  });
});

describe("the token", { timeout: 20_000 }, () => {
  it("no, wrong, revoked or expired token: 401 and not one write", async () => {
    await open("muse");
    const gone = await mintToken(env.DB, "muse", NOW);
    await revokeToken(env.DB, gone.id, NOW);
    const old = await mintToken(env.DB, "muse", NOW - (LIMITS.tokenDays + 1) * 86_400_000);
    const writes = watchWrites();
    for (const t of [undefined, "nonsense", `bridge_${"a".repeat(43)}`, gone.token, old.token]) {
      for (const path of ["/v1/list_inbox", "/mcp"]) {
        const res = await call(`${DOOR}${path}`, { token: t, body: {} });
        expect([res.status, res.body.code]).toEqual([401, "bad_token"]);
        expect(res.headers.get("www-authenticate")).toContain("Bearer");
      }
    }
    expect(writes).toEqual([]);
  });

  it("refused tokens are slowed by the rate-limit binding, per address", async () => {
    await open("muse");
    let seen = 0;
    const keys: string[] = [];
    const limited = Object.assign(Object.create(null), env, { BRIDGE_BAD_TOKEN: { limit: async ({ key }: { key: string }) => { keys.push(key); return { success: ++seen <= 2 }; } } }) as BossEnv;
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await call(`${DOOR}/v1/list_inbox`, { body: {}, headers: { "cf-connecting-ip": "203.0.113.9" } }, limited)).status);
    expect(statuses).toEqual([401, 401, 429]);
    expect(keys).toEqual(["203.0.113.9", "203.0.113.9", "203.0.113.9"]);
  });

  it("an outside agent's token opens no other route, and the door needs no session only on its exact paths", async () => {
    await open("muse");
    const t = await token("muse");
    for (const path of [`${DOOR}/owner/board`, `${DOOR}/v1/triage`, `${DOOR}/mcp/`, `${DOOR}/v1/list_inbox/x`, "/api/bridge", "/api/tasks"]) {
      expect((await call(path, { method: path.endsWith("board") || path === "/api/tasks" ? "GET" : "POST", token: t, body: path.endsWith("board") || path === "/api/tasks" ? undefined : {} })).status, path).toBe(401);
    }
  });
});

describe("what is taken", { timeout: 20_000 }, () => {
  it("a body over the limit is 413, declared or streamed, and writes nothing", async () => {
    await open("muse");
    const t = await token("muse");
    const writes = watchWrites();
    const big = JSON.stringify({ text: "x".repeat(LIMITS.bodyBytes + 1) });
    expect((await call(`${DOOR}/v1/send_message`, { token: t, body: big })).status).toBe(413);
    const bytes = new TextEncoder().encode(big);
    const streamed = new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 40_000)); c.enqueue(bytes.slice(40_000)); c.close(); } });
    expect((await call(`${DOOR}/mcp`, { token: t, body: streamed })).status).toBe(413);
    expect(writes).toEqual([]);
  });

  it("a web page's Origin is 403; her own host is let through", async () => {
    await open("muse");
    const t = await token("muse");
    for (const origin of ["https://evil.example", "null", "http://boss.sequoiataylor.com", "https://boss.sequoiataylor.com.evil.example"]) {
      expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {}, headers: { origin } })).status, origin).toBe(403);
    }
    expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {}, headers: { origin: "https://boss.sequoiataylor.com" } })).status).toBe(200);
  });

  it("one call past the minute's limit is 429 with when to retry, and nonsense counts too", async () => {
    await open("muse");
    const t = await token("muse");
    for (let i = 0; i < LIMITS.perMinute; i++) await call(`${DOOR}/v1/list_inbox`, { token: t, body: i % 2 ? {} : "not json" });
    const res = await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} });
    expect([res.status, res.body.code, res.headers.get("retry-after")]).toEqual([429, "per_minute", "60"]);
  });

  it("when the day's writes are used a write is 429, and a read still answers", async () => {
    await open("muse");
    const t = await token("muse");
    await env.DB.prepare("INSERT INTO agent_bridge_usage (agent, kind, window, count) VALUES ('muse', 'write', '2026-12-30', ?)").bind(LIMITS.writesPerDay).run();
    expect((await call(`${DOOR}/v1/send_message`, { token: t, body: { to: "simone", text: "hello" } })).body.code).toBe("writes_per_day");
    const viaMcp = await rpc(t, "tools/call", { name: "send_message", arguments: { to: "simone", text: "hello" } });
    expect(viaMcp.body.code).toBe("writes_per_day");
    expect((await call(`${DOOR}/v1/list_inbox`, { token: t, body: {} })).status).toBe(200);
    // Stopping with a reason and finishing keep a reserve of their own: the door lets both through.
    for (const [tool, body] of [["reply_task", { id: "task_none", kind: "named_stop", text: "stuck" }], ["complete_task", { id: "task_none" }]] as const) {
      expect((await call(`${DOOR}/v1/${tool}`, { token: t, body })).status, tool).not.toBe(429);
    }
    expect(await count("agent_bridge_messages")).toBe(0);
  });
});

const rpc = (t: string, method: string, params: unknown, extra: unknown = undefined) =>
  call(`${DOOR}/mcp`, { token: t, body: extra ?? { jsonrpc: "2.0", id: 1, method, params }, headers: { accept: "application/json, text/event-stream" } });

describe("MCP and REST", { timeout: 20_000 }, () => {
  it("lets Claude connect three times in one minute, and answers server/discover as an older server", async () => {
    await open("duet");
    const t = await token("duet");
    const info = { name: "claude-ai", version: "1" };
    for (let time = 0; time < 3; time++) {
      const probe = await call(`${DOOR}/mcp`, {
        token: t, headers: { accept: "application/json, text/event-stream", "mcp-protocol-version": "2026-07-28" },
        body: { jsonrpc: "2.0", id: 0, method: "server/discover", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } },
      });
      // A 400 that carries none of the 2026-07-28 error codes is what sends a newer client back to `initialize`.
      expect(probe.status).toBe(400);
      expect([-32020, -32021, -32022]).not.toContain(probe.body.error.code);
      expect((await rpc(t, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: info })).status).toBe(200);
      expect((await rpc(t, "", undefined, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
      expect((await rpc(t, "tools/list", {})).status).toBe(200);
    }
  });

  it("initializes, lists only this agent's tools, marks the reads, and answers a call in JSON", async () => {
    await open("muse");
    const t = await token("muse");
    const init = await rpc(t, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("boss-os-agent-bridge");
    const tools = (await rpc(t, "tools/list", {})).body.result.tools as { name: string; inputSchema: { type: string }; annotations?: { readOnlyHint?: boolean } }[];
    expect(tools.map((x) => x.name)).toContain("raise_alert");
    expect(tools.map((x) => x.name)).not.toContain("triage");
    expect(tools.map((x) => x.name)).not.toContain("delegate_task");
    expect(tools.filter((x) => x.annotations?.readOnlyHint).map((x) => x.name).sort()).toEqual(["get_task", "list_inbox", "read_board"]);
    expect(tools.every((x) => x.inputSchema.type === "object")).toBe(true);
    const read = await rpc(t, "tools/call", { name: "list_inbox", arguments: {} });
    expect(read.body.result.isError).toBeUndefined();
    expect(JSON.parse(read.body.result.content[0].text)).toBeTypeOf("object");
  });

  it("a batch is refused, so ten calls cannot count as one", async () => {
    await open("muse");
    const t = await token("muse");
    const one = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_inbox", arguments: {} } };
    const res = await rpc(t, "", {}, [one, { ...one, id: 2 }]);
    expect([res.status, res.body.code]).toEqual([400, "one_message"]);
  });

  it("GET and DELETE are 405 after the door, never before it", async () => {
    await open("muse");
    const t = await token("muse");
    for (const method of ["GET", "DELETE"]) {
      expect((await call(`${DOOR}/mcp`, { method })).status).toBe(401);
      expect((await call(`${DOOR}/mcp`, { method, token: t })).status).toBe(405);
    }
  });

  it("the OpenAPI file names this agent's tools only", async () => {
    await open("muse");
    const res = await call(`${DOOR}/v1/openapi.json`, { method: "GET", token: await token("muse") });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths)).toContain("/v1/raise_alert");
    expect(Object.keys(res.body.paths)).not.toContain("/v1/triage");
  });
});

describe("who is who", { timeout: 20_000 }, () => {
  it("the sender is the token's agent: a forged sender is refused", async () => {
    await open("muse");
    const res = await call(`${DOOR}/v1/send_message`, { token: await token("muse"), body: { to: "simone", text: "hi", sender: "sequoia" } });
    expect([res.status, res.body.code]).toEqual([400, "bad_input"]);
    expect(await count("agent_bridge_messages")).toBe(0);
  });

  it("another agent's task is not found, and a tool this agent does not hold is refused", async () => {
    await open("dot", "muse");
    await env.DB.prepare(`INSERT INTO agent_bridge_tasks (id, sender, assignee, delegator, kind, thread_id, business, title, brief, due_at, criteria, authority, sensitivity, evidence_required, status, created_at, state_at)
        VALUES ('task_dots', 'sequoia', 'noelle', 'noelle', 'assignment', 'task_dots', 'porch-and-party', 'Invented', 'Invented brief', ?, 'done', 'green', 'public', 'text', 'open', ?, ?)`)
      .bind(NOW + 86_400_000, NOW, NOW).run();
    const t = await token("dot");
    const res = await call(`${DOOR}/v1/get_task`, { token: t, body: { id: "task_dots" } });
    expect([res.status, res.body.code]).toEqual([404, "no_task"]);
    expect(res.text).not.toContain("Invented");
    const hold = await call(`${DOOR}/v1/hold_task`, { token: t, body: { id: "task_dots", reason: "x" } });
    expect([hold.status, hold.body.code]).toEqual([403, "not_allowed"]);
  });

  /** The crossing check answers only when it has her private terms to compare against. */
  const seedPrivateTerms = () => env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)")
    .bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();

  it("words the model reads as private are refused and not stored", async () => {
    await open("muse");
    await seedPrivateTerms();
    setFirstReadRungs([{ id: "stub", call: async () => JSON.stringify({ private: true }) }]);
    const res = await call(`${DOOR}/v1/send_message`, { token: await token("muse"), body: { to: "simone", text: "an invented private line" } });
    expect([res.status, res.body.code]).toEqual([400, "private_content"]);
    expect(await count("agent_bridge_messages")).toBe(0);
  });

  it("with no model to read them, words are held as checking and never shown", async () => {
    await open("muse");
    await seedPrivateTerms();
    setFirstReadRungs([{ id: "stub", call: async () => { throw new Error("no model"); } }]);
    const sent = await call(`${DOOR}/v1/send_message`, { token: await token("muse"), body: { to: "simone", text: "an invented held line" } });
    expect(sent.status).toBe(200);
    expect(await env.DB.prepare("SELECT verdict FROM agent_bridge_messages").first()).toEqual({ verdict: "checking" });
    await setSwitch(env as unknown as BossEnv, "simone", true, NOW);
    const inbox = async () => JSON.stringify(await callTool(env as unknown as BossEnv, "simone", "list_inbox", {}, NOW));
    expect(await inbox()).not.toContain("an invented held line");
    // The same inbox shows it once it has been read, so the line above is not an empty screen.
    await env.DB.prepare("UPDATE agent_bridge_messages SET verdict = 'ok'").run();
    expect(await inbox()).toContain("an invented held line");
  });
});

describe("her side", { timeout: 30_000 }, () => {
  it("needs a session, mints a token once, and the board holds no token value or hash", async () => {
    expect((await call(`${DOOR}/owner/tokens`, { body: { agent: "muse" } })).status).toBe(401);
    const tapped = await herPhone();
    // Signed in is not enough to make a key: without her tap nothing is made.
    const untapped = await apiJson<any>(`${DOOR}/owner/tokens`, { method: "POST", body: { agent: "muse" } });
    expect([untapped.status, untapped.body.data?.token]).toEqual([403, undefined]);
    const made = await tapped(`${DOOR}/owner/tokens`, { agent: "muse" });
    expect(made.body.data.token).toMatch(/^bridge_/);
    const board = await (await api(`${DOOR}/owner/board`)).text();
    expect(board).toContain(made.body.data.id);
    expect(board).not.toContain(made.body.data.token);
    expect(board).not.toContain("hash");
    expect((await api(`${DOOR}/owner/tokens/${made.body.data.id}`, { method: "DELETE" })).status).toBe(200);
  });

  it("her yes names the words she was shown: a changed task is not approved", async () => {
    const tapped = await herPhone();
    await env.DB.prepare(`INSERT INTO agent_bridge_tasks (id, sender, assignee, delegator, kind, thread_id, business, title, brief, due_at, criteria, authority, sensitivity, evidence_required, status, approval, created_at, state_at)
        VALUES ('task_wait', 'muse', 'noelle', 'noelle', 'request', 'task_wait', 'porch-and-party', 'Invented', 'Invented brief', ?, 'done', 'yellow_sequoia', 'public', 'text', 'triage', 'needs_sequoia', ?, ?)`)
      .bind(NOW + 86_400_000, NOW, NOW).run();
    // What the triage read stores when it asks for her.
    const words = { title: "Invented", brief: "Invented brief", criteria: "done", authority: "yellow_sequoia" };
    await env.DB.prepare("UPDATE agent_bridge_tasks SET approval_hash = ? WHERE id = 'task_wait'").bind(await approvalHash(words)).run();
    const made = (await apiJson<any>(`${DOOR}/owner/board`)).body.data.needs_you[0];
    const shown = (await apiJson<any>(`${DOOR}/owner/cards/${made.approval_id}`)).body.data.hash;
    await env.DB.prepare("UPDATE agent_bridge_tasks SET brief = 'Changed after' WHERE id = 'task_wait'").run();
    const late = await tapped(`${DOOR}/owner/cards/${made.approval_id}`, { choice: "yes", hash: shown });
    expect([late.status, late.body.code]).toEqual([409, "changed"]);
    await env.DB.prepare("UPDATE agent_bridge_tasks SET brief = 'Invented brief' WHERE id = 'task_wait'").run();
    const again = (await apiJson<any>(`${DOOR}/owner/board`)).body.data.needs_you[0];
    const hash = (await apiJson<any>(`${DOOR}/owner/cards/${again.approval_id}`)).body.data.hash;
    const yes = await tapped(`${DOOR}/owner/cards/${again.approval_id}`, { choice: "yes", hash });
    expect(yes.status).toBe(200);
    expect(await env.DB.prepare("SELECT status, approval, approval_by FROM agent_bridge_tasks WHERE id = 'task_wait'").first()).toEqual({ status: "open", approval: "approved", approval_by: "sequoia" });
  });

  it("a restore brings back no live token and turns nothing on", async () => {
    await open("muse");
    const made = await mintToken(env.DB, "muse", NOW);
    const snap = await takeSnapshot(env as unknown as BossEnv, "bridge");
    await revokeToken(env.DB, made.id, NOW);
    const done = await apiJson<any>("/api/vault/restore", { method: "POST", body: { snapshot_id: snap.id, mode: "replace", confirm: "REPLACE" } });
    expect(done.status).toBe(201);
    expect(await env.DB.prepare("SELECT revoked_at FROM agent_bridge_tokens WHERE id = ?").bind(made.id).first<{ revoked_at: number | null }>()).toEqual({ revoked_at: NOW });
    expect(await env.DB.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'bridge'").first()).toBeNull();
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_agents WHERE enabled = 1").first<{ n: number }>())!.n).toBe(0);
  });
});

describe("/.well-known", () => {
  it("answers JSON, never the app's page", async () => {
    const outer = {
      WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
      ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
    } as unknown as Env;
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server/api/boss/agent-bridge/mcp"]) {
      const res = await handleRequest(new Request(`https://boss.sequoiataylor.com${path}`), outer);
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
    }
  }, 20_000);
});

describe("a session opened with a job key never decides for her", { timeout: 30_000 }, () => {
  const KEY = "invented-job-key-".padEnd(48, "k");
  const CODE = "invented-setup-code-".padEnd(40, "c");
  const boss = () => ({ ...env, BOSS_JOB_KEY: KEY, BRIDGE_PASSKEY_SETUP_CODE: CODE }) as unknown as BossEnv;
  /** The real sign-in, then the cookie it set. */
  const signIn = async (body: Record<string, string>) => {
    const res = await call("/api/auth/unlock", { body }, boss());
    expect(res.status).toBe(200);
    return { cookie: /boss_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")![0] };
  };
  const her = () => signIn({ passcode: boss().BOSS_PASSCODE! });
  const job = () => signIn({ jobKey: KEY });
  const as = (headers: Record<string, string>, method: string, path: string, body?: unknown) => call(path, { method, headers, body }, boss());
  const everything = async () => JSON.stringify((await env.DB.batch([
    "agent_bridge_settings", "agent_bridge_agents", "agent_bridge_tokens", "agent_bridge_tasks", "agent_bridge_messages",
  ].map((t) => env.DB.prepare(`SELECT * FROM ${t} ORDER BY 1`)))).map((r) => r.results));

  it("refuses every owner write with 403 and changes nothing, on every route there is", async () => {
    // Her passkey first: registering by the setup code starts the bridge over, so it comes before the switches.
    const herself = await her();
    const phone = await newPhone();
    const asked = await as(herself, "POST", `${DOOR}/owner/passkeys/options`, { code: CODE });
    const saved = await as(herself, "POST", `${DOOR}/owner/passkeys`, { response: await attest(phone, asked.body.data.challenge) });
    expect(saved.status).toBeLessThan(300);

    await open("muse");
    const made = await mintToken(env.DB, "muse", NOW);
    /** One real request per owner write. A new route fails the first check until it is walked here. */
    const walk: Record<string, { path: string; body?: unknown }> = {
      "POST /api/agent-bridge/owner/switch": { path: `${DOOR}/owner/switch`, body: { target: "duet", on: true } },
      "POST /api/agent-bridge/owner/tokens": { path: `${DOOR}/owner/tokens`, body: { agent: "duet" } },
      "DELETE /api/agent-bridge/owner/tokens/:id": { path: `${DOOR}/owner/tokens/${made.id}` },
      "POST /api/agent-bridge/owner/cards/:approval": { path: `${DOOR}/owner/cards/none`, body: { choice: "yes", hash: "none" } },
      "POST /api/agent-bridge/owner/tools/:tool": { path: `${DOOR}/owner/tools/send_message`, body: { to: "muse", text: "an invented line" } },
      "POST /api/agent-bridge/owner/taps": { path: `${DOOR}/owner/taps`, body: { method: "POST", path: `${DOOR}/owner/switch`, body: { target: "duet", on: false } } },
      "POST /api/agent-bridge/owner/passkeys/options": { path: `${DOOR}/owner/passkeys/options`, body: {} },
      "POST /api/agent-bridge/owner/passkeys": { path: `${DOOR}/owner/passkeys`, body: { response: {} } },
      "POST /api/agent-bridge/owner/oauth-client": { path: `${DOOR}/owner/oauth-client`, body: { redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect" } },
      "DELETE /api/agent-bridge/owner/oauth-client": { path: `${DOOR}/owner/oauth-client` },
    };
    const listed = mountedRoutes()
      .filter((r) => r.path.startsWith(`${DOOR}/owner/`) && !["GET", "HEAD", "ALL"].includes(r.method))
      .map((r) => `${r.method} ${r.path}`);
    expect([...new Set(listed)].sort()).toEqual(Object.keys(walk).sort());

    const theJob = await job();
    const before = await everything();
    for (const [route, { path, body }] of Object.entries(walk)) {
      const res = await as(theJob, route.split(" ")[0]!, path, body);
      expect([route, res.status]).toEqual([route, 403]);
    }
    expect(await everything()).toBe(before);
    // A path nobody has written yet is refused before it is looked for.
    expect((await as(theJob, "POST", `${DOOR}/owner/anything-new`, {})).status).toBe(403);
    // Reads stay.
    expect((await as(theJob, "GET", `${DOOR}/owner/board`)).status).toBe(200);

    // The same requests from her, each with her tap for exactly that request, get past the refusal, so the 403s
    // above were about how the job signed in.
    for (const [route, { path, body }] of Object.entries(walk)) {
      const method = route.split(" ")[0]!;
      const tap = await as(herself, "POST", `${DOOR}/owner/taps`, { method, path, body: body ?? null });
      const header = { ...herself, "x-bridge-tap": asHeader(await assertion(phone, tap.body.data.challenge)) };
      const res = await as(header, method, path, body);
      expect([route, res.status === 403]).toEqual([route, false]);
    }
    expect(await everything()).not.toBe(before);
  });

  it("refuses a session that carries no mark of how it was opened", async () => {
    const { cookie } = await her();
    const key = `session:${cookie.split("=")[1]}`;
    const stored = (await env.SESSIONS.get<{ by?: string }>(key, "json"))!;
    expect(stored.by).toBe("passcode");
    delete stored.by;
    await env.SESSIONS.put(key, JSON.stringify(stored));
    expect((await as({ cookie }, "POST", `${DOOR}/owner/switch`, { target: "bridge", on: true })).status).toBe(403);
    expect(await env.DB.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'bridge'").first()).toBeNull();
  });
});
