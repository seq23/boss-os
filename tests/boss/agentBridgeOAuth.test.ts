/**
 * DOT'S SIGN-IN (design 16). HOW IT BREAKS, each proven through the outer Worker, its real D1 and KV:
 *   - a near-match redirect, missing or plain PKCE, a replayed code, another audience or a reused refresh token is taken;
 *   - a client registers itself, a static agent token opens the sign-in pages, or Dot's token acts as someone else;
 *   - consent goes through without her session or passcode, from a forged post, or inside a frame;
 *   - a switch that is off or unreadable leaves a sign-in route working;
 *   - a revoke or expiry waits for the lease to end;
 *   - a token, code or passcode reaches a log, an audit row or an error.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { mintToken, setSwitch } from "../../src/worker/boss/agentBridge/core";
import { agentBridgeTick } from "../../src/worker/boss/agentBridge/tick";
import { callTool } from "../../src/worker/boss/agentBridge/tools";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { toolsOf } from "../../src/shared/boss/agentBridge.mjs";
import { api } from "./helpers";
import { asHeader, assertion, attest, newPhone, type Phone } from "./passkeyHelpers";

const ORIGIN = "https://boss.sequoiataylor.com";
const RESOURCE = `${ORIGIN}/api/boss/agent-bridge/mcp`;
const PRM = "/.well-known/oauth-protected-resource/api/boss/agent-bridge/mcp";
const AS = "/.well-known/oauth-authorization-server";
const REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const AUTHORIZE = "/api/boss/agent-bridge/oauth/authorize";
const PASSCODE = "test-passcode";
const VERIFIER = "invented-verifier-".repeat(3);
const HOUR = 3_600_000;
const boss = env as unknown as BossEnv;
let clientId = "";
let phone: Phone;
let codes = 0;

const outer = (over: Record<string, unknown> = {}) => ({
  ...(env as unknown as Record<string, unknown>),
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local", BOSS_SESSION_SECRET: "test-session-secret",
  ASSETS: { fetch: async () => new Response("<html>spa</html>", { headers: { "content-type": "text/html" } }) },
  ...over,
}) as unknown as Env;

async function go(path: string, init: RequestInit = {}, on: Env = outer(), host = ORIGIN) {
  const ctx = createExecutionContext();
  const res = await handleRequest(new Request(`${host}${path}`, { redirect: "manual", ...init }), on, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let body: any = null;
  try { body = JSON.parse(text.startsWith("event:") ? text.slice(text.indexOf("data: ") + 6) : text); } catch { /* a page */ }
  return { status: res.status, headers: res.headers, text, body };
}
type Answer = Awaited<ReturnType<typeof go>>;

async function session(by?: string): Promise<string> {
  const token = `ses_${crypto.randomUUID()}`;
  await env.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env as never), by: by ?? "passcode" }));
  return `boss_session=${token}`;
}

const challenge = async () => btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)))))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function query(over: Record<string, string | undefined> = {}): Promise<string> {
  const all: Record<string, string | undefined> = {
    response_type: "code", client_id: clientId, redirect_uri: REDIRECT, state: "st-1", code_challenge: await challenge(),
    code_challenge_method: "S256", resource: RESOURCE, scope: "bridge.read bridge.write offline_access", ...over,
  };
  return `?${new URLSearchParams(Object.entries(all).filter((e): e is [string, string] => e[1] !== undefined))}`;
}

const ask = (search: string, cookie: string, on?: Env) => go(`${AUTHORIZE}${search}`, { headers: { cookie } }, on);
const handleOf = (shown: Answer) => /name="handle" value="([^"]+)"/.exec(shown.text)?.[1] ?? "";
const bound = (shown: Answer) => shown.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

const tapPathOf = (shown: Answer) => /data-tap-path="([^"]+)"/.exec(shown.text)?.[1] ?? "";

/** Her tap, asked for as the page's script asks for it: her session, the real route, her phone. */
async function herTap(method: string, path: string, body: unknown): Promise<string> {
  const cookie = await session();
  const asked = await go("/api/boss/agent-bridge/owner/taps", {
    method: "POST", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ method, path, body }),
  });
  await env.SESSIONS.delete(`session:${cookie.slice("boss_session=".length)}`);
  return asked.body?.data ? asHeader(await assertion(phone, asked.body.data.challenge)) : "";
}

/** A write on her bridge screen, tapped. */
const owner = async (path: string, body: unknown) =>
  api(path, { method: "POST", body, headers: { "x-bridge-tap": await herTap("POST", path, body) } });

/** She presses a button on the sign-in page. Allow carries her tap for what that page shows, unless `form.tap` says otherwise. */
async function press(search: string, shown: Answer, cookie: string, form: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const sent: Record<string, string> = { handle: handleOf(shown), identity: "dot", decision: "allow", passcode: PASSCODE, ...form };
  if (sent.decision === "allow" && form.tap === undefined && tapPathOf(shown)) {
    const { passcode: _passcode, ...seen } = sent;
    sent.tap = await herTap("POST", tapPathOf(shown), seen);
  }
  return go(`${AUTHORIZE}${search}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN, cookie: `${cookie}; ${bound(shown)}`, ...headers },
    body: new URLSearchParams(sent).toString(),
  });
}

/** Her first passkey, through the real routes, with a setup code saved just for it. */
async function register() {
  const code = `invented-signin-code-${++codes}`.padEnd(40, "c");
  Object.assign(env, { BRIDGE_PASSKEY_SETUP_CODE: code });
  phone = await newPhone();
  const asked = await (await api("/api/agent-bridge/owner/passkeys/options", { method: "POST", body: { code } })).json() as { data: { challenge: string } };
  const saved = await api("/api/agent-bridge/owner/passkeys", { method: "POST", body: { response: await attest(phone, asked.data.challenge) } });
  expect(saved.status).toBeLessThan(300);
}

const back = (res: Answer) => new URL(res.headers.get("location") ?? "https://nowhere.invalid/");

async function link(over: Record<string, string | undefined> = {}): Promise<string> {
  const cookie = await session();
  const search = await query(over);
  const done = await press(search, await ask(search, cookie), cookie);
  expect(done.status).toBe(302);
  return back(done).searchParams.get("code")!;
}

const tokenPost = (form: Record<string, string> | string, on?: Env) => go("/api/boss/agent-bridge/oauth/token", {
  method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: typeof form === "string" ? form : new URLSearchParams(form).toString(),
}, on);
const exchange = (code: string, over: Record<string, string> = {}, on?: Env) => tokenPost({
  grant_type: "authorization_code", client_id: clientId, code, code_verifier: VERIFIER, redirect_uri: REDIRECT, resource: RESOURCE, ...over,
}, on);
const refresh = (token: string) => tokenPost({ grant_type: "refresh_token", client_id: clientId, refresh_token: token });
async function signedIn(over: Record<string, string | undefined> = {}) {
  const res = await exchange(await link(over));
  expect(res.status, res.text).toBe(200);
  return res.body as { access_token: string; refresh_token: string; scope: string; expires_in: number };
}

const bearer = (token: string) => ({ "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` });
const tool = (token: string, name = "list_inbox", args: unknown = {}) =>
  go(`/api/boss/agent-bridge/v1/${name}`, { method: "POST", headers: bearer(token), body: JSON.stringify(args) });

const signInRows = async () => (await env.DB.prepare("SELECT id, revoked_at FROM agent_bridge_tokens WHERE substr(id, 1, 4) = 'sig_' ORDER BY created_at, id").all<{ id: string; revoked_at: number | null }>()).results;
const liveSignIns = async () => (await signInRows()).filter((r) => r.revoked_at === null);
const onSwitch = (name: string, on: boolean) => setSwitch(boss, name, on, Date.now());
const later = (ms: number) => { const at = Date.now() + ms; vi.spyOn(Date, "now").mockReturnValue(at); };

beforeEach(async () => {
  // The crossing check holds everything until the lists name somebody (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
  const says: Record<string, object> = { bridge_crossing: { private: false }, bridge_triage: { authority: "research_public", substance: true }, bridge_substance: { substance: true }, bridge_same_task: { same: 0 }, bridge_hold: { same: false } };
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => JSON.stringify(says[json!.name] ?? { private: false }) }]);
  // The privacy check reads the private words first; with none it says "unknown" and a task waits unread.
  await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)").bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", Date.now()).run();
  await register();
  // Her first passkey is a fresh start, every switch off, so the switches go on after it.
  await onSwitch("bridge", true);
  await onSwitch("dot", true);
  const made = await owner("/api/agent-bridge/owner/oauth-client", { redirect_uri: REDIRECT });
  clientId = ((await made.json()) as { data: { client_id: string } }).data.client_id;
});
afterEach(() => {
  vi.restoreAllMocks();
  setFirstReadRungs(null);
});

describe("discovery", { timeout: 60_000 }, () => {
  it("serves JSON that names one resource, S256 only, iss, and no registration", async () => {
    for (const path of [PRM, "/.well-known/oauth-protected-resource"]) {
      const res = await go(path);
      expect(res.status, path).toBe(200);
      expect(res.body).toMatchObject({ resource: RESOURCE, authorization_servers: [ORIGIN], scopes_supported: ["bridge.read", "bridge.write"] });
    }
    const server = await go(AS);
    expect(server.headers.get("content-type")).toContain("application/json");
    expect(server.body).toMatchObject({
      issuer: ORIGIN, authorization_endpoint: `${ORIGIN}${AUTHORIZE}`, token_endpoint: `${ORIGIN}/api/boss/agent-bridge/oauth/token`,
      code_challenge_methods_supported: ["S256"], authorization_response_iss_parameter_supported: true,
    });
    expect(server.body.scopes_supported).toEqual(["bridge.read", "bridge.write", "offline_access"]);
    expect(server.body.registration_endpoint).toBeUndefined();
  });

  it("answers JSON 404 for any other well-known path, host or method", async () => {
    for (const res of [await go("/.well-known/openid-configuration"), await go(PRM, {}, outer(), "https://other.invalid"), await go(AS, { method: "POST" })]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "not_found" });
    }
  });

  it("tells an unsigned caller at the door where to start", async () => {
    const res = await tool("nothing");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe(`Bearer realm="agent-bridge", resource_metadata="${ORIGIN}${PRM}", scope="bridge.read bridge.write"`);
  });

  it("names no sign-in page while that page is not served", async () => {
    await env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0 WHERE id = 'dot'").run();
    const res = await tool("nothing");
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe('Bearer realm="agent-bridge"');
    expect((await go(PRM)).status).toBe(404);
  });
});

describe("switched off or unreadable", { timeout: 60_000 }, () => {
  async function everyRouteRefuses(on: Env, cookie: string, search: string, shown: Answer) {
    const page = await ask(search, cookie, on);
    expect(page.status).toBeGreaterThanOrEqual(400);
    expect(handleOf(page)).toBe("");
    const posted = await go(`${AUTHORIZE}${search}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN, cookie: `${cookie}; ${bound(shown)}` }, body: `handle=${handleOf(shown)}&identity=dot&decision=allow&passcode=${PASSCODE}` }, on);
    expect(posted.status).toBeGreaterThanOrEqual(400);
    expect(posted.headers.get("location")).toBeNull();
    const issued = await exchange("any", {}, on);
    expect(issued.status).toBeGreaterThanOrEqual(400);
    expect(issued.text).not.toContain("access_token");
    for (const path of [PRM, AS]) expect((await go(path, {}, on)).status, path).toBe(404);
  }

  for (const name of ["bridge", "dot"]) {
    it(`refuses every route and the live token with ${name} off`, async () => {
      const held = await signedIn();
      const cookie = await session();
      const search = await query();
      const shown = await ask(search, cookie);
      await onSwitch(name, false);
      await everyRouteRefuses(outer(), cookie, search, shown);
      expect((await refresh(held.refresh_token)).status).toBe(503);
      expect((await tool(held.access_token)).status).toBe(503);
      // What the consent page promises: off blocks the sign-in, on again lets the same one work.
      await onSwitch(name, true);
      expect((await tool(held.access_token)).status).toBe(200);
    });
  }

  it("refuses every route when the switches cannot be read", async () => {
    const cookie = await session();
    const search = await query();
    const shown = await ask(search, cookie);
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      if (/agent_bridge_settings/.test(sql)) throw new Error("boom");
      return prepare(sql);
    });
    await everyRouteRefuses(outer(), cookie, search, shown);
  });

  it("refuses every route with no sign-in store", async () => {
    const cookie = await session();
    const search = await query();
    await everyRouteRefuses(outer({ OAUTH_KV: undefined }), cookie, search, await ask(search, cookie));
  });

  it("issues nothing, and says nothing of why, when the database fails during an exchange", async () => {
    const code = await link();
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((sql: string) => {
      if (/agent_bridge_tokens/.test(sql)) throw new Error("boom-detail");
      return prepare(sql);
    });
    const res = await exchange(code);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.text).not.toContain("boom-detail");
    expect(res.text).not.toContain("access_token");
  });
});

describe("what the consent page refuses", { timeout: 60_000 }, () => {
  async function noConsent(over: Record<string, string | undefined>) {
    const res = await ask(await query(over), await session());
    expect(handleOf(res), JSON.stringify(over)).toBe("");
    const to = res.headers.get("location");
    if (to) {
      expect(to.startsWith(`${REDIRECT}?`), to).toBe(true);
      expect(new URL(to).searchParams.get("error")).toBeTruthy();
      expect(new URL(to).searchParams.get("code")).toBeNull();
    } else expect(res.status).toBe(400);
    return res;
  }

  it("a near-match redirect is refused and nobody is sent there", async () => {
    for (const redirect_uri of [`${REDIRECT}/`, `${REDIRECT}?x=1`, "https://chatgpt.com.invalid/connector_platform_oauth_redirect", "https://chatgpt.com/other", undefined]) {
      const res = await noConsent({ redirect_uri });
      if (redirect_uri !== undefined) expect(res.headers.get("location")).toBeNull();
    }
  });

  it("no PKCE, plain PKCE, another audience and another client are refused", async () => {
    await noConsent({ code_challenge: undefined, code_challenge_method: undefined });
    await noConsent({ code_challenge_method: "plain", code_challenge: VERIFIER });
    await noConsent({ code_challenge_method: undefined });
    await noConsent({ resource: "https://other.invalid/mcp" });
    await noConsent({ client_id: "someone-else" });
  });

  it("only ChatGPT's own https address can be entered as the client", async () => {
    for (const redirect_uri of ["http://chatgpt.com/cb", "https://evil.invalid/cb", "https://chatgpt.com.invalid/cb", "https://chatgpt.com/cb#x", "https://a@chatgpt.com/cb", ""]) {
      const res = await owner("/api/agent-bridge/owner/oauth-client", { redirect_uri });
      expect(res.status, redirect_uri).toBe(400);
    }
    expect((await go("/api/boss/agent-bridge/owner/oauth-client")).status).toBe(401);
    expect(handleOf(await ask(await query(), await session()))).not.toBe("");
  });

  it("nothing registers itself", async () => {
    for (const path of ["/api/boss/agent-bridge/oauth/register", "/register", "/oauth/register"]) {
      const res = await go(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [REDIRECT] }) });
      expect(res.text, path).not.toContain("client_id");
    }
    expect((await env.OAUTH_KV!.list({ prefix: "client:" })).keys.map((k) => k.name)).toEqual([`client:${clientId}`]);
  });
});

describe("consent is hers", { timeout: 60_000 }, () => {
  it("shows what Dot may and may not do, names the client and host, and cannot be framed or cached", async () => {
    const res = await ask(await query(), await session());
    expect(res.status).toBe(200);
    for (const words of ["Dot will be able to", "This does not let Dot", "ChatGPT", "chatgpt.com", "Your Boss OS passcode"]) expect(res.text).toContain(words);
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("needs her session: none, or a static agent token, gets no form and no code", async () => {
    const search = await query();
    const shown = await ask(search, await session());
    for (const agent of ["muse", "dot"]) {
      const { token } = await mintToken(env.DB, agent, Date.now());
      const res = await go(`${AUTHORIZE}${search}`, { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(401);
      expect(handleOf(res)).toBe("");
      expect((await tokenPost({ grant_type: "refresh_token", client_id: clientId, refresh_token: token })).status).toBeGreaterThanOrEqual(400);
    }
    const posted = await press(search, shown, "other=1");
    expect(posted.status).toBe(401);
    expect(posted.headers.get("location")).toBeNull();
  });

  it("refuses a forged post", async () => {
    const before = (await signInRows()).length;
    const cookie = await session();
    const search = await query();
    const shown = await ask(search, cookie);
    const forged = [
      await press(search, shown, cookie, {}, { origin: "https://evil.invalid" }),
      await press(search, shown, cookie, {}, { cookie }),
      await press(search, shown, cookie, { handle: "made-up" }),
      await press(search, shown, cookie, { identity: "muse" }),
    ];
    for (const res of forged) {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.headers.get("location")).toBeNull();
    }
    expect(await signInRows()).toHaveLength(before);
  });

  it("asks her passcode again: a wrong one connects nothing and the page can be used again", async () => {
    const before = (await signInRows()).length;
    const cookie = await session();
    const search = await query();
    const wrong = await press(search, await ask(search, cookie), cookie, { passcode: "not-it" });
    expect(wrong.status).toBeGreaterThanOrEqual(400);
    expect(wrong.headers.get("location")).toBeNull();
    expect(wrong.text).toContain("Nothing was connected");
    expect(await signInRows()).toHaveLength(before);
    const sessions = (await env.SESSIONS.list({ prefix: "session:" })).keys.length;
    const done = await press(search, wrong, cookie);
    expect(done.status).toBe(302);
    expect(back(done).searchParams.get("iss")).toBe(ORIGIN);
    expect(back(done).searchParams.get("state")).toBe("st-1");
    expect((await env.SESSIONS.list({ prefix: "session:" })).keys.length).toBe(sessions);
    // The one-time value is used up.
    expect((await press(search, wrong, cookie)).headers.get("location")).toBeNull();
  });

  it("Allow without her passkey tap connects nothing, says why, and the page can be used again", async () => {
    const before = (await signInRows()).length;
    const cookie = await session();
    const search = await query();
    const without = await press(search, await ask(search, cookie), cookie, { tap: "" });
    expect(without.status).toBe(403);
    expect(without.headers.get("location")).toBeNull();
    expect(without.text).toContain("This needs your passkey");
    expect(without.text).toContain("Nothing was connected");
    expect(await signInRows()).toHaveLength(before);
    expect((await press(search, without, cookie)).status).toBe(302);
  });

  it("a tap made for one sign-in page does not allow another, and is not taken twice", async () => {
    const before = (await signInRows()).length;
    const cookie = await session();
    const search = await query();
    const one = await ask(search, cookie);
    const forOne = await herTap("POST", tapPathOf(one), { handle: handleOf(one), identity: "dot", decision: "allow" });
    const two = await ask(search, cookie);
    const crossed = await press(search, two, cookie, { tap: forOne });
    expect(crossed.status).toBe(403);
    expect(crossed.headers.get("location")).toBeNull();
    expect(await signInRows()).toHaveLength(before);
    // The same tap on its own page: a wrong passcode leaves it unspent, the right one uses it once.
    const tap = await herTap("POST", tapPathOf(one), { handle: handleOf(one), identity: "dot", decision: "allow" });
    expect((await press(search, one, cookie, { tap, passcode: "not-it" })).headers.get("location")).toBeNull();
    expect((await press(search, one, cookie, { tap })).status).toBe(302);
    expect((await press(search, one, cookie, { tap })).headers.get("location")).toBeNull();
  });

  it("with no passkey yet, Allow connects nothing", async () => {
    const before = (await signInRows()).length;
    await env.DB.prepare("DELETE FROM agent_bridge_passkeys").run();
    const cookie = await session();
    const search = await query();
    const res = await press(search, await ask(search, cookie), cookie);
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
    expect(res.text).toContain("passkey");
    expect(res.text).toContain("Nothing was connected");
    expect(await signInRows()).toHaveLength(before);
  });

  it("the sign-in page alone may run a script, and only this site's", async () => {
    const cookie = await session();
    const shown = await ask(await query(), cookie);
    expect(shown.headers.get("content-security-policy")).toContain("script-src 'self'; connect-src 'self'");
    expect(shown.headers.get("content-security-policy")).not.toContain("script-src 'unsafe");
    expect(shown.text).toContain('<script type="module" src="/bridge-tap.js"></script>');
    expect(tapPathOf(shown)).toBe("/api/agent-bridge/oauth/authorize");
    expect(shown.text).toContain('name="tap"');
    const other = await go("/api/boss/agent-bridge/oauth/dot", { headers: { cookie } });
    expect(other.status).toBe(200);
    expect(other.headers.get("content-security-policy")).not.toContain("script-src");
  });

  it("Deny goes back without a code", async () => {
    const before = (await signInRows()).length;
    const cookie = await session();
    const search = await query();
    const denied = await press(search, await ask(search, cookie), cookie, { decision: "deny", passcode: "" });
    expect(back(denied).searchParams.get("error")).toBe("access_denied");
    expect(back(denied).searchParams.get("code")).toBeNull();
    expect(await signInRows()).toHaveLength(before);
  });
});

describe("tokens", { timeout: 60_000 }, () => {
  it("signs Dot in as Dot, with Dot's tools only", async () => {
    const held = await signedIn();
    expect(held.expires_in).toBe(3600);
    expect((await tool(held.access_token)).status).toBe(200);
    const listed = await go("/api/boss/agent-bridge/mcp", { method: "POST", headers: bearer(held.access_token), body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
    const tools = listed.body.result.tools as { name: string; securitySchemes: unknown; _meta: unknown }[];
    expect(tools.map((t) => t.name)).toEqual(toolsOf("dot"));
    expect(tools.find((t) => t.name === "claim_task")).toMatchObject({ securitySchemes: [{ type: "oauth2", scopes: ["bridge.write"] }], _meta: { securitySchemes: [{ type: "oauth2", scopes: ["bridge.write"] }] } });
    expect(tools.find((t) => t.name === "list_inbox")).toMatchObject({ securitySchemes: [{ type: "oauth2", scopes: ["bridge.read"] }] });
    // Her own routes do not know it.
    for (const path of ["/api/boss/agent-bridge/owner/board", "/api/boss/agent-bridge/owner/oauth-client"]) {
      expect((await go(path, { headers: bearer(held.access_token) })).status, path).toBe(401);
    }
  });

  it("a read-only consent cannot write", async () => {
    const held = await signedIn({ scope: "bridge.read" });
    expect((await tool(held.access_token)).status).toBe(200);
    const res = await tool(held.access_token, "send_message", { to: "simone", text: "hello" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("insufficient_scope");
    expect(res.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
  });

  it("a code works once: a replay is refused and the first tokens die", async () => {
    const code = await link();
    const first = await exchange(code);
    expect(first.status).toBe(200);
    const again = await exchange(code);
    expect(again.status).toBe(400);
    expect(again.text).not.toContain("access_token");
    expect((await tool(first.body.access_token)).status).toBe(401);
  });

  it("a wrong verifier, redirect, audience, client or a repeated field gets nothing", async () => {
    const attempts: [string, Record<string, string>][] = [
      ["verifier", { code_verifier: "w".repeat(50) }],
      ["redirect", { redirect_uri: "https://chatgpt.com/other" }],
      ["audience", { resource: "https://other.invalid/mcp" }],
      ["client", { client_id: "someone-else" }],
    ];
    for (const [name, over] of attempts) {
      const res = await exchange(await link(), over);
      expect(res.status, name).toBeGreaterThanOrEqual(400);
      expect(res.text, name).not.toContain("access_token");
    }
    const held = await signedIn();
    const twice = await tokenPost(`grant_type=refresh_token&client_id=${clientId}&refresh_token=${encodeURIComponent(held.refresh_token)}&refresh_token=x`);
    expect(twice.status).toBe(400);
    expect(twice.body.error).toBe("invalid_request");
    expect((await tokenPost({ grant_type: "client_credentials", client_id: clientId })).body.error).toBe("unsupported_grant_type");
  });

  it("an access token made for another audience is refused at the door", async () => {
    const held = await signedIn();
    const keys = (await env.OAUTH_KV!.list({ prefix: "token:" })).keys;
    let moved = 0;
    for (const { name } of keys) {
      const record = (await env.OAUTH_KV!.get(name, "json")) as Record<string, unknown>;
      if (!JSON.stringify(record).includes(RESOURCE)) continue;
      await env.OAUTH_KV!.put(name, JSON.stringify(record).replaceAll(RESOURCE, "https://other.invalid/mcp"));
      moved += 1;
    }
    expect(moved).toBeGreaterThan(0);
    expect((await tool(held.access_token)).status).toBe(401);
  });

  it("refresh rotates, and an old refresh token ends the whole sign-in", async () => {
    const first = await signedIn();
    const second = await refresh(first.refresh_token);
    expect(second.status, second.text).toBe(200);
    expect(second.body.refresh_token).not.toBe(first.refresh_token);
    expect((await tool(second.body.access_token)).status).toBe(200);
    later(60_000);
    const reused = await refresh(first.refresh_token);
    expect(reused.status).toBe(400);
    expect(reused.body.error).toBe("invalid_grant");
    expect(await liveSignIns()).toHaveLength(0);
    expect((await tool(second.body.access_token)).status).toBe(401);
    expect((await refresh(second.body.refresh_token)).status).toBe(400);
  });

  it("an hour ends the access token, refresh keeps her linked, and 90 days ends it", async () => {
    const first = await signedIn();
    later(HOUR + 60_000);
    expect((await tool(first.access_token)).status).toBe(401);
    const second = await refresh(first.refresh_token);
    expect(second.status, second.text).toBe(200);
    expect((await tool(second.body.access_token)).status).toBe(200);
    later(91 * 24 * HOUR);
    const last = await refresh(second.body.refresh_token);
    expect(last.status).toBe(400);
    expect(last.text).not.toContain("access_token");
  });

  it("a client that is no longer the one entered is refused, even while the store still holds its tokens", async () => {
    const held = await signedIn();
    await env.DB.prepare("UPDATE agent_bridge_settings SET value = 'another-client' WHERE key = 'oauth_client'").run();
    expect((await tool(held.access_token)).status).toBe(401);
  });

  it("a new consent ends the one before it", async () => {
    const first = await signedIn();
    const second = await signedIn();
    expect((await tool(first.access_token)).status).toBe(401);
    expect((await refresh(first.refresh_token)).status).toBeGreaterThanOrEqual(400);
    expect((await tool(second.access_token)).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
  });
});

describe("revoke and stop, in the middle of a lease", { timeout: 60_000 }, () => {
  async function holding() {
    const held = await signedIn();
    const made = await callTool(boss, "sequoia", "delegate_task", {
      to: "dot", business: "personal", title: "An invented summary", brief: "Make an invented summary", criteria: "One page",
      due: new Date(Date.now() + 30 * 24 * HOUR).toISOString(), authority: "research_public", sensitivity: "public", evidence_required: "text",
    }, Date.now());
    const id = String((made as { id: string }).id);
    expect((await tool(held.access_token, "claim_task", { id })).status).toBe(200);
    expect((await tool(held.access_token, "get_task", { id })).status).toBe(200);
    return { held, id };
  }

  async function dead(held: { access_token: string; refresh_token: string }, id: string, status: number) {
    for (const [name, args] of [["get_task", { id }], ["reply_task", { id, text: "late" }], ["complete_task", { id }]] as const) {
      expect((await tool(held.access_token, name, args)).status, name).toBe(status);
    }
    expect((await refresh(held.refresh_token)).status).toBeGreaterThanOrEqual(400);
  }

  it("her revoke", async () => {
    const { held, id } = await holding();
    const [live] = await liveSignIns();
    expect((await api(`/api/agent-bridge/owner/tokens/${live!.id}`, { method: "DELETE" })).status).toBe(200);
    await dead(held, id, 401);
  });

  it("disconnecting the client", async () => {
    const { held, id } = await holding();
    expect((await api("/api/agent-bridge/owner/oauth-client", { method: "DELETE" })).status).toBe(200);
    await dead(held, id, 401);
    expect((await env.OAUTH_KV!.list({ prefix: "client:" })).keys).toHaveLength(0);
  });

  it("switching Dot off", async () => {
    const { held, id } = await holding();
    await onSwitch("dot", false);
    await dead(held, id, 503);
  });
});

describe("nothing secret is written down", { timeout: 60_000 }, () => {
  it("no code, token, verifier or passcode reaches a log, an audit row or an error", async () => {
    const said: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { said.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === "string" ? a : JSON.stringify(a))).join(" ")); });
    }
    const code = await link();
    const first = (await exchange(code)).body;
    const second = (await refresh(first.refresh_token)).body;
    later(60_000);
    const failures = [await refresh(first.refresh_token), await exchange(code), await tool(first.access_token), await exchange(await link(), { code_verifier: "w".repeat(50) })];
    const audit = JSON.stringify((await env.DB.prepare("SELECT * FROM agent_bridge_audit").all()).results);
    const rows = JSON.stringify((await env.DB.prepare("SELECT * FROM agent_bridge_tokens").all()).results);
    expect(audit).toContain("oauth_reuse");
    expect(audit).toContain("oauth_consent");
    const secrets = [code, first.access_token, first.refresh_token, second.access_token, second.refresh_token, VERIFIER, PASSCODE];
    expect(secrets.filter(Boolean)).toHaveLength(secrets.length);
    for (const where of [said.join("\n"), audit, rows, ...failures.map((f) => f.text)]) {
      for (const secret of secrets) expect(where).not.toContain(secret);
    }
  });
});

// ---- one good sign-in survives our own failures, and every end of one is told ----

const endedAlerts = async () => (await env.DB.prepare("SELECT id, line, state, closed_why FROM agent_bridge_alerts WHERE flag = 'signin_ended' ORDER BY raised_at").all<{ id: string; line: string; state: string; closed_why: string | null }>()).results;
const openEnded = async () => (await endedAlerts()).filter((a) => a.state === "open");

/** The store refuses the nth write of a key that starts so, once. */
function failPut(nth = 1, prefix = "") {
  const kv = env.OAUTH_KV!;
  const put = kv.put.bind(kv);
  let seen = 0;
  return vi.spyOn(kv, "put").mockImplementation(async (...args: Parameters<typeof put>) => {
    if (String(args[0]).startsWith(prefix) && ++seen === nth) throw new Error("kv-detail");
    return put(...args);
  });
}

describe("a sign-in ends only when it should", { timeout: 60_000 }, () => {
  it.each([1, 2])("a store that fails on write %i of a refresh does not use the token up", async (nth) => {
    const first = await signedIn();
    const spy = failPut(nth);
    const failed = await refresh(first.refresh_token);
    expect(failed.status).toBe(503);
    expect(failed.text).not.toContain("kv-detail");
    spy.mockRestore();
    later(60_000);
    const again = await refresh(first.refresh_token);
    expect(again.status, again.text).toBe(200);
    expect((await tool(again.body.access_token)).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
    expect(await openEnded()).toHaveLength(0);
  });

  it("two refreshes at once keep the sign-in, and only one is given new keys", async () => {
    const first = await signedIn();
    const both = await Promise.all([refresh(first.refresh_token), refresh(first.refresh_token)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 503]);
    const won = both.find((r) => r.status === 200)!;
    expect((await refresh(first.refresh_token)).status).toBe(503);
    const [signIn] = await liveSignIns();
    const rows = (await env.DB.prepare("SELECT * FROM agent_bridge_audit WHERE tool = 'oauth_refresh_refused'").all<{ outcome: string }>()).results;
    expect(rows.map((r) => r.outcome)).toEqual([signIn!.id, signIn!.id]);
    expect(JSON.stringify(rows)).not.toContain(first.refresh_token);
    expect((await tool(won.body.access_token)).status).toBe(200);
    expect((await refresh(won.body.refresh_token)).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
    expect(await openEnded()).toHaveLength(0);
  });

  it.each([["the token just replaced", 1], ["an older one still", 2]])("a replay of %s ends the sign-in and tells her once", async (_name, turns) => {
    const first = await signedIn();
    let held = first as { access_token: string; refresh_token: string };
    for (let turn = 0; turn < turns; turn += 1) held = (await refresh(held.refresh_token)).body;
    later(60_000);
    const replay = await refresh(first.refresh_token);
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe("invalid_grant");
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect(await liveSignIns()).toHaveLength(0);
    expect((await tool(held.access_token)).status).toBe(401);
    const told = await openEnded();
    expect(told).toHaveLength(1);
    expect(told[0]!.line).toContain("Connect");
    const cards = await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_cards WHERE subject_id = ?").bind(told[0]!.id).first<{ n: number }>();
    expect(cards?.n).toBe(1);
  });

  it("an old token from an earlier sign-in cannot end the new one", async () => {
    const first = await signedIn();
    await refresh(first.refresh_token);
    const second = await signedIn();
    later(60_000);
    expect((await refresh(first.refresh_token)).status).toBe(400);
    expect((await tool(second.access_token)).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
    expect(await openEnded()).toHaveLength(0);
  });

  it("the 90 days ending is told, and a new sign-in answers it", async () => {
    await signedIn();
    later(91 * 24 * HOUR);
    await agentBridgeTick(boss, Date.now());
    expect(await liveSignIns()).toHaveLength(0);
    expect((await openEnded())[0]?.line).toContain("90 days");
    await signedIn();
    expect(await openEnded()).toHaveLength(0);
    expect((await endedAlerts())[0]?.closed_why).toBe("signed_in");
  });

  it("ChatGPT revoking its own refresh token ends the row and tells her; a stale one does not end a new sign-in", async () => {
    const first = await signedIn();
    const second = await signedIn();
    expect((await tokenPost({ client_id: clientId, token: first.refresh_token })).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
    expect(await openEnded()).toHaveLength(0);
    expect((await tokenPost({ client_id: clientId, token: second.refresh_token })).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(0);
    expect(await openEnded()).toHaveLength(1);
  });

  it("an approval that fails keeps the working sign-in and says so in a plain sentence", async () => {
    const held = await signedIn();
    const cookie = await session();
    const search = await query();
    const shown = await ask(search, cookie);
    const said: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => { said.push(args.map(String).join(" ")); });
    const spy = failPut(1, "grant:");
    const failed = await press(search, shown, cookie);
    spy.mockRestore();
    expect(failed.status).toBe(503);
    expect(failed.headers.get("content-type")).toContain("text/html");
    expect(failed.text).toContain("Nothing was connected. Try again.");
    expect(failed.text).toContain("Go back to ChatGPT and press Connect again.");
    expect(`${failed.text} ${said.join(" ")}`).not.toContain("kv-detail");
    expect(await liveSignIns()).toHaveLength(1);
    expect((await tool(held.access_token)).status).toBe(200);
    expect((await refresh(held.refresh_token)).status).toBe(200);
  });
});

describe("what she can read and press", { timeout: 60_000 }, () => {
  const DOT = "/api/boss/agent-bridge/oauth/dot";
  const look = (cookie: string, on?: Env) => go(DOT, { headers: { cookie } }, on);
  const end = (cookie: string, headers: Record<string, string> = {}) => go(DOT, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: ORIGIN, cookie, ...headers }, body: "",
  });

  it("the lockout says how long to wait", async () => {
    const cookie = await session();
    const search = await query();
    let res = await ask(search, cookie);
    for (let tries = 0; tries < 30 && res.status !== 429; tries += 1) res = await press(search, res, cookie, { passcode: "not-it" });
    expect(res.status).toBe(429);
    expect(res.text).toContain("Try again in");
  });

  it("metadata offers only the login the token route takes", async () => {
    expect((await go(AS)).body.token_endpoint_auth_methods_supported).toEqual(["none"]);
  });

  it("the approval page says who receives it and where to end it", async () => {
    const shown = await ask(await query(), await session());
    expect(shown.text).toContain("What Dot reads here is sent to OpenAI.");
    expect(shown.text).toContain("boss.sequoiataylor.com/api/boss/agent-bridge/oauth/dot");
    expect(shown.text).toContain('href="dot"');
  });

  it("a session a job key opened can neither allow Dot nor end it, and neither can one with no mark", async () => {
    await signedIn();
    const [before] = await liveSignIns();
    const grants = async () => (await env.OAUTH_KV!.list({ prefix: "grant:" })).keys;
    const KEY = "invented-job-key-".padEnd(48, "k");
    const on = outer({ BOSS_JOB_KEY: KEY });
    // The real sign-in a job makes, then the cookie it set.
    const unlocked = await go("/api/boss/auth/unlock", { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify({ jobKey: KEY }) }, on);
    expect(unlocked.status, unlocked.text).toBe(200);
    const job = /boss_session=[^;]+/.exec(unlocked.headers.get("set-cookie") ?? "")![0];
    const unmarked = await session();
    const key = `session:${unmarked.split("=")[1]}`;
    const stored = (await env.SESSIONS.get<{ by?: string }>(key, "json"))!;
    delete stored.by;
    await env.SESSIONS.put(key, JSON.stringify(stored));

    let form = { search: "", shown: undefined as unknown as Answer };
    for (const cookie of [job, unmarked]) {
      const search = await query();
      form = { search, shown: await ask(search, cookie, on) };
      for (const res of [await end(cookie), await press(search, form.shown, cookie), await press(search, form.shown, cookie, { decision: "deny" })]) {
        expect(res.status, res.text).toBe(403);
        expect(res.text).toContain("Sign in with your passcode to do this");
        expect(res.text).toContain('<a href="/">Open Boss OS</a>');
      }
      expect(await liveSignIns()).toEqual([before]);
      expect(await grants()).toHaveLength(1);
    }
    // Hers, on the same form, gets through: the refusals above were about how the session was opened.
    expect((await press(form.search, form.shown, await session())).status).toBe(302);
  });

  it("Disconnect Dot ends every key Dot has, with the switches on or off", async () => {
    const held = await signedIn();
    const fixed = await mintToken(env.DB, "dot", Date.now());
    const cookie = await session();
    await onSwitch("dot", false);
    const shown = await look(cookie);
    expect(shown.status).toBe(200);
    expect(shown.text).toContain("Dot is allowed in.");
    expect(shown.text).toContain("Connecting again takes your passcode and your passkey.");
    expect(shown.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const grants = async () => (await env.OAUTH_KV!.list({ prefix: "grant:" })).keys;
    expect(await grants()).toHaveLength(1);
    const done = await end(cookie);
    expect(await grants()).toHaveLength(0);
    expect(done.status, done.text).toBe(200);
    expect(done.text).toContain("Dot is disconnected.");
    expect(done.text).toContain("Dot is not connected.");
    await onSwitch("dot", true);
    expect((await tool(held.access_token)).status).toBe(401);
    expect((await tool(fixed.token)).status).toBe(401);
    expect((await refresh(held.refresh_token)).status).toBeGreaterThanOrEqual(400);
    const audit = await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_audit WHERE tool = 'oauth_disconnect'").first<{ n: number }>();
    expect(audit?.n).toBe(1);
    expect(await openEnded()).toHaveLength(0);
  });

  it("after Allow, before ChatGPT collects its code, the page does not say connected", async () => {
    const cookie = await session();
    const search = await query();
    expect((await press(search, await ask(search, cookie), cookie)).status).toBe(302);
    const shown = await look(cookie);
    expect(shown.text).toContain("Dot is allowed in.");
    expect(shown.text).not.toContain("Dot is connected");
  });

  it("the disconnect page needs her session and her own press, and says when it could not", async () => {
    const held = await signedIn();
    const cookie = await session();
    expect((await look("")).status).toBe(401);
    expect((await end("")).status).toBe(401);
    expect((await end(cookie, { origin: "https://other.invalid" })).status).toBe(403);
    expect((await tool(held.access_token)).status).toBe(200);
    expect(await liveSignIns()).toHaveLength(1);
    vi.spyOn(env.DB, "batch").mockRejectedValueOnce(new Error("d1-detail"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const failed = await end(cookie);
    expect(failed.status).toBe(503);
    expect(failed.text).toContain("Dot may still be connected.");
    expect(failed.text).toContain('<a href="dot">Open Disconnect Dot</a>');
    expect(failed.text).not.toContain("d1-detail");
  });
});
