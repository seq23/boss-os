import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The live map pauses campaigns for its own reasons; this file proves the reply hold on its own.
vi.mock("../../src/shared/boss/businessMap.mjs", async (orig) => (await import("./t2rLiveMap")).t2rLive(await orig()));

import { apiJson, row } from "./helpers";
import { DAY_MS } from "../../src/worker/boss/outreach/brakes";
import { runOutreachTick } from "../../src/worker/boss/outreach/engine";
import { GmailSession } from "../../src/worker/boss/outreach/gmail";
import { aiLineFor } from "../../src/shared/boss/mail/aiLine.mjs";
import { BUSINESSES, OUTREACH_MAILBOX, businessByKey, testRecipients } from "../../src/worker/boss/outreach/catalog";
import { isSuppressed } from "../../src/worker/boss/outreach/suppression";
import { GAP_KEY, NO_MAILBOX, READ_BACK_KEY, replyGap } from "../../src/worker/boss/outreach/replyGap";

/**
 * NOTHING IS SENT WHILE REPLIES ARE UNREAD (24 Dec 2026). The outreach mailbox was removed on
 * purpose, so from 8 Dec an opt-out sent by reply may never have been read.
 */

// A Tuesday, 10:00 America/Chicago (15:00 UTC in October): inside the sending window.
const TUESDAY_10AM = Date.UTC(2026, 9, 13, 15, 0, 0);
const SINCE = "2026-12-08T00:00:00Z";
const T2R = businessByKey("time2read")!;
// The gap hold is proven on a brand whose partner sales are tracked, so no other hold is in the way.
beforeEach(() => { T2R.tracksPartners = true; });

/** What migration 0436 left behind, read before any test touches the table. */
let migrated: string | null = null;
beforeEach(async () => {
  migrated ??= await replyGap(env.DB);
});

async function fakeServiceAccount(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n");
  return JSON.stringify({ client_email: "gsc-bot@test.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` });
}

interface Inbound { id: string; threadId: string; from: string; subject: string; body: string }

const GOOD_DKIM = `v=DKIM1; k=rsa; p=${"MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA".repeat(4)}`;
const dns = (name: string): string =>
  name.startsWith("google._domainkey.") ? GOOD_DKIM : name.startsWith("_dmarc.") ? "v=DMARC1; p=none;" : "v=spf1 include:_spf.google.com ~all";

/** A Gmail (and DNS, and the capped Claude API). `gone`: Google's answer for a removed mailbox. */
function world(opts: { inbound?: Inbound[]; token?: Response; model?: "unsubscribe" | "down" } = {}) {
  const sends: { to: string }[] = [];
  const queries: string[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return opts.token?.clone() ?? Response.json({ access_token: "ya29.fake" });
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      const name = decodeURIComponent(/name=([^&]+)/.exec(url)?.[1] ?? "");
      return Response.json({ Status: 0, Answer: [{ name, type: 16, data: `"${dns(name)}"` }] });
    }
    if (url === "https://api.anthropic.com/v1/messages") {
      if (opts.model !== "unsubscribe") return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529 });
      const request = JSON.parse(String(init?.body));
      const source = JSON.parse(request.messages[0].content);
      const target = source.thread.find((m: { id: string }) => m.id === source.targetMessageId);
      return Response.json({
        id: `msg_gap_${crypto.randomUUID()}`, type: "message", role: "assistant", model: request.model,
        content: [{ type: "tool_use", id: "toolu_gap", name: request.tool_choice.name, input: { classification: "unsubscribe", replyNeed: "nothing_asked", excerpt: target.body, groupSize: null, asksPrice: false } }],
        usage: { input_tokens: 900, output_tokens: 80 },
      });
    }
    if (url.endsWith("/messages/send")) {
      const raw = atob(JSON.parse(String(init?.body)).raw.replace(/-/g, "+").replace(/_/g, "/"));
      sends.push({ to: /^To: (.+)$/m.exec(raw)?.[1]?.trim() ?? "" });
      return Response.json({ id: `m${sends.length}`, threadId: `t${sends.length}` });
    }
    if (url.includes("/settings/sendAs")) return Response.json({ sendAs: [{ sendAsEmail: OUTREACH_MAILBOX, isPrimary: true }] });
    if (url.includes("format=metadata")) return Response.json({ id: "m", payload: { headers: [{ name: "From", value: `X <${OUTREACH_MAILBOX}>` }, { name: "Message-ID", value: "<m@mail.gmail.com>" }] } });
    if (url.includes("/messages?")) {
      const q = new URL(url).searchParams.get("q") ?? "";
      queries.push(q);
      const list = q.includes("mailer-daemon") ? [] : opts.inbound ?? [];
      return Response.json({ messages: list.map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    if (url.includes("format=full")) {
      const [, kind, id] = /\/(messages|threads)\/([^?]+)/.exec(url) ?? [];
      const full = (m: Inbound) => ({
        id: m.id, threadId: m.threadId, internalDate: String(TUESDAY_10AM),
        payload: { mimeType: "text/plain", headers: [{ name: "From", value: m.from }, { name: "Subject", value: m.subject }], body: { data: btoa(m.body) } },
      });
      if (kind === "threads") return Response.json({ messages: (opts.inbound ?? []).filter((x) => x.threadId === id).map(full) });
      return Response.json(full((opts.inbound ?? []).find((x) => x.id === id)!));
    }
    if (url.includes("overpass") || url.includes("interpreter")) return Response.json({ elements: [] });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl: impl, sends, queries, toProspects: () => sends.filter((s) => s.to !== testRecipients()[0]) };
}

async function addProspect(key: string, email: string, over: Record<string, unknown> = {}) {
  await env.DB.prepare(
    `INSERT INTO outreach_prospects (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url,
       mx_verified_at, state, step, next_due_at, thread_id, unsub_token, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(`opr_${key}_${email}`, key, email, email.split("@")[1], "Acme Reading", "reading_tutors", "Houston", "https://acme.example",
    "openstreetmap+website", "https://www.openstreetmap.org/node/1", TUESDAY_10AM,
    over.state ?? "new", over.step ?? 0, over.next_due_at ?? TUESDAY_10AM, over.thread_id ?? null,
    `tok_${key}_${email}`, TUESDAY_10AM - DAY_MS, TUESDAY_10AM - DAY_MS).run();
}

async function hold(on: boolean) {
  await env.DB.prepare(`DELETE FROM outreach_settings WHERE key IN (?, ?)`).bind(GAP_KEY, READ_BACK_KEY).run();
  if (on) await env.DB.prepare(`INSERT INTO outreach_settings (key, value, updated_at, updated_by) VALUES (?, ?, 0, 'test')`).bind(GAP_KEY, SINCE).run();
}

beforeEach(async () => {
  for (const t of ["outreach_prospects", "outreach_suppression", "outreach_sends", "outreach_replies", "outreach_unclear_replies", "outreach_domain_state", "outreach_candidates", "outreach_slices"]) {
    await env.DB.prepare(`DELETE FROM ${t}`).run();
  }
  await env.DB.prepare(`UPDATE outreach_settings SET value = 'off' WHERE key = 'kill_switch'`).run();
  await env.DB.prepare(`UPDATE outreach_settings SET value = 'live' WHERE key = 'sending'`).run();
  await hold(true);
  // A full week of prospects queued for every business, so the tick builds no lists here.
  for (const b of BUSINESSES) for (let i = 0; i < 50; i++) await addProspect(b.key, `filler${i}@${b.key}-filler.example.org`, { state: "done" });
  await env.DB.prepare(
    `INSERT INTO outreach_domain_state (business_key, route_state, route_sender, postal_address, updated_at) VALUES ('time2read', 'ready', ?, '100 Main St, Suite 1, Houston, TX 77002', ?)`,
  ).bind(T2R.sender, TUESDAY_10AM).run();
});

const saved = (env as any).GSC_SERVICE_ACCOUNT_JSON;
afterEach(() => {
  vi.restoreAllMocks();
  (env as any).GSC_SERVICE_ACCOUNT_JSON = saved;
  (env as any).ANTHROPIC_API_KEY = undefined;
});

async function tickEnv() {
  return { ...env, ANTHROPIC_API_KEY: "sk-test-not-real", GSC_SERVICE_ACCOUNT_JSON: await fakeServiceAccount() } as any;
}

/** A mailbox connected to the route under test. */
async function connect(w: ReturnType<typeof world>) {
  (env as any).GSC_SERVICE_ACCOUNT_JSON = await fakeServiceAccount();
  (env as any).ANTHROPIC_API_KEY = "sk-test-not-real";
  vi.spyOn(globalThis, "fetch").mockImplementation(w.fetchImpl as any);
}

const readBack = (note: string) => apiJson("/api/outreach/replies-read-back", { method: "POST", body: { note } });
const NOTE = "Read the side inbox and the catch-all from 8 Dec; added nobody.";
const raw = (to: string) => `From: Time2Read <${T2R.sender}>\r\nTo: ${to}\r\nSubject: x\r\n\r\nx\r\n\r\n${aiLineFor(T2R.brand)}\r\n`;

describe("the hold on sending while replies are unread", () => {
  it("is set by the migration from 8 Dec, so it is there before anyone connects a mailbox", () => {
    expect(migrated).toBe(SINCE);
  });

  it("sends nothing to a prospect and says why; the same prospect is written to once the hold is gone", async () => {
    await addProspect("time2read", "p@school.example");
    const w = world();
    vi.spyOn(globalThis, "fetch").mockImplementation(w.fetchImpl as any);
    const held = await runOutreachTick(await tickEnv(), TUESDAY_10AM, w.fetchImpl);
    expect(w.toProspects()).toHaveLength(0);
    expect(held.sent).toBe(0);
    expect(held.refused.all).toMatch(/replies since 8 Dec 2026 have not all been read/);
    // Held before the send loop, not at the door: no business is tried, no attempt is recorded and the
    // prospect is left exactly as queued.
    expect(held.refused.time2read).toBeUndefined();
    expect(await row("SELECT state, step FROM outreach_prospects WHERE email = ?", "p@school.example")).toEqual({ state: "new", step: 0 });
    expect(await row("SELECT COUNT(*) AS n FROM outreach_sends WHERE is_test = 0")).toEqual({ n: 0 });

    await hold(false);
    const open = await runOutreachTick(await tickEnv(), TUESDAY_10AM, w.fetchImpl);
    expect(w.toProspects().map((s) => s.to)).toContain("p@school.example");
    expect(open.refused.all).toBeUndefined();
  });

  it("is enforced at the one send door too: only the test recipient can be written to", async () => {
    const w = world();
    const gmail = GmailSession.from(await tickEnv(), w.fetchImpl)!;
    await expect(gmail.send(T2R, raw("p@school.example"), null)).rejects.toThrow(/have not all been read/);
    expect(w.sends).toHaveLength(0);
    await gmail.send(T2R, raw(testRecipients()[0]!), null);
    expect(w.sends.map((s) => s.to)).toEqual([testRecipients()[0]]);
  });

  it("reads an opt-out that arrived outside the thread it answers, matched by who wrote it", async () => {
    await addProspect("time2read", "stop@school.example", { state: "in_sequence", step: 1, thread_id: "th-old" });
    const firstSent = TUESDAY_10AM - 5 * DAY_MS;
    await env.DB.prepare(
      `INSERT INTO outreach_sends (id, business_key, prospect_id, to_email, step, is_test, status, sent_at) VALUES ('osd_gap', 'time2read', 'opr_time2read_stop@school.example', 'stop@school.example', 1, 0, 'sent', ?)`,
    ).bind(firstSent).run();
    const w = world({ model: "unsubscribe", inbound: [{ id: "late1", threadId: "th-new", from: "Stop <stop@school.example>", subject: "please stop", body: "Please take us off your list." }] });
    vi.spyOn(globalThis, "fetch").mockImplementation(w.fetchImpl as any);
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, w.fetchImpl);
    expect(await isSuppressed(env.DB, "stop@school.example")).toBe(true);
    // Mail is searched by the writer's address, from our first email to them at the latest.
    const after = w.queries.map((q) => /from:\(stop@school\.example\) after:(\d+)/.exec(q)?.[1]).filter((v) => v !== undefined).map(Number);
    expect(after.length).toBeGreaterThan(0);
    expect(Math.max(...after)).toBeLessThanOrEqual(firstSent / 1000);
  });
});

describe("one state while no mailbox is connected", () => {
  const gone = () => Response.json({ error: "invalid_grant", error_description: "Invalid email or User ID" }, { status: 400 });

  it("a removed mailbox is 'no mailbox connected', not an error each hour", async () => {
    const w = world({ token: gone() });
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, w.fetchImpl);
    expect(r.mailbox).toBe(NO_MAILBOX);
    expect(r.refused.replies).toBeUndefined();
    expect(w.sends).toHaveLength(0);
  });

  it("any other failure to read is still its own error", async () => {
    const w = world({ token: new Response("backend error", { status: 500 }) });
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, w.fetchImpl);
    expect(r.mailbox).toBeUndefined();
    expect(r.refused.replies).toBeTruthy();
  });

  it("the console says it, with the date replies are unread from", async () => {
    const desk = await apiJson("/api/outreach");
    expect(desk.status).toBe(200);
    const body = desk.body.data ?? desk.body;
    expect(body.mailbox).toBe(NO_MAILBOX);
    expect(body.replies_unread_since).toBe(SINCE);
  });
});

describe("recording that the replies were read back", () => {
  it("is refused without a note, with no mailbox, or with a removed one", async () => {
    expect((await readBack("done")).status).toBe(400);
    expect((await readBack(NOTE)).status).toBe(409);
    await connect(world({ token: Response.json({ error: "invalid_grant", error_description: "Invalid email or User ID" }, { status: 400 }) }));
    expect((await readBack(NOTE)).status).toBe(409);
    expect(await replyGap(env.DB)).toBe(SINCE);
  });

  it("is refused while a reply in the mailbox cannot be read", async () => {
    await addProspect("time2read", "stop@school.example", { state: "in_sequence", step: 1, thread_id: "th-old" });
    await connect(world({ model: "down", inbound: [{ id: "late1", threadId: "th-new", from: "stop@school.example", subject: "please stop", body: "Please take us off your list." }] }));
    const res = await readBack(NOTE);
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toMatch(/still unread/);
    expect(await replyGap(env.DB)).toBe(SINCE);
  });

  it("reads the mailbox, keeps the opt-out, records the note and ends the hold", async () => {
    await addProspect("time2read", "stop@school.example", { state: "in_sequence", step: 1, thread_id: "th-old" });
    await connect(world({ model: "unsubscribe", inbound: [{ id: "late1", threadId: "th-new", from: "stop@school.example", subject: "please stop", body: "Please take us off your list." }] }));
    const res = await readBack(NOTE);
    expect(res.status).toBe(200);
    expect(await isSuppressed(env.DB, "stop@school.example")).toBe(true);
    expect(await replyGap(env.DB)).toBeNull();
    const kept = await row<{ value: string }>(`SELECT value FROM outreach_settings WHERE key = 'replies_read_back'`);
    expect(JSON.parse(kept!.value)).toMatchObject({ since: SINCE, note: NOTE });
  });
});
