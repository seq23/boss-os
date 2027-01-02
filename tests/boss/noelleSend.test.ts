/** Noelle's business email through the same gates as Simone's. Every name and address here is invented. */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { noelleSendTool } from "../../src/worker/boss/agents/noelleSend";
import { outreachHash } from "../../src/worker/boss/agents/gatedSend";
import { tryWaitingSend, waitingSendsOf } from "../../src/worker/boss/agents/waitingSend";
import { handleRequest } from "../../src/worker/index";
import { TOKEN_KEY, sha256 } from "../../src/worker/boss/routes/openLoops";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { NOELLE_OWN_MAILBOX, SIMONE_OWN_MAILBOX } from "../../src/shared/boss/commands/simoneMail.mjs";
import { api, apiJson } from "./helpers";
import { handleBossInboundMail } from "../../src/worker/boss/intake/inboundMail";
import { cloudflareAuth } from "./cloudflareAuth";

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

function reply(from: string, to: string, body = "Yes please, send it over.") {
  const headers = new Headers({
    from, subject: "Re: A quick note",
    "authentication-results": cloudflareAuth(from),
    "message-id": `<${crypto.randomUUID()}@mail.example.invalid>`,
  });
  const raw = `From: ${from}\r\nTo: ${to}\r\nSubject: Re: A quick note\r\nContent-Type: text/plain\r\n\r\n${body}`;
  return handleBossInboundMail({ from, to, headers, raw: new Response(raw).body!, rawSize: new TextEncoder().encode(raw).length } as never, env as never);
}
const commandCount = async () => (await rows(`1 = 1`)).length;

beforeEach(async () => {
  await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "run" }));
  await address();
  await sentBefore();
});

describe("Noelle's business email", () => {
  it("goes after the gates, from her own address, with replies coming back to her", async () => {
    const out = await send({}, await passed());
    expect(out).toMatchObject({ ok: true, queued: true, business: BIZ, outreach_type: "intro", to: TO });
    const [row] = await rows(`id = '${out.receipt}'`);
    expect(JSON.parse(row!.spec)).toMatchObject({ own_send: true, from_mailbox: NOELLE_OWN_MAILBOX, reply_to: NOELLE_OWN_MAILBOX });
    const work = await tick();
    expect(work.own_sends).toMatchObject([{ id: out.receipt, to: TO, sender: "noelle" }]);
    expect(work.own_sends[0].text).toContain("100 Invented Street");
    // A way to the thing written about, and who is writing. No other name is offered for a reply.
    expect(work.own_sends[0].text).toContain("KeepMyProof: https://keepmyproof.com\n");
    expect(work.own_sends[0].text).toContain("Sent by Noelle, an AI assistant for KeepMyProof.");
    expect(work.own_sends[0].text).not.toContain("Simone");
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
      expect(await send({}, await passed()), state).toEqual({ ok: false, code: "NOELLE_NOT_RUNNING", why: state === "paused" ? "NOELLE_PAUSED" : "NOELLE_STOPPED" });
    }
    await setSetting(env.DB, NOELLE_CONTROL_KEY, "{not json");
    expect(await send({}, await passed())).toEqual({ ok: false, code: "NOELLE_NOT_RUNNING", why: "NOELLE_SWITCH_MALFORMED" });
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

  it("waits when no plan can read the checks, stays waiting while she is paused, and tells her run where it stands", async () => {
    const out = await send({}, await passed({}, { verdict: "UNKNOWN" }));
    expect(out).toMatchObject({ ok: false, code: "WAITING_FOR_A_PLAN", waiting: true });
    await env.DB.prepare(`UPDATE boss_commands SET result = json_set(result, '$.next_try', 0) WHERE id = ?`).bind(out.receipt).run();
    const job = async () => (await apiJson("/api/commands/tick", { method: "POST", body: { send_checks: true } })).body.data.send_checks;
    await control("paused");
    expect(await job()).toEqual([]);
    expect(await tryWaitingSend(env, out.receipt, (await passed()) as never)).toMatchObject({ code: "SENDER_PAUSED" });
    expect((await rows(`id = '${out.receipt}'`))[0]!.state).toBe("waiting_check");
    expect(await waitingSendsOf(env, "noelle")).toMatchObject([{ state: "waiting_check", recipient: TO, subject: WORDS.subject }]);
    expect(await waitingSendsOf(env, "simone")).toEqual([]);
    await setSetting(env.DB, TOKEN_KEY, await sha256(TOKEN));
    const ctx: any = await (await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/growth/noelle/context", {
      headers: { authorization: `Bearer ${TOKEN}` },
    }), { WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
      BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET, ASSETS: { fetch: async () => new Response("spa") } } as any)).json();
    expect((ctx.data ?? ctx).sends).toMatchObject([{ state: "waiting_check", recipient: TO }]);
  });

  it("takes a reply to her own inbox: she is told, nothing is run or sent back, and they are not emailed again", async () => {
    expect((await send({}, await passed())).queued).toBe(true);
    const before = await commandCount();
    const got = await reply(TO, NOELLE_OWN_MAILBOX);
    expect(got.outcome).toBe("SEND_REPLY");
    expect(got.reply).toBeNull();
    const told = await env.DB.prepare(`SELECT notice FROM boss_commands WHERE notice_state = 'due'`).first<{ notice: string }>();
    expect(told?.notice).toContain("Yes please, send it over.");
    expect(told?.notice).toContain(TO);
    expect(await commandCount()).toBe(before);
    const prospect = await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE lower(email) = ? AND source = 'noelle_send'`)
      .bind(TO).first<{ state: string }>();
    expect(prospect?.state).toBe("replied");
    const again = await send({ subject: "One more note" }, await passed({ subject: "One more note" }));
    expect(again).toMatchObject({ ok: false, code: "THEY_REPLIED" });
    expect(await commandCount()).toBe(before);
  });

  it("does not read a stranger's mail, or mail to another assistant, as an answer to her email", async () => {
    await send({}, await passed());
    expect((await reply("stranger@example.invalid", NOELLE_OWN_MAILBOX)).outcome).not.toBe("SEND_REPLY");
    expect((await reply(TO, SIMONE_OWN_MAILBOX)).outcome).not.toBe("SEND_REPLY");
    const prospect = await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE lower(email) = ? AND source = 'noelle_send'`)
      .bind(TO).first<{ state: string }>();
    expect(prospect?.state).not.toBe("replied");
  });
});
