/** Noelle's business email through the same gates as Simone's. Every name and address here is invented. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { noelleSendTool } from "../../src/worker/boss/agents/noelleSend";
import { outreachHash } from "../../src/worker/boss/agents/gatedSend";
import { handleRequest } from "../../src/worker/index";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { NOELLE_OWN_MAILBOX, SIMONE_OWN_MAILBOX } from "../../src/shared/boss/commands/simoneMail.mjs";
import { api, apiJson } from "./helpers";

const BIZ = "keepmyproof";
const TO = "venue@example.invalid";
const WORDS = { business: BIZ, to: TO, subject: "A quick note", body: "Good to meet you on Tuesday." };
const RUN = "noelle-test-1";
const TOKEN = `olt_${"e5".repeat(32)}`;

/** What noelle.mjs sends back after a PASS on exactly these words. */
async function passed(args: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const w = { ...WORDS, ...args };
  return { sha256: await outreachHash(w.business, w.to, w.subject, w.body), verdict: "PASS", address_valid: true, ...over };
}

const send = (args: Record<string, unknown> = {}, gate?: unknown, run: unknown = RUN) =>
  noelleSendTool(env, { run, task: { ...WORDS, ...args }, gate }, Date.now()) as Promise<any>;

const control = (state: string) => setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state }));

async function address() {
  await env.DB.prepare(`INSERT INTO outreach_domain_state (business_key, postal_address, updated_at) VALUES (?, ?, 1)
    ON CONFLICT(business_key) DO UPDATE SET postal_address = excluded.postal_address`)
    .bind(BIZ, "100 Invented Street, Nowhere, TX 00000").run();
}

async function sentBefore() {
  await env.DB.prepare(`INSERT OR REPLACE INTO boss_commands (id, kind, state, spec, created_at, updated_at) VALUES ('old_intro', 'email', 'sent', ?, 1, 1)`)
    .bind(JSON.stringify({ business: BIZ, to: "someone-else@example.invalid", outreach_type: "intro" })).run();
}

const rows = async (where: string) => ((await env.DB.prepare(`SELECT id, state, spec FROM boss_commands WHERE ${where}`)
  .all<{ id: string; state: string; spec: string }>()).results ?? []);
const filed = () => rows(`kind = 'email' AND state IN ('outbox', 'shown')`);
const tick = async () => (await apiJson("/api/commands/tick", { method: "POST" })).body.data;

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(NOELLE_CONTROL_KEY).run();
  await address();
  await sentBefore();
});

describe("Noelle's business email", () => {
  it("goes after the gates, from her own address, with replies going to Simone's", async () => {
    const out = await send({}, await passed());
    expect(out).toMatchObject({ ok: true, queued: true, business: BIZ, outreach_type: "intro", to: TO });
    const [row] = await rows(`id = '${out.receipt}'`);
    expect(JSON.parse(row!.spec)).toMatchObject({ own_send: true, from_mailbox: NOELLE_OWN_MAILBOX, reply_to: SIMONE_OWN_MAILBOX });
    const work = await tick();
    expect(work.own_sends).toMatchObject([{ id: out.receipt, to: TO, sender: "noelle" }]);
    expect(work.own_sends[0].text).toContain("100 Invented Street");
    // A way to the thing written about, and who is at the reply address.
    expect(work.own_sends[0].text).toContain("KeepMyProof: https://keepmyproof.com\n");
    expect(work.own_sends[0].text).toContain("AI assistant for KeepMyProof. Replies go to Simone, also an AI assistant.");
    expect(work.own_sends[0].unsubscribe).toMatch(/^https:\/\//);
    expect(await apiJson(`/api/commands/${out.receipt}/own-sent`, { method: "POST", body: { message_id: "mac-1" } }))
      .toMatchObject({ status: 200, body: { data: { recorded: true } } });
    const logged = await env.DB.prepare(`SELECT actor FROM audit_log WHERE entity_id = ? AND action = 'simone_own_address_sent'`)
      .bind(out.receipt).first<{ actor: string }>();
    expect(logged?.actor).toBe("noelle");
    const decided = await env.DB.prepare(`SELECT "by" AS who, what FROM decision WHERE source_ref LIKE 'noelle_send:%'`)
      .all<{ who: string; what: string }>();
    expect(decided.results).toMatchObject([{ who: "noelle", what: expect.stringContaining("Sent email from Noelle's address") }]);
  });

  it("asks for the gates first, naming her as the sender, and files nothing", async () => {
    expect(await send()).toMatchObject({ ok: false, code: "GATES_NEEDED", check: { sender: "Noelle", to: TO } });
    expect(await filed()).toEqual([]);
  });

  it("sends nothing when the gates failed", async () => {
    expect(await send({}, await passed({}, { verdict: "FAIL" }))).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await filed()).toEqual([]);
  });

  it("holds the first of its kind for her tap, and that tap still sends while Noelle is paused", async () => {
    await env.DB.prepare(`DELETE FROM boss_commands WHERE id = 'old_intro'`).run();
    const out = await send({}, await passed());
    expect(out).toMatchObject({ ok: false, code: "FIRST_OF_KIND", requires_tap: true });
    expect(await rows(`id = '${out.receipt}' AND state = 'shown'`)).toHaveLength(1);
    const { tap_token } = (await env.DB.prepare(`SELECT tap_token FROM boss_commands WHERE id = ?`)
      .bind(out.receipt).first<{ tap_token: string }>())!;
    expect(await (await api(`/api/auth/tap/${tap_token}?do=send`, { method: "POST" })).text()).toContain("<h1>Queued</h1>");
    await control("paused");
    expect((await tick()).own_sends).toMatchObject([{ id: out.receipt, sender: "noelle" }]);
  });

  it("is refused while she is paused, stopped or her control cannot be read", async () => {
    for (const state of ["paused", "stopped"]) {
      await control(state);
      expect(await send({}, await passed()), state).toEqual({ ok: false, code: "NOELLE_NOT_RUNNING" });
    }
    await setSetting(env.DB, NOELLE_CONTROL_KEY, "{not json");
    expect(await send({}, await passed())).toEqual({ ok: false, code: "NOELLE_NOT_RUNNING" });
    expect(await filed()).toEqual([]);
  });

  it("holds a queued email while she is paused and hands it to the Mac once she runs again", async () => {
    const out = await send({}, await passed());
    await control("paused");
    expect((await tick()).own_sends).toEqual([]);
    expect(await rows(`id = '${out.receipt}' AND state = 'outbox'`)).toHaveLength(1);
    await control("run");
    expect((await tick()).own_sends).toMatchObject([{ id: out.receipt }]);
  });

  it("shares Simone's daily cap", async () => {
    for (let i = 0; i < 5; i++) {
      await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, created_at, updated_at) VALUES (?, 'email', 'sent', ?, ?, ?)`)
        .bind(`today_${i}`, JSON.stringify({ own_send: true, from_mailbox: SIMONE_OWN_MAILBOX, business: BIZ, to: `n${i}@example.invalid` }), Date.now(), Date.now()).run();
    }
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "NOELLE_DAILY_SEND_CAP" });
  });

  it("takes only her own run and one email's words", async () => {
    const gate = await passed();
    expect(await send({}, gate, "simone-1")).toEqual({ ok: false, code: "NOELLE_RUN_REQUIRED" });
    expect(await noelleSendTool(env, { task: WORDS, gate }, Date.now())).toEqual({ ok: false, code: "NOELLE_RUN_REQUIRED" });
    expect(await send({ in_her_name: true }, gate)).toEqual({ ok: false, code: "NOELLE_ARGUMENTS_UNKNOWN" });
    expect(await send({ body: "x".repeat(9000) }, gate)).toEqual({ ok: false, code: "NOELLE_ARGUMENTS_REQUIRED" });
    expect(await noelleSendTool(env, { run: RUN, task: "send it" }, Date.now())).toEqual({ ok: false, code: "NOELLE_ARGUMENTS_REQUIRED" });
  });

  it("is reached only with the machine token", async () => {
    await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
    const post = async (auth: string | null) => handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/noelle/send", {
      method: "POST", headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" },
      body: JSON.stringify({ run: RUN, task: WORDS, gate: await passed() }),
    }), { WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
      BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET, ASSETS: { fetch: async () => new Response("spa") } } as any);
    expect((await post(null)).status).toBe(401);
    expect((await post(`Bearer olt_${"00".repeat(32)}`)).status).toBe(401);
    expect(await filed()).toEqual([]);
    expect((await post(`Bearer ${TOKEN}`)).status).toBe(200);
    expect(await filed()).toHaveLength(1);
  });
});
