/**
 * THE OWNER-ONLY TAP. HOW IT BREAKS, each proven on the real Worker and the real D1 with real signatures:
 *   - the passcode or the job key alone approves, mints, loosens a switch or registers a passkey;
 *   - a tap is used twice, late, for another action, another value, or from another site;
 *   - a phone that did not check it was her, a forged or retired key, is taken;
 *   - turning something off needs a tap (a lost phone would then lock the bridge open);
 *   - a restore brings back a key, a switch or a retired passkey;
 *   - a new passkey arrives without her being told.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { mountedRoutes } from "../../src/worker/boss/index";
import { mintToken, setSwitch } from "../../src/worker/boss/agentBridge/core";
import { callTool } from "../../src/worker/boss/agentBridge/tools";
import { sendPasskeyNotices } from "../../src/worker/boss/agentBridge/passkeyNotice";
import { agentBridgeTick } from "../../src/worker/boss/agentBridge/tick";
import { decideApproval } from "../../src/worker/boss/approvals/decide";
import { setFirstReadRungs } from "../../src/worker/boss/intake/firstRead";
import { takeSnapshot } from "../../src/worker/boss/routes/vault";
import type { Env as BossEnv } from "../../src/worker/boss/env";
import { insertApproval } from "./helpers";
import { asHeader, assertion, attest, newPhone, type Phone, type Spoil } from "./passkeyHelpers";

const NOW = Date.UTC(2026, 11, 30, 15, 0, 5);
const DOOR = "/api/agent-bridge";
const OWNER = `${DOOR}/owner`;
const CODE = "invented-setup-code-".padEnd(40, "c");
const KEY = "invented-job-key-".padEnd(48, "k");
let clock = NOW;

const boss = (over: Record<string, unknown> = {}) => ({ ...env, BOSS_JOB_KEY: KEY, BRIDGE_PASSKEY_SETUP_CODE: CODE, ...over }) as unknown as BossEnv;

beforeEach(async () => {
  await env.DB.prepare("INSERT OR REPLACE INTO lps (id, name, created_at, updated_at) VALUES ('invented', 'Vexley Ondrummond', 0, 0)").run();
  // The crossing check holds every task until a brain names something private (invented).
  await env.DB.prepare("INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at) VALUES ('invented', 'invented', ?, ?)").bind("Public words.\n<!-- confidential -->Zorblat Quimby<!-- /confidential -->", NOW).run();
  await env.DB.batch(["agent_bridge_passkeys", "agent_bridge_taps", "agent_bridge_settings", "agent_bridge_tokens", "agent_bridge_tasks", "agent_bridge_cards"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.prepare("UPDATE agent_bridge_agents SET enabled = 0").run();
  clock = NOW;
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  reading("research_public");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setFirstReadRungs(null);
});

/** The one stand-in for every bridge reading; `authority` is what the triage read says. */
function reading(authority: string) {
  const says: Record<string, unknown> = { bridge_crossing: { private: false }, bridge_triage: { authority, substance: true }, bridge_substance: { substance: true }, bridge_same_task: { same: 0 }, bridge_hold: { same: false } };
  setFirstReadRungs([{ id: "stub", call: async (_p, _s, json) => JSON.stringify(says[json!.name]) }]);
}

type Who = { cookie: string };
async function send(who: Who | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}, on: BossEnv = boss()) {
  const ctx = createExecutionContext();
  const form = body instanceof URLSearchParams;
  const res = await worker.fetch(new Request(`https://boss.test${path}`, {
    method,
    headers: { ...(form ? {} : { "content-type": "application/json" }), ...(who ?? {}), ...headers },
    body: body === undefined ? undefined : form ? body : JSON.stringify(body),
  }), on, ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* a plain page */ }
  return { status: res.status, error: (json?.error?.message ?? json?.error ?? "") as string, data: json?.data, headers: res.headers };
}

async function signIn(body: Record<string, string>): Promise<Who> {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request("https://boss.test/api/auth/unlock", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), boss(), ctx);
  await waitOnExecutionContext(ctx);
  expect(res.status).toBe(200);
  return { cookie: /boss_session=[^;]+/.exec(res.headers.get("set-cookie") ?? "")![0] };
}
const her = () => signIn({ passcode: boss().BOSS_PASSCODE! });
const job = () => signIn({ jobKey: KEY });

const options = (who: Who, body: unknown, tap?: string, on?: BossEnv) =>
  send(who, "POST", `${OWNER}/passkeys/options`, body, tap ? { "x-bridge-tap": tap } : {}, on);
const save = (who: Who, response: unknown, on?: BossEnv) => send(who, "POST", `${OWNER}/passkeys`, { response }, {}, on);

/** Her first passkey, the way the page does it. */
async function register(who: Who, phone?: Phone, code = CODE) {
  const p = phone ?? (await newPhone());
  const on = boss({ BRIDGE_PASSKEY_SETUP_CODE: code });
  const opts = await options(who, { code }, undefined, on);
  expect(opts.error).toBe("");
  const done = await save(who, await attest(p, opts.data.challenge), on);
  expect(done.error).toBe("");
  return { phone: p, ...done.data } as { phone: Phone; mode: string; emailed: boolean };
}

/** A tap for exactly this request. */
async function tap(who: Who, phone: Phone, method: string, path: string, body: unknown = null, spoil: Spoil = {}) {
  const asked = await send(who, "POST", `${OWNER}/taps`, { method, path, body });
  expect(asked.error).toBe("");
  return asHeader(await assertion(phone, asked.data.challenge, spoil));
}
const tapped = (who: Who, header: string, method: string, path: string, body?: unknown) => send(who, method, path, body, { "x-bridge-tap": header });

const state = async () => JSON.stringify((await env.DB.batch([
  "SELECT key, value FROM agent_bridge_settings ORDER BY key",
  "SELECT id, enabled FROM agent_bridge_agents ORDER BY id",
  "SELECT id, revoked_at FROM agent_bridge_tokens ORDER BY id",
  "SELECT id, approval, status FROM agent_bridge_tasks ORDER BY id",
].map((q) => env.DB.prepare(q)))).map((r) => r.results));
const passkeys = async () => (await env.DB.prepare("SELECT id, retired_at, notified_at FROM agent_bridge_passkeys ORDER BY created_at, id").all<{ id: string; retired_at: number | null; notified_at: number | null }>()).results;
const bridgeIsOn = async () => (await env.DB.prepare("SELECT value FROM agent_bridge_settings WHERE key = 'bridge'").first<{ value: string }>())?.value;

const SWITCH_ON = { target: "duet", on: true };
const taskArgs = (set: Record<string, string> = {}) => ({
  to: "duet", business: "porch-and-party", title: "An invented summary", brief: "Write an invented summary.", criteria: "One page.",
  due: new Date(NOW + 30 * 86_400_000).toISOString(), authority: "research_public", sensitivity: "public", evidence_required: "text", ...set,
});
const NEEDS = "This needs your passkey";
const REFUSED = "That tap did not match this action or has expired";

describe("until she registers a passkey", { timeout: 30_000 }, () => {
  it("every write that loosens is refused in a plain sentence and the bridge stays off", async () => {
    const me = await her();
    const before = await state();
    for (const [method, path, body] of [
      ["POST", `${OWNER}/switch`, { target: "bridge", on: true }],
      ["POST", `${OWNER}/tokens`, { agent: "duet" }],
      ["POST", `${OWNER}/decide`, { id: "task_none", approve: true, hash: "h" }],
      ["POST", `${OWNER}/tools/send_message`, { to: "muse", text: "an invented line" }],
    ] as const) {
      const res = await send(me, method, path, body);
      expect([path, res.status, res.error]).toEqual([path, 403, "No passkey is set up yet, so this stays off"]);
    }
    expect(await state()).toBe(before);
    // Nothing can be tapped either.
    expect((await send(me, "POST", `${OWNER}/taps`, { method: "POST", path: `${OWNER}/switch`, body: SWITCH_ON })).status).toBe(403);
  });

  it("turning off, refusing and revoking need no tap and no passkey", async () => {
    const me = await her();
    await setSwitch(boss(), "bridge", true, NOW);
    const made = await mintToken(env.DB, "muse", NOW);
    for (const [method, path, body] of [
      ["POST", `${OWNER}/switch`, { target: "bridge", on: false }],
      ["DELETE", `${OWNER}/tokens/${made.id}`, undefined],
      ["DELETE", `${OWNER}/oauth-client`, undefined],
      ["POST", `${OWNER}/cards/none`, { choice: "no", hash: "h" }],
      ["POST", `${OWNER}/tools/withdraw_task`, { id: "task_none" }],
      ["POST", `${OWNER}/tools/hold_task`, { id: "task_none", reason: "invented" }],
      ["POST", `${OWNER}/tools/read_board`, {}],
    ] as const) {
      const res = await send(me, method, path, body);
      expect([path, res.error.includes("passkey")]).toEqual([path, false]);
    }
    expect(await bridgeIsOn()).not.toBe("on");
    expect((await env.DB.prepare("SELECT revoked_at FROM agent_bridge_tokens WHERE id = ?").bind(made.id).first<{ revoked_at: number | null }>())!.revoked_at).not.toBeNull();
  });
});

describe("registering a passkey", { timeout: 30_000 }, () => {
  it("the passcode alone starts nothing: no code, a short secret or a wrong one is refused", async () => {
    const me = await her();
    expect((await options(me, {})).error).toBe("The first passkey needs the setup code");
    expect((await options(me, { code: CODE }, undefined, boss({ BRIDGE_PASSKEY_SETUP_CODE: undefined }))).error).toBe("No setup code is set");
    const short = "short-code";
    expect((await options(me, { code: short }, undefined, boss({ BRIDGE_PASSKEY_SETUP_CODE: short }))).error).toBe("No setup code is set");
    expect((await options(me, { code: `${CODE}x` })).error).toBe("That setup code is not right");
    expect(await passkeys()).toEqual([]);
  });

  it("a job key cannot register, even holding the code", async () => {
    const theJob = await job();
    for (const res of [await options(theJob, { code: CODE }), await save(theJob, await attest(await newPhone(), "c"))]) {
      expect([res.status, res.error]).toEqual([403, "Sign in with your passcode to do this"]);
    }
    expect(await passkeys()).toEqual([]);
  });

  it("the first one saves, and starts everything afresh: keys revoked, switches off", async () => {
    const me = await her();
    await setSwitch(boss(), "bridge", true, NOW);
    await setSwitch(boss(), "duet", true, NOW);
    const made = await mintToken(env.DB, "duet", NOW);
    const { mode, phone } = await register(me);
    expect(mode).toBe("first");
    expect((await passkeys()).map((k) => k.id)).toEqual([phone.id]);
    expect(await bridgeIsOn()).not.toBe("on");
    expect((await env.DB.prepare("SELECT enabled FROM agent_bridge_agents WHERE id = 'duet'").first<{ enabled: number }>())!.enabled).toBe(0);
    expect((await env.DB.prepare("SELECT revoked_at FROM agent_bridge_tokens WHERE id = ?").bind(made.id).first<{ revoked_at: number | null }>())!.revoked_at).not.toBeNull();
    const shown = await send(me, "GET", `${OWNER}/passkeys`);
    expect(shown.data.passkeys).toHaveLength(1);
    expect(shown.data.passkeys[0]).not.toHaveProperty("public_key");
    expect(shown.data.passkeys[0]).not.toHaveProperty("setup_code_hash");
  });

  it("a setup code registers once", async () => {
    const me = await her();
    await register(me);
    expect((await options(me, { code: CODE })).error).toBe("That setup code has already been used");
  });

  it("two registrations opened with one code save one passkey", async () => {
    const me = await her();
    const first = await options(me, { code: CODE });
    const second = await options(me, { code: CODE });
    const mine = await newPhone();
    expect((await save(me, await attest(mine, first.data.challenge))).error).toBe("");
    expect((await save(me, await attest(await newPhone(), second.data.challenge))).status).toBe(403);
    expect((await passkeys()).map((k) => [k.id, k.retired_at])).toEqual([[mine.id, null]]);
  });

  it("a second passkey needs a tap from the first, and changes nothing else", async () => {
    const me = await her();
    const { phone } = await register(me);
    await tapped(me, await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON), "POST", `${OWNER}/switch`, SWITCH_ON);
    expect((await options(me, {})).error).toBe(NEEDS);
    const second = await newPhone();
    const opts = await options(me, {}, await tap(me, phone, "POST", `${OWNER}/passkeys/options`, {}));
    expect(opts.error).toBe("");
    expect(opts.data.excludeCredentials.map((c: { id: string }) => c.id)).toEqual([phone.id]);
    expect((await save(me, await attest(second, opts.data.challenge))).data).toMatchObject({ mode: "added" });
    expect((await passkeys()).filter((k) => k.retired_at === null)).toHaveLength(2);
    expect((await env.DB.prepare("SELECT enabled FROM agent_bridge_agents WHERE id = 'duet'").first<{ enabled: number }>())!.enabled).toBe(1);
  });

  it("a new phone: a new setup code retires the old passkey, and its tap is refused", async () => {
    const me = await her();
    const old = await register(me);
    for (const n of ["bridge", "duet"]) await setSwitch(boss(), n, true, NOW);
    const made = await callTool(boss(), "sequoia", "delegate_task", taskArgs(), NOW) as { id: string };
    const approval = () => env.DB.prepare("SELECT approval FROM agent_bridge_tasks WHERE id = ?").bind(made.id).first();
    expect(await approval()).toEqual({ approval: "approved" });
    clock += 1000;
    const again = await register(me, undefined, `${CODE}-second`);
    // No earlier yes stands: the lost phone may have made the last one.
    expect(await approval()).toEqual({ approval: "unread" });
    expect(again.mode).toBe("replaced");
    expect((await passkeys()).map((k) => [k.id, k.retired_at !== null])).toEqual([[old.phone.id, true], [again.phone.id, false]]);
    const asked = await send(me, "POST", `${OWNER}/taps`, { method: "POST", path: `${OWNER}/switch`, body: SWITCH_ON });
    expect(asked.data.allowCredentials.map((c: { id: string }) => c.id)).toEqual([again.phone.id]);
    const res = await tapped(me, asHeader(await assertion(old.phone, asked.data.challenge)), "POST", `${OWNER}/switch`, SWITCH_ON);
    expect([res.status, res.error]).toEqual([403, REFUSED]);
  });

  it.each([
    ["from another site", { origin: "https://boss.test" }],
    ["for another domain", { rpId: "boss.test" }],
    ["from inside another page's frame", { crossOrigin: true }],
    ["without checking it was her", { verified: false }],
  ] as const)("a passkey made %s is not saved", async (_name, spoil) => {
    const me = await her();
    const opts = await options(me, { code: CODE });
    const res = await save(me, await attest(await newPhone(), opts.data.challenge, spoil));
    expect([res.status, res.error]).toEqual([403, "That passkey could not be checked, so nothing was saved"]);
    expect(await passkeys()).toEqual([]);
  });

  it("a registration answers once, within five minutes, and only a challenge we made", async () => {
    const me = await her();
    const late = await options(me, { code: CODE });
    clock += 5 * 60_000;
    expect((await save(me, await attest(await newPhone(), late.data.challenge))).status).toBe(403);
    expect((await save(me, await attest(await newPhone(), "a-challenge-nobody-made"))).status).toBe(403);
    expect(await passkeys()).toEqual([]);
    const opts = await options(me, { code: CODE });
    const bad = await attest(await newPhone(), opts.data.challenge, { origin: "https://boss.test" });
    expect((await save(me, bad)).status).toBe(403);
    // The challenge was spent on the bad try.
    expect((await save(me, await attest(await newPhone(), opts.data.challenge))).status).toBe(403);
    expect(await passkeys()).toEqual([]);
  });

  it("a code changed in Cloudflare between the two presses saves nothing", async () => {
    const me = await her();
    const opts = await options(me, { code: CODE });
    const res = await save(me, await attest(await newPhone(), opts.data.challenge), boss({ BRIDGE_PASSKEY_SETUP_CODE: `${CODE}-changed` }));
    expect(res.status).toBe(403);
    expect(await passkeys()).toEqual([]);
  });

  it("a second passkey is not saved if the one that allowed it was retired meanwhile", async () => {
    const me = await her();
    const { phone } = await register(me);
    const opts = await options(me, {}, await tap(me, phone, "POST", `${OWNER}/passkeys/options`, {}));
    await env.DB.prepare("UPDATE agent_bridge_passkeys SET retired_at = ?").bind(clock).run();
    expect((await save(me, await attest(await newPhone(), opts.data.challenge))).status).toBe(403);
    expect(await passkeys()).toHaveLength(1);
  });
});

describe("a tap is for one action, once", { timeout: 30_000 }, () => {
  let me: Who;
  let phone: Phone;
  beforeEach(async () => {
    me = await her();
    phone = (await register(me)).phone;
  });
  const flip = (header: string, body: unknown = SWITCH_ON) => tapped(me, header, "POST", `${OWNER}/switch`, body);

  it("the passcode with no tap is refused; with the tap the write happens", async () => {
    const bare = await send(me, "POST", `${OWNER}/switch`, SWITCH_ON);
    expect([bare.status, bare.error]).toEqual([403, NEEDS]);
    const res = await flip(await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON));
    expect([res.status, res.error]).toEqual([200, ""]);
    expect((await env.DB.prepare("SELECT enabled FROM agent_bridge_agents WHERE id = 'duet'").first<{ enabled: number }>())!.enabled).toBe(1);
  });

  // A synced passkey (iCloud Keychain) always reports a count of 0, so only the spent challenge stops a replay.
  it("the same tap a second time is refused, from a passkey that keeps no count", async () => {
    await env.DB.prepare("UPDATE agent_bridge_passkeys SET counter = 0").run();
    phone.synced = true;
    const header = await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    expect((await flip(header)).status).toBe(200);
    expect((await flip(header)).error).toBe(REFUSED);
  });

  it("a tap for one switch, value or action opens no other", async () => {
    const before = await state();
    const duet = () => tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    expect((await flip(await duet(), { target: "bridge", on: true })).error).toBe(REFUSED);
    expect((await flip(await duet(), { target: "muse", on: true })).error).toBe(REFUSED);
    expect((await tapped(me, await duet(), "POST", `${OWNER}/tokens`, { agent: "duet" })).error).toBe(REFUSED);
    const off = await tap(me, phone, "POST", `${OWNER}/switch`, { target: "duet", on: false });
    expect((await flip(off)).error).toBe(REFUSED);
    // A yes to other words: the hash she saw is part of the tap.
    const seen = await tap(me, phone, "POST", `${OWNER}/decide`, { id: "task_one", approve: true, hash: "words-she-saw" });
    expect((await tapped(me, seen, "POST", `${OWNER}/decide`, { id: "task_one", approve: true, hash: "other-words" })).error).toBe(REFUSED);
    const other = await tap(me, phone, "POST", `${OWNER}/decide`, { id: "task_one", approve: true, hash: "words-she-saw" });
    expect((await tapped(me, other, "POST", `${OWNER}/decide`, { id: "task_two", approve: true, hash: "words-she-saw" })).error).toBe(REFUSED);
    expect(await state()).toBe(before);
  });

  it("a tap lasts two minutes", async () => {
    const header = await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    clock += 2 * 60_000;
    expect((await flip(header)).error).toBe(REFUSED);
    const fresh = await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    clock += 2 * 60_000 - 1;
    expect((await flip(fresh)).status).toBe(200);
  });

  it.each([
    ["from another site", { origin: "https://boss.sequoiataylor.com.evil.example" }],
    ["for another domain", { rpId: "sequoiataylor.com" }],
    ["from inside another page's frame", { crossOrigin: true }],
    ["without checking it was her", { verified: false }],
    ["signed by another key", { forge: true }],
    ["from a passkey that is not hers", { id: "bm90LWhlcnM" }],
  ] as const)("a tap %s is refused", async (_name, spoil) => {
    const before = await state();
    const res = await flip(await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON, spoil));
    expect([res.status, res.error]).toEqual([403, REFUSED]);
    expect(await state()).toBe(before);
  });

  it("a challenge is spent by a bad answer: the right one after it is refused", async () => {
    const asked = await send(me, "POST", `${OWNER}/taps`, { method: "POST", path: `${OWNER}/switch`, body: SWITCH_ON });
    expect((await flip(asHeader(await assertion(phone, asked.data.challenge, { forge: true })))).error).toBe(REFUSED);
    expect((await flip(asHeader(await assertion(phone, asked.data.challenge)))).error).toBe(REFUSED);
  });

  it("a header that is not a tap is refused", async () => {
    for (const junk of ["x", asHeader({}), asHeader(null)]) expect((await flip(junk)).status).toBe(403);
  });

  it("a database that cannot be read refuses the tap and writes nothing", async () => {
    const header = await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    const before = await state();
    const unread = new Proxy(env.DB, {
      get(db, key) {
        if (key === "prepare") return (query: string) => {
          if (/agent_bridge_(taps|passkeys)/.test(query)) throw new Error("not read");
          return db.prepare(query);
        };
        const value = Reflect.get(db, key);
        return typeof value === "function" ? value.bind(db) : value;
      },
    });
    const res = await send(me, "POST", `${OWNER}/switch`, SWITCH_ON, { "x-bridge-tap": header }, { ...env, DB: unread } as unknown as BossEnv);
    expect(res.status).toBe(500);
    expect(await state()).toBe(before);
  });

  it("a job key is refused even holding a good tap", async () => {
    const header = await tap(me, phone, "POST", `${OWNER}/switch`, SWITCH_ON);
    const res = await tapped(await job(), header, "POST", `${OWNER}/switch`, SWITCH_ON);
    expect([res.status, res.error]).toEqual([403, "Sign in with your passcode to do this"]);
    expect((await send(await job(), "POST", `${OWNER}/taps`, { method: "POST", path: `${OWNER}/switch`, body: SWITCH_ON })).status).toBe(403);
  });

  it("every owner write on the door is listed here, and each loosening one is refused without a tap", async () => {
    /** One loosening request per owner route. A new route fails until it is named here. `null` checks its own proof. */
    const walk: Record<string, [string, unknown] | null> = {
      "POST /api/agent-bridge/owner/switch": [`${OWNER}/switch`, SWITCH_ON],
      "POST /api/agent-bridge/owner/tokens": [`${OWNER}/tokens`, { agent: "duet" }],
      "DELETE /api/agent-bridge/owner/tokens/:id": null,
      "POST /api/agent-bridge/owner/cards/:approval": [`${OWNER}/cards/none`, { choice: "yes", hash: "h" }],
      "POST /api/agent-bridge/owner/tools/:tool": [`${OWNER}/tools/reassign_task`, { id: "task_none", to: "muse" }],
      "POST /api/agent-bridge/owner/taps": null,
      "POST /api/agent-bridge/owner/passkeys/options": null,
      "POST /api/agent-bridge/owner/passkeys": null,
      "POST /api/agent-bridge/owner/oauth-client": [`${OWNER}/oauth-client`, { redirect_uri: "https://dot.invalid/cb" }],
      "DELETE /api/agent-bridge/owner/oauth-client": null,
    };
    const listed = mountedRoutes()
      .filter((r) => r.path.startsWith(`${OWNER}/`) && !["GET", "HEAD", "ALL"].includes(r.method))
      .map((r) => `${r.method} ${r.path}`);
    expect([...new Set(listed)].sort()).toEqual(Object.keys(walk).sort());
    const before = await state();
    for (const [route, request] of Object.entries(walk)) {
      if (!request) continue;
      const res = await send(me, "POST", request[0], request[1]);
      expect([route, res.status, res.error]).toEqual([route, 403, NEEDS]);
    }
    // A route nobody has written yet, and a truthy value that is not `false`, need the tap too.
    // Disconnecting never needs the tap.
    expect((await send(me, "DELETE", `${OWNER}/oauth-client`)).status).toBe(200);
    for (const [path, body] of [[`${OWNER}/anything-new`, {}], [`${OWNER}/switch`, { target: "duet", on: "false" }], [`${OWNER}/cards/none`, { choice: "change", hash: "h" }]] as const) {
      expect([path, (await send(me, "POST", path, body)).error]).toEqual([path, NEEDS]);
    }
    expect(await state()).toBe(before);
  });
});

describe("a bridge approval on the general screen", { timeout: 30_000 }, () => {
  const bridgeApproval = async () => {
    const id = await insertApproval({ kind: "judgement" });
    await env.DB.prepare(`INSERT INTO judgement_calls (id, approval_id, employee_id, title, question, resume_kind, state, attempt, created_at, updated_at)
      VALUES (?, ?, 'emp_chief', 'An invented card', 'An invented question', 'agent_bridge_task', 'awaiting', 1, ?, ?)`).bind(`jc_${id}`, id, NOW, NOW).run();
    return id;
  };
  const status = async (id: string) => (await env.DB.prepare("SELECT status FROM approvals WHERE id = ?").bind(id).first<{ status: string }>())!.status;
  const body = { decision: "approved" };

  it("approving needs the passcode session and a tap bound to that approval", async () => {
    const me = await her();
    const { phone } = await register(me);
    const [one, two] = [await bridgeApproval(), await bridgeApproval()];
    const path = `/api/approvals/${one}/decide`;
    const bare = await send(me, "POST", path, body);
    expect([bare.status, bare.error]).toEqual([403, NEEDS]);
    const forTwo = await tap(me, phone, "POST", `/api/approvals/${two}/decide`, body);
    expect((await tapped(me, forTwo, "POST", path, body)).error).toBe(REFUSED);
    const forOne = await tap(me, phone, "POST", path, body);
    expect((await tapped(await job(), forOne, "POST", path, body)).status).toBe(403);
    expect(await status(one)).toBe("pending");
    const res = await tapped(me, forOne, "POST", path, body);
    expect(res.status).not.toBe(403);
  });

  it("nothing else that decides approvals can say yes to it", async () => {
    const id = await bridgeApproval();
    await expect(decideApproval(boss() as never, { id, decision: "approved", decidedBy: "sequoia" } as never)).rejects.toMatchObject({ message: "Approve this with your passkey" });
    expect(await status(id)).toBe("pending");
  });

  it("an ordinary approval is as it was", async () => {
    const id = await insertApproval();
    const res = await send(await her(), "POST", `/api/approvals/${id}/decide`, body);
    expect([res.status, res.error]).toEqual([200, ""]);
  });
});

describe("her words, passed on by an agent", { timeout: 30_000 }, () => {
  it("wait for her card when they are above green, not on her name alone", async () => {
    reading("private_data");
    for (const n of ["bridge", "simone", "duet", "muse"]) await setSwitch(boss(), n, true, NOW);
    const made = await callTool(boss(), "simone", "delegate_task", taskArgs({ authority: "private_data" }), NOW) as { id: string };
    const row = () => env.DB.prepare("SELECT words_by, her_tap_needed, approval, status FROM agent_bridge_tasks WHERE id = ?").bind(made.id).first<Record<string, unknown>>();
    // The state her own "change" leaves: the words are hers.
    await env.DB.prepare("UPDATE agent_bridge_tasks SET words_by = 'sequoia' WHERE id = ?").bind(made.id).run();
    await callTool(boss(), "simone", "reassign_task", { id: made.id, to: "muse" }, NOW);
    expect(await row()).toMatchObject({ words_by: "sequoia", her_tap_needed: 1, approval: "needs_sequoia", status: "triage" });

    // Her own new words on a paused task end that wait, through the tool as much as through the card.
    await env.DB.prepare("UPDATE agent_bridge_tasks SET status = 'held', prior_status = 'triage', hold_reason = 'PLANTED why', held_at = ? WHERE id = ?").bind(NOW, made.id).run();
    await callTool(boss(), "sequoia", "answer_hold", { id: made.id, answer: "change", title: "Her own title" }, NOW);
    expect(await row()).toMatchObject({ words_by: "sequoia", her_tap_needed: 0, approval: "approved" });
  });
});

describe("a restore", { timeout: 30_000 }, () => {
  it("brings back no key, switch, passkey or yes", async () => {
    const me = await her();
    const first = await register(me);
    for (const [path, body] of [[`${OWNER}/switch`, { target: "bridge", on: true }], [`${OWNER}/switch`, SWITCH_ON]] as const) {
      expect((await tapped(me, await tap(me, first.phone, "POST", path, body), "POST", path, body)).status).toBe(200);
    }
    await mintToken(env.DB, "duet", NOW);
    const made = await callTool(boss(), "sequoia", "delegate_task", taskArgs(), NOW) as { id: string };
    expect(await env.DB.prepare("SELECT approval FROM agent_bridge_tasks WHERE id = ?").bind(made.id).first()).toEqual({ approval: "approved" });
    const copy = await takeSnapshot(boss(), "bridge", { now: clock });
    // After the copy was taken she replaced her phone.
    clock += 60_000;
    const second = await register(me, undefined, `${CODE}-second`);
    const restored = await send(me, "POST", "/api/vault/restore", { snapshot_id: copy.id, mode: "replace", confirm: "REPLACE" });
    expect([restored.status, restored.error]).toEqual([201, ""]);
    expect((await passkeys()).map((k) => [k.id, k.retired_at !== null])).toEqual([[first.phone.id, true], [second.phone.id, false]]);
    expect(await bridgeIsOn()).not.toBe("on");
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_agents WHERE enabled = 1").first<{ n: number }>())!.n).toBe(0);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM agent_bridge_tokens WHERE revoked_at IS NULL").first<{ n: number }>())!.n).toBe(0);
    expect(await env.DB.prepare("SELECT approval, approval_by, approval_hash, her_tap_needed, status, crossed FROM agent_bridge_tasks WHERE id = ?").bind(made.id).first())
      .toEqual({ approval: "unread", approval_by: null, approval_hash: null, her_tap_needed: 1, status: "triage", crossed: 0 });
  });
});

describe("she is told of every passkey", { timeout: 30_000 }, () => {
  let pem = "";
  async function mail() {
    if (!pem) {
      const k = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
      const b64 = btoa(String.fromCharCode(...new Uint8Array((await crypto.subtle.exportKey("pkcs8", k.privateKey)) as ArrayBuffer)));
      pem = JSON.stringify({ client_email: "gsc-bot@test.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` });
    }
    const box = { sent: [] as string[], down: false };
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      if (String(url).includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "fixture", expires_in: 3600 });
      if (!String(url).endsWith("/messages/send")) throw new Error("unexpected request");
      if (box.down) return new Response("no", { status: 503 });
      box.sent.push(atob(JSON.parse(String(init!.body)).raw.replace(/-/g, "+").replace(/_/g, "/")));
      return Response.json({ id: `m${box.sent.length}` });
    }));
    return box;
  }
  const withMail = () => boss({ GSC_SERVICE_ACCOUNT_JSON: pem });

  it("ten wrong setup codes in an hour stop even the right one, and she is emailed once", async () => {
    const box = await mail();
    const me = await her();
    const typed = (code: string) => options(me, { code }, undefined, withMail());
    for (let i = 0; i < 10; i += 1) expect((await typed(`${CODE}-no${i}`)).error).toBe("That setup code is not right");
    expect((await typed(CODE)).error).toBe("Too many wrong setup codes, so this is stopped for now");
    expect(box.sent).toHaveLength(1);
    expect(atob(/Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(box.sent[0]!)![1]!)).toContain("Ten wrong setup codes");
    clock += 3_600_000;
    expect((await typed(CODE)).error).toBe("");
  });

  it("on saving it; an email that did not go is shown and tried again, even with the bridge off", async () => {
    const box = await mail();
    box.down = true;
    const me = await her();
    const opts = await options(me, { code: CODE });
    const phone = await newPhone();
    const done = await save(me, await attest(phone, opts.data.challenge), withMail());
    expect(done.data).toEqual({ mode: "first", emailed: false });
    expect((await passkeys())[0]!.notified_at).toBeNull();

    box.down = false;
    expect((await agentBridgeTick(withMail(), clock)).skipped).toBe(true);
    expect(box.sent).toHaveLength(1);
    expect((await passkeys())[0]!.notified_at).toBe(clock);
    // Once.
    expect(await sendPasskeyNotices(withMail(), clock)).toBe(true);
    expect(box.sent).toHaveLength(1);
  });
});
