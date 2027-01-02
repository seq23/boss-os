/** Simone's business email through the gates. Every name and address here is invented. */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { outreachHash } from "../../src/worker/boss/agents/gatedSend";
import { tryWaitingSend } from "../../src/worker/boss/agents/waitingSend";
import { sendOne, setCommandFetch } from "../../src/worker/boss/commands/google";
import { sendApprovedEmail } from "../../src/worker/boss/commands/run";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { NOELLE_CONTROL_KEY } from "../../src/shared/boss/growth/noelleControl.mjs";
import { api, apiJson } from "./helpers";

const BIZ = "keepmyproof";
const TO = "venue@example.invalid";
const WORDS = { business: BIZ, to: TO, subject: "A quick note", body: "Good to meet you on Tuesday." };
let call: { id: string; lease: number };
let gmail: string[] = [];

/** A throwaway signing key, so the Google calls run as far as the stubbed fetch. */
async function fakeGoogleKey(): Promise<string> {
  const keys = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", keys.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----`;
  return JSON.stringify({ client_email: "bot@example.iam.gserviceaccount.com", private_key: pem });
}

async function send(args: Record<string, unknown> = {}, gate?: unknown) {
  await env.DB.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_tool_steps', 0) WHERE id = ?`).bind(call.id).run();
  return simoneTool(env, { id: call.id, lease: call.lease, tool: "send_outreach",
    task: JSON.stringify({ ...WORDS, ...args }), gate }) as Promise<any>;
}

/** What the Mac broker sends back after a PASS on exactly these words. */
async function passed(args: Record<string, unknown> = {}, over: Record<string, unknown> = {}) {
  const w = { ...WORDS, ...args };
  return { sha256: await outreachHash(w.business, w.to, w.subject, w.body), verdict: "PASS", address_valid: true, ...over };
}

async function address(business = BIZ) {
  await env.DB.prepare(`INSERT INTO outreach_domain_state (business_key, postal_address, updated_at) VALUES (?, ?, 1)
    ON CONFLICT(business_key) DO UPDATE SET postal_address = excluded.postal_address`)
    .bind(business, "100 Invented Street, Nowhere, TX 00000").run();
}

async function sentBefore(n: number, to: string, type = "intro", business = BIZ) {
  for (let i = 0; i < n; i++) {
    await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, created_at, updated_at) VALUES (?, 'email', 'sent', ?, 1, 1)`)
      .bind(`old_${to}_${type}_${i}`, JSON.stringify({ business, to, outreach_type: type })).run();
  }
}

const rows = async (where: string) => ((await env.DB.prepare(`SELECT kind, state, spec, result FROM boss_commands WHERE ${where}`)
  .all<{ kind: string; state: string; spec: string; result: string | null }>()).results ?? []);
const held = () => rows(`kind = 'email' AND state = 'shown'`);
const queued = () => rows(`kind = 'email' AND state = 'outbox'`);
const tick = async () => (await apiJson("/api/commands/tick", { method: "POST" })).body.data;
const ownSentBy = (id: string) => apiJson(`/api/commands/${id}/own-sent`, { method: "POST", body: { message_id: "mac-1" } });

describe("Simone's business email", () => {
  beforeEach(async () => {
    gmail = [];
    (env as any).GSC_SERVICE_ACCOUNT_JSON = await fakeGoogleKey();
    setCommandFetch((async (url: unknown, init?: RequestInit) => {
      if (!String(url).includes("/messages/send")) return Response.json({ access_token: "t" });
      gmail.push(String(init?.body));
      return Response.json({ id: "sent-1" });
    }) as typeof fetch);
    await apiJson("/api/intake/simone", { method: "POST", body: { text: "send the follow-up to the venue" } });
    call = (await claimSimone(env))!;
  });
  afterEach(() => { setCommandFetch(null); delete (env as any).GSC_SERVICE_ACCOUNT_JSON; });

  it("goes after the gates when one of its kind has gone before, with the footer, the disclosure and an unsubscribe link", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await send({}, await passed());
    expect(out).toMatchObject({ ok: true, queued: true, business: BIZ, outreach_type: "intro", to: TO });
    expect(await queued()).toHaveLength(1);
    const work = await tick();
    expect(work.own_sends).toMatchObject([{ id: out.receipt, to: TO, subject: WORDS.subject, business: "KeepMyProof" }]);
    const token = (await env.DB.prepare(`SELECT unsub_token, state FROM outreach_prospects WHERE email = ?`).bind(TO)
      .first<{ unsub_token: string; state: string }>())!;
    expect(token.state).toBe("done");
    for (const line of ["AI assistant for KeepMyProof.", "100 Invented Street", token.unsub_token]) expect(work.own_sends[0].text).toContain(line);
    // The AI line is the very last line, under the footer and the leave link (1 Jan 2027).
    expect(work.own_sends[0].text.trimEnd().split("\n").pop()).toBe("Sent by Simone, an AI assistant for KeepMyProof.");
    // A way to the thing written about. Her own mailbox takes the replies, so no other name is brought in.
    expect(work.own_sends[0].text).toContain("KeepMyProof: https://keepmyproof.com\n");
    expect(work.own_sends[0].text).not.toContain("Replies go to Simone");
    // The same link goes to the Mac for the List-Unsubscribe header.
    expect(work.own_sends[0].unsubscribe).toMatch(/^https:\/\//);
    expect(work.own_sends[0].unsubscribe).toContain(token.unsub_token);
    // The Mac sends and reports back; only then does it read as sent, and it is not handed out again.
    expect(await ownSentBy(out.receipt)).toMatchObject({ status: 200, body: { data: { recorded: true } } });
    expect(await rows(`id = '${out.receipt}' AND state = 'sent'`)).toHaveLength(1);
    expect(await ownSentBy(out.receipt)).toMatchObject({ body: { data: { recorded: false } } });
    expect((await tick()).own_sends).toEqual([]);
    expect(gmail).toHaveLength(0);
  });

  it("queues the draft she taps Send on, and records nothing as sent until the Mac says so", async () => {
    await address();
    const out = await send({}, await passed());
    const id = (await env.DB.prepare(`SELECT id, tap_token FROM boss_commands WHERE kind = 'email' AND state = 'shown'`)
      .first<{ id: string; tap_token: string }>())!;
    expect(out).toMatchObject({ code: "FIRST_OF_KIND" });
    // She can only tap what she was sent: the held draft owes her an email with its Send link.
    const owed = (await env.DB.prepare(`SELECT notice FROM boss_commands WHERE id = ? AND notice_state = 'due'`)
      .bind(id.id).first<{ notice: string }>())!;
    expect(owed.notice).toContain(`/tap/${id.tap_token}?do=send`);
    expect((await ownSentBy(id.id)).body.data.recorded).toBe(false);
    const page = await (await api(`/api/auth/tap/${id.tap_token}?do=send`, { method: "POST" })).text();
    expect(page).toContain("<h1>Queued</h1>");
    expect(await queued()).toHaveLength(1);
    const [out_] = (await tick()).own_sends;
    expect(out_).toMatchObject({ id: id.id, to: TO, business: "KeepMyProof", unsubscribe: expect.stringMatching(/^https:\/\//) });
    expect(out_.text).toContain(out_.unsubscribe);
    expect(gmail).toHaveLength(0);
  });

  it("drops a queued email for someone who said stop before the Mac picked it up", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await send({}, await passed());
    await env.DB.prepare(`INSERT INTO outreach_suppression (value, kind, reason, source, created_at) VALUES (?, 'email', 'asked', 'test', 1)`).bind(TO).run();
    expect((await tick()).own_sends).toEqual([]);
    expect(await rows(`id = '${out.receipt}' AND state = 'failed'`)).toHaveLength(1);
  });

  it("drops a queued email once they use the unsubscribe link in it", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await send({}, await passed());
    const { unsub_token } = (await env.DB.prepare(`SELECT unsub_token FROM outreach_prospects WHERE email = ?`).bind(TO)
      .first<{ unsub_token: string }>())!;
    expect((await api(`/api/outreach/u/${unsub_token}`, { method: "POST" })).status).toBe(200);
    expect((await tick()).own_sends).toEqual([]);
    expect(await rows(`id = '${out.receipt}' AND state = 'failed'`)).toHaveLength(1);
  });

  it("sends nothing whose words carry a key or a sealed-mail placeholder", async () => {
    await address();
    (env as any).INVENTED_API_KEY = "invented-key-value-000111";
    const keyed = await send({ body: "The code is invented-key-value-000111 for the door." });
    delete (env as any).INVENTED_API_KEY;
    expect(keyed).toMatchObject({ ok: false, code: "SECRET_OUTPUT" });
    expect(await send({ body: "As they wrote: [[mail:abcd1234]]" })).toMatchObject({ ok: false, code: "PLACEHOLDER_NOT_HERE" });
    expect(await rows(`kind = 'email'`)).toHaveLength(0);
  });

  it("sends nothing when their unsubscribe link cannot be made", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    await env.DB.prepare(`INSERT INTO outreach_prospects (id, business_key, email, email_domain, segment, source, source_url,
        mx_verified_at, state, step, unsub_token, created_at, updated_at)
      VALUES ('opr_blank', ?, ?, 'example.invalid', 'simone', 'simone_send', 'simone:send_outreach', 1, 'done', 0, '', 1, 1)`).bind(BIZ, TO).run();
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "NO_UNSUBSCRIBE_LINK" });
    expect(await queued()).toHaveLength(0);
    expect(await held()).toHaveLength(0);
  });

  it("refuses the old send that skipped the gates, and files nothing", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await simoneTool(env, { id: call.id, lease: call.lease, tool: "send_as_simone",
      task: JSON.stringify({ to: TO, subject: WORDS.subject, body: WORDS.body }) }) as { ok: boolean; code?: string };
    expect(out).toMatchObject({ ok: false, code: "SEND_AS_SIMONE_RETIRED" });
    expect(await rows(`state IN ('shown','outbox')`)).toEqual([]);
    expect(gmail).toHaveLength(0);
  });

  it("files the first of its kind for her tap and sends nothing", async () => {
    await address();
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "FIRST_OF_KIND", requires_tap: true });
    expect(await held()).toHaveLength(1);
    expect(gmail).toHaveLength(0);
  });

  it.each([
    ["her words carry their own AI line", "Good to meet you on Tuesday.\n\nSent by Simone, an AI assistant for KeepMyProof.", "New words.", "Good to meet you on Tuesday."],
    ["her words have gaps in them", "Good to meet you.\n\n\n\nOn Tuesday.", "New words.", "Good to meet you.\n\nOn Tuesday."],
    ["the new words bring an AI line too", "Good to meet you on Tuesday.", "New words.\n\nSent by Simone, an AI assistant for KeepMyProof.", "Good to meet you on Tuesday."],
  ])("keeps the whole unsubscribe link, and one AI line last, when %s", async (_why, body, text, message) => {
    await address();
    await send({ body }, await passed({ body }));
    await env.DB.prepare(`UPDATE boss_commands SET state = 'drafting' WHERE kind = 'email' AND state = 'shown'`).run();
    const row = (await env.DB.prepare(`SELECT id, spec, json_extract(result,'$.draft_text') AS first FROM boss_commands WHERE state = 'drafting'`).first<{ id: string; spec: string; first: string }>())!;
    await apiJson(`/api/commands/${row.id}/draft`, { method: "POST", body: { subject: "A quick note", text } });
    const words = (await env.DB.prepare(`SELECT json_extract(result,'$.draft_text') AS t FROM boss_commands WHERE id = ?`).bind(row.id).first<{ t: string }>())!.t;
    const { unsubscribe_url: link, footer } = JSON.parse(row.spec) as { unsubscribe_url: string; footer: string };
    expect(words).toContain("New words.");
    expect(words.split(link)).toHaveLength(2);
    // Everything under the message, from its first letter: nothing cut off it.
    expect(row.first.trim()).toBe(`${message}\n\n${footer}`);
    expect(words.match(/an AI assistant for/g)).toHaveLength(1);
    expect(words.trim().split("\n").at(-1)).toMatch(/^Sent by Simone, an AI assistant for .+\.$/);
  });

  it("keeps the unsubscribe link and the disclosure line on a new version of a held draft", async () => {
    await address();
    await send({}, await passed());
    await env.DB.prepare(`UPDATE boss_commands SET state = 'drafting' WHERE kind = 'email' AND state = 'shown'`).run();
    const row = (await env.DB.prepare(`SELECT id FROM boss_commands WHERE state = 'drafting'`).first<{ id: string }>())!;
    await apiJson(`/api/commands/${row.id}/draft`, { method: "POST", body: { subject: "A quick note", text: "New words." } });
    const [next] = await held();
    const text = JSON.parse(next!.result!).draft_text as string;
    expect(text.startsWith("New words.")).toBe(true);
    expect(text).toContain("AI assistant for KeepMyProof.");
    expect(text).toMatch(/unsubscribe/i);
  });

  it("counts a first follow-up as its own kind", async () => {
    await address();
    await sentBefore(1, TO, "intro");
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "FIRST_OF_KIND" });
    expect(JSON.parse((await held())[0]!.spec)).toMatchObject({ outreach_type: "follow_up" });
    expect(gmail).toHaveLength(0);
  });

  it("asks for the gates first, over the footed words", async () => {
    await address();
    const out = await send();
    expect(out).toMatchObject({ ok: false, code: "GATES_NEEDED", check: { run_gates: true, verify_address: true, to: TO } });
    expect(out.check.sha256).toBe((await passed()).sha256);
    expect(out.check.text).toContain("AI assistant for KeepMyProof.");
    expect(gmail).toHaveLength(0);
  });

  it("sends nothing on a fail, on other words, or to an unproven new address", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    expect(await send({}, await passed({}, { verdict: "FAIL" }))).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await send({ body: "Different words." }, await passed())).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await send({}, await passed({}, { address_valid: false }))).toMatchObject({ ok: false, code: "ADDRESS_NOT_VERIFIED" });
    expect(gmail).toHaveLength(0);
    expect(await rows(`id NOT LIKE 'old_%'`)).toHaveLength(0);
    // Nobody could read the check: it is not sent either, and it waits instead of being forgotten.
    expect(await send({}, await passed({}, { verdict: "UNKNOWN" }))).toMatchObject({ ok: false, code: "WAITING_FOR_A_PLAN" });
    expect(await rows(`id NOT LIKE 'old_%'`)).toMatchObject([{ state: "waiting_check" }]);
    expect((await tick()).own_sends).toEqual([]);
  });

  it("refuses a business that is not on the map or not live", async () => {
    expect(await send({ business: "not-a-thing" })).toMatchObject({ ok: false, code: "BUSINESS_NOT_ON_MAP" });
    expect(await send({ business: "brokerage" })).toMatchObject({ ok: false, code: "BUSINESS_NOT_LIVE" });
    expect(gmail).toHaveLength(0);
  });

  it("refuses someone who said stop, by address or by domain", async () => {
    await address();
    await env.DB.prepare(`INSERT INTO outreach_suppression (value, kind, reason, source, created_at) VALUES ('example.invalid', 'domain', 'asked', 'test', 1)`).run();
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "RECIPIENT_SUPPRESSED" });
    expect(gmail).toHaveLength(0);
  });

  it("refuses an address the outreach engine holds or has marked bounced", async () => {
    await address();
    const put = (email: string, source: string, state: string) => env.DB.prepare(`INSERT INTO outreach_prospects
      (id, business_key, email, email_domain, segment, source, source_url, mx_verified_at, state, step, unsub_token, created_at, updated_at)
      VALUES (?, ?, ?, 'example.invalid', 's', ?, 'test', 1, ?, 0, ?, 1, 1)`).bind(email, BIZ, email, source, state, `tok-${email}`).run();
    await put(TO, "lists", "new");
    await put("gone@example.invalid", "simone_send", "bounced");
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "ENGINE_OWNS_RECIPIENT" });
    const gone = { to: "gone@example.invalid" };
    expect(await send(gone, await passed(gone))).toMatchObject({ ok: false, code: "RECIPIENT_SUPPRESSED" });
    expect(gmail).toHaveLength(0);
  });

  it("stops after the first email and three follow-ups", async () => {
    await address();
    await sentBefore(4, TO, "follow_up");
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "FOLLOW_UP_LIMIT" });
    expect(gmail).toHaveLength(0);
  });

  it("stops at the daily cap, counting its own sends", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    for (let i = 0; i < 5; i++) {
      await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, created_at, updated_at) VALUES (?, 'email', 'sent', ?, ?, ?)`)
        .bind(`today_${i}`, JSON.stringify({ own_send: true, business: BIZ, to: `n${i}@example.invalid` }), Date.now(), Date.now()).run();
    }
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "SIMONE_DAILY_SEND_CAP" });
    expect(gmail).toHaveLength(0);
  });

  it("sends no second copy while a draft waits for her", async () => {
    await address();
    const first = await send({}, await passed());
    const again = await send({}, await passed());
    expect(again).toMatchObject({ ok: false, code: "ALREADY_WAITING", receipt: first.receipt });
    expect(await held()).toHaveLength(1);
  });

  it("holds LP mail and West Peek mail for a yes, even after a first has gone", async () => {
    await address();
    await address("west-peek-ventures");
    await env.DB.prepare(`INSERT INTO people (id, lane, full_name, email, created_at, updated_at)
      VALUES ('p1', (SELECT id FROM lanes LIMIT 1), 'Invented Person', ?, 1, 1)`).bind("lp@example.invalid").run();
    await env.DB.prepare(`INSERT INTO lps (id, name, person_id, created_at, updated_at) VALUES ('l1', 'Invented LP', 'p1', 1, 1)`).run();
    await sentBefore(1, "someone-else@example.invalid");
    const lp = { to: "lp@example.invalid" };
    expect(await send(lp, await passed(lp))).toMatchObject({ ok: false, code: "LP_RECIPIENT", requires_tap: true });
    const fund = { business: "west-peek-ventures", to: "other@example.invalid" };
    expect(await send(fund, await passed(fund))).toMatchObject({ ok: false, code: "PARTNER_BUSINESS", requires_tap: true });
    expect(await held()).toHaveLength(2);
    // Each held draft carries its footer and link already; the only rows filed in outreach hold those links.
    for (const row of await held()) {
      const link = JSON.parse(row.spec).unsubscribe_url as string;
      expect(link).toMatch(/^https:\/\//);
      expect(JSON.parse(row.result!).draft_text).toContain(link);
    }
    const filed = (await env.DB.prepare(`SELECT source, state FROM outreach_prospects`).all()).results;
    expect(filed).toEqual([{ source: "simone_send", state: "done" }, { source: "simone_send", state: "done" }]);
    expect(gmail).toHaveLength(0);
  });

  it("sends nothing for a business with no postal address on file", async () => {
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "NO_POSTAL_ADDRESS" });
    expect(gmail).toHaveLength(0);
  });

  it("files it for her tap when the map names no buyer, since the buyer gate cannot run", async () => {
    const pp = { business: "porch-and-party" };
    await address("porch-and-party");
    await sentBefore(1, "someone-else@example.invalid", "intro", "porch-and-party");
    expect(await send(pp, await passed(pp))).toMatchObject({ ok: false, code: "NO_BUYER_ON_MAP", requires_tap: true });
    expect(gmail).toHaveLength(0);
  });

  /* WAITING FOR A PLAN: the gates answer UNKNOWN, the exact email waits, and every check runs again at send time. */
  const unknown = (args: Record<string, unknown> = {}) => passed(args, { verdict: "UNKNOWN" });
  const emails = async () => ((await env.DB.prepare(`SELECT id, state, spec, result FROM boss_commands WHERE kind = 'email' AND id NOT LIKE 'old_%'`)
    .all<{ id: string; state: string; spec: string; result: string }>()).results ?? [])
    .map((r) => ({ id: r.id, state: r.state, spec: JSON.parse(r.spec), result: JSON.parse(r.result) }));
  const only = async () => { const all = await emails(); expect(all).toHaveLength(1); return all[0]!; };
  const job = async (room = true) => (await apiJson("/api/commands/tick", { method: "POST", body: { send_checks: room } })).body.data;
  const checked = async (id: string, gate: unknown) => (await apiJson(`/api/commands/${id}/checked`, { method: "POST", body: { gate } })).body.data.outcome;
  const set = (id: string, path: string, value: unknown) => env.DB.prepare(
    `UPDATE boss_commands SET ${path.startsWith("spec.") ? "spec = json_set(spec, ?, ?)" : "result = json_set(result, ?, ?)"} WHERE id = ?`,
  ).bind(`$.${path.split(".")[1]}`, value, id).run();
  /** One stored follow-up, ready to be tried. */
  async function waitingOne() {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await send({}, await unknown());
    await set(out.receipt, "result.next_try", 0);
    return out.receipt as string;
  }

  it("stores exactly these words once when nobody could read them, and says they are waiting", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    const out = await send({}, await unknown());
    expect(out).toMatchObject({ ok: false, code: "WAITING_FOR_A_PLAN", waiting: true });
    expect(out.until).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect(out.until).toBeLessThanOrEqual(Date.now() + 24 * 3_600_000);
    expect(await only()).toMatchObject({ id: out.receipt, state: "waiting_check", result: { draft_subject: WORDS.subject, draft_body: WORDS.body } });
    // Asked again, with the same words or with new ones: still one email to them, and nothing goes.
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "ALREADY_WAITING", receipt: out.receipt });
    const other = { body: "Different words for the same person." };
    expect(await send(other, await unknown(other))).toMatchObject({ ok: false, code: "ALREADY_WAITING" });
    await only();
    expect((await tick()).own_sends).toEqual([]);
  });

  it("lets the run that asked read it back as waiting", async () => {
    const id = await waitingOne();
    const out = await simoneTool(env, { id: call.id, lease: call.lease, tool: "email_sends", task: "" }, Date.now()) as any;
    expect(out.ok).toBe(true);
    expect(out.rows.find((r: any) => r.id === id)).toMatchObject({ state: "waiting_check", written_by: "simone" });
  });

  it("stores nothing when a gate held the words: only an unread check waits", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    expect(await send({}, await passed({}, { verdict: "HELD" }))).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await emails()).toEqual([]);
  });

  it("releases it once after a later check passes, with the words that were checked", async () => {
    const id = await waitingOne();
    const work = await job();
    expect(work.send_checks).toMatchObject([{ id, check: { to: TO, subject: WORDS.subject, text: expect.stringContaining(WORDS.body) } }]);
    // Claimed and due later: a second run of the job is not handed the same email.
    expect((await job()).send_checks).toEqual([]);
    expect(await checked(id, await passed())).toBe("QUEUED");
    expect(await checked(id, await passed())).toBe("NOT_WAITING");
    expect(await only()).toMatchObject({ id, state: "outbox" });
    const sends = (await tick()).own_sends;
    expect(sends).toMatchObject([{ id, to: TO, subject: WORDS.subject }]);
    expect(sends[0].text.startsWith(`${WORDS.body}\n`)).toBe(true);
    await ownSentBy(id);
    // The task that asked it asks once more: it went already.
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "DUPLICATE_RECIPIENT_IN_TASK" });
    expect((await tick()).own_sends).toEqual([]);
  });

  it("is not held up by the other sender's email waiting first while she is paused", async () => {
    const id = await waitingOne();
    await set(id, "result.next_try", 1);
    // Noelle's, due before Simone's: the job takes one a tick, so asking for hers would starve Simone's.
    await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, result, created_at, updated_at)
      SELECT 'noelle_waiting', kind, state, json_set(spec,'$.sender','noelle','$.to','other@example.invalid'), json_set(result,'$.next_try',0), created_at, updated_at
        FROM boss_commands WHERE id = ?`).bind(id).run();
    await setSetting(env.DB, NOELLE_CONTROL_KEY, JSON.stringify({ state: "paused" }));
    try {
      expect((await job()).send_checks).toMatchObject([{ id }]);
    } finally {
      await env.DB.prepare(`DELETE FROM settings WHERE key = ?`).bind(NOELLE_CONTROL_KEY).run();
    }
  });

  it("asks for nothing while no plan has room, and backs off each time the check stays unread", async () => {
    const id = await waitingOne();
    expect((await job(false)).send_checks).toEqual([]);
    expect(await only()).toMatchObject({ state: "waiting_check", result: { next_try: 0, attempts: 1 } });
    const before = Date.now();
    expect(await checked(id, await unknown())).toBe("WAITING_FOR_A_PLAN");
    const row = await only();
    expect(row).toMatchObject({ state: "waiting_check", result: { attempts: 2 } });
    expect(row.result.next_try).toBeGreaterThanOrEqual(before + 20 * 60_000);
    expect((await job()).send_checks).toEqual([]);
  });

  it.each([
    ["they asked not to be mailed", "RECIPIENT_SUPPRESSED", () => env.DB.prepare(`INSERT INTO outreach_prospects (id, business_key, email, email_domain, segment, source, source_url, mx_verified_at, state, unsub_token, created_at, updated_at)
      VALUES ('p1', ?, ?, 'example.invalid', 's', 'test', 'u', 1, 'suppressed', 't1', 1, 1)`).bind(BIZ, TO).run()],
    ["they replied", "THEY_REPLIED", () => env.DB.prepare(`INSERT INTO outreach_prospects (id, business_key, email, email_domain, segment, source, source_url, mx_verified_at, state, unsub_token, created_at, updated_at)
      VALUES ('p1', ?, ?, 'example.invalid', 's', 'simone_send', 'u', 1, 'replied', 't1', 1, 1)`).bind(BIZ, TO).run()],
    ["the work was cancelled", "TASK_CANCELLED", () => env.DB.prepare(`UPDATE tasks SET status = 'cancelled' WHERE id = ?`).bind(call.id).run()],
    ["another email to them went first", "ANOTHER_EMAIL_WENT", () => sentBefore(1, TO)],
    ["the stored words were changed", "WORDS_CHANGED", () => env.DB.prepare(`UPDATE boss_commands SET result = json_set(result, '$.draft_body', 'Other words.') WHERE state = 'checking' OR state = 'waiting_check'`).run()],
  ])("sends nothing when, while it waited, %s", async (_why, code, happen) => {
    const id = await waitingOne();
    await happen();
    expect(await checked(id, await passed())).toBe(code);
    expect((await env.DB.prepare(`SELECT state FROM boss_commands WHERE id = ?`).bind(id).first<{ state: string }>())!.state).toBe("failed");
    expect((await tick()).own_sends).toEqual([]);
  });

  it("holds it to tomorrow when the daily cap is already reached", async () => {
    const id = await waitingOne();
    for (let i = 0; i < 5; i++) {
      await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, created_at, updated_at) VALUES (?, 'email', 'sent', ?, ?, ?)`)
        .bind(`old_cap_${i}`, JSON.stringify({ own_send: true, business: BIZ, to: `p${i}@example.invalid` }), Date.now(), Date.now()).run();
    }
    expect(await checked(id, await passed())).toBe("SIMONE_DAILY_SEND_CAP");
    const row = await only();
    expect(row.state).toBe("waiting_check");
    expect(row.result.next_try).toBeGreaterThan(Date.now());
  });

  it("keeps a later HOLD final: the same words are not stored to try again", async () => {
    const id = await waitingOne();
    expect(await checked(id, await passed({}, { verdict: "HELD" }))).toBe("GATES_NOT_PASSED");
    expect(await only()).toMatchObject({ state: "failed" });
    expect(await send({}, await unknown())).toMatchObject({ ok: false, code: "WORDS_WERE_HELD" });
    await only();
  });

  it("does not let words held at the first ask wait and try their luck later", async () => {
    await address();
    await sentBefore(1, "someone-else@example.invalid");
    expect(await send({}, await passed({}, { verdict: "HELD" }))).toMatchObject({ code: "GATES_NOT_PASSED" });
    expect(await send({}, await unknown())).toMatchObject({ ok: false, code: "WORDS_WERE_HELD" });
    expect(await emails()).toEqual([]);
  });

  it("still waits for her tap after waiting, when it is the first of its kind", async () => {
    await address();
    const out = await send({}, await unknown());
    expect(out.code).toBe("WAITING_FOR_A_PLAN");
    expect(await checked(out.receipt, await passed())).toBe("FIRST_OF_KIND");
    expect(await only()).toMatchObject({ id: out.receipt, state: "shown" });
    expect((await tick()).own_sends).toEqual([]);
    expect(gmail).toHaveLength(0);
    // What a later "Try again" writes from survives the wait: her ask, the purpose, the words without the footer.
    const held = await only();
    expect(held.spec.her_ask).toBe("send the follow-up to the venue");
    expect(held.spec.purpose).toContain(WORDS.subject);
    await api(`/api/auth/tap/${(await env.DB.prepare("SELECT tap_token FROM boss_commands WHERE id = ?").bind(out.receipt).first<{ tap_token: string }>())!.tap_token}?do=retry`, { method: "POST" });
    const again = await only();
    expect(again.state).toBe("drafting");
    expect(again.result.previous).toBe(WORDS.body);
  });

  it("stops after 24 hours with a named reason, keeps the row, and shows both states on her screen", async () => {
    const id = await waitingOne();
    const listed = async () => ((await apiJson("/api/employees/emp_chief")).body.data.recent_work as any[]).find((r) => r.id === id);
    expect(await listed()).toMatchObject({ status: "waiting_check", note: expect.stringContaining("has not gone"), title: expect.stringContaining("KeepMyProof") });
    await set(id, "spec.expires", Date.now() - 1);
    // Already too late, even before the sweep has run.
    expect(await checked(id, await passed())).toBe("NOT_WAITING");
    expect((await job()).send_checks_stopped).toEqual([id]);
    expect(await only()).toMatchObject({ state: "failed", result: { stop: "SEND_CHECK_EXPIRED", draft_body: WORDS.body } });
    expect(await listed()).toMatchObject({ status: "failed", note: expect.stringContaining("24 hours") });
    expect((await tick()).own_sends).toEqual([]);
  });

  it("does not send late a released email the Mac never carried", async () => {
    const id = await waitingOne();
    expect(await checked(id, await passed())).toBe("QUEUED");
    await set(id, "spec.expires", Date.now() - 1);
    expect((await tick()).own_sends).toEqual([]);
    expect(await only()).toMatchObject({ state: "failed" });
  });

  it("sends nothing when a read fails mid-try, and takes the email up again later", async () => {
    const id = await waitingOne();
    const broken = { ...env, DB: new Proxy(env.DB, { get: (db, key) => key !== "prepare" ? Reflect.get(db, key, db)
      : (sql: string) => { if (sql.includes("FROM tasks")) throw new Error("database unreadable"); return db.prepare(sql); } }) };
    await expect(tryWaitingSend(broken as any, id, (await passed()) as any)).rejects.toThrow("database unreadable");
    expect(await only()).toMatchObject({ state: "checking" });
    expect((await tick()).own_sends).toEqual([]);
    await env.DB.prepare(`UPDATE boss_commands SET updated_at = ? WHERE id = ?`).bind(Date.now() - 11 * 60_000, id).run();
    await tick();
    expect(await only()).toMatchObject({ state: "waiting_check" });
  });
});

/** The two send rules of her 1 Jan plan: nothing goes from spry.vc, and LP and brokerage mail waits for her yes. */
describe("what can never go, and what waits for her yes", () => {
  let calls: string[] = [];

  beforeEach(async () => {
    calls = [];
    (env as any).GSC_SERVICE_ACCOUNT_JSON = await fakeGoogleKey();
    setCommandFetch((async (url: unknown) => {
      calls.push(String(url));
      return String(url).includes("/messages/send") ? Response.json({ id: "sent-1" }) : Response.json({ access_token: "t" });
    }) as typeof fetch);
    await apiJson("/api/intake/simone", { method: "POST", body: { text: "TEST: draft a note and hold it" } });
    call = (await claimSimone(env))!;
  });
  afterEach(() => { setCommandFetch(null); delete (env as any).GSC_SERVICE_ACCOUNT_JSON; });

  const FROM_SPRY = "someone@spry.vc";
  const sends = () => calls.filter((u) => u.includes("/messages/send"));
  const row = (id: string) => env.DB.prepare("SELECT state, tap_token, result FROM boss_commands WHERE id = ?")
    .bind(id).first<{ state: string; tap_token: string; result: string }>();
  const herYes = async (id: string) => (await api(`/api/auth/tap/${(await row(id))!.tap_token}?do=send`, { method: "POST" })).text();

  it("refuses a TEST send with a spry.vc From at the send gate, before Google is called at all", async () => {
    const out = await sendOne(env, { from: FROM_SPRY, to: TO, subject: "TEST", text: "TEST", approval: "partner" });
    expect(out).toEqual({ ok: false, why: `${FROM_SPRY} is not a mailbox Simone may send from` });
    expect(calls).toEqual([]);
  });

  it("refuses a held TEST row from spry.vc even after her tap", async () => {
    await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, result, tap_token, created_at, updated_at)
      VALUES ('cmd_spry', 'email', 'shown', ?, ?, 'cmdTestSprySendRefusedAtGate', ?, ?)`)
      .bind(JSON.stringify({ from_mailbox: FROM_SPRY, to: TO }), JSON.stringify({ draft_subject: "TEST", draft_text: "TEST" }),
        Date.now(), Date.now()).run();
    await herYes("cmd_spry");
    const after = (await row("cmd_spry"))!;
    expect(after.state).not.toBe("sent");
    expect(JSON.parse(after.result).send_error).toContain("is not a mailbox Simone may send from");
    expect(calls).toEqual([]);
  });

  it("holds a TEST LP draft with no yes, and queues it on her yes", async () => {
    await address();
    await env.DB.prepare(`INSERT INTO people (id, lane, full_name, email, created_at, updated_at)
      VALUES ('p9', (SELECT id FROM lanes LIMIT 1), 'Invented Person', ?, 1, 1)`).bind("lp-test@example.invalid").run();
    await env.DB.prepare(`INSERT INTO lps (id, name, person_id, created_at, updated_at) VALUES ('l9', 'Invented LP', 'p9', 1, 1)`).run();
    await sentBefore(1, "someone-else@example.invalid");
    const lp = { to: "lp-test@example.invalid", subject: "TEST LP note" };
    const out = await send(lp, await passed(lp));
    expect(out).toMatchObject({ ok: false, code: "LP_RECIPIENT", requires_tap: true });
    expect(await sendApprovedEmail(env, out.receipt)).toEqual({ sent: false, line: "Not sent: it was never approved." });
    expect((await tick()).own_sends).toEqual([]);
    expect(sends()).toEqual([]);
    await herYes(out.receipt);
    expect((await tick()).own_sends).toMatchObject([{ id: out.receipt, to: lp.to }]);
  });

  it("puts a Send she can press on a TEST draft for her: not sent with no yes, sent on her tap", async () => {
    const out = await simoneTool(env, { id: call.id, lease: call.lease, tool: "draft_for_her",
      task: JSON.stringify({ from: "sequoia@westpeek.ventures", to: TO, subject: "TEST brokerage note", body: "TEST: an invented note about a secondary sale." }) }) as any;
    expect(out).toMatchObject({ ok: true, state: "shown", requires_tap: true });
    // The card goes out as the draft is filed, not only when a later command run notices it is missing.
    expect((await row(out.receipt))!.tap_token).toBeTruthy();
    expect(await sendApprovedEmail(env, out.receipt)).toEqual({ sent: false, line: "Not sent: it was never approved." });
    await tick();
    expect(sends()).toEqual([]);
    await herYes(out.receipt);
    expect((await row(out.receipt))!.state).toBe("sent");
    expect(sends()).toHaveLength(1);
  });

  const draft = () => simoneTool(env, { id: call.id, lease: call.lease, tool: "draft_for_her",
    task: JSON.stringify({ business: "west-peek", to: TO, subject: "TEST note", body: "TEST: an invented note.", purpose: "thank the venue" }) }) as Promise<any>;
  const optOut = () => env.DB.prepare(`INSERT INTO outreach_suppression (kind, value, reason, source, created_at) VALUES ('email', ?, 'TEST', 'test', 1)`).bind(TO).run();
  const cards = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM boss_commands").first<{ n: number }>())!.n;

  it("files no card for a TEST address on the do-not-contact list", async () => {
    await optOut();
    expect(await draft()).toMatchObject({ ok: false, code: "RECIPIENT_SUPPRESSED" });
    expect(await cards()).toBe(0);
  });

  it("files no card for a TEST address whose outreach record bounced", async () => {
    await env.DB.prepare(`INSERT INTO outreach_prospects (id, business_key, email, email_domain, segment, source, source_url, mx_verified_at, state, step, unsub_token, created_at, updated_at)
      VALUES ('p_test', 'keepmyproof', ?, 'example.invalid', 'venue', 'test', 'https://example.invalid', 1, 'bounced', 0, 'u_test', 1, 1)`).bind(TO).run();
    expect(await draft()).toMatchObject({ ok: false, code: "RECIPIENT_SUPPRESSED" });
    expect(await cards()).toBe(0);
  });

  it("does not send on her tap when they opted out after the card was filed", async () => {
    const out = await draft();
    expect(out).toMatchObject({ ok: true, state: "shown" });
    await optOut();
    expect(await herYes(out.receipt)).toContain("asked not to be mailed");
    expect((await row(out.receipt))!.state).toBe("failed");
    expect(sends()).toEqual([]);
  });

  it("keeps what she asked for and the previous words when she taps Try again", async () => {
    const out = await draft();
    await api(`/api/auth/tap/${(await row(out.receipt))!.tap_token}?do=retry`, { method: "POST" });
    const now = await env.DB.prepare("SELECT state, spec, result FROM boss_commands WHERE id = ?").bind(out.receipt)
      .first<{ state: string; spec: string; result: string }>();
    expect(now!.state).toBe("drafting");
    expect(JSON.parse(now!.spec)).toMatchObject({ her_ask: "TEST: draft a note and hold it", purpose: "thank the venue" });
    expect(JSON.parse(now!.result).previous).toBe("TEST: an invented note.");
  });

  it("shows the card on the next command run when filing stopped before the card went out", async () => {
    await env.DB.prepare(`INSERT INTO boss_commands (id, kind, state, spec, result, created_at, updated_at) VALUES ('cmd_unshown', 'email', 'shown', ?, ?, ?, ?)`)
      .bind(JSON.stringify({ from_mailbox: "sequoia@westpeek.ventures", to: TO, channel: "decide" }),
        JSON.stringify({ draft_subject: "TEST unshown", draft_text: "TEST" }), Date.now(), Date.now()).run();
    await tick();
    const first = await env.DB.prepare("SELECT tap_token, notice_state, notice FROM boss_commands WHERE id = 'cmd_unshown'")
      .first<{ tap_token: string | null; notice_state: string | null; notice: string | null }>();
    expect(first!.tap_token).toBeTruthy();
    expect(first!.notice).toContain(first!.tap_token!);
    await tick();
    expect((await row("cmd_unshown"))!.tap_token).toBe(first!.tap_token);
    expect(sends()).toEqual([]);
  });
});
