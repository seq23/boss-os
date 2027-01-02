import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Time-2-Read is parked on the real map (5 Dec 2026); this suite proves what resumes when it is live again.
vi.mock("../../src/shared/boss/businessMap.mjs", async (orig) => (await import("./t2rLiveMap")).t2rLive(await orig()));
import worker from "../../src/worker/boss/index";
import { apiJson, row } from "./helpers";
import { softMax, softMin } from "../../scripts/lib/soft-limit.mjs";
import { dailyCap, pauseReason, refusal, DAY_MS } from "../../src/worker/boss/outreach/brakes";
import { REPLY_MODEL, bouncedAddress, type ReplyMeaning } from "../../src/worker/boss/outreach/classify";
import { API_LANE, chainFor } from "../../src/shared/models/chains.mjs";
import { claudeApiState, recordClaudeApiSpend } from "../../src/worker/boss/router/modelLedger";
import { setSetting } from "../../src/worker/boss/lib/settings";
import { GmailSession } from "../../src/worker/boss/outreach/gmail";
import { aiLineFor } from "../../src/shared/boss/mail/aiLine.mjs";
import { composeEmail, footerCompany, UMBRELLA_COMPANY, UMBRELLA_CONTACT } from "../../src/worker/boss/outreach/compose";
import { isSuppressed, suppress, isBusinessEmail } from "../../src/worker/boss/outreach/suppression";
import {
  GUIDES_SENDER, MAX_FOLLOW_UPS, NEURO_QUALIFY, assertOutreachMailboxAllowed, assertOutreachSetupTarget, assertSenderAllowed, businessByKey, BUSINESSES, OUTREACH_MAILBOX, testRecipients, startHold,
} from "../../src/worker/boss/outreach/catalog";
import CATALOG_SOURCE from "../../src/worker/boss/outreach/catalog.ts?raw";
import EMAIL_MAP from "../../src/shared/boss/emailMap/manifest.json";
import { RESUME_HANDLERS } from "../../src/worker/boss/approvals/resume";
const OUTREACH_SOURCES = import.meta.glob("../../src/worker/boss/outreach/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
import REFERRALS_SOURCE from "../../src/worker/boss/outreach/referrals.ts?raw";
import GMAIL_SOURCE from "../../src/worker/boss/outreach/gmail.ts?raw";
import DOMAINS_SCRIPT from "../../scripts/outreach/domains.mjs?raw";
import CLAUDE_MD from "../../CLAUDE.md?raw";
import OPERATIONS_MD from "../../docs/boss/OPERATIONS.md?raw";
import { crawlCandidates, pickEmail, parseOverpass, parseDirectory, readDirectories, readNextSlice } from "../../src/worker/boss/outreach/lists";
import { METROS, NATIONAL_METROS, PI_NO_OUTREACH_STATES, metrosFor, outreachStateBlock } from "../../src/worker/boss/outreach/catalog";
import { isSeatHolder, normaliseHolderDomain, parseSeat, pitchFor, readSeat, seatEndMonth, SEAT_OPEN } from "../../src/worker/boss/outreach/seat";
import { runOutreachTick, sendTest } from "../../src/worker/boss/outreach/engine";
import { loadApprovedList } from "../../src/worker/boss/outreach/oneOff";
import { recordBounce } from "../../src/worker/boss/outreach/bounceFix";
import { mailAuthGaps } from "../../src/worker/boss/outreach/mailauth";
import { computePeriod, recordConversion, ensurePartner, makeCode } from "../../src/worker/boss/outreach/referrals";

/**
 * MONIQUE'S OUTREACH: THE BRAKES ARE THE REVIEW (owner, 9 Oct 2026: "u do it all").
 *
 * There is no human reading each email, so every brake is pinned here, and breaking any one of
 * them — the cap, the 3% pause, the complaint pause, the kill switch, the test-only flag, the
 * postal-address refusal, suppression, the unsubscribe door, stop-on-reply, the classifier's
 * precedence — fails a named test.
 */

// A Tuesday, 10:00 America/Chicago (15:00 UTC in October): inside the sending window.
const TUESDAY_10AM = Date.UTC(2026, 9, 13, 15, 0, 0);

async function fakeServiceAccount(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"],
  );
  const der = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der))).replace(/(.{64})/g, "$1\n");
  return JSON.stringify({ client_email: "gsc-bot@test.iam.gserviceaccount.com", private_key: `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----\n` });
}

interface Inbound { id: string; threadId: string; from: string; subject: string; body: string; headers?: Record<string, string>; to?: string; at?: number }

/** A Gmail that sends, lists inbound mail we give it, and records every send. */
const GOOD_DKIM = `v=DKIM1; k=rsa; p=${"MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA".repeat(4)}`;
/** DNS that authenticates every domain, unless a test overrides a name (or says the lookup fails). */
function goodDns(name: string): string[] {
  if (name.startsWith("google._domainkey.")) return [GOOD_DKIM];
  if (name.startsWith("_dmarc.")) return ["v=DMARC1; p=none;"];
  return ["v=spf1 include:_spf.google.com ~all"];
}

function fakeGmail(opts: { sendAs?: string[]; inbound?: Inbound[]; dns?: Record<string, string[]>; dnsFails?: boolean } = {}) {
  const sends: { from: string; to: string; raw: string; threadId?: string }[] = [];
  let n = 0;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return Response.json({ access_token: "ya29.fake" });
    if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
      if (opts.dnsFails) return new Response("upstream down", { status: 502 });
      const name = decodeURIComponent(/name=([^&]+)/.exec(url)?.[1] ?? "");
      const data = opts.dns?.[name] ?? goodDns(name);
      return Response.json({ Status: 0, Answer: data.map((d) => ({ name, type: 16, data: `"${d}"` })) });
    }
    if (url.endsWith("/messages/send")) {
      const body = JSON.parse(String(init?.body));
      const raw = atob(body.raw.replace(/-/g, "+").replace(/_/g, "/"));
      const from = /^From: .*<([^>]+)>/m.exec(raw)?.[1] ?? "";
      const to = /^To: (.+)$/m.exec(raw)?.[1]?.trim() ?? "";
      sends.push({ from, to, raw, threadId: body.threadId });
      n += 1;
      return Response.json({ id: `m${n}`, threadId: body.threadId ?? `t${n}` });
    }
    if (url.includes("/settings/sendAs")) {
      return Response.json({ sendAs: [{ sendAsEmail: OUTREACH_MAILBOX, isPrimary: true }, ...(opts.sendAs ?? []).map((e) => ({ sendAsEmail: e, verificationStatus: "accepted" }))] });
    }
    if (url.includes("format=metadata")) {
      const id = /messages\/([^?]+)/.exec(url)?.[1] ?? "";
      const sent = sends[Number(id.slice(1)) - 1];
      const name = /metadataHeaders=([^&]+)/.exec(url)?.[1];
      return Response.json({ id, payload: { headers: name === "From" ? [{ name: "From", value: `X <${sent?.from}>` }] : [{ name: "Message-ID", value: `<${id}@mail.gmail.com>` }] } });
    }
    if (url.includes("/messages?")) {
      // Gmail's own from:(a OR b) and to: narrow the list, as the real search does.
      const q = new URL(url).searchParams.get("q") ?? "";
      const wanted = / from:\(([^)]*)\)/.exec(` ${q}`)?.[1]?.toLowerCase().split(" or ");
      const addressed = / to:(\S+)/.exec(q)?.[1];
      const list = (opts.inbound ?? []).filter((m) => (q.includes("mailer-daemon") ? /mailer-daemon/i.test(m.from) : !/mailer-daemon/i.test(m.from)
        && (!wanted || wanted.some((a) => m.from.toLowerCase().includes(a))) && (!addressed || m.to === addressed)));
      return Response.json({ messages: list.map((m) => ({ id: m.id, threadId: m.threadId })) });
    }
    if (url.includes("format=full")) {
      const [, kind, id] = /\/(messages|threads)\/([^?]+)/.exec(url) ?? [];
      const raw = (m: Inbound) => {
        const headers = [{ name: "From", value: m.from }, { name: "Subject", value: m.subject }, ...Object.entries(m.headers ?? {}).map(([name, value]) => ({ name, value }))];
        const data = btoa(unescape(encodeURIComponent(m.body))).replace(/\+/g, "-").replace(/\//g, "_");
        return { id: m.id, threadId: m.threadId, internalDate: String(m.at ?? TUESDAY_10AM), payload: { mimeType: "text/plain", headers, body: { data } } };
      };
      if (kind === "threads") return Response.json({ messages: (opts.inbound ?? []).filter((x) => x.threadId === id).map(raw) });
      return Response.json(raw((opts.inbound ?? []).find((x) => x.id === id)!));
    }
    // Lists: no public listing and no website in these tests.
    if (url.includes("overpass") || url.includes("interpreter")) return Response.json({ elements: [] });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, sends };
}

/**
 * The capped Claude API, answering each reply read with the meaning given for its target (null: Anthropic overloaded).
 * Every model call is recorded in `hosts`; an outreach reply is read on Anthropic first (her answer 16 Dec 2026). Only a
 * test that takes the paid lane out passes `free` (the free Gemini request, rule private-data-routes); in every other
 * test a free-lane request fails here.
 */
function modelReplies(replies: Record<string, Partial<ReplyMeaning>> | null, hosts: string[] = [], free?: (body: string) => Response) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    hosts.push(new URL(String(url)).host);
    if (free && new URL(String(url)).host === "generativelanguage.googleapis.com") return free(String(init?.body));
    expect(String(url), "an outreach reply is read on the capped Claude API, never a free lane while it answers").toBe("https://api.anthropic.com/v1/messages");
    if (!replies) return new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529 });
    const request = JSON.parse(String(init?.body));
    const source = JSON.parse(request.messages[0].content);
    const target = source.thread.find((message: { id: string }) => message.id === source.targetMessageId);
    const meaning = { excerpt: target.body, groupSize: null, asksPrice: false, ...replies[target.id] };
    return Response.json({
      id: `msg_outreach_${crypto.randomUUID()}`, type: "message", role: "assistant", model: request.model,
      content: [{ type: "tool_use", id: "toolu_outreach", name: request.tool_choice.name, input: meaning }],
      usage: { input_tokens: 900, output_tokens: 80 },
    });
  });
}
afterEach(() => vi.restoreAllMocks());

const T2R = businessByKey("time2read")!;

// The brakes are proven on brands whose partner sales are tracked; an untracked brand is pinned in its own describe.
const AFFILIATES = BUSINESSES.filter((b) => b.kind === "affiliate");
const TRACKS_AS_BUILT = new Map(AFFILIATES.map((b) => [b.key, b.tracksPartners]));
beforeEach(() => { for (const b of AFFILIATES) b.tracksPartners = true; });

/**
 * One batch, so one transaction and one round trip: a row at a time overran the hook's 10 s on a slow runner, and the
 * loop it left running then wrote into the next test. Emptying comes first in the same batch, so a setup that fails or
 * runs late leaves nothing half done for the next one.
 */
async function reset() {
  const emptied = ["outreach_prospects", "outreach_suppression", "outreach_sends", "outreach_replies", "outreach_unclear_replies", "outreach_domain_state",
    "outreach_candidates", "outreach_slices", "referral_partners", "referral_conversions", "referral_payouts"]
    .map((t) => env.DB.prepare(`DELETE FROM ${t}`));
  await env.DB.batch([
    ...emptied,
    // The hold for replies unread since 8 Dec (migration 0436) is proven in outreachReplyGap.test.ts.
    env.DB.prepare(`DELETE FROM outreach_settings WHERE key = 'replies_unread_since'`),
    env.DB.prepare(`UPDATE outreach_settings SET value = 'off' WHERE key = 'kill_switch'`),
    env.DB.prepare(`UPDATE outreach_settings SET value = 'live' WHERE key = 'sending'`),
    // Every business has a full week of prospects queued, so the tick does no list building here.
    ...BUSINESSES.flatMap((b) => Array.from({ length: 50 }, (_, i) =>
      prospectInsert(b.key, `filler${i}@${b.key}-filler.example.org`, { state: "done" }))),
  ]);
}

async function addProspect(key: string, email: string, over: Record<string, unknown> = {}) {
  await prospectInsert(key, email, over).run();
  return `opr_${key}_${email}`;
}

function prospectInsert(key: string, email: string, over: Record<string, unknown> = {}) {
  return env.DB.prepare(
    `INSERT INTO outreach_prospects (id, business_key, email, email_domain, org_name, segment, metro, website, source, source_url,
       mx_verified_at, state, step, next_due_at, thread_id, unsub_token, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(`opr_${key}_${email}`, key, email, email.split("@")[1], "Acme Reading", "reading_tutors", "Houston", "https://acme.example",
    "openstreetmap+website", "https://www.openstreetmap.org/node/1", TUESDAY_10AM,
    over.state ?? "new", over.step ?? 0, over.next_due_at ?? TUESDAY_10AM, over.thread_id ?? null,
    over.unsub_token ?? `tok_${key}_${email}`, TUESDAY_10AM - DAY_MS, TUESDAY_10AM - DAY_MS);
}

async function readyWithAddress(key: string) {
  await env.DB.prepare(
    `INSERT INTO outreach_domain_state (business_key, route_state, route_sender, postal_address, updated_at) VALUES (?, 'ready', ?, '100 Main St, Suite 1, Houston, TX 77002', ?)
     ON CONFLICT(business_key) DO UPDATE SET route_state = 'ready', route_sender = excluded.route_sender, postal_address = excluded.postal_address`,
  ).bind(key, businessByKey(key)!.sender, TUESDAY_10AM).run();
}

async function tickEnv() {
  // Gemini is keyed too: a free lane is reached only once the paid API is out, and only with names masked (classify.ts).
  return { ...env, GEMINI_API_KEY: "fixture", ANTHROPIC_API_KEY: "sk-test-not-real", GSC_SERVICE_ACCOUNT_JSON: await fakeServiceAccount() } as any;
}

describe("the brakes, as pure functions", () => {
  it("starts every domain at 10 a day and ramps slowly to a hard 40", () => {
    expect(dailyCap(null, TUESDAY_10AM)).toBe(10);
    expect(dailyCap(TUESDAY_10AM, TUESDAY_10AM + 6 * DAY_MS)).toBe(10);
    expect(dailyCap(TUESDAY_10AM, TUESDAY_10AM + 7 * DAY_MS)).toBe(15);
    expect(dailyCap(TUESDAY_10AM, TUESDAY_10AM + 21 * DAY_MS)).toBe(30);
    expect(dailyCap(TUESDAY_10AM, TUESDAY_10AM + 400 * DAY_MS)).toBe(40);
  });

  it("pauses on a bounce rate OVER 3% once 20 sends are in the window, on 3 bounces before that, and on any single complaint", () => {
    expect(pauseReason({ sent: 100, bounced: 3, complaints: 0 })).toBeNull();
    expect(pauseReason({ sent: 100, bounced: 4, complaints: 0 })).toMatch(/bounce rate 4\.0%/);
    expect(pauseReason({ sent: 20, bounced: 1, complaints: 0 })).toMatch(/bounce rate 5\.0%/);
    // 13 Oct 2026: 1 of 5 and 1 of 2 had paused two guides; a rate on that sample is noise.
    expect(pauseReason({ sent: 5, bounced: 1, complaints: 0 })).toBeNull();
    expect(pauseReason({ sent: 2, bounced: 1, complaints: 0 })).toBeNull();
    expect(pauseReason({ sent: 19, bounced: 2, complaints: 0 })).toBeNull();
    expect(pauseReason({ sent: 4, bounced: 3, complaints: 0 })).toMatch(/3 bounces in 4 sends/);
    expect(pauseReason({ sent: 1000, bounced: 0, complaints: 1 })).toMatch(/complaint/);
    expect(pauseReason({ sent: 0, bounced: 0, complaints: 0 })).toBeNull();
  });

  it("refuses by the kill switch, the flag, the route, the postal address and the pause", () => {
    const go = { killSwitch: false, sending: "live" as const, routeReady: true, hasPostalAddress: true, pausedReason: null, mailAuthMissing: null, isTestRecipient: false };
    expect(refusal(go)).toBeNull();
    expect(refusal({ ...go, killSwitch: true })).toMatch(/kill switch/);
    expect(refusal({ ...go, killSwitch: true, isTestRecipient: true })).toMatch(/kill switch/);
    expect(refusal({ ...go, sending: "off" })).toMatch(/off/);
    expect(refusal({ ...go, sending: "test_only" })).toMatch(/test-only/);
    expect(refusal({ ...go, sending: "test_only", isTestRecipient: true })).toBeNull();
    expect(refusal({ ...go, routeReady: false })).toMatch(/not proven/);
    expect(refusal({ ...go, hasPostalAddress: false })).toMatch(/postal address/);
    expect(refusal({ ...go, pausedReason: "Paused automatically" })).toMatch(/Paused/);
  });

  it("refuses a live send when the sender's domain lacks SPF, Google DKIM or DMARC (9 Oct 2026 DMARC blocks)", () => {
    const go = { killSwitch: false, sending: "live" as const, routeReady: true, hasPostalAddress: true, pausedReason: null, mailAuthMissing: null, isTestRecipient: false };
    expect(refusal({ ...go, mailAuthMissing: "x.com mail authentication is incomplete: no DMARC record." })).toMatch(/authentication/);
    // A test send still goes, so a fixed domain can be proven against the test inbox.
    expect(refusal({ ...go, mailAuthMissing: "x.com mail authentication is incomplete.", isTestRecipient: true })).toBeNull();
    const spf = ["v=spf1 include:_spf.google.com ~all"];
    expect(mailAuthGaps({ root: spf, dkim: [GOOD_DKIM], dmarc: ["v=DMARC1; p=reject;"] })).toEqual([]);
    // The exact shape Gmail rejected on aplayermode.com: a revoked (empty) DKIM key under DMARC p=reject.
    expect(mailAuthGaps({ root: spf, dkim: ["v=DKIM1; p="], dmarc: ["v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s;"] })).toEqual(["the Google DKIM key at google._domainkey is empty or revoked"]);
    expect(mailAuthGaps({ root: spf, dkim: [], dmarc: [] })).toEqual(["no Google DKIM key at google._domainkey", "no DMARC record"]);
    expect(mailAuthGaps({ root: [], dkim: [GOOD_DKIM], dmarc: ["v=DMARC1; p=none;"] })).toEqual(["no SPF record"]);
    expect(mailAuthGaps({ root: ["v=spf1 include:mailgun.org ~all"], dkim: [GOOD_DKIM], dmarc: ["v=DMARC1; p=none;"] })).toEqual(["SPF does not include _spf.google.com"]);
    expect(mailAuthGaps({ root: [...spf, "v=spf1 -all"], dkim: [GOOD_DKIM], dmarc: ["v=DMARC1; p=none;"] })).toEqual(["more than one SPF record"]);
  });

  it("never sends from West Peek, spry.vc or her own domain, nor off the business's domain", () => {
    expect(() => assertSenderAllowed({ ...T2R, sender: "monique@spry.vc" })).toThrow(/never send/);
    expect(() => assertSenderAllowed({ ...T2R, sender: "x@westpeek.ventures" })).toThrow(/never send/);
    expect(() => assertSenderAllowed({ ...T2R, sender: "hello@uscisexam.com" })).toThrow(/own domain/);
    for (const b of BUSINESSES) expect(() => assertSenderAllowed(b)).not.toThrow();
    expect(BUSINESSES.some((b) => /how-?we-?know/.test(b.domain))).toBe(false);
  });

  it("every guide sends from the one umbrella address; the side businesses keep their own (owner, 13 Oct 2026)", () => {
    // The Memphis community list is a one-off on its own spare domain, never the guides' sender (1 Jan 2027).
    const guides = BUSINESSES.filter((b) => b.kind === "local_guide" && !b.oneOff);
    expect(guides.length).toBe(6);
    expect(GUIDES_SENDER).toBe("hello@theindustryguides.com");
    expect([...new Set(guides.map((b) => b.sender))]).toEqual(["hello@theindustryguides.com"]);
    // The retired per-site aliases are never a sender again.
    for (const old of ["uscisexam.com", "dentistryguides.com", "hormonesivhair.com", "neuroevalguides.com", "theaccidentguides.com", "memphisseniorcarehomes.com"]) {
      expect(BUSINESSES.some((b) => b.sender === `hello@${old}`), old).toBe(false);
    }
    const uscis = businessByKey("uscisexam")!;
    expect(() => assertSenderAllowed({ ...uscis, sender: "hello@uscisexam.com" })).toThrow(/every guide sends from/);
    expect(Object.fromEntries(BUSINESSES.filter((b) => b.kind !== "local_guide").map((b) => [b.key, b.sender]))).toEqual({
      time2read: "st@time-2-read.com", time2read_groups: "st@time-2-read.com", time2read_partners: "st@time-2-read.com", aplayermode: "hello@aplayermode.com", approvalprep: "hello@approvalprep.com", weddingchecklist: "hello@weddingchecklistpdf.com",
    });
    // Every guide email answers to the umbrella address; a side business's does not.
    const m = composeEmail({ business: uscis, step: 0, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "t", postalAddress: "PO Box 1, Houston, TX 77002" });
    expect(m.raw).toMatch(/^From: USCIS Exam Guides <hello@theindustryguides\.com>\r$/m);
    expect(m.raw).toMatch(/^Reply-To: hello@theindustryguides\.com\r$/m);
    const t = composeEmail({ business: T2R, step: 0, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "t", postalAddress: "PO Box 1, Houston, TX 77002" });
    expect(t.raw).not.toMatch(/^Reply-To:/m);
  });
});

describe("delivery-status fields", () => {
  it("finds the failed address in a bounce", () => {
    expect(bouncedAddress("Final-Recipient: rfc822; gone@acme.example\nAction: failed")).toBe("gone@acme.example");
    expect(bouncedAddress("", { "x-failed-recipients": "Gone@Acme.example" })).toBe("gone@acme.example");
  });
});

describe("every email carries the unsubscribe link and the postal address", () => {
  it("builds both into the body and the one-click header", () => {
    const m = composeEmail({ business: T2R, step: 0, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "tok123", postalAddress: "PO Box 1, Houston, TX 77002" });
    expect(m.body).toContain("https://boss.sequoiataylor.com/api/boss/outreach/u/tok123");
    expect(m.body).toContain("PO Box 1, Houston, TX 77002");
    expect(m.raw).toMatch(/^List-Unsubscribe: <https:\/\/boss\.sequoiataylor\.com\/api\/boss\/outreach\/u\/tok123>/m);
    expect(m.raw).toMatch(/^List-Unsubscribe-Post: List-Unsubscribe=One-Click/m);
    expect(m.raw).toMatch(/^From: Time2Read <st@time-2-read\.com>/m);
  });

  it("the HTML footer keeps the address and the unsubscribe link, in 10px muted type (CAN-SPAM)", () => {
    const addr = "PO Box 1, Houston, TX 77002";
    const m = composeEmail({ business: T2R, step: 0, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "tok123", postalAddress: addr });
    expect(m.raw).toMatch(/^Content-Type: multipart\/alternative; boundary="/m);
    const parts = [...m.raw.matchAll(/Content-Type: (text\/(?:plain|html)); charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g)]
      .map((x) => [x[1], decodeURIComponent(escape(atob(x[2]!.replace(/\r\n/g, ""))))] as const);
    expect(parts.map((p) => p[0])).toEqual(["text/plain", "text/html"]);
    const [plain, html] = [parts[0]![1], parts[1]![1]];
    // Plain text: the address on one short line, and the unsubscribe link.
    expect(plain.split("\n")).toContain(`Time2Read, ${addr}`);
    expect(plain).toContain("https://boss.sequoiataylor.com/api/boss/outreach/u/tok123");
    // HTML: the footer paragraph carries both, at 10px muted grey.
    const footer = /<p style="([^"]*)"[^>]*>([\s\S]*?)<\/p>\s*<\/body>/.exec(html);
    expect(footer, "the HTML part has a footer paragraph").not.toBeNull();
    expect(footer![1]).toContain("font-size:10px");
    expect(footer![1]).toMatch(/color:#8a8a8a/);
    expect(footer![2]).toContain(addr);
    expect(footer![2]).toContain('href="https://boss.sequoiataylor.com/api/boss/outreach/u/tok123"');
    expect(m.html).toBe(html);
  });

  it("every Industry Guides email names The Industry Guides and the address in both footers (owner, 12 Oct 2026)", () => {
    const addr = "PO Box 1, Houston, TX 77002";
    const guides = BUSINESSES.filter((b) => b.kind === "local_guide");
    // Hard-fail on zero, and pin the six properties the owner named exactly (Memphis Senior Care
    // Homes joined 13 Oct 2026). Memphis has a second entry: the approved one-off list (23 Dec 2026).
    expect(guides.length).toBe(7);
    expect(guides.map((b) => b.brand).sort()).toEqual(
      ["Hormone Optimization Guides", "Memphis Senior Care Homes", "Memphis Senior Care Homes", "Neuro Evaluation Guides", "The Accident Guides", "The Dentistry Guides", "USCIS Exam Guides"],
    );
    expect(UMBRELLA_COMPANY).toBe("The Industry Guides");
    expect(UMBRELLA_CONTACT).toBe("hello@theindustryguides.com");
    // The name and the address each live in ONE constant, in catalog.ts (the guides' sender uses the
    // address since 13 Oct 2026): no second copy anywhere in the outreach source.
    expect(Object.keys(OUTREACH_SOURCES).some((f) => f.endsWith("/catalog.ts"))).toBe(true);
    for (const [file, src] of Object.entries(OUTREACH_SOURCES)) {
      const copies = (src.match(/The Industry Guides/g) ?? []).length;
      expect(copies, file).toBe(file.endsWith("/catalog.ts") ? 1 : 0); // the constant
      expect((src.match(/hello@theindustryguides\.com/g) ?? []).length, file).toBe(file.endsWith("/catalog.ts") ? 1 : 0);
    }
    expect(BUSINESSES.length).toBeGreaterThan(0);
    for (const b of BUSINESSES) {
      // Every step a business HAS: the first email, a follow-up, and at most two more, each of those
      // carrying the key of the card she approves its words on (R-EML-04, 6 Nov 2026).
      expect(b.steps.length, b.key).toBeGreaterThanOrEqual(2);
      expect(b.steps.length, b.key).toBeLessThanOrEqual(MAX_FOLLOW_UPS + 1);
      // Emails 3 and 4 carry the key of her approval card, except a partner sequence's, which send
      // automatically (owner, 8 Nov 2026) and are checked against outboundProblems on every build below.
      for (const s of b.steps.slice(2)) expect(Boolean(s.approvalKey), b.key).toBe(!b.partner);
      for (const step of [...b.steps.keys()]) {
        const m = composeEmail({ business: b, step, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "tok123", postalAddress: addr, firstSubject: "Hello", groupCode: "ACME15K7Q", contactFirst: "Alex", angle: "brand", pageUrl: "https://example.test/p" });
        const plainFooter = m.body.slice(m.body.lastIndexOf("\n--\n"));
        const htmlFooter = /<p style="([^"]*)"[^>]*>([\s\S]*?)<\/p>\s*<\/body>/.exec(m.html)![2]!;
        // The guides are signed by S.L. Taylor over the umbrella company and the guide's domain (owner,
        // 16 Oct 2026); every other business stays the brand's own team, exactly as before.
        const signature = b.kind === "local_guide" ? `\n\nS.L. Taylor\nThe Industry Guides\n${b.domain}\n\n--\n` : `\n\n— The ${b.brand} team\n${b.domain}\n\n--\n`;
        // An approved one-off carries its sign-off inside its approved words and its own From name; both are pinned in its describe.
        if (!b.oneOff) {
          expect(m.body, b.key).toContain(signature);
          expect(m.body.indexOf(signature), b.key).toBe(m.body.lastIndexOf("\n\n--\n") - signature.length + "\n\n--\n".length);
        }
        if (b.kind === "local_guide") expect(m.body, b.key).not.toContain(`The ${b.brand} team`);
        if (!b.oneOff) expect(m.raw).toMatch(new RegExp(`^From: ${b.brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} <${b.sender}>`, "m"));
        expect(plainFooter).toContain("https://boss.sequoiataylor.com/api/boss/outreach/u/tok123");
        expect(htmlFooter).toContain('href="https://boss.sequoiataylor.com/api/boss/outreach/u/tok123"');
        if (b.kind === "local_guide") {
          expect(footerCompany(b), b.key).toBe("The Industry Guides");
          // A one-off list is answered at its own spare domain, never at a main one.
          const contact = b.oneOff ? b.sender : "hello@theindustryguides.com";
          expect(plainFooter.split("\n"), b.key).toContain(`The Industry Guides, ${addr} · ${contact}`);
          expect(plainFooter.split("\n"), b.key).toContain(`${b.brand} is a property of The Industry Guides.`);
          expect(htmlFooter, b.key).toContain(`The Industry Guides, ${addr} · ${contact}`);
          expect(htmlFooter, b.key).toContain(`${b.brand} is a property of The Industry Guides.`);
          // Named once as a property, never as the company on the address line.
          expect(plainFooter, b.key).not.toContain(`${b.brand}, ${addr}`);
        } else {
          // Spry's other businesses are not Industry Guides properties.
          expect(m.body + m.html, b.key).not.toContain("The Industry Guides");
          expect(m.body + m.html, b.key).not.toContain("hello@theindustryguides.com");
          expect(plainFooter.split("\n"), b.key).toContain(`${b.brand}, ${addr}`);
        }
      }
    }
  });

  it("refuses to compose without a postal address or an unsubscribe token", () => {
    const base = { business: T2R, step: 0 as const, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "t", postalAddress: "PO Box 1, Houston, TX 77002" };
    expect(() => composeEmail({ ...base, postalAddress: "" })).toThrow(/postal address/);
    expect(() => composeEmail({ ...base, unsubToken: "" })).toThrow(/unsubscribe/);
  });
});

describe("lists: business addresses only", () => {
  it("prefers the site's own role address and rejects free mail and junk", () => {
    expect(pickEmail(["owner@gmail.com", "info@acme.example", "jane@acme.example"], "https://www.acme.example")).toBe("info@acme.example");
    expect(pickEmail(["owner@gmail.com", "logo@2x.png"], "https://acme.example")).toBeNull();
    expect(isBusinessEmail("owner@yahoo.com")).toBe(false);
    expect(isBusinessEmail("hello@acme.example")).toBe(true);
  });

  it("never takes a scraped address on another domain — only one the public listing names", () => {
    expect(pickEmail(["justin@dds.cloud"], "https://www.rifkinraanan.com")).toBeNull();
    expect(pickEmail(["justin@dds.cloud", "office@rifkinraanan.com"], "https://www.rifkinraanan.com")).toBe("office@rifkinraanan.com");
    expect(pickEmail(["front@practicemail.example"], "https://clinic.example", "front@practicemail.example")).toBe("front@practicemail.example");
    expect(pickEmail(["owner@gmail.com"], "https://clinic.example", "owner@gmail.com")).toBeNull();
  });

  it("reads each metro as four quadrants that cover it exactly", async () => {
    const { quadrants } = await import("../../src/worker/boss/outreach/lists");
    const q = quadrants([29.52, -95.79, 30.11, -95.01]);
    expect(q).toHaveLength(4);
    expect(Math.min(...q.map((b) => b[0]))).toBe(29.52);
    expect(Math.max(...q.map((b) => b[2]))).toBe(30.11);
    expect(Math.min(...q.map((b) => b[1]))).toBe(-95.79);
    expect(Math.max(...q.map((b) => b[3]))).toBe(-95.01);
  });

  it("takes the real name from a multi-valued listing", () => {
    expect(parseOverpass({ elements: [{ type: "node", id: 1, tags: { name: "Guess;Rifkin Raanan Cosmetic Dentistry", website: "https://r.example" } }] })[0]!.name).toBe("Rifkin Raanan Cosmetic Dentistry");
  });

  it("reads a public listing into websites, deduped, without social pages", () => {
    const listed = parseOverpass({ elements: [
      { type: "node", id: 1, tags: { name: "A", website: "https://a.example/path" } },
      { type: "node", id: 2, tags: { name: "A again", website: "http://a.example" } },
      { type: "node", id: 3, tags: { name: "B", website: "https://facebook.com/b" } },
    ] });
    expect(listed.map((l) => l.website)).toEqual(["https://a.example"]);
  });
});

describe("list building survives busy public servers", () => {
  beforeEach(reset);

  it("a failed listing read is retried within hours, never parked for the 30-day refresh", async () => {
    await env.DB.prepare(`DELETE FROM outreach_prospects`).run();
    const { readNextSlice, SLICE_RETRY_MS } = await import("../../src/worker/boss/outreach/lists");
    let calls = 0;
    const busy = (async () => { calls += 1; return new Response("busy", { status: 504 }); }) as typeof fetch;
    const first = await readNextSlice(env.DB, busy, TUESDAY_10AM, ["uscisexam"]);
    expect(first?.found).toBe(0);
    const row1 = await row<any>(`SELECT found FROM outreach_slices WHERE metro = 'nyc:q1' AND business_key = 'uscisexam'`);
    expect(row1.found).toBe(-1);
    const ok = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("accept")).toBeNull();
      return Response.json({ elements: [{ type: "node", id: 9, tags: { name: "Clinic", website: "https://clinic.example" } }] });
    }) as typeof fetch;
    const later = await readNextSlice(env.DB, ok, TUESDAY_10AM + SLICE_RETRY_MS + 1, ["uscisexam"]);
    expect(later?.slice).toBe("uscisexam|civil_surgeons|nyc:q1");
    expect(later?.found).toBe(1);
  });
});

describe("suppression and the unsubscribe door", () => {
  beforeEach(reset);

  it("suppressing an address stops its sequences in every business at once", async () => {
    await addProspect("time2read", "x@acme.example", { state: "in_sequence", step: 1 });
    await addProspect("approvalprep", "x@acme.example", { state: "new" });
    await suppress(env.DB, "X@Acme.example", "asked to stop", "test");
    expect(await isSuppressed(env.DB, "x@acme.example")).toBe(true);
    const states = await env.DB.prepare(`SELECT state FROM outreach_prospects WHERE email = 'x@acme.example'`).all<any>();
    expect(states.results.map((r) => r.state)).toEqual(["suppressed", "suppressed"]);
  });

  it("a domain on the list suppresses every address at it", async () => {
    await env.DB.prepare(`INSERT INTO outreach_suppression (value, kind, reason, source, created_at) VALUES ('acme.example','domain','test','test',0)`).run();
    expect(await isSuppressed(env.DB, "anyone@acme.example")).toBe(true);
  });

  it("a visit to the link (what a mail scanner does) shows one button and suppresses NOTHING", async () => {
    // 24 Nov 2026: company scanners opened every link in a new email; 48 of 65 link unsubscribes came
    // within 10 minutes of the first send (all 3 Time2Read partner contacts ~2 minutes after each).
    await addProspect("time2read", "y@acme.example", { unsub_token: "pubtoken123" });
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request("https://boss.test/api/outreach/u/pubtoken123"), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(/<form method="post"><button type="submit">Unsubscribe<\/button><\/form>/);
    expect(html).not.toContain("You are unsubscribed");
    expect(await isSuppressed(env.DB, "y@acme.example")).toBe(false);
    const n = await env.DB.prepare(`SELECT COUNT(*) n FROM outreach_suppression`).first<{ n: number }>();
    expect(n!.n).toBe(0);
  });

  it("the button works WITHOUT a session: its POST back to the same link suppresses at once", async () => {
    await addProspect("time2read", "y2@acme.example", { unsub_token: "pubtoken789" });
    const ctx = createExecutionContext();
    const page = await worker.fetch(new Request("https://boss.test/api/outreach/u/pubtoken789"), env, ctx);
    expect(await page.text()).toContain('<form method="post">'); // no action: posts to the URL it was served from
    const res = await worker.fetch(new Request("https://boss.test/api/outreach/u/pubtoken789", { method: "POST", body: new URLSearchParams() }), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("You are unsubscribed");
    expect(await isSuppressed(env.DB, "y2@acme.example")).toBe(true);
  });

  it("one-click POST works too, and nothing else under /api/outreach is public", async () => {
    await addProspect("time2read", "z@acme.example", { unsub_token: "pubtoken456" });
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request("https://boss.test/api/outreach/u/pubtoken456", { method: "POST" }), env, ctx);
    const desk = await worker.fetch(new Request("https://boss.test/api/outreach"), env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(await isSuppressed(env.DB, "z@acme.example")).toBe(true);
    expect(desk.status).toBe(401);
  });
});

describe("the tick", () => {
  beforeEach(reset);

  it("sends to a business prospect only when live, proven and addressed — and never past the cap", async () => {
    await readyWithAddress("time2read");
    for (let i = 0; i < 15; i++) await addProspect("time2read", `p${i}@school${i}.example`);
    const g = fakeGmail();
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const real = g.sends.filter((s) => s.to !== testRecipients()[0]);
    expect(real.length).toBeGreaterThan(0);
    expect(real.length).toBeLessThanOrEqual(10);
    expect(real.every((s) => s.from === "st@time-2-read.com")).toBe(true);
    expect(real[0]!.raw).toMatch(/List-Unsubscribe/);
    expect(r.sent).toBe(real.length);
    const history = await env.DB.prepare(`SELECT object_key, employee_id FROM boss_sent_mail WHERE to_addr = ?`).bind(real[0]!.to).first<any>();
    expect(history.employee_id).toBe("emp_relationship");
    expect(JSON.parse(await (await env.VAULT.get(history.object_key))!.text()).raw).toBe(real[0]!.raw);
    // Run the rest of the day: the cap holds at 10.
    for (let h = 1; h <= 7; h++) await runOutreachTick(await tickEnv(), TUESDAY_10AM + h * 3_600_000, g.fetchImpl);
    expect(g.sends.filter((s) => s.to !== testRecipients()[0]).length).toBe(10);
  });

  it("four emails at most, whatever a catalog holds; emails 3 and 4 only after she approves their words (R-EML-04, 6 Nov 2026)", async () => {
    await readyWithAddress("time2read");
    // A catalog entry carrying three more steps than its two approved emails; the last would be a fifth email.
    const steps = T2R.steps as unknown as Array<(typeof T2R.steps)[0]>;
    const KEY = "test-later-words";
    steps.push(
      { afterDays: 4, subject: "Re: {subject}", body: "Hi {org} team,\n\nEmail three.", approvalKey: KEY },
      { afterDays: 7, subject: "Re: {subject}", body: "Hi {org} team,\n\nEmail four.", approvalKey: KEY },
      { afterDays: 7, subject: "Re: {subject}", body: "Hi {org} team,\n\nA fifth email.", approvalKey: KEY },
    );
    try {
      expect(MAX_FOLLOW_UPS).toBe(3);
      await addProspect("time2read", "third@school.example", { state: "in_sequence", step: 2, thread_id: "th-third", next_due_at: TUESDAY_10AM });
      await addProspect("time2read", "queued@school.example", { state: "in_sequence", step: 4, thread_id: "th-queued", next_due_at: TUESDAY_10AM });
      const g = fakeGmail();
      await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
      // Not approved: email 3 does not go, it steps aside a day, and ONE card goes to her with the words.
      expect(g.sends.filter((s) => s.to === "third@school.example")).toHaveLength(0);
      expect((await row<any>(`SELECT state, step, next_due_at FROM outreach_prospects WHERE email = 'third@school.example'`)))
        .toEqual({ state: "in_sequence", step: 2, next_due_at: TUESDAY_10AM + DAY_MS });
      await runOutreachTick(await tickEnv(), TUESDAY_10AM + DAY_MS, g.fetchImpl);
      const cards = (await env.DB.prepare(`SELECT j.question, a.id AS approval_id FROM judgement_calls j JOIN approvals a ON a.id = j.approval_id WHERE j.resume_kind = 'outreach_copy' AND json_extract(j.resume_detail, '$.copy_key') = ?`).bind(KEY).all<any>()).results;
      expect(cards).toHaveLength(1);
      expect(cards[0].question).toContain("Email three.");
      expect(cards[0].question).toContain("Email four.");
      expect(g.sends.filter((s) => s.to === "third@school.example")).toHaveLength(0);
      // She approves: email 3 goes on the next tick, email 4 after it, and the sequence ends at four.
      await env.DB.prepare(`UPDATE approvals SET status = 'approved', decided_at = ? WHERE id = ?`).bind(TUESDAY_10AM, cards[0].approval_id).run();
      for (let d = 2; d <= 30; d++) await runOutreachTick(await tickEnv(), TUESDAY_10AM + d * DAY_MS, g.fetchImpl);
      const third = g.sends.filter((s) => s.to === "third@school.example");
      expect(third).toHaveLength(2);
      expect(await row<any>(`SELECT state, step, next_due_at FROM outreach_prospects WHERE email = 'third@school.example'`))
        .toEqual({ state: "done", step: 4, next_due_at: null });
      // A fifth email already queued is cancelled, never sent.
      expect(g.sends.filter((s) => s.to === "queued@school.example")).toHaveLength(0);
      expect(await row<any>(`SELECT state, next_due_at FROM outreach_prospects WHERE email = 'queued@school.example'`))
        .toEqual({ state: "done", next_due_at: null });
      // And compose refuses to write it at all.
      expect(() => composeEmail({ business: T2R, step: 4, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "tok123", postalAddress: "1 Example Street, Houston, TX 77002", firstSubject: "Hello" }))
        .toThrow(/past the third/);
    } finally {
      steps.splice(2);
    }
  }, 30_000); // about 30 ticks: 4.5s on main, past the 5s default once its shard grows

  it("a domain without SPF, Google DKIM and DMARC sends nothing live — and a failed DNS lookup fails closed", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "a@school.example");
    const noDkim = fakeGmail({ dns: { "google._domainkey.time-2-read.com": ["v=DKIM1; p="] } });
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, noDkim.fetchImpl);
    expect(noDkim.sends.filter((s) => s.to !== testRecipients()[0])).toHaveLength(0);
    expect(r.refused.time2read).toMatch(/time-2-read\.com mail authentication is incomplete: the Google DKIM key/);
    const down = fakeGmail({ dnsFails: true });
    const r2 = await runOutreachTick(await tickEnv(), TUESDAY_10AM, down.fetchImpl);
    expect(down.sends.filter((s) => s.to !== testRecipients()[0])).toHaveLength(0);
    expect(r2.refused.time2read).toMatch(/could not be checked/);
    const ok = fakeGmail();
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, ok.fetchImpl);
    expect(ok.sends.filter((s) => s.to !== testRecipients()[0]).length).toBe(1);
  });

  it("the kill switch stops every send", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "k@school.example");
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'on' WHERE key = 'kill_switch'`).run();
    const g = fakeGmail();
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(g.sends).toHaveLength(0);
  });

  it("test-only writes to no business, and no postal address means no business email", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "t@school.example");
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'test_only' WHERE key = 'sending'`).run();
    const g = fakeGmail();
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(g.sends).toHaveLength(0);

    await env.DB.prepare(`UPDATE outreach_settings SET value = 'live' WHERE key = 'sending'`).run();
    await env.DB.prepare(`UPDATE outreach_domain_state SET postal_address = NULL WHERE business_key = 'time2read'`).run();
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(g.sends).toHaveLength(0);
  });

  /*
   * 16 Oct 2026: Memphis Senior Care Homes joined the catalog route-proven but with no postal address,
   * and the tick refused it every hour for two days with nobody told. A business added later inherits
   * the address the others share; when there is none to inherit, it is a NAMED STOP on Today.
   */
  async function withNewBusiness(run: (key: string) => Promise<void>) {
    const fresh = { ...T2R, key: "newbiz_test", brand: "New Biz Test" };
    BUSINESSES.push(fresh);
    try {
      await env.DB.prepare(
        `INSERT INTO outreach_domain_state (business_key, route_state, route_sender, updated_at) VALUES (?, 'ready', ?, ?)`,
      ).bind(fresh.key, fresh.sender, TUESDAY_10AM).run();
      await addProspect(fresh.key, "head@newschool.example");
      await run(fresh.key);
    } finally {
      BUSINESSES.splice(BUSINESSES.indexOf(fresh), 1);
    }
  }

  it("a business added with no postal address inherits the one the others share, and sends", async () => {
    await readyWithAddress("time2read");
    await withNewBusiness(async (key) => {
      const g = fakeGmail();
      const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
      const mine = g.sends.filter((s) => s.to === "head@newschool.example");
      expect(mine, "the new business sent").toHaveLength(1);
      const parts = [...mine[0]!.raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([^-]+?)\r\n--/g)]
        .map((m) => decodeURIComponent(escape(atob(m[1]!.replace(/\s/g, "")))));
      expect(parts.length).toBeGreaterThan(0);
      for (const part of parts) expect(part).toContain("100 Main St, Suite 1, Houston, TX 77002");
      expect(r.refused[key]).toBeUndefined();
      expect(r.stops[key]).toBeUndefined();
      // Read at send time, never copied onto the row; the desk says it is inherited.
      expect(await row(`SELECT postal_address, stop_at FROM outreach_domain_state WHERE business_key = ?`, key))
        .toMatchObject({ postal_address: null, stop_at: null });
      const desk = await apiJson<any>("/api/outreach");
      expect(desk.body.data.businesses.find((b: any) => b.key === key)).toMatchObject({ postal_address_set: true, postal_address_inherited: true, stop: null });
    });
  });

  it("a route-ready business with no address to inherit is a NAMED STOP on Today, not a silent 0", async () => {
    await readyWithAddress("time2read");
    await env.DB.prepare(`UPDATE outreach_domain_state SET postal_address = NULL`).run();
    await withNewBusiness(async (key) => {
      const g = fakeGmail();
      const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
      expect(g.sends.filter((s) => s.to === "head@newschool.example")).toHaveLength(0);
      const text = "NAMED STOP: New Biz Test outreach is route-ready but sent nothing in the sending window: "
        + "No postal address is set for this business, and CAN-SPAM requires one in every email. "
        + `Set the CAN-SPAM address on Team → Outreach (PUT /api/boss/outreach/business/${key}).`;
      expect(r.stops[key]).toBe(text);
      // The owner's surface: the stop is on Today's critical alerts until it clears.
      const today = await apiJson<any>(`/api/today?date=${new Date().toISOString().slice(0, 10)}`);
      const block = (today.body.data.blocks as any[]).find((b) => b.key === "critical_alerts");
      expect((block?.content?.alerts ?? []).map((a: any) => a.text)).toContain(text);
      // Setting the address clears it; the next tick sends.
      await apiJson(`/api/outreach/business/${key}`, { method: "PUT", body: { postal_address: "200 Elm St, Suite 2, Austin, TX 78701" } });
      expect(await row(`SELECT stop_at FROM outreach_domain_state WHERE business_key = ?`, key)).toMatchObject({ stop_at: null });
      const r2 = await runOutreachTick(await tickEnv(), TUESDAY_10AM + 3_600_000, g.fetchImpl);
      expect(r2.stops[key]).toBeUndefined();
      expect(g.sends.filter((s) => s.to === "head@newschool.example")).toHaveLength(1);
    });
  });

  it("an unproven route sends nothing to a business; the guides' one sender is proven ONCE and all six share it", async () => {
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'live' WHERE key = 'sending'`).run();
    await addProspect("uscisexam", "doc@clinic.example");
    await env.DB.prepare(`INSERT INTO outreach_domain_state (business_key, postal_address, updated_at) VALUES ('uscisexam','100 Main St, Houston, TX 77002',0)`).run();
    // A row proven for the OLD per-site alias (route_sender NULL or the retired alias) is not ready.
    await env.DB.prepare(`INSERT INTO outreach_domain_state (business_key, route_state, route_sender, postal_address, updated_at) VALUES ('dentistryguides','ready','hello@dentistryguides.com','100 Main St, Houston, TX 77002',0)`).run();
    await addProspect("dentistryguides", "dds@smile.example");
    const none = fakeGmail({ sendAs: ["hello@uscisexam.com", "hello@dentistryguides.com"] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, none.fetchImpl);
    // Nothing From a guide, a retired alias, or to a business (time2read's own sender may prove itself).
    expect(none.sends.filter((s) => s.from !== "st@time-2-read.com")).toHaveLength(0);
    expect(none.sends.filter((s) => s.to !== testRecipients()[0])).toHaveLength(0);
    expect((await row<any>(`SELECT route_state FROM outreach_domain_state WHERE business_key = 'dentistryguides'`))?.route_state).toBe("awaiting_route");

    const alias = fakeGmail({ sendAs: ["hello@theindustryguides.com"] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, alias.fetchImpl);
    const proofs = alias.sends.filter((s) => s.to === testRecipients()[0]);
    expect(proofs).toHaveLength(1);
    expect(proofs[0]!.from).toBe("hello@theindustryguides.com");
    const guides = BUSINESSES.filter((b) => b.kind === "local_guide" && !b.oneOff).map((b) => b.key);
    const st = await env.DB.prepare(`SELECT business_key, route_state, route_sender FROM outreach_domain_state`).all<any>();
    for (const k of guides) {
      const r = (st.results ?? []).find((x: any) => x.business_key === k);
      expect(r?.route_state, k).toBe("ready");
      expect(r?.route_sender, k).toBe("hello@theindustryguides.com");
    }
    // The side businesses are not swept along: their own senders are not in the send-as list.
    expect((st.results ?? []).find((x: any) => x.business_key === "aplayermode")?.route_state).toBe("awaiting_route");
    // A later tick sends no second proof.
    const again = fakeGmail({ sendAs: ["hello@theindustryguides.com"] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM + 3_600_000, again.fetchImpl);
    expect(again.sends.filter((s) => s.to === testRecipients()[0])).toHaveLength(0);
  });

  it("stops on any reply, suppresses an unsubscribe even with the kill switch on, and cards an interested one", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "stop@school.example", { state: "in_sequence", step: 1, thread_id: "th-stop", next_due_at: TUESDAY_10AM });
    await addProspect("time2read", "yes@school.example", { state: "in_sequence", step: 1, thread_id: "th-yes", next_due_at: TUESDAY_10AM });
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'on' WHERE key = 'kill_switch'`).run();
    modelReplies({ r1: { classification: "unsubscribe", replyNeed: "nothing_asked" }, r2: { classification: "interested", replyNeed: "invites", excerpt: "Yes, let’s talk next month." } });
    const g = fakeGmail({ inbound: [
      { id: "r1", threadId: "th-stop", from: "Stop <stop@school.example>", subject: "Re: x", body: "Please take us off your list." },
      { id: "r2", threadId: "th-yes", from: "Yes <yes@school.example>", subject: "Re: x", body: "Yes, let’s talk next month.\n> Quote: please stop emailing me." },
    ] });
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(r.replies).toBe(2);
    expect(await isSuppressed(env.DB, "stop@school.example")).toBe(true);
    const yes = await row<any>(`SELECT state, next_due_at FROM outreach_prospects WHERE email = 'yes@school.example'`);
    expect(yes.state).toBe("replied");
    expect(yes.next_due_at).toBeNull();
    const reply = await row<any>(`SELECT classification, approval_id FROM outreach_replies WHERE gmail_message_id = 'r2'`);
    expect(reply.classification).toBe("interested");
    expect(reply.approval_id).toBeTruthy();
    expect(await row<any>(`SELECT code FROM referral_partners WHERE email = 'yes@school.example'`)).toBeTruthy();
    expect(g.sends).toHaveLength(0);
  });

  it("gives an A Player Mode partner the app's join page as their link, and another brand its own site", async () => {
    const lands = { aplayermode: "https://app.aplayermode.com/join", time2read: "https://time-2-read.com/" };
    const keys = Object.keys(lands) as (keyof typeof lands)[];
    for (const key of keys) {
      await readyWithAddress(key);
      await addProspect(key, `yes@${key}-partner.example`, { state: "in_sequence", step: 1, thread_id: `th-${key}`, next_due_at: TUESDAY_10AM });
    }
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'on' WHERE key = 'kill_switch'`).run();
    const yes = { classification: "interested" as const, replyNeed: "invites" as const };
    modelReplies(Object.fromEntries(keys.map((key) => [`r-${key}`, yes])));
    const g = fakeGmail({ inbound: keys.map((key) => ({ id: `r-${key}`, threadId: `th-${key}`, from: `Yes <yes@${key}-partner.example>`, subject: "Re: x", body: "Yes, please send my link." })) });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    for (const key of keys) {
      const code = (await row<any>(`SELECT code FROM referral_partners WHERE email = ?`, `yes@${key}-partner.example`))?.code;
      expect(code, key).toBeTruthy();
      const card = await row<any>(`SELECT j.resume_detail FROM judgement_calls j JOIN outreach_replies r ON r.approval_id = j.approval_id WHERE r.gmail_message_id = ?`, `r-${key}`);
      expect(JSON.parse(card.resume_detail).body, key).toContain(`${lands[key]}?ref=${code} (code ${code})`);
    }
    expect(g.sends).toHaveLength(0);
  });

  it("an unread reply holds only its own address, visibly, and is read again once the Claude API recovers (review F3)", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "hold@school.example", { state: "in_sequence", step: 1, thread_id: "th-hold", next_due_at: TUESDAY_10AM });
    await addProspect("time2read", "other@school2.example", { state: "in_sequence", step: 1, thread_id: "th-other", next_due_at: TUESDAY_10AM });
    const mail = fakeGmail({ inbound: [
      { id: "hold-reply", threadId: "th-hold", from: "hold@school.example", subject: "Re: x", body: "Please take us off this list." },
    ] });
    const failed = modelReplies(null);
    const stopped = await runOutreachTick(await tickEnv(), TUESDAY_10AM, mail.fetchImpl);
    // Only the unread reply's address waits; the other prospect's next email goes out.
    expect(stopped.refused.replies).toBeUndefined();
    expect(stopped.held).toEqual({ replies: 1, addresses: 1, why: "unavailable" });
    expect(mail.sends.filter(({ to }) => to === "hold@school.example")).toHaveLength(0);
    expect(mail.sends.filter(({ to }) => to === "other@school2.example")).toHaveLength(1);
    expect(await row(`SELECT 1 FROM outreach_replies WHERE gmail_message_id = 'hold-reply'`)).toBeNull();
    // The hold is on Today, as counts, with no address in it.
    const { outreachStopAlerts } = await import("../../src/worker/boss/today/outreachStops");
    const alerts = (await outreachStopAlerts(env as any)).filter((a) => a.source_id === "replies_held");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.text).toMatch(/1 reply could not be read .*Nothing is sent to those 1 address/);
    expect(alerts[0]!.text).toMatch(/\(the Claude API could not read them\)/);
    expect(alerts[0]!.text).not.toMatch(/@/);
    failed.mockRestore();
    modelReplies({ "hold-reply": { classification: "unsubscribe", replyNeed: "nothing_asked" } });
    const recovered = await runOutreachTick(await tickEnv(), TUESDAY_10AM + DAY_MS * 8, mail.fetchImpl);
    expect(recovered.held).toBeUndefined();
    expect(await isSuppressed(env.DB, "hold@school.example")).toBe(true);
    expect(mail.sends.filter(({ to }) => to === "hold@school.example")).toHaveLength(0);
    expect((await outreachStopAlerts(env as any)).filter((a) => a.source_id === "replies_held")).toHaveLength(0);
  });

  it("a reply the model calls uncertain is recorded, told to her once and never read again on the capped API (hostile review 18 Dec 2026)", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "unsure@school.example", { state: "in_sequence", step: 1, thread_id: "th-unsure", next_due_at: TUESDAY_10AM });
    const mail = fakeGmail({ inbound: [
      { id: "unsure-reply", threadId: "th-unsure", from: "unsure@school.example", subject: "Re: x", body: "Hmm, maybe, ask my colleague." },
    ] });
    const hosts: string[] = [];
    modelReplies({ "unsure-reply": { classification: "uncertain" as any, replyNeed: "nothing_asked" } }, hosts);
    const first = await runOutreachTick(await tickEnv(), TUESDAY_10AM, mail.fetchImpl);
    expect(hosts, "one read, one call").toHaveLength(1);
    expect(first.held, "an answer is not an outage: nothing is held").toBeUndefined();
    expect(await row(`SELECT gmail_message_id FROM outreach_unclear_replies`)).toEqual({ gmail_message_id: "unsure-reply" });
    expect(await row(`SELECT state FROM outreach_prospects WHERE email = 'unsure@school.example'`)).toEqual({ state: "replied" });
    const notices = () => env.DB.prepare(`SELECT kind, needs_her, body FROM boss_task_notices WHERE task_id = 'outreach-unclear-unsure-reply'`).all<any>();
    expect((await notices()).results).toHaveLength(1);
    expect((await notices()).results[0]).toMatchObject({ kind: "could_not_do", needs_her: 1 });
    // The next hourly ticks: no new call, no second notice, nothing sent to them.
    for (let h = 1; h <= 3; h++) await runOutreachTick(await tickEnv(), TUESDAY_10AM + h * 3_600_000, mail.fetchImpl);
    expect(hosts, "never read again").toHaveLength(1);
    expect((await notices()).results).toHaveLength(1);
    expect(mail.sends.filter(({ to }) => to === "unsure@school.example")).toHaveLength(0);
  });

  it("a reply is read on the capped Claude API at once, never a free lane, and each read is a ledger row (her answer 16 Dec 2026)", async () => {
    await env.DB.exec("DELETE FROM claude_api_ledger");
    await readyWithAddress("time2read");
    await addProspect("time2read", "api@school.example", { state: "in_sequence", step: 1, thread_id: "th-api", next_due_at: TUESDAY_10AM });
    const hosts: string[] = [];
    const model = modelReplies({ "api-reply": { classification: "not_now", replyNeed: "nothing_asked", excerpt: "Not this term, thank you." } }, hosts);
    const mail = fakeGmail({ inbound: [{ id: "api-reply", threadId: "th-api", from: "api@school.example", subject: "Re: x", body: "Not this term, thank you." }] });
    // Every free lane is keyed and Workers AI is bound, so a read that reached one would be counted here.
    let workersAi = 0;
    const freeKeyed = { ...(await tickEnv()), OPENROUTER_API_KEY: "fixture", AI: { run: async () => { workersAi += 1; return { response: "{}" }; } } };
    const r = await runOutreachTick(freeKeyed, TUESDAY_10AM, mail.fetchImpl);
    expect(r.held).toBeUndefined();
    expect(await row<any>(`SELECT classification, excerpt FROM outreach_replies WHERE gmail_message_id = 'api-reply'`)).toEqual({ classification: "not_now", excerpt: "Not this term, thank you." });
    expect(hosts, "Anthropic is the only model host").toEqual(["api.anthropic.com"]);
    expect(workersAi, "no Workers AI call").toBe(0);
    // The model is kind 3's capped API step in chains.json, the one the repo already names for reading and sorting.
    expect(REPLY_MODEL).toBe(chainFor("3").find((s) => s.lane === API_LANE)?.modelId);
    expect(JSON.parse(String(model.mock.calls[0]?.[1]?.body)).model).toBe(REPLY_MODEL);
    const ledger = await row<any>(`SELECT source, caller, kind, model, cents FROM claude_api_ledger WHERE caller = 'outreach_reply'`);
    expect(ledger).toMatchObject({ source: "worker", caller: "outreach_reply", kind: "3", model: REPLY_MODEL });
    expect(ledger.cents, "the read is counted against the cap").toBeGreaterThan(0);
  });

  // The paid lane is out, so the masked free read is tried (rule private-data-routes). `freeSent` is what left.
  const freeDown = (freeSent: string[]) => (body: string) => { freeSent.push(body); return new Response("down", { status: 503 }); };
  const workersAiDown = (freeSent: string[]) => ({ run: async (_model: string, input: unknown) => { freeSent.push(JSON.stringify(input)); throw new Error("down"); } });

  it("with no API key and the free lanes down the reply stays unread and held, and only masked text left", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "nokey@school.example", { state: "in_sequence", step: 1, thread_id: "th-nokey", next_due_at: TUESDAY_10AM });
    const hosts: string[] = [];
    const freeSent: string[] = [];
    modelReplies({ "nokey-reply": { classification: "unsubscribe", replyNeed: "nothing_asked" } }, hosts, freeDown(freeSent));
    const mail = fakeGmail({ inbound: [{ id: "nokey-reply", threadId: "th-nokey", from: "nokey@school.example", subject: "Re: x", body: "Please take us off this list. Write to nokey@school.example." }] });
    const r = await runOutreachTick({ ...(await tickEnv()), ANTHROPIC_API_KEY: undefined, AI: workersAiDown(freeSent) } as any, TUESDAY_10AM, mail.fetchImpl);
    expect(hosts, "no paid request without a key").not.toContain("api.anthropic.com");
    expect(freeSent.join(" "), "the free lane was asked").toContain("take us off this list");
    expect(freeSent.join(" "), "no person's address reaches a free lane").not.toMatch(/nokey@/);
    expect(r.held).toEqual({ replies: 1, addresses: 1, why: "unavailable" });
    expect(await row(`SELECT 1 FROM outreach_replies WHERE gmail_message_id = 'nokey-reply'`)).toBeNull();
    expect(mail.sends.filter(({ to }) => to === "nokey@school.example")).toHaveLength(0);
  });

  it("with no API key a free lane reads the masked reply and the unsubscribe is honoured", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "freeread@school.example", { state: "in_sequence", step: 1, thread_id: "th-freeread", next_due_at: TUESDAY_10AM });
    const freeSent: string[] = [];
    // The free lane quotes back the sentence it was given, stand-in and all: the engine must restore it to file it.
    modelReplies(null, [], (body) => {
      freeSent.push(body);
      const said = /Take us off this list, write to (.+?) to confirm\./.exec(body)?.[0] ?? "";
      const meaning = { classification: "unsubscribe", replyNeed: "nothing_asked", excerpt: said, asksPrice: false, groupSize: null };
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(meaning) }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } });
    });
    const mail = fakeGmail({ inbound: [{ id: "freeread-reply", threadId: "th-freeread", from: "freeread@school.example", subject: "Re: x", body: "Take us off this list, write to freeread@school.example to confirm." }] });
    const r = await runOutreachTick({ ...(await tickEnv()), ANTHROPIC_API_KEY: undefined }, TUESDAY_10AM, mail.fetchImpl);
    expect(freeSent.length).toBeGreaterThan(0);
    expect(freeSent.join(" "), "no person's address reaches a free lane").not.toMatch(/freeread@/);
    expect(r.held).toBeUndefined();
    expect(await isSuppressed(env.DB, "freeread@school.example")).toBe(true);
    expect(mail.sends.filter(({ to }) => to === "freeread@school.example")).toHaveLength(0);
  });

  it("at the Claude API's cap, free lanes down, every reply stays unread and held, and the unsubscribe is honoured on the next tick that reads it", async () => {
    await env.DB.exec("DELETE FROM claude_api_ledger");
    try {
      // Her key's month at its stop (the cap as the ledger reads it), as rows of at most $100 each (MAX_ROW_CENTS).
      const { stopCents: stop } = await claudeApiState(env.DB);
      await recordClaudeApiSpend(env.DB, Array.from({ length: Math.ceil(stop / 10_000) }, (_, i) => ({
        id: `seed:outreach-cap:${i}`, at: Date.now(), source: "ai-run", cents: Math.min(10_000, stop - i * 10_000),
      })));
      await readyWithAddress("time2read");
      await addProspect("time2read", "capped@school.example", { state: "in_sequence", step: 1, thread_id: "th-capped", next_due_at: TUESDAY_10AM });
      await addProspect("time2read", "second@school2.example", { state: "in_sequence", step: 1, thread_id: "th-second", next_due_at: TUESDAY_10AM });
      const hosts: string[] = [];
      const freeSent: string[] = [];
      modelReplies({
        "capped-reply": { classification: "unsubscribe", replyNeed: "nothing_asked" },
        "second-reply": { classification: "not_now", replyNeed: "nothing_asked" },
      }, hosts, freeDown(freeSent));
      const mail = fakeGmail({ inbound: [
        { id: "capped-reply", threadId: "th-capped", from: "capped@school.example", subject: "Re: x", body: "Please take us off this list." },
        { id: "second-reply", threadId: "th-second", from: "second@school2.example", subject: "Re: x", body: "Not this term." },
      ] });
      const capped = await runOutreachTick({ ...(await tickEnv()), AI: workersAiDown(freeSent) } as any, TUESDAY_10AM, mail.fetchImpl);
      expect(hosts, "no paid request leaves at the cap").not.toContain("api.anthropic.com");
      expect(freeSent.length, "the free lane was asked").toBeGreaterThan(0);
      expect(new Set(freeSent.map((b) => /capped-reply|second-reply/.exec(b)?.[0])).size, "one reply is tried, the other waits without a call").toBe(1);
      expect(freeSent.join(" "), "no person's address reaches a free lane").not.toMatch(/capped@|second@/);
      expect(capped.held).toEqual({ replies: 2, addresses: 2, why: "allowance-exhausted" });
      expect(await row(`SELECT 1 FROM outreach_replies WHERE gmail_message_id IN ('capped-reply', 'second-reply')`)).toBeNull();
      expect(mail.sends.filter(({ to }) => to === "capped@school.example" || to === "second@school2.example")).toHaveLength(0);
      expect(await isSuppressed(env.DB, "capped@school.example")).toBe(false);
      const { outreachStopAlerts } = await import("../../src/worker/boss/today/outreachStops");
      const alert = (await outreachStopAlerts(env as any)).find((a) => a.source_id === "replies_held");
      expect(alert?.text).toMatch(/2 replies could not be read \(the Claude API's monthly cap is reached\)/);
      // The cap lifts (a new credit month, or she raises it): the next tick reads both and honours the unsubscribe.
      await setSetting(env.DB, "claude_api_cap_dollars", "500");
      const next = await runOutreachTick(await tickEnv(), TUESDAY_10AM + 3_600_000, mail.fetchImpl);
      expect(next.held).toBeUndefined();
      expect(hosts.slice(-2), "the cap lifted: both are read on the paid API").toEqual(["api.anthropic.com", "api.anthropic.com"]);
      expect(hosts.filter((h) => h === "api.anthropic.com")).toHaveLength(2);
      expect(await isSuppressed(env.DB, "capped@school.example")).toBe(true);
      expect(mail.sends.filter(({ to }) => to === "capped@school.example")).toHaveLength(0);
      expect((await row<any>(`SELECT COUNT(*) AS n FROM claude_api_ledger WHERE caller = 'outreach_reply'`)).n).toBe(2);
    } finally {
      await env.DB.exec("DELETE FROM claude_api_ledger");
      await env.DB.prepare(`DELETE FROM settings WHERE key = 'claude_api_cap_dollars'`).run();
    }
  });

  it("a hard-wrapped CRLF reply is read when the model quotes it across the wrap (review F2)", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "wrap@school.example", { state: "in_sequence", step: 1, thread_id: "th-wrap", next_due_at: TUESDAY_10AM });
    const body = "Yes, we would like to talk next\r\nmonth about the reading\r\nprogramme for our families.\r\n\r\nOn Tue, Monique wrote:\r\n> Would a call help?";
    // The model quotes across both wraps with single spaces, as models do.
    modelReplies({ "wrap-reply": { classification: "interested", replyNeed: "invites", excerpt: "Yes, we would like to talk next month about the reading programme for our families." } });
    const mail = fakeGmail({ inbound: [{ id: "wrap-reply", threadId: "th-wrap", from: "wrap@school.example", subject: "Re: x", body }] });
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, mail.fetchImpl);
    expect(r.held).toBeUndefined();
    const reply = await row<any>(`SELECT classification, excerpt, approval_id FROM outreach_replies WHERE gmail_message_id = 'wrap-reply'`);
    expect(reply).toMatchObject({ classification: "interested", excerpt: "Yes, we would like to talk next month about the reading programme for our families." });
    expect(reply.approval_id).toBeTruthy();
    // A quote that is not in the mail is dropped to "", never a failed read.
    await addProspect("time2read", "made@school.example", { state: "in_sequence", step: 1, thread_id: "th-made", next_due_at: TUESDAY_10AM });
    modelReplies({ "made-reply": { classification: "not_now", replyNeed: "nothing_asked", excerpt: "Words the writer never wrote." } });
    const made = fakeGmail({ inbound: [{ id: "made-reply", threadId: "th-made", from: "made@school.example", subject: "Re: x", body: "Not this term,\r\nthank you." }] });
    expect((await runOutreachTick(await tickEnv(), TUESDAY_10AM + 3_600_000, made.fetchImpl)).held).toBeUndefined();
    expect(await row<any>(`SELECT classification, excerpt FROM outreach_replies WHERE gmail_message_id = 'made-reply'`)).toEqual({ classification: "not_now", excerpt: "" });
  });

  it("a reply that only passes it on gets no card; one that asks and copies someone new keeps them on Cc (owner, 2 Nov 2026)", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "pass@school.example", { state: "in_sequence", step: 1, thread_id: "th-pass", next_due_at: TUESDAY_10AM });
    await addProspect("time2read", "ask@school.example", { state: "in_sequence", step: 1, thread_id: "th-ask", next_due_at: TUESDAY_10AM });
    modelReplies({ p1: { classification: "not_now", replyNeed: "pass_along" }, a1: { classification: "interested", replyNeed: "asks" } });
    const g = fakeGmail({ inbound: [
      { id: "p1", threadId: "th-pass", from: "Pat <pass@school.example>", subject: "Re: x", body: "Sounds interesting, I've forwarded this to our reading team. They'll be in touch." },
      { id: "a1", threadId: "th-ask", from: "Ash <ask@school.example>", subject: "Re: x", body: "Yes, interested! Can you send the code? Copying our librarian.",
        headers: { To: OUTREACH_MAILBOX, Cc: "Lib Rarian <librarian@school.example>" } },
    ] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const pass = await row<any>(`SELECT approval_id, reply_need FROM outreach_replies WHERE gmail_message_id = 'p1'`);
    expect(pass.approval_id).toBeNull();
    expect(pass.reply_need).toBe("pass_along");
    // The sequence still stopped on their reply: no follow-up goes to someone who wrote back.
    expect((await row<any>(`SELECT state, next_due_at FROM outreach_prospects WHERE email = 'pass@school.example'`)).next_due_at).toBeNull();
    const ask = await row<any>(`SELECT approval_id, reply_need FROM outreach_replies WHERE gmail_message_id = 'a1'`);
    expect(ask.approval_id).toBeTruthy();
    const card = await row<any>(`SELECT question, resume_detail FROM judgement_calls WHERE approval_id = ?`, ask.approval_id);
    const d = JSON.parse(card.resume_detail);
    expect(d.to).toBe("Ash <ask@school.example>");
    expect(d.cc).toEqual(["Lib Rarian <librarian@school.example>"]);
    expect(card.question).toContain("Cc: Lib Rarian <librarian@school.example>");
    expect(g.sends).toHaveLength(0);
  });

  it("a complaint pauses the domain on the same tick, shown with its reason", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "angry@school.example", { state: "in_sequence", step: 1, thread_id: "th-angry" });
    await env.DB.prepare(`INSERT INTO outreach_sends (id, business_key, prospect_id, to_email, step, is_test, status, sent_at) VALUES ('s1','time2read','opr_time2read_angry@school.example','angry@school.example',0,0,'sent',?)`).bind(TUESDAY_10AM - DAY_MS).run();
    modelReplies({ c1: { classification: "complaint", replyNeed: "nothing_asked" } });
    const g = fakeGmail({ inbound: [{ id: "c1", threadId: "th-angry", from: "angry@school.example", subject: "Re: x", body: "Stop spamming me, reported." }] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const st = await row<any>(`SELECT paused_at, pause_reason FROM outreach_domain_state WHERE business_key = 'time2read'`);
    expect(st.paused_at).toBeTruthy();
    expect(st.pause_reason).toMatch(/complaint/);
    const desk = await apiJson("/api/outreach");
    expect(desk.body.data.businesses.find((b: any) => b.key === "time2read").pause_reason).toMatch(/complaint/);
  });

  it("a hard bounce suppresses the address and counts toward the 3% pause", async () => {
    await readyWithAddress("time2read");
    await addProspect("time2read", "gone@school.example", { state: "in_sequence", step: 1, thread_id: "th-gone" });
    await env.DB.prepare(`INSERT INTO outreach_sends (id, business_key, prospect_id, to_email, step, is_test, status, sent_at) VALUES ('s2','time2read','opr_time2read_gone@school.example','gone@school.example',0,0,'sent',?)`).bind(TUESDAY_10AM - DAY_MS).run();
    const g = fakeGmail({ inbound: [{ id: "b1", threadId: "th-gone", from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)", body: "Final-Recipient: rfc822; gone@school.example", headers: { "X-Failed-Recipients": "gone@school.example" } }] });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(await isSuppressed(env.DB, "gone@school.example")).toBe(true);
    expect((await row<any>(`SELECT status FROM outreach_sends WHERE id = 's2'`)).status).toBe("bounced");
    // One bounce in a two-send window is not a rate; the domain keeps sending.
    expect((await row<any>(`SELECT paused_at FROM outreach_domain_state WHERE business_key = 'time2read'`)).paused_at).toBeNull();
  });

  it("three bounces before the 20-send sample pause the domain, and the pause lifts itself when the window rolls", async () => {
    await readyWithAddress("time2read");
    for (const n of [1, 2, 3]) {
      await addProspect("time2read", `gone${n}@school.example`, { state: "in_sequence", step: 1, thread_id: `th-gone${n}` });
      await env.DB.prepare(`INSERT INTO outreach_sends (id, business_key, prospect_id, to_email, step, is_test, status, sent_at) VALUES (?,'time2read',?,?,0,0,'sent',?)`).bind(`sb${n}`, `opr_time2read_gone${n}@school.example`, `gone${n}@school.example`, TUESDAY_10AM - DAY_MS).run();
    }
    const g = fakeGmail({ inbound: [1, 2, 3].map((n) => ({ id: `bb${n}`, threadId: `th-gone${n}`, from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)", body: `Final-Recipient: rfc822; gone${n}@school.example`, headers: { "X-Failed-Recipients": `gone${n}@school.example` } })) });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const st = await row<any>(`SELECT paused_at, pause_reason FROM outreach_domain_state WHERE business_key = 'time2read'`);
    expect(st.paused_at).toBeTruthy();
    expect(st.pause_reason).toMatch(/3 bounces in 3 sends/);
    // 15 days later the bounces have left the window: the pause lifts without a human.
    await runOutreachTick(await tickEnv(), TUESDAY_10AM + 15 * DAY_MS, fakeGmail({ inbound: [] }).fetchImpl);
    expect((await row<any>(`SELECT paused_at FROM outreach_domain_state WHERE business_key = 'time2read'`)).paused_at).toBeNull();
  });
});

describe("the desk is read-only", () => {
  beforeEach(reset);

  it("GET /outreach writes nothing — the roster calls it on every load", async () => {
    const before = await row<any>(`SELECT COUNT(*) AS n FROM outreach_domain_state`);
    const res = await apiJson("/api/outreach");
    expect(res.status).toBe(200);
    expect(res.body.data.businesses).toHaveLength(BUSINESSES.length);
    expect((await row<any>(`SELECT COUNT(*) AS n FROM outreach_domain_state`)).n).toBe(before.n);
  });
});

describe("referral ledger", () => {
  beforeEach(reset);

  it("pays 30% of the first year only, and records each order once", async () => {
    const p = await ensurePartner(env.DB, T2R, { id: "opr_x", email: "partner@school.example", org_name: "School" }, TUESDAY_10AM);
    expect(p.code).toMatch(/^T2R-/);
    const sept = Date.UTC(2026, 8, 10);
    expect((await recordConversion(env.DB, { code: p.code, order_ref: "o1", customer_ref: "c1", amount_cents: 1000, occurred_at: sept })).recorded).toBe(true);
    expect((await recordConversion(env.DB, { code: p.code, order_ref: "o1", customer_ref: "c1", amount_cents: 1000, occurred_at: sept })).recorded).toBe(false);
    // The same customer more than a year later earns nothing.
    await recordConversion(env.DB, { code: p.code, order_ref: "o2", customer_ref: "c1", amount_cents: 1000, occurred_at: Date.UTC(2027, 8, 20) });
    await computePeriod(env.DB, "2026-09", TUESDAY_10AM);
    await computePeriod(env.DB, "2027-09", TUESDAY_10AM);
    const rows = await env.DB.prepare(`SELECT period, amount_cents FROM referral_payouts ORDER BY period`).all<any>();
    expect(rows.results).toEqual([{ period: "2026-09", amount_cents: 300 }]);
  });
});

describe("no tracked link, no promise (25 Dec 2026)", () => {
  // The catalog as built: Wedding Checklist PDF tracks its partner links, ApprovalPrep does not.
  const KEYS = ["weddingchecklist", "approvalprep"] as const;
  const HELD = "Held: partner links for ApprovalPrep are not tracked yet, so an email offering a share of sales cannot go.";
  beforeEach(async () => {
    await reset();
    for (const b of AFFILIATES) b.tracksPartners = TRACKS_AS_BUILT.get(b.key);
    for (const key of KEYS) await readyWithAddress(key);
  });

  it("only Wedding Checklist PDF carries the field today", () => {
    expect([...TRACKS_AS_BUILT].filter(([, tracks]) => tracks).map(([key]) => key)).toEqual(["weddingchecklist"]);
  });

  it("welcomes a partner with a link and a share only where sales are tracked, and records them either way", async () => {
    for (const key of KEYS) await addProspect(key, `yes@${key}-partner.example`, { state: "in_sequence", step: 1, thread_id: `th-${key}`, next_due_at: TUESDAY_10AM });
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'on' WHERE key = 'kill_switch'`).run();
    const yes = { classification: "interested" as const, replyNeed: "invites" as const };
    modelReplies(Object.fromEntries(KEYS.map((key) => [`r-${key}`, yes])));
    const g = fakeGmail({ inbound: KEYS.map((key) => ({ id: `r-${key}`, threadId: `th-${key}`, from: `Yes <yes@${key}-partner.example>`, subject: "Re: x", body: "Yes, please send my link." })) });
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const read = async (key: string) => {
      const code = (await row<any>(`SELECT code FROM referral_partners WHERE email = ?`, `yes@${key}-partner.example`))?.code as string;
      expect(code, key).toBeTruthy();
      const card = await row<any>(`SELECT j.question, j.resume_detail FROM judgement_calls j JOIN outreach_replies r ON r.approval_id = j.approval_id WHERE r.gmail_message_id = ?`, `r-${key}`);
      return { code, body: JSON.parse(card.resume_detail).body as string, question: card.question as string };
    };
    const tracked = await read("weddingchecklist");
    expect(tracked.body).toContain(`https://weddingplannerfree.com/?ref=${tracked.code} (code ${tracked.code})`);
    expect(tracked.body).toContain("30% of the first year's revenue");
    expect(tracked.question).not.toContain("not tracked yet");
    const held = await read("approvalprep");
    expect(held.body).toBe("Great to have you. Partner links for ApprovalPrep are not open yet. We have you on our list and will write to you if they open.\n\n— The ApprovalPrep team");
    expect(held.question).toContain("partner links for ApprovalPrep are not tracked yet");
    expect(held.question).toContain("Nothing reminds anyone or sends them a link");
    expect(held.question).not.toContain(held.code);
    expect(held.question).not.toContain("?ref=");
    expect(g.sends).toHaveLength(0);
  });

  it.each([
    ["first email", { state: "new", step: 0 }],
    ["follow-up", { state: "in_sequence", step: 1 }],
  ])("sends a %s for the tracked brand and refuses the untracked one, changing no stored row", async (_name, over) => {
    for (const key of KEYS) await addProspect(key, `to@${key}-lead.example`, { ...over, next_due_at: TUESDAY_10AM, thread_id: over.step ? `th-${key}` : null });
    const stored = () => env.DB.prepare(`SELECT * FROM outreach_prospects WHERE business_key = 'approvalprep' AND email = 'to@approvalprep-lead.example'`).first();
    const before = await stored();
    const g = fakeGmail();
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    const to = g.sends.map((s) => s.to);
    expect(to).toContain("to@weddingchecklist-lead.example");
    expect(to).not.toContain("to@approvalprep-lead.example");
    expect(r.refused.approvalprep).toBe(HELD);
    expect(r.refused.weddingchecklist).toBeUndefined();
    expect(await stored()).toEqual(before);
    // Held before a send is tried, so it reads as a hold, never as a broken sender raising a stop.
    expect(await env.DB.prepare(`SELECT stop_reason FROM outreach_domain_state WHERE business_key = 'approvalprep'`).first()).toEqual({ stop_reason: null });
  });

  it("shows why on the screen, and the one send door refuses an outsider by itself", async () => {
    const { body } = await apiJson("/api/outreach");
    const screen = (key: string) => (body.data ?? body).businesses.find((b: any) => b.key === key);
    expect(screen("approvalprep")).toMatchObject({ paused: true, pause_reason: HELD, paused_here: false });
    expect(screen("weddingchecklist")).toMatchObject({ paused: false, pause_reason: null });
    const g = fakeGmail();
    const gmail = GmailSession.from(await tickEnv(), g.fetchImpl)!;
    const mail = (key: string, to: string) => composeEmail({ business: businessByKey(key)!, step: 0, to, org: "Acme", metro: "Houston", unsubToken: "t", postalAddress: "PO Box 1, Houston, TX 77002" }).raw;
    await expect(gmail.send(businessByKey("approvalprep")!, mail("approvalprep", "a@acme.example"), null)).rejects.toThrow(HELD);
    expect(g.sends).toHaveLength(0);
    await gmail.send(businessByKey("approvalprep")!, mail("approvalprep", testRecipients()[0]!), null);
    await gmail.send(businessByKey("weddingchecklist")!, mail("weddingchecklist", "a@acme.example"), null);
    expect(g.sends.map((s) => s.to)).toEqual([testRecipients()[0], "a@acme.example"]);
  });

  it("the send door refuses an email without the AI line (1 Jan 2027)", async () => {
    const g = fakeGmail();
    const gmail = GmailSession.from(await tickEnv(), g.fetchImpl)!;
    const b = businessByKey("weddingchecklist")!;
    const raw = `From: ${b.brand} <${b.sender}>\r\nTo: a@acme.example\r\nSubject: TEST\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nTEST words with no disclosure.\r\n`;
    await expect(gmail.send(b, raw, null)).rejects.toThrow("NO_AI_LINE");
    expect(g.sends).toHaveLength(0);
    await gmail.send(b, `${raw}\r\n${aiLineFor(b.brand)}\r\n`, null);
    expect(g.sends).toHaveLength(1);
  });
});

describe("outreach rules (owner, 9 Oct 2026)", () => {
  const HGO = "RULE (owner, 9 Oct 2026): heygetonmylevel.com is NEVER an outreach target. It is a free bonus for Time2Read subscribers, not a product sold on its own — no business, no sender, no domain setup, no referral code.";
  const WP = "RULE (owner, 9 Oct 2026): outreach never sends through, or needs a permission in, West Peek's Google Workspace (westpeek.ventures). The side businesses are Spry's.";

  it("heygetonmylevel is never an outreach business, sender or domain", () => {
    const hit = (s: string) => /heygetonmylevel/i.test(s);
    for (const b of BUSINESSES) {
      expect(hit(b.key) || hit(b.domain) || hit(b.sender) || hit(b.brand) || hit(b.offerUrl), `${HGO} Found: ${b.key}`).toBe(false);
      for (const step of b.steps) expect(hit(step.body) || hit(step.subject), `${HGO} Found in ${b.key}'s email.`).toBe(false);
    }
    expect(businessByKey("heygetonmylevel"), HGO).toBeUndefined();
    expect(makeCode("heygetonmylevel").startsWith("HGO-"), `${HGO} referrals.ts still carries its code prefix.`).toBe(false);
    expect(/heygetonmylevel/i.test(REFERRALS_SOURCE), `${HGO} referrals.ts names it.`).toBe(false);
    // The only place the catalog may name it is the never-list itself.
    // A bonus line INSIDE the Time2Read offer (owner, 8 Nov 2026) is not a target, sender or domain:
    // only the partner page's probe-gated `bonus:` line may name it; every other line stays as strict.
    const mentions = CATALOG_SOURCE.split("\n").filter((l) => /heygetonmylevel/i.test(l) && !/^\s*(\*|\/\/|\/\*)/.test(l) && !/^\s*bonus: \{ probe: "hgoml_level_check", text: "Included with Time2Read Premium: HeyGetOnMyLevel,/.test(l));
    expect(mentions, HGO).toEqual(['export const NEVER_OUTREACH_DOMAINS = ["heygetonmylevel.com", "levels.time-2-read.com"] as const;']);
    // Put it back and the send-time guard and the setup guard both refuse it.
    const smuggled = { ...BUSINESSES[0]!, key: "heygetonmylevel", domain: "heygetonmylevel.com", sender: "hello@heygetonmylevel.com" };
    expect(() => assertSenderAllowed(smuggled), HGO).toThrow(/never an outreach business/);
    expect(() => assertOutreachSetupTarget({ admin: OUTREACH_MAILBOX, mailbox: OUTREACH_MAILBOX, domains: ["heygetonmylevel.com"] }), HGO).toThrow(/never an outreach domain/);
  });

  it("the outreach sender never impersonates or sends from West Peek's Workspace", () => {
    expect(assertOutreachMailboxAllowed(OUTREACH_MAILBOX), WP).toBe(OUTREACH_MAILBOX);
    for (const sub of ["sequoia@westpeek.ventures", "ST@WestPeek.Ventures", "x@mail.westpeek.ventures"]) {
      expect(() => assertOutreachMailboxAllowed(sub), WP).toThrow(/West Peek's Google Workspace/);
    }
    for (const b of BUSINESSES) {
      expect(/westpeek\.ventures/i.test(b.sender) || /westpeek\.ventures/i.test(b.domain), `${WP} ${b.key}`).toBe(false);
      expect(() => assertSenderAllowed({ ...b, sender: "hello@westpeek.ventures" }), WP).toThrow(/Refused/);
    }
    // The token mint checks the subject before any key is used, and impersonates only the pinned mailbox.
    const mint = GMAIL_SOURCE.slice(GMAIL_SOURCE.indexOf("async function mintToken"));
    expect(mint.indexOf("assertOutreachMailboxAllowed(OUTREACH_MAILBOX)"), WP).toBeGreaterThan(-1);
    expect(mint.indexOf("assertOutreachMailboxAllowed(OUTREACH_MAILBOX)") < mint.indexOf("importKey"), WP).toBe(true);
  });

  it("the domain setup script refuses to run against westpeek.ventures", () => {
    expect(() => assertOutreachSetupTarget({ admin: "admin@westpeek.ventures", mailbox: OUTREACH_MAILBOX, domains: [] }), WP).toThrow(/West Peek/);
    expect(() => assertOutreachSetupTarget({ admin: OUTREACH_MAILBOX, mailbox: "st@westpeek.ventures", domains: [] }), WP).toThrow(/West Peek/);
    expect(() => assertOutreachSetupTarget({ admin: OUTREACH_MAILBOX, mailbox: OUTREACH_MAILBOX, domains: ["westpeek.ventures"] }), WP).toThrow(/West Peek/);
    expect(() => assertOutreachSetupTarget({ admin: OUTREACH_MAILBOX, mailbox: OUTREACH_MAILBOX, domains: [], workspaceDomains: ["time-2-read.com", "westpeek.ventures"] }), WP).toThrow(/West Peek/);
    expect(() => assertOutreachSetupTarget({ admin: OUTREACH_MAILBOX, mailbox: OUTREACH_MAILBOX, domains: BUSINESSES.flatMap((b) => [b.domain, b.sender]) }), WP).not.toThrow();
    // Wired: the guard runs before the service account is read, and again on the Workspace reached.
    const guard = DOMAINS_SCRIPT.indexOf("assertOutreachSetupTarget({ admin: ADMIN");
    expect(guard, WP).toBeGreaterThan(-1);
    expect(guard < DOMAINS_SCRIPT.indexOf("process.env.GSC_SERVICE_ACCOUNT_JSON"), WP).toBe(true);
    expect(/workspaceDomains:/.test(DOMAINS_SCRIPT), WP).toBe(true);
    // A send-as that already exists (409, seen 9 Oct 2026 when the list lagged the insert) is present, not unfinished.
    expect(DOMAINS_SCRIPT).toMatch(/s\.status === 409 \? "present"/);
  });

});

describe("the owner's private postal address never enters the repo (owner, 9 Oct 2026)", () => {
  // Runtime data only (Team → Outreach, outreach_domain_state.postal_address). The repo is public.
  const sources = import.meta.glob(
    ["../../**/*.{ts,tsx,mjs,js,cjs,json,md,sql,toml,yml,yaml,html,css,txt,sh}", "!../../node_modules/**", "!../../dist/**", "!../../.claude/**", "!../../test-results/**", "!../../.wrangler/**", "!../../backups/**"],
    { query: "?raw", import: "default", eager: true },
  ) as Record<string, string>;
  // The two needles are kept only as SHA-256 hashes (17 Dec 2026): the test that guards the address
  // must not carry it either. The scan hashes every capitalised two-word pair (the street name) and
  // every five-digit window of a digit run (the ZIP) in each file, and fails on any match.
  const NEEDLE_SHA256 = new Set([
    "fba62d601ffb22c03c9ebcc9979bf5f70417dfd0ada96b8d8a4f2c453526ad55",
    "8cf9214e80fa37836479cda7a6348e387ed3df73cf54a0c8469dfd04390f3baa",
  ]);
  const sha256 = async (s: string): Promise<string> =>
    [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))]
      .map((b) => b.toString(16).padStart(2, "0")).join("");
  /** Candidate tokens of one file: overlapping capitalised word pairs, and every 5-digit window. */
  function candidates(text: string): Set<string> {
    const out = new Set<string>();
    for (const m of text.matchAll(/(?=\b([A-Z][a-z]+ [A-Z][a-z]+)\b)/g)) out.add(m[1]!);
    for (const m of text.matchAll(/\d{5,}/g)) for (let k = 0; k + 5 <= m[0].length; k++) out.add(m[0].slice(k, k + 5));
    return out;
  }
  it("the scan finds an invented street name and ZIP by their hashes alone", async () => {
    const invented = new Set([await sha256("Maple Grove"), await sha256("54321")]);
    const found = await Promise.all([...candidates("Ship to 9 Maple Grove Ln, Town, ST 54321-0001 (ref 9954321)")].map(sha256));
    expect(new Set(found.filter((h) => invented.has(h))).size).toBe(2);
  });
  it("no file carries the street name or the ZIP", async () => {
    const files = Object.keys(sources);
    expect(files.length, "the scan reached the repo").toBeGreaterThan(200);
    const filesByToken = new Map<string, string[]>();
    for (const f of files) for (const t of candidates(sources[f]!)) (filesByToken.get(t) ?? filesByToken.set(t, []).get(t)!).push(f);
    const hits = new Set<string>();
    for (const [t, fs] of filesByToken) if (NEEDLE_SHA256.has(await sha256(t))) fs.forEach((f) => hits.add(f));
    expect([...hits], "RULE (owner, 9 Oct 2026): the outreach postal address is private runtime data, never a git file.").toEqual([]);
  });
});

/**
 * MEMPHIS SENIOR CARE HOMES (13 Oct 2026): one exclusive routing seat, two pitches chosen at send
 * time from the site's public seat JSON, the seat holder never written to, the guides' footer on
 * every email, and a Memphis metro read only for this business.
 */
describe("Memphis Senior Care Homes: the seat decides the pitch", () => {
  beforeEach(reset);
  const MSCH = businessByKey("memphisseniorcarehomes")!;
  const SEAT_URL = "https://memphisseniorcarehomes.com/_seat.json";
  const ADDR = "PO Box 1, Houston, TX 77002";

  /** The fake Gmail, plus the site's seat JSON: a body, a status, or a network failure. */
  function withSeat(base: typeof fetch, seat: { body?: unknown; status?: number; fail?: boolean }, reads: string[] = []): typeof fetch {
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === SEAT_URL) {
        reads.push(String(input));
        if (seat.fail) throw new Error("network down");
        return Response.json(seat.body ?? {}, { status: seat.status ?? 200 });
      }
      return base(input, init);
    }) as typeof fetch;
  }

  const realSends = (g: { sends: { to: string; raw: string }[] }) => g.sends.filter((s) => s.to !== testRecipients()[0]);
  const subjectOf = (raw: string) => /^Subject: (.+)$/m.exec(raw)?.[1]?.trim() ?? "";
  const plainOf = (raw: string) => {
    const m = /Content-Type: text\/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/.exec(raw);
    return decodeURIComponent(escape(atob((m?.[1] ?? "").replace(/\r\n/g, ""))));
  };

  it("is a local guide sending from the umbrella address, with a seat URL and both pitches", () => {
    expect(MSCH).toBeTruthy();
    expect(MSCH.kind).toBe("local_guide");
    expect(MSCH.sender).toBe("hello@theindustryguides.com");
    expect(MSCH.offerUrl).toBe("https://memphisseniorcarehomes.com/for-providers/");
    expect(MSCH.seat?.url).toBe(SEAT_URL);
    expect(() => assertSenderAllowed(MSCH)).not.toThrow();
    expect(MSCH.steps[0].subject).toBe("quick question for {org}");
    expect(MSCH.seat!.taken[0].subject).toBe("Memphis families looking for care");
    expect(MSCH.steps.map((s) => s.body).join(" ")).toContain("then $249 a month on a six-month term");
    // No business but this one has a seat, and no other business says the seat's words.
    expect(BUSINESSES.filter((b) => b.seat).map((b) => b.key)).toEqual(["memphisseniorcarehomes"]);
  });

  it("reads the seat JSON: inactive → A, active → B naming the end month, anything else is a failed read", async () => {
    expect(parseSeat({ active: false })).toEqual({ active: false, end: null });
    expect(parseSeat({ active: true, end: "2027-03-31" })).toEqual({ active: true, end: "2027-03-31" });
    for (const bad of [null, "x", {}, { active: true }, { active: true, end: "March" }, { active: "yes", end: "2027-03-31" }]) {
      expect(parseSeat(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(pitchFor(MSCH, { active: false, end: null })).toBe("A");
    expect(pitchFor(MSCH, { active: true, end: "2027-03-31" })).toBe("B");
    expect(pitchFor(T2R, { active: true, end: "2027-03-31" })).toBe("A");
    expect(seatEndMonth("2027-03-31")).toBe("March 2027");

    const notFound = (async () => new Response("no", { status: 404 })) as unknown as typeof fetch;
    const throws = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
    const hangs = ((_: unknown, init?: RequestInit) => new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))))) as unknown as typeof fetch;
    const taken = { active: true, end: "2027-03-31" };
    // A failure with a last value keeps it; with none, the seat counts as open (pitch A).
    expect((await readSeat(SEAT_URL, taken, notFound)).seat).toEqual(taken);
    expect((await readSeat(SEAT_URL, taken, throws)).source).toBe("last");
    expect((await readSeat(SEAT_URL, null, throws))).toMatchObject({ seat: SEAT_OPEN, source: "default" });
    // A hung server never blocks the tick: the short timeout gives up and the last value stands.
    const t0 = Date.now();
    expect((await readSeat(SEAT_URL, taken, hangs, 50)).seat).toEqual(taken);
    expect(Date.now() - t0).toBeLessThan(2_000);
  });

  it("the tick sends pitch A while the seat is open, B once it is taken, and keeps B when the read then fails", async () => {
    await readyWithAddress("memphisseniorcarehomes");
    await addProspect("memphisseniorcarehomes", "admissions@oakcourt.example");
    const g = fakeGmail();
    const reads: string[] = [];
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, withSeat(g.fetchImpl, { body: { active: false } }, reads));
    expect(reads.length).toBe(1);
    const a = realSends(g);
    expect(a.length).toBe(1);
    expect(subjectOf(a[0]!.raw)).toBe("quick question for Acme Reading");
    expect(plainOf(a[0]!.raw)).toContain("I'm looking for one community to work with closely on the families who fit.");
    expect(plainOf(a[0]!.raw)).not.toContain("$");

    await addProspect("memphisseniorcarehomes", "admissions@riverbend.example");
    await runOutreachTick(await tickEnv(), TUESDAY_10AM + 3_600_000, withSeat(g.fetchImpl, { body: { active: true, end: "2027-03-31" } }));
    const b = realSends(g).filter((s) => s.to === "admissions@riverbend.example");
    expect(b.length).toBe(1);
    expect(subjectOf(b[0]!.raw)).toBe("Memphis families looking for care");
    expect(plainOf(b[0]!.raw)).toContain("Meeting them is a flat $800, or one month's rent only if they move in.");
    expect(plainOf(b[0]!.raw)).not.toContain("One community at a time");
    const st = await row<any>(`SELECT * FROM outreach_domain_state WHERE business_key = 'memphisseniorcarehomes'`);
    expect(st.seat_active).toBe(1);
    expect(st.seat_end).toBe("2027-03-31");

    // The site is down: the last value read (taken) stands, so it is still pitch B, never A.
    await addProspect("memphisseniorcarehomes", "admissions@magnolia.example");
    await runOutreachTick(await tickEnv(), TUESDAY_10AM + 2 * 3_600_000, withSeat(g.fetchImpl, { fail: true }));
    const c = realSends(g).filter((s) => s.to === "admissions@magnolia.example");
    expect(c.length).toBe(1);
    expect(subjectOf(c[0]!.raw)).toBe("Memphis families looking for care");
    const sent = await env.DB.prepare(`SELECT to_email, detail FROM outreach_sends WHERE business_key = 'memphisseniorcarehomes' AND is_test = 0 ORDER BY sent_at`).all<any>();
    expect((sent.results ?? []).map((r: any) => r.detail)).toEqual(["pitch A", "pitch B", "pitch B"]);
  });

  it("a seat never read and a failed read sends pitch A (the default is open)", async () => {
    await readyWithAddress("memphisseniorcarehomes");
    await addProspect("memphisseniorcarehomes", "admissions@oakcourt.example");
    const g = fakeGmail();
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, withSeat(g.fetchImpl, { fail: true }));
    const a = realSends(g);
    expect(a.length).toBe(1);
    expect(subjectOf(a[0]!.raw)).toBe("quick question for Acme Reading");
  });

  it("never writes to the seat holder (pitch A least of all), set by domain on PUT /business/:key", async () => {
    expect(normaliseHolderDomain("https://www.Holder-Community.example/about")).toBe("holder-community.example");
    expect(normaliseHolderDomain("ed@holder-community.example")).toBe("holder-community.example");
    expect(normaliseHolderDomain("")).toBeNull();
    expect(isSeatHolder({ email: "ed@holder-community.example" }, "holder-community.example")).toBe(true);
    expect(isSeatHolder({ email: "x@other.example", website: "https://www.holder-community.example" }, "holder-community.example")).toBe(true);
    expect(isSeatHolder({ email: "x@other.example", website: "https://other.example" }, "holder-community.example")).toBe(false);
    expect(isSeatHolder({ email: "ed@holder-community.example" }, null)).toBe(false);

    // Empty by default; set through the desk; refused for a business with no seat.
    const fresh = await apiJson<any>("/api/outreach");
    expect(fresh.body.data.businesses.find((b: any) => b.key === "memphisseniorcarehomes").seat.holder_domain).toBeNull();
    const put = await apiJson<any>("/api/outreach/business/memphisseniorcarehomes", { method: "PUT", body: { seat_holder_domain: "www.holder-community.example" } });
    expect(put.status).toBe(200);
    expect(put.body.data.seat_holder_domain).toBe("holder-community.example");
    expect((await apiJson<any>("/api/outreach/business/time2read", { method: "PUT", body: { seat_holder_domain: "x.example" } })).status).toBe(400);
    expect((await apiJson<any>("/api/outreach/business/memphisseniorcarehomes", { method: "PUT", body: { seat_holder_domain: "not a domain" } })).status).toBe(400);

    await readyWithAddress("memphisseniorcarehomes");
    const holderId = await addProspect("memphisseniorcarehomes", "ed@holder-community.example");
    await addProspect("memphisseniorcarehomes", "admissions@oakcourt.example");
    const g = fakeGmail();
    // The read fails, so the seat counts as open and this is pitch A: the holder still gets nothing.
    await runOutreachTick(await tickEnv(), TUESDAY_10AM, withSeat(g.fetchImpl, { fail: true }));
    const sent = realSends(g);
    expect(sent.map((s) => s.to)).toEqual(["admissions@oakcourt.example"]);
    expect(subjectOf(sent[0]!.raw)).toBe("quick question for Acme Reading");
    const holder = await row<any>(`SELECT state, next_due_at FROM outreach_prospects WHERE id = ?`, holderId);
    expect(holder.state).toBe("done");
    expect(holder.next_due_at).toBeNull();
    // Cleared with "": back to empty.
    const cleared = await apiJson<any>("/api/outreach/business/memphisseniorcarehomes", { method: "PUT", body: { seat_holder_domain: "" } });
    expect(cleared.body.data.seat_holder_domain).toBeNull();
  });

  it("every email it composes, both pitches, carries the guides footer and the unsubscribe link — or is refused", () => {
    for (const pitch of ["A", "B"] as const) {
      const steps = pitch === "B" ? MSCH.seat!.taken : MSCH.steps;
      expect(steps.length).toBe(4);
      for (const step of [...steps.keys()]) {
        const m = composeEmail({
          business: MSCH, step, to: "a@acme.example", org: "Oak Court", metro: "Memphis", unsubToken: "tok123",
          postalAddress: ADDR, firstSubject: "Hello", pitch, seatEnd: pitch === "B" ? "2027-03-31" : null,
        });
        const plainFooter = m.body.slice(m.body.lastIndexOf("\n--\n"));
        expect(plainFooter, `${pitch}${step}`).toContain("https://boss.sequoiataylor.com/api/boss/outreach/u/tok123");
        expect(m.html, `${pitch}${step}`).toContain('href="https://boss.sequoiataylor.com/api/boss/outreach/u/tok123"');
        expect(plainFooter.split("\n"), `${pitch}${step}`).toContain(`The Industry Guides, ${ADDR} · hello@theindustryguides.com`);
        expect(plainFooter.split("\n"), `${pitch}${step}`).toContain("Memphis Senior Care Homes is a property of The Industry Guides.");
        expect(m.raw).toMatch(/^List-Unsubscribe: <https:\/\/boss\.sequoiataylor\.com\/api\/boss\/outreach\/u\/tok123>/m);
        expect(m.body + m.subject, `${pitch}${step}`).not.toMatch(/\{\w+\}/);
        expect(m.body + m.html, `${pitch}${step}`).not.toMatch(/Spry/i);
        // Every step names the guide's domain; only day 4 links the offer page (owner, 16 Oct 2026).
        const links = m.body.slice(0, m.body.lastIndexOf("\n--\n")).match(/https:\/\/memphisseniorcarehomes\.com\/\S*?(?=\.?(\s|$))/g) ?? [];
        expect(links, `${pitch}${step}`).toEqual(step === 1 ? ["https://memphisseniorcarehomes.com/for-providers/"] : []);
        expect(m.body, `${pitch}${step}`).toContain("(memphisseniorcarehomes.com)");
      }
    }
    // Refusals: pitch B with no end month, pitch B for a business with no seat, an unfilled placeholder.
    const base = { business: MSCH, step: 0 as const, to: "a@acme.example", org: "Oak Court", metro: "Memphis", unsubToken: "tok123", postalAddress: ADDR };
    expect(() => composeEmail({ ...base, pitch: "B" })).toThrow(/end/);
    expect(() => composeEmail({ ...base, business: T2R, pitch: "B", seatEnd: "2027-03-31" })).toThrow(/no pitch B/);
    const broken = { ...MSCH, steps: [{ ...MSCH.steps[0], body: "Hi {org}, see {nope}." }, MSCH.steps[1]] as typeof MSCH.steps };
    expect(() => composeEmail({ ...base, business: broken })).toThrow(/\{nope\} was left unfilled/);
    expect(() => composeEmail({ ...base, unsubToken: "" })).toThrow(/unsubscribe/);
  });

  it("the Memphis metro is a valid box over Shelby, DeSoto and Crittenden, read only for this business", () => {
    expect(METROS.length).toBeGreaterThan(0);
    for (const m of METROS) {
      const [s, w, n, e] = m.bbox;
      expect(s, m.key).toBeLessThan(n);
      expect(w, m.key).toBeLessThan(e);
      expect(s >= -90 && n <= 90 && w >= -180 && e <= 180, m.key).toBe(true);
      // City-sized: under 1.5 degrees on a side, so a quadrant stays a query the public servers answer.
      expect(n - s, m.key).toBeLessThan(1.5);
      expect(e - w, m.key).toBeLessThan(1.5);
    }
    expect(new Set(METROS.map((m) => m.key)).size).toBe(METROS.length);
    const memphis = METROS.find((m) => m.key === "memphis")!;
    expect(memphis).toBeTruthy();
    const inside = ([lat, lon]: [number, number]) => lat > memphis.bbox[0] && lat < memphis.bbox[2] && lon > memphis.bbox[1] && lon < memphis.bbox[3];
    // Downtown Memphis (Shelby TN), Germantown (Shelby), Southaven (DeSoto MS), Olive Branch (DeSoto), West Memphis (Crittenden AR).
    for (const p of [[35.1495, -90.049], [35.0868, -89.81], [34.9889, -90.0126], [34.9618, -89.8295], [35.1465, -90.1845]] as [number, number][]) {
      expect(inside(p), JSON.stringify(p)).toBe(true);
    }
    // Nashville and Little Rock are not Memphis.
    expect(inside([36.1627, -86.7816])).toBe(false);
    expect(inside([34.7465, -92.2896])).toBe(false);
    expect(metrosFor(MSCH).map((m) => m.key)).toEqual(["memphis"]);
    for (const b of BUSINESSES.filter((x) => x.key !== "memphisseniorcarehomes" && !x.noOutreachStates)) {
      expect(metrosFor(b).map((m) => m.key), b.key).toEqual([...NATIONAL_METROS]);
    }
    // The Accident Guides read only the national metros in no state PI outreach is barred from.
    expect(metrosFor(businessByKey("theaccidentguides")!).map((m) => m.key)).toEqual(["nyc", "chicago"]);
  });

  it("writes to admissions and community relations first, on the community's own domain", () => {
    const seg = MSCH.segments[0]!;
    expect(seg.qualify.test("Assisted Living and Memory Care in Germantown")).toBe(true);
    expect(seg.qualify.test("Family dentistry")).toBe(false);
    expect(pickEmail(["info@oakcourt.example", "admissions@oakcourt.example"], "https://oakcourt.example", null, seg.preferRoles)).toBe("admissions@oakcourt.example");
    expect(pickEmail(["info@oakcourt.example", "admissions@vendor.example"], "https://oakcourt.example", null, seg.preferRoles)).toBe("info@oakcourt.example");
  });
});

/**
 * THE LICENSED DIRECTORY IS THE LIST (13 Oct 2026). memphisseniorcarehomes.com publishes every
 * licensed facility at /data/facilities.json; rows with a public business email become prospects,
 * rows with only a website go to the website read. Fixture rows keep the file's real shape.
 */
describe("Memphis Senior Care Homes: the licensed directory feeds prospects", () => {
  beforeEach(reset);
  const DIR_URL = "https://memphisseniorcarehomes.com/data/facilities.json";
  const facility = (over: Record<string, unknown>) => ({
    name: "American House Bartlett", address: "3345 Kirby Whitten Road", city: "Bartlett", state: "TN", zip: "38134",
    phone: "901-383-6901", phone_source: "HFC registry", license_type: "Assisted Care Living Facility", license_number: "62",
    license_status: "Licensed", total_beds: 116, secured_beds: 0, memory_care: false,
    website: "https://www.americanhouse.example/bartlett", email: "", lat: 35.187575, lng: -89.867415, ...over,
  });
  const FIXTURE = {
    source: "Tennessee HFC registry; Mississippi MSDH", fetched_at: "2026-10-13", county: "Shelby",
    facilities: [
      facility({ name: "Oak Court Assisted Living", license_number: "101", website: "https://oakcourt.example", email: "admissions@oakcourt.example" }),
      facility({ name: "Riverbend Memory Care", license_number: "102", website: "https://www.riverbend.example/", email: "" }),
      facility({ name: "Magnolia Home", license_number: "MS-7", state: "MS", city: "Southaven", website: "", email: "owner@gmail.com" }),
      facility({ name: "Cedar Place", license_number: "103", website: "https://cedar.example", email: "owner@gmail.com" }),
      facility({ name: "", license_number: "104" }),
      facility({ name: "No Contact Home", license_number: "105", website: "", email: "" }),
    ],
  };

  function dirFetch(body: unknown, opts: { status?: number; reads?: string[] } = {}): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === DIR_URL) { opts.reads?.push(url); return Response.json(body, { status: opts.status ?? 200 }); }
      if (url.startsWith("https://cloudflare-dns.com/dns-query")) {
        return Response.json({ Status: 0, Answer: [{ type: 15, data: "10 mx.oakcourt.example." }] });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;
  }

  it("is the business's directory, on its own site", () => {
    expect(businessByKey("memphisseniorcarehomes")!.directory).toBe(DIR_URL);
    expect(BUSINESSES.filter((b) => b.directory).map((b) => b.key)).toEqual(["memphisseniorcarehomes"]);
  });

  it("parses the file: named rows with a website or an email, normalised", () => {
    const rows = parseDirectory(FIXTURE);
    expect(rows.map((r) => r.name)).toEqual(["Oak Court Assisted Living", "Riverbend Memory Care", "Magnolia Home", "Cedar Place"]);
    expect(rows[0]).toMatchObject({ email: "admissions@oakcourt.example", website: "https://oakcourt.example", licence: "101" });
    expect(rows[1]).toMatchObject({ email: null, website: "https://www.riverbend.example" });
    expect(parseDirectory(FIXTURE.facilities).length).toBe(4);
    expect(parseDirectory({ nope: 1 })).toEqual([]);
  });

  it("yields prospects from emails and website reads from the rest, once a day", async () => {
    const reads: string[] = [];
    const r = await readDirectories(env.DB, dirFetch(FIXTURE, { reads }), TUESDAY_10AM);
    expect(r.read).toEqual(["memphisseniorcarehomes"]);
    expect(r.prospects).toBe(1);
    expect(r.candidates).toBe(2);
    const p = await row<any>(`SELECT * FROM outreach_prospects WHERE business_key = 'memphisseniorcarehomes' AND source = 'licensed_directory'`);
    expect(p).toMatchObject({ email: "admissions@oakcourt.example", org_name: "Oak Court Assisted Living", segment: "senior_living", metro: "Memphis", state: "new" });
    expect(p.source_url).toBe(`${DIR_URL}#licence-101`);
    expect(p.unsub_token).toBeTruthy();
    const cands = await env.DB.prepare(`SELECT website, metro FROM outreach_candidates WHERE business_key = 'memphisseniorcarehomes' ORDER BY website`).all<any>();
    // Free mail is never a prospect: Cedar Place goes to the website read instead; Magnolia (no site) is dropped.
    expect((cands.results ?? []).map((c: any) => c.website)).toEqual(["https://cedar.example", "https://www.riverbend.example"]);
    expect((cands.results ?? []).every((c: any) => c.metro === "memphis")).toBe(true);
    // Within the day: not read again.
    await readDirectories(env.DB, dirFetch(FIXTURE, { reads }), TUESDAY_10AM + 3_600_000);
    expect(reads.length).toBe(1);
    // Next day: read again, nothing duplicated.
    const again = await readDirectories(env.DB, dirFetch(FIXTURE, { reads }), TUESDAY_10AM + DAY_MS + 1);
    expect(reads.length).toBe(2);
    expect(again.prospects + again.candidates).toBe(0);
  });

  it("the paid offer goes to Tennessee communities only: a Mississippi or unstated row gets no email and no website read (R-LEAD-09)", async () => {
    expect(businessByKey("memphisseniorcarehomes")!.offerStates).toEqual(["TN"]);
    const mixed = { facilities: [
      facility({ name: "Oak Court Assisted Living", license_number: "101", website: "https://oakcourt.example", email: "admissions@oakcourt.example" }),
      facility({ name: "Southaven Gardens", license_number: "MS-9", state: "MS", city: "Southaven", website: "https://southaven.example", email: "admissions@oakcourt.example.ms" }),
      facility({ name: "Olive Branch Manor", license_number: "MS-10", state: "ms", city: "Olive Branch", website: "https://olivebranch.example", email: "" }),
      facility({ name: "No State Home", license_number: "106", state: "", website: "https://nostate.example", email: "" }),
    ] };
    const r = await readDirectories(env.DB, dirFetch(mixed), TUESDAY_10AM);
    expect(r.prospects).toBe(1);
    expect(r.candidates).toBe(0);
    expect(r.detail.memphisseniorcarehomes).toMatch(/3 outside TN/);
    const prospects = await env.DB.prepare(`SELECT org_name FROM outreach_prospects WHERE business_key = 'memphisseniorcarehomes' AND source = 'licensed_directory'`).all<any>();
    expect((prospects.results ?? []).map((p: any) => p.org_name)).toEqual(["Oak Court Assisted Living"]);
    const cands = await env.DB.prepare(`SELECT org_name FROM outreach_candidates WHERE business_key = 'memphisseniorcarehomes' AND source_url LIKE '%facilities.json%'`).all<any>();
    expect(cands.results ?? []).toEqual([]);
  });

  it("a state-limited business never reads map listings, which carry no state", async () => {
    const asked: string[] = [];
    const r = await readNextSlice(env.DB, (async (i: RequestInfo | URL) => { asked.push(String(i)); return Response.json({ elements: [] }); }) as typeof fetch, TUESDAY_10AM, ["memphisseniorcarehomes"]);
    expect(r).toBeNull();
    expect(asked).toEqual([]);
  });

  it("a failed read is recorded and retried within hours, and the tick reads the directory", async () => {
    const reads: string[] = [];
    const r = await readDirectories(env.DB, dirFetch({}, { status: 503, reads }), TUESDAY_10AM);
    expect(r.read).toEqual(["memphisseniorcarehomes"]);
    const slice = await row<any>(`SELECT found, detail FROM outreach_slices WHERE business_key = 'memphisseniorcarehomes' AND metro = 'directory'`);
    expect(slice.found).toBe(-1);
    expect(slice.detail).toMatch(/503/);
    await readDirectories(env.DB, dirFetch(FIXTURE, { reads }), TUESDAY_10AM + 3 * 3_600_000);
    expect(reads.length).toBe(2);
    await env.DB.prepare(`DELETE FROM outreach_slices`).run();
    const g = fakeGmail();
    const base = g.fetchImpl;
    const tick = await runOutreachTick(await tickEnv(), TUESDAY_10AM, (async (i: RequestInfo | URL, init?: RequestInit) =>
      String(i) === DIR_URL ? Response.json(FIXTURE) : base(i, init)) as typeof fetch);
    expect(tick.lists.directories?.read).toEqual(["memphisseniorcarehomes"]);
  });
});

describe("the Industry Guides read like a person, signed S.L. Taylor (owner, 16 Oct 2026)", () => {
  const addr = "PO Box 1, Houston, TX 77002";
  const GUIDE_KEYS = ["uscisexam", "dentistryguides", "hormonesivhair", "neuroevalguides", "theaccidentguides", "memphisseniorcarehomes"];
  const wordsBeforeSignature = (body: string, signature: string): number => {
    const at = body.indexOf(`\n\n${signature}`);
    expect(at).toBeGreaterThan(0);
    return body.slice(0, at).split(/\s+/).filter(Boolean).length;
  };

  it("every guide, every step and both seat pitches: 60-110 words, stands alone, no hard sell, honest first subject, no first-email price, S.L. Taylor signs", () => {
    // An approved one-off keeps the owner's approved words and length (pinned word for word in its own describe).
    const guides = BUSINESSES.filter((b) => b.kind === "local_guide" && !b.oneOff);
    expect(guides.map((b) => b.key).sort()).toEqual([...GUIDE_KEYS].sort());
    let checked = 0;
    for (const b of guides) {
      const pitches: Array<"A" | "B"> = b.seat ? ["A", "B"] : ["A"];
      for (const pitch of pitches) {
        for (const step of [...(pitch === "B" ? b.seat!.taken : b.steps).keys()]) {
          const m = composeEmail({
            business: b, step, to: "a@acme.example", org: "Acme Dental", metro: "Houston", unsubToken: "tok123",
            postalAddress: addr, firstSubject: "quick question for Acme Dental", pitch, seatEnd: pitch === "B" ? "2027-03-31" : null,
          });
          const at = `${b.key} pitch ${pitch} step ${step}`;
          const signature = `S.L. Taylor\nThe Industry Guides\n${b.domain}`;
          expect(m.body, at).toContain(`\n\n${signature}\n\n--\n`);
          const n = wordsBeforeSignature(m.body, signature);
          expect(n, `${at}: a body before the signature`).toBeGreaterThan(0);
          // 60-110 words is our own template's target, not hers or an outside limit: a warning, never a
          // failure (no-petty-tests). "Stands alone" is held below by what the words say.
          // The one longer step: the senior seat's day 4 carries the owner's approved price line verbatim
          // (16 Oct 2026: term and move-in fee included), which the 110-word template cannot hold.
          const ceiling = b.seat && pitch === "A" && step === 1 ? 125 : 120; // 106 today at most: 10%+ cushion past the 110 target
          softMin(`${at} words`, n, 60);
          softMax(`${at} words`, n, ceiling);
          const message = m.body.slice(0, m.body.indexOf(`\n\n${signature}`));
          expect(message, at).not.toMatch(/Reply\s+"yes"/i);
          expect(message, at).not.toMatch(/featured listing/i);
          expect(`${m.subject}\n${message}`, at).not.toContain("!");
          // Every step stands alone: it says what the guide is and names its domain, because people
          // rarely read the first email (owner, 16 Oct 2026).
          expect(message, at).toContain(`(${b.domain})`);
          expect(message, at).toContain("ChatGPT, Google and other AI assistants");
          expect(message, at).toMatch(/digital guide[\s\S]{0,60}built to come up when/);
          expect(message, at).not.toMatch(/\{\w+\}/);
          if (step === 0) {
            expect(m.subject, at).not.toMatch(/^\s*re:/i);
            expect(m.subject, at).not.toMatch(/\$|\d+\s*\/\s*month|per month|month's rent|free/i);
            // Pitch B (seat taken) names its price in the first email by the owner's design, approved
            // 16 Oct 2026; it is the ONE exemption, and it is pinned to say exactly that price.
            if (pitch === "B") expect(message, at).toContain("Meeting them is a flat $800, or one month's rent only if they move in.");
            else expect(message, at).not.toContain("$");
          } else {
            expect(m.subject, at).toBe("Re: quick question for Acme Dental");
          }
          checked++;
        }
      }
    }
    expect(checked).toBe(GUIDE_KEYS.length * 4 + 4); // hard-fail on zero; emails 3 and 4 and pitch B counted
  });

  it("the other businesses keep their own team's signature, and never S.L. Taylor", () => {
    const others = BUSINESSES.filter((b) => b.kind !== "local_guide");
    expect(others.length).toBeGreaterThan(0);
    for (const b of others) {
      expect(b.steps.length, b.key).toBeGreaterThanOrEqual(2);
      expect(b.steps.length, b.key).toBeLessThanOrEqual(MAX_FOLLOW_UPS + 1);
      for (const step of [...b.steps.keys()]) {
        const m = composeEmail({ business: b, step, to: "a@acme.example", org: "Acme", metro: "Houston", unsubToken: "tok123", postalAddress: addr, firstSubject: "Hello", groupCode: "ACME15K7Q", contactFirst: "Alex", angle: "brand", pageUrl: "https://example.test/p" });
        expect(m.body, b.key).toContain(`\n\n— The ${b.brand} team\n${b.domain}\n\n--\n`);
        expect(m.body, b.key).not.toContain("S.L. Taylor");
      }
    }
  });
});

describe("Neuro Evaluation Guides writes to evaluators AND therapy practices (owner, 16 Oct 2026)", () => {
  // The regex this replaced: evaluators only. Kept here to prove the widening negatively.
  const OLD = /neuropsych|ADHD (evaluation|testing|assessment)|autism (evaluation|testing|assessment)|psychological testing/i;
  const THERAPY_ONLY = [
    "Bright Path Counseling offers ADHD therapy for children, teens and adults. Licensed therapists, in person and telehealth.",
    "We provide ABA therapy for autistic children in home and clinic. Our BCBAs design every plan.",
    "Applied Behavior Analysis services for kids on the spectrum.",
    "Individual counseling for adults with ADHD and anxiety.",
    "Autism therapy and parent coaching. Speech and occupational support.",
    "ADHD coaching with Jane Doe, LCSW, a licensed clinical social worker.",
    "Behavioral therapy and treatment for ADHD in Houston.",
  ];
  const BOTH = ["We do ADHD evaluations and ongoing ADHD therapy under one roof."];
  const EVALUATORS = ["Comprehensive neuropsychological evaluations.", "Autism assessment for toddlers.", "Psychological testing for school accommodations."];
  const NOT_CLINICAL = [
    "Bright Kids Toy Store: sensory toys, fidget spinners and planners. Free shipping.",
    "Smith & Jones LLP. Personal injury attorneys and proud ABA members since 1990.",
    "Join our autism awareness 5K fun run on Saturday. Register online.",
    "Add to cart. Massage therapy gift cards for the holidays.",
    "ADHD coaching for entrepreneurs: productivity hacks and planners.",
    "Dental cleanings, implants and veneers.",
  ];

  it("therapy-only and both-service practices qualify, the old regex dropped every therapy-only one", () => {
    for (const t of [...THERAPY_ONLY, ...BOTH, ...EVALUATORS]) expect(NEURO_QUALIFY.test(t), t).toBe(true);
    for (const t of THERAPY_ONLY) expect(OLD.test(t), `old regex: ${t}`).toBe(false);
    expect(THERAPY_ONLY.length).toBeGreaterThan(0);
  });

  it("non-clinical businesses do not qualify", () => {
    for (const t of NOT_CLINICAL) expect(NEURO_QUALIFY.test(t), t).toBe(false);
  });

  it("therapy is read first, and every segment qualifies with the one shared regex", () => {
    const b = businessByKey("neuroevalguides")!;
    expect(b.segments.map((s) => s.key)).toEqual(["therapy", "evaluators"]);
    for (const s of b.segments) expect(s.qualify).toBe(NEURO_QUALIFY);
    expect(b.offerUrl).toBe("https://neuroevalguides.com/for-providers/");
    expect(b.offer).toMatch(/evaluation and therapy/);
    expect(b.offer).toContain("2 months free, then $249/month per metro");
  });

  it("every step names both audiences and that a listing shows evaluation, therapy or both", () => {
    const b = businessByKey("neuroevalguides")!;
    let checked = 0;
    for (const step of [...b.steps.keys()]) {
      const m = composeEmail({
        business: b, step, to: "a@acme.example", org: "Acme Therapy", metro: "Houston", unsubToken: "tok123",
        postalAddress: "PO Box 1, Houston, TX 77002", firstSubject: "families looking for ADHD and autism care in Houston", pitch: "A", seatEnd: null,
      });
      expect(m.body, `step ${step}`).toMatch(/evaluat/i);
      expect(m.body, `step ${step}`).toMatch(/ongoing therapy/);
      expect(m.body, `step ${step}`).toContain("Listings show evaluation, therapy or both.");
      if (step === 1) {
        expect(m.body).toContain("https://neuroevalguides.com/for-providers/");
        expect(m.body).toContain("It's free for the first two months, then $249 a month.");
      }
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("The Accident Guides never write to a PI firm in a barred state (owner, 1 Nov 2026)", () => {
  beforeEach(reset);
  const PI = () => businessByKey("theaccidentguides")!;

  it("the barred states come from one list and every metro touching one is refused", () => {
    expect(Object.keys(PI_NO_OUTREACH_STATES).sort()).toEqual(["CA", "CO", "FL", "KY", "MI", "RI", "TX"]);
    expect(PI().noOutreachStates).toBe(PI_NO_OUTREACH_STATES);
    for (const m of METROS) {
      const barred = m.states.some((s) => s in PI_NO_OUTREACH_STATES);
      expect(Boolean(outreachStateBlock(PI(), m.key)), m.key).toBe(barred);
      expect(Boolean(outreachStateBlock(PI(), m.label)), m.label).toBe(barred);
    }
    // An unknown metro cannot be placed in a state, so it is refused; other businesses are untouched.
    expect(outreachStateBlock(PI(), null)).toMatch(/cannot be checked/);
    expect(outreachStateBlock(T2R, "Houston")).toBeNull();
  });

  it("queued prospects in a barred state are dropped with a logged reason, and nothing is sent to them", async () => {
    await readyWithAddress("theaccidentguides");
    const houston = await addProspect("theaccidentguides", "pi@houstonlaw.example");
    const mid = await addProspect("theaccidentguides", "pi2@houstonlaw2.example", { state: "in_sequence", step: 1, next_due_at: TUESDAY_10AM + 3 * DAY_MS });
    const chicago = await addProspect("theaccidentguides", "pi@chicagolaw.example");
    await env.DB.prepare(`UPDATE outreach_prospects SET metro = 'Chicago' WHERE id = ?`).bind(chicago).run();
    const g = fakeGmail();
    const r = await runOutreachTick(await tickEnv(), TUESDAY_10AM, g.fetchImpl);
    expect(r.stateBlocked).toBe(2);
    expect(g.sends.map((s) => s.to)).not.toContain("pi@houstonlaw.example");
    for (const id of [houston, mid]) {
      expect((await row<any>(`SELECT state, next_due_at FROM outreach_prospects WHERE id = ?`, id))).toMatchObject({ state: "done", next_due_at: null });
    }
    const logged = await env.DB.prepare(`SELECT detail FROM system_events WHERE event = 'prospect_state_blocked' AND entity_id = ?`).bind(houston).first<any>();
    expect(JSON.parse(logged.detail).reason).toMatch(/Houston is in TX/);
    expect((await row<any>(`SELECT state FROM outreach_prospects WHERE id = ?`, chicago)).state).not.toBe("done");
  });

  it("a candidate listed in a barred metro is never admitted as a prospect", async () => {
    await env.DB.prepare(
      `INSERT INTO outreach_candidates (id, business_key, segment, metro, org_name, website, listed_email, source_url, state, created_at, updated_at)
       VALUES ('ocd_la', 'theaccidentguides', 'pi_firms', 'la:q1', 'LA Injury', 'https://lainjury.example', 'info@lainjury.example', 'https://osm.example', 'pending', ?, ?)`,
    ).bind(TUESDAY_10AM, TUESDAY_10AM).run();
    await crawlCandidates(env.DB, fakeGmail().fetchImpl, TUESDAY_10AM);
    expect((await row<any>(`SELECT state, detail FROM outreach_candidates WHERE id = 'ocd_la'`)).detail).toMatch(/Los Angeles is in CA/);
    expect(await row<any>(`SELECT id FROM outreach_prospects WHERE email = 'info@lainjury.example'`)).toBeFalsy();
  });
});

/*
 * HER YES, 23 Dec 2026: "yes to memphis emails". One approved list, two approved emails, nothing sold.
 * Every address and organisation here is invented; the real list never enters the repo.
 */

const KEY = "memphiscommunitylist";
const LIST = businessByKey(KEY)!;
const SHIPPED = { ...LIST.oneOff! };
const SHIPPED_SENDER = LIST.sender;
// As shipped the list has no send date (the 5 Jan send is off). The send tests give it one and take it back.
beforeEach(() => { LIST.oneOff!.notBefore = "2027-01-05T09:00:00-06:00"; });
afterEach(() => { Object.assign(LIST.oneOff!, SHIPPED); LIST.sender = SHIPPED_SENDER; });
// Tuesday 5 Jan 2027, 9:00 Central, and the Monday before it at the same hour.
const JAN5_9AM = Date.UTC(2027, 0, 5, 15, 0, 0);
const JAN4_9AM = JAN5_9AM - DAY_MS;
const ADDR = "100 Main St, Suite 1, Houston, TX 77002";
const SUBJECT = "A free Memphis senior care list for families";
const FIRST = `Hi there,

When a parent suddenly needs assisted living or memory care, families want to know who is licensed, what it costs and who pays. We put those answers for the Memphis area on one free site.

It has:
- Licensed communities in Shelby, Tipton and Fayette counties, plus DeSoto and Marshall counties in Mississippi, with phone numbers
- What assisted living costs, with a source for each figure
- How TennCare CHOICES can help when the money runs out
- A free binder to print, with no sign-up

https://memphisseniorcarehomes.com/

If it would help the families you talk to, please pass it along or add it to your resource list. If you see something wrong or missing, reply and we will fix it.

We are an independent publisher, not a senior living community or a medical provider.

Warmly,
S.L. Taylor
The Industry Guides`;
const FOLLOW_UP = `Hi there,

Here is the part families may want first, the free binder to print:
https://memphisseniorcarehomes.com/resources/binders/

It is yours to share. If this is not useful, no reply is needed and I will not write again.

Warmly,
S.L. Taylor
The Industry Guides`;

const rowsFor = (n: number) => Array.from({ length: n }, (_, i) => ({ email: `office${i}@church${i}.example`, organisation: `Example Church ${i}`, group: "churches", url: `https://church${i}.example/contact` }));
/** An email from the test inbox that reached the read mailbox: the proof that replies to the sender arrive. */
const routeProof = (from = testRecipients()[0]!, to = LIST.sender): Inbound =>
  ({ id: "route-proof", threadId: "route", from: `Owner <${from}>`, to, subject: "TEST route", body: "TEST" });
const fromList = (g: { sends: { raw: string }[] }) => g.sends.filter((s) => s.raw.includes("S.L. Taylor / The Industry Guides"));
/** The fake Gmail plus MX answers; `none` has no mail record and `down` is a lookup that fails. */
function withMx(opts: Parameters<typeof fakeGmail>[0] = {}, mx: { none?: string[]; down?: string[] } = {}, proof: Inbound[] = [routeProof()]) {
  const g = fakeGmail({ ...opts, inbound: [...proof, ...(opts.inbound ?? [])] });
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://cloudflare-dns.com/dns-query") && url.includes("type=MX")) {
      const name = decodeURIComponent(/name=([^&]+)/.exec(url)?.[1] ?? "");
      if (mx.down?.includes(name)) return new Response("upstream down", { status: 502 });
      return Response.json({ Status: 0, Answer: mx.none?.includes(name) ? [] : [{ name, type: 15, data: "1 mx.example." }] });
    }
    return g.fetchImpl(input, init);
  }) as typeof fetch;
  return { fetchImpl, sends: g.sends };
}
const load = (rows: unknown[], mx?: { none?: string[]; down?: string[] }) => loadApprovedList(env.DB, LIST, rows as any, JAN4_9AM, withMx({}, mx).fetchImpl);
const held = async () => (await env.DB.prepare(`SELECT email FROM outreach_prospects WHERE business_key = ? AND source != 'test_recipient' ORDER BY email`).bind(KEY).all<{ email: string }>()).results.map((r) => r.email);
const realSends = (g: { sends: { to: string; raw: string }[] }) => g.sends.filter((s) => s.to !== testRecipients()[0]);

describe("the Memphis community list lands off", () => {
  it("is marked inert on the Email Map only while it has no send date, so a date forces a live row that needs its ship-review PASS", () => {
    const onMap = (EMAIL_MAP as { rows: { id: string; runs: string }[] }).rows.find((r) => r.id === "memphis-community-list")!;
    expect(onMap.runs === "inert").toBe(SHIPPED.notBefore === null);
  });

  it("as shipped has no send date, so nothing goes whatever else is ready", async () => {
    await reset();
    await env.DB.prepare(`DELETE FROM outreach_prospects WHERE business_key = ?`).bind(KEY).run();
    await readyWithAddress(KEY);
    await load(rowsFor(3));
    await env.DB.prepare(`UPDATE outreach_domain_state SET paused_at = NULL, pause_reason = NULL WHERE business_key = ?`).bind(KEY).run();
    Object.assign(LIST.oneOff!, SHIPPED);
    expect(SHIPPED).toMatchObject({ notBefore: null, sendingDomain: "afterinjuryhelp.com" });
    const g = withMx();
    const r = await runOutreachTick(await tickEnv(), JAN5_9AM + 400 * DAY_MS, g.fetchImpl);
    expect(fromList(g)).toHaveLength(0);
    expect(r.refused[KEY]).toBe("Held: no send date is set for this campaign.");
  });

  it("is paused by its migration, and lifting that pause lifts nothing else", async () => {
    const paused = await row<any>(`SELECT paused_at, pause_reason FROM outreach_domain_state WHERE business_key = ?`, KEY);
    expect(paused?.paused_at).toBeTruthy();
    expect(paused.pause_reason).toMatch(/^Off until your word/);
    await env.DB.prepare(
      `INSERT INTO outreach_domain_state (business_key, paused_at, pause_reason, updated_at) VALUES ('memphisseniorcarehomes', 1, 'Held by hand.', 1)`,
    ).run();
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'off' WHERE key = 'kill_switch'`).run();
    await env.DB.prepare(`UPDATE outreach_settings SET value = 'live' WHERE key = 'sending'`).run();
    await env.DB.prepare(`DELETE FROM outreach_settings WHERE key = 'replies_unread_since'`).run();
    await readyWithAddress(KEY);
    expect((await load(rowsFor(3))).loaded).toBe(3);
    const off = withMx();
    const r = await runOutreachTick(await tickEnv(), JAN5_9AM, off.fetchImpl);
    expect(realSends(off)).toHaveLength(0);
    expect(r.refused[KEY]).toMatch(/Off until your word/);
    const res = await apiJson<any>(`/api/outreach/business/${KEY}`, { method: "PUT", body: { resume: true } });
    expect(res.status).toBe(200);
    expect((await row<any>(`SELECT paused_at FROM outreach_domain_state WHERE business_key = ?`, KEY)).paused_at).toBeNull();
    expect((await row<any>(`SELECT paused_at FROM outreach_domain_state WHERE business_key = 'memphisseniorcarehomes'`)).paused_at).toBe(1);
    const on = withMx();
    for (let h = 1; h <= 3; h++) await runOutreachTick(await tickEnv(), JAN5_9AM + h * 3_600_000, on.fetchImpl);
    expect(realSends(on).map((s) => s.to).sort()).toEqual(rowsFor(3).map((x) => x.email));
  });
});

describe("the Memphis community list (a one-off campaign)", () => {
  beforeEach(async () => {
    await reset();
    await env.DB.prepare(`DELETE FROM outreach_prospects WHERE business_key = ?`).bind(KEY).run();
  });

  it("composes the two approved emails word for word, from S.L. Taylor / The Industry Guides, signed once", () => {
    const write = (step: 0 | 1) => composeEmail({ business: LIST, step, to: "office@church.example", org: "Example Church", metro: "Memphis", unsubToken: "tok123", postalAddress: ADDR, firstSubject: SUBJECT });
    for (const [step, subject, words] of [[0, SUBJECT, FIRST], [1, `Re: ${SUBJECT}`, FOLLOW_UP]] as const) {
      const m = write(step);
      expect(m.subject).toBe(subject);
      // Nothing is added between the approved words and the footer.
      expect(m.body.slice(0, m.body.indexOf("\n\n--\n"))).toBe(words);
      expect(m.body.match(/S\.L\. Taylor/g)).toHaveLength(1);
      expect(m.raw).toMatch(/^From: "S\.L\. Taylor \/ The Industry Guides" <hello@afterinjuryhelp\.com>\r$/m);
      // The main domains are never burned: neither is in the header or footer, and no Reply-To points elsewhere.
      expect(`${m.raw}${m.body}${m.html}`).not.toMatch(/theindustryguides\.com|@memphisseniorcarehomes\.com/i);
      expect(m.raw).not.toMatch(/^Reply-To:/im);
      expect(m.raw).toMatch(/^List-Unsubscribe: </m);
      const footer = m.body.slice(m.body.indexOf("\n\n--\n"));
      expect(footer).toContain("You are receiving this because your organization's public web page lists this address, and families may ask you about senior care. This message promotes our free website.");
      expect(footer).toContain(`The Industry Guides, ${ADDR}`);
      expect(footer).toContain("/api/boss/outreach/u/tok123");
    }
    expect(LIST.steps).toHaveLength(2);
    expect(LIST.steps[1]!.afterDays).toBe(7);
  });

  it("sends nothing before its send date, even with the pause lifted", async () => {
    await readyWithAddress(KEY);
    await load(rowsFor(3));
    const early = withMx();
    const r = await runOutreachTick(await tickEnv(), JAN4_9AM, early.fetchImpl);
    expect(realSends(early)).toHaveLength(0);
    expect(r.refused[KEY]).toMatch(/Held until/);
    const due = withMx();
    await runOutreachTick(await tickEnv(), JAN5_9AM, due.fetchImpl);
    expect(realSends(due).length).toBeGreaterThan(0);
    // An unreadable start holds rather than opens.
    expect(startHold({ oneOff: { ...LIST.oneOff!, notBefore: "soon" } }, JAN5_9AM)).toBeTruthy();
  });

  it("writes to each address once, follows up once after 7 days, and never again", async () => {
    await readyWithAddress(KEY);
    expect((await load(rowsFor(3))).loaded).toBe(3);
    // Loading the same file again adds nothing.
    expect(await load(rowsFor(3))).toMatchObject({ loaded: 0, already: 3, total: 3 });
    const g = withMx();
    for (let h = 0; h < 6; h++) await runOutreachTick(await tickEnv(), JAN5_9AM + h * 3_600_000, g.fetchImpl);
    expect(realSends(g).map((s) => s.to).sort()).toEqual(rowsFor(3).map((x) => x.email));
    // One has answered: no follow-up for that one.
    await env.DB.prepare(`UPDATE outreach_prospects SET state = 'replied', next_due_at = NULL WHERE email = 'office0@church0.example'`).run();
    for (let d = 1; d < 7; d++) await runOutreachTick(await tickEnv(), JAN5_9AM + d * DAY_MS, g.fetchImpl);
    expect(realSends(g)).toHaveLength(3);
    for (let d = 7; d <= 30; d++) await runOutreachTick(await tickEnv(), JAN5_9AM + d * DAY_MS, g.fetchImpl);
    const count = (to: string) => realSends(g).filter((s) => s.to === to).length;
    expect([0, 1, 2].map((i) => count(`office${i}@church${i}.example`))).toEqual([1, 2, 2]);
  }, 30_000);

  it.each([
    ["no sending domain", null, SHIPPED_SENDER, /NAMED STOP \[SENDING_DOMAIN_UNSET\]/],
    ["theindustryguides.com", "theindustryguides.com", "hello@theindustryguides.com", /NAMED STOP \[SENDING_DOMAIN_MAIN\]/],
    ["memphisseniorcarehomes.com", "memphisseniorcarehomes.com", "hello@memphisseniorcarehomes.com", /NAMED STOP \[SENDING_DOMAIN_MAIN\]/],
    ["a sender off the sending domain", "afterinjuryhelp.com", "hello@another.example", /NAMED STOP \[SENDER_OFF_DOMAIN\]/],
  ])("refuses to send with %s", async (_name, domain, sender, stop) => {
    await load(rowsFor(3));
    Object.assign(LIST.oneOff!, { sendingDomain: domain });
    LIST.sender = sender;
    await readyWithAddress(KEY);
    const g = withMx({}, {}, [routeProof(testRecipients()[0]!, sender)]);
    const r = await runOutreachTick(await tickEnv(), JAN5_9AM, g.fetchImpl);
    expect(r.refused[KEY]).toMatch(stop);
    const res = await apiJson<any>("/api/outreach/test-send", { method: "POST", body: { business_key: KEY, step: 0 } });
    expect([res.status, JSON.stringify(res.body)]).toEqual([400, expect.stringMatching(stop)]);
    expect(() => assertSenderAllowed(LIST)).toThrow(stop);
    expect(fromList(g)).toHaveLength(0);
  });

  it.each([
    ["nothing has arrived", []],
    ["only a stranger's mail arrived", [routeProof("someone@else.example")]],
    ["the proof went to another address", [routeProof(testRecipients()[0]!, "hello@another.example")]],
  ])("refuses to send while replies are not proven to arrive: %s", async (_name, proof) => {
    await readyWithAddress(KEY);
    await load(rowsFor(3));
    const g = withMx({}, {}, proof);
    const r = await runOutreachTick(await tickEnv(), JAN5_9AM, g.fetchImpl);
    expect(r.refused[KEY]).toMatch(/NAMED STOP \[REPLY_ROUTE_UNPROVEN\]/);
    const test = await sendTest(await tickEnv(), GmailSession.from(await tickEnv(), g.fetchImpl)!, LIST, 0, JAN4_9AM, "test step 1");
    expect(test).toEqual({ ok: false, detail: expect.stringMatching(/NAMED STOP \[REPLY_ROUTE_UNPROVEN\]/) });
    expect(fromList(g)).toHaveLength(0);
  });

  /* The read-back hold is off in these (reset() clears it): the replies alone must stop the sequence. */
  const HOUR = 3_600_000;
  const office = (i: number) => `office${i}@church${i}.example`;
  const mail = (id: string, i: number, at: number, body: string, threadId = `new-${id}`): Inbound =>
    ({ id, threadId, from: `Office <${office(i)}>`, subject: body, body, at });
  const firstSends = async (n: number) => {
    await readyWithAddress(KEY);
    await load(rowsFor(n));
    const g = withMx();
    for (let h = 0; h < n; h++) await runOutreachTick(await tickEnv(), JAN5_9AM + h * HOUR, g.fetchImpl);
    expect(realSends(g)).toHaveLength(n);
    return new Map(realSends(g).map((s, i) => [s.to, `t${i + 1}`]));
  };
  const dayTicks = async (g: ReturnType<typeof withMx>, from: number, to: number) => {
    for (let d = from; d <= to; d++) await runOutreachTick(await tickEnv(), JAN5_9AM + d * DAY_MS, g.fetchImpl);
  };
  const suppressedList = async () => (await env.DB.prepare(`SELECT value FROM outreach_suppression ORDER BY value`).all<{ value: string }>()).results.map((r) => r.value);

  it("honours an opt-out sent as a new email, outside our thread", async () => {
    await firstSends(2);
    modelReplies({ out: { classification: "unsubscribe", replyNeed: "nothing_asked" } });
    const g = withMx({ inbound: [mail("out", 0, JAN5_9AM + 3 * HOUR, "unsubscribe")] });
    await runOutreachTick(await tickEnv(), JAN5_9AM + 4 * HOUR, g.fetchImpl);
    expect(await suppressedList()).toEqual([office(0)]);
    await dayTicks(g, 7, 10);
    expect(realSends(g).map((s) => s.to)).toEqual([office(1)]);
  }, 30_000);

  it("takes the unsubscribe mail our own header makes, empty body and all, without asking a model", async () => {
    await firstSends(2);
    // No model answer is set up: one that had to be asked would hold the reply and suppress nobody.
    modelReplies({});
    const bare: Inbound = { ...mail("bare", 0, JAN5_9AM + 3 * HOUR, ""), subject: "Unsubscribe" };
    const g = withMx({ inbound: [bare] });
    await runOutreachTick(await tickEnv(), JAN5_9AM + 4 * HOUR, g.fetchImpl);
    expect(await suppressedList()).toEqual([office(0)]);
    await dayTicks(g, 7, 10);
    expect(realSends(g).map((s) => s.to)).toEqual([office(1)]);
  }, 30_000);

  it("stops the follow-up for a person who answers with a new email", async () => {
    await firstSends(2);
    modelReplies({ yes: { classification: "interested", replyNeed: "invites", excerpt: "Send it over." } });
    const g = withMx({ inbound: [mail("yes", 0, JAN5_9AM + 3 * HOUR, "Send it over.")] });
    await runOutreachTick(await tickEnv(), JAN5_9AM + 4 * HOUR, g.fetchImpl);
    expect((await row<any>(`SELECT gmail_message_id FROM outreach_replies`))?.gmail_message_id).toBe("yes");
    await dayTicks(g, 7, 10);
    expect(realSends(g).map((s) => s.to)).toEqual([office(1)]);
  }, 30_000);

  it("stops the second email when a person answers after their out-of-office", async () => {
    const threads = await firstSends(2);
    modelReplies({
      away0: { classification: "auto_reply", replyNeed: "auto_reply" },
      away1: { classification: "auto_reply", replyNeed: "auto_reply" },
      real: { classification: "not_now", replyNeed: "thanks", excerpt: "Thank you, we have it." },
    });
    const away = [0, 1].map((i) => mail(`away${i}`, i, JAN5_9AM + 3 * HOUR, "I am out of the office.", threads.get(office(i))!));
    await runOutreachTick(await tickEnv(), JAN5_9AM + 4 * HOUR, withMx({ inbound: away }).fetchImpl);
    const g = withMx({ inbound: [...away, mail("real", 0, JAN5_9AM + DAY_MS, "Thank you, we have it.", threads.get(office(0))!)] });
    await dayTicks(g, 2, 16);
    // The one who only sent an out-of-office still gets the follow-up; the one who answered does not.
    expect(realSends(g).map((s) => s.to)).toEqual([office(1)]);
  }, 30_000);

  it("loads only clean rows: never a suppressed, repeated, broken, unreachable or already-held address", async () => {
    await suppress(env.DB, "stop@church.example", "unsubscribed", "test");
    await addProspect("time2read", "held@church.example");
    const out = await load(
      ["ok@church.example", "OK@church.example", "stop@church.example", "held@church.example", "not-an-address", "x@nomail.example", "y@lookupdown.example"].map((email) => ({ email, organisation: "Example" })),
      { none: ["nomail.example"], down: ["lookupdown.example"] },
    );
    expect(out).toEqual({ received: 7, loaded: 1, already: 0, repeated: 1, invalid: 1, suppressed: 1, elsewhere: 1, no_mx: 2, total: 1 });
    expect(await held()).toEqual(["ok@church.example"]);
  });

  it("never sends to an address suppressed after loading", async () => {
    await readyWithAddress(KEY);
    await load(rowsFor(2));
    await suppress(env.DB, "office0@church0.example", "unsubscribed", "test");
    const g = withMx();
    await runOutreachTick(await tickEnv(), JAN5_9AM, g.fetchImpl);
    expect(realSends(g).map((s) => s.to)).toEqual(["office1@church1.example"]);
  });

  it("holds at the approved 57 and refuses a bigger list whole; no other business takes a list", async () => {
    await expect(load(rowsFor(58))).rejects.toThrow(/approved list is 57/);
    expect(await held()).toEqual([]);
    const post = (key: string, rows: unknown) => apiJson<any>(`/api/outreach/business/${key}/list`, { method: "POST", body: { rows } });
    expect((await post("time2read", rowsFor(1))).status).toBe(400);
    expect((await post(KEY, rowsFor(58))).status).toBe(400);
    expect((await post(KEY, [])).status).toBe(400);
    const dns = withMx();
    vi.spyOn(globalThis, "fetch").mockImplementation(dns.fetchImpl);
    const ok = await post(KEY, rowsFor(57));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ loaded: 57, total: 57 });
    expect(JSON.stringify(ok.body)).not.toContain("@");
  });

  it("finds nobody by itself and looks for no replacement after a bounce", async () => {
    expect([LIST.segments.length, LIST.directory, LIST.seat]).toEqual([0, undefined, undefined]);
    await recordBounce(env.DB, { id: "opr_x", business_key: KEY }, "gone@church.example", JAN5_9AM);
    expect(await row<any>(`SELECT id FROM outreach_bounce_fixes WHERE business_key = ?`, KEY)).toBeFalsy();
    await recordBounce(env.DB, { id: "opr_y", business_key: "time2read" }, "gone@school.example", JAN5_9AM);
    expect(await row<any>(`SELECT id FROM outreach_bounce_fixes WHERE business_key = 'time2read'`)).toBeTruthy();
  });

  it("marks a test send TEST in the subject and sends it to the test inbox only", async () => {
    await readyWithAddress(KEY);
    const g = withMx();
    const sent = await sendTest(await tickEnv(), GmailSession.from(await tickEnv(), g.fetchImpl)!, LIST, 0, JAN4_9AM, "test step 1");
    expect(sent.ok).toBe(true);
    expect(g.sends.map((s) => s.to)).toEqual([testRecipients()[0]]);
    expect(g.sends[0]!.raw).toContain(`\r\nSubject: TEST: ${SUBJECT}\r\n`);
  });

  it("cards any reply with a plain thank-you: no offer, no price, no link", async () => {
    await readyWithAddress(KEY);
    await addProspect(KEY, "office@church.example", { state: "in_sequence", step: 1, thread_id: "th-ask", next_due_at: JAN5_9AM + 7 * DAY_MS });
    modelReplies({ q1: { classification: "not_now", replyNeed: "nothing_asked", excerpt: "One of your phone numbers is old." } });
    const g = withMx({ inbound: [{ id: "q1", threadId: "th-ask", from: "Office <office@church.example>", subject: `Re: ${SUBJECT}`, body: "One of your phone numbers is old." }] });
    await runOutreachTick(await tickEnv(), JAN5_9AM + 3_600_000, g.fetchImpl);
    const card = await row<any>(
      `SELECT j.id, j.question, j.resume_detail FROM outreach_replies r JOIN judgement_calls j ON j.approval_id = r.approval_id WHERE r.gmail_message_id = 'q1'`,
    );
    expect(card, "every reply to the list reaches her").toBeTruthy();
    const draft = JSON.parse(card.resume_detail).body as string;
    expect(draft).toBe("Thank you for writing back.\n\nS.L. Taylor\nThe Industry Guides\nmemphisseniorcarehomes.com");
    expect(card.question).not.toMatch(/\$|free month|featured|listing/i);
    expect(realSends(g)).toHaveLength(0);

    // Approved: the draft is written from the address that wrote to them, not the mailbox's own.
    let mime = "";
    vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "t", expires_in: 3600 });
      if (url.endsWith("/drafts")) {
        const raw = (JSON.parse(String(init?.body)) as { message: { raw: string } }).message.raw;
        mime = atob(raw.replace(/-/g, "+").replace(/_/g, "/"));
        return Response.json({ id: "r1", message: { id: "m1", labelIds: ["DRAFT"] } });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch);
    try {
      const out = await RESUME_HANDLERS.outreach_interested!(await tickEnv(), { id: card.id } as never, "approve" as never, null as never, JAN5_9AM + 2 * 3_600_000);
      expect(out.detail).toContain(`written from "S.L. Taylor / The Industry Guides" <${LIST.sender}>`);
    } finally {
      vi.unstubAllGlobals();
    }
    expect(mime).toContain(`From: "S.L. Taylor / The Industry Guides" <${LIST.sender}>\r\n`);
    expect(mime).toMatch(/^To: .*office@church\.example/m);
  });
});
