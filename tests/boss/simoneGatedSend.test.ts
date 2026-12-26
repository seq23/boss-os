/** Simone's business email through the gates. Every name and address here is invented. */
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimSimone } from "../../src/worker/boss/agents/simone";
import { simoneTool } from "../../src/worker/boss/agents/simoneTools";
import { outreachHash } from "../../src/worker/boss/agents/gatedSend";
import { setCommandFetch } from "../../src/worker/boss/commands/google";
import { apiJson } from "./helpers";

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
    expect(out).toMatchObject({ ok: true, business: BIZ, outreach_type: "intro", to: TO });
    expect(gmail).toHaveLength(1);
    const mime = atob(JSON.parse(gmail[0]!).raw.replace(/-/g, "+").replace(/_/g, "/"));
    const token = (await env.DB.prepare(`SELECT unsub_token, state FROM outreach_prospects WHERE email = ?`).bind(TO)
      .first<{ unsub_token: string; state: string }>())!;
    expect(token.state).toBe("done");
    const text = mime.includes("Content-Transfer-Encoding: base64") ? atob(mime.split("\r\n\r\n").pop()!.replace(/\s/g, "")) : mime;
    for (const line of ["AI assistant for KeepMyProof.", "100 Invented Street", token.unsub_token]) expect(text).toContain(line);
    expect(await rows(`kind = 'email' AND json_extract(spec,'$.own_send') = 1 AND state = 'sent' AND id NOT LIKE 'old_%'`)).toHaveLength(1);
  });

  it("files the first of its kind for her tap and sends nothing", async () => {
    await address();
    expect(await send({}, await passed())).toMatchObject({ ok: false, code: "FIRST_OF_KIND", requires_tap: true });
    expect(await held()).toHaveLength(1);
    expect(gmail).toHaveLength(0);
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
    expect(await send({}, await passed({}, { verdict: "UNKNOWN" }))).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await send({ body: "Different words." }, await passed())).toMatchObject({ ok: false, code: "GATES_NOT_PASSED" });
    expect(await send({}, await passed({}, { address_valid: false }))).toMatchObject({ ok: false, code: "ADDRESS_NOT_VERIFIED" });
    expect(gmail).toHaveLength(0);
    expect(await rows(`id NOT LIKE 'old_%'`)).toHaveLength(0);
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
    await env.DB.prepare(`INSERT INTO people (id, lane, full_name, email, created_at, updated_at)
      VALUES ('p1', (SELECT id FROM lanes LIMIT 1), 'Invented Person', ?, 1, 1)`).bind("lp@example.invalid").run();
    await env.DB.prepare(`INSERT INTO lps (id, name, person_id, created_at, updated_at) VALUES ('l1', 'Invented LP', 'p1', 1, 1)`).run();
    await sentBefore(1, "someone-else@example.invalid");
    const lp = { to: "lp@example.invalid" };
    expect(await send(lp, await passed(lp))).toMatchObject({ ok: false, code: "LP_RECIPIENT", requires_tap: true });
    const fund = { business: "west-peek-ventures", to: "other@example.invalid" };
    expect(await send(fund, await passed(fund))).toMatchObject({ ok: false, code: "PARTNER_BUSINESS", requires_tap: true });
    expect(await held()).toHaveLength(2);
    expect(await env.DB.prepare(`SELECT COUNT(*) AS n FROM outreach_prospects`).first("n")).toBe(0);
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
});
