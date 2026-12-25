/**
 * SIMONE'S "GO?" CARD FOR EVERY INVITATION (owner-approved plan, 8 Nov 2026). The three guards the plan
 * names, each proven to fail without its code (see the PR), plus the lifecycle around them:
 *   1. a Yes never sends without her tap (the duty and a GET send nothing; one POST sends once);
 *   2. an outside RSVP link is never clicked by the system;
 *   3. a Not sure comes back exactly once.
 * Synthetic people and addresses only (example.com); the repo is public.
 */
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../../src/worker/boss/index";
import { setCommandFetch } from "../../src/worker/boss/commands/google";
import { runInvitations, setInviteModel } from "../../src/worker/boss/invitations/run";
import { materialiseDueDuties } from "../../src/worker/boss/duties/materialise";
import { connectSimoneGoogle, disconnectSimoneGoogle, enableSickDay, simoneAccounts, startSimoneGoogle, switchSimoneAccount } from "../../src/worker/boss/agents/simoneAccounts";
import { BRAND_MAILBOXES, DEFAULT_MAILBOX, WORKSPACE_MAILBOXES } from "../../src/shared/boss/commands/parse.mjs";
import { stubFetch } from "./helpers";
import { addDays, centralDay, inviteInboxes } from "../../src/shared/boss/invitations/invitations.mjs";
import { HOME_TZ, instantAt } from "../../src/shared/boss/ownerTime.mjs";

// Her own inbox is read from the module, never written in a test (the repo is public).
const HER = DEFAULT_MAILBOX;

const DAY = 86_400_000;
/** That morning's email went: its record in Boss OS carries the sent mark (POST /morning/<day>/sent). */
const morningWent = (day: string, at: number) => env.DB.prepare(`INSERT INTO morning_digests (day, payload, sent_at, created_at, updated_at) VALUES (?, '{}', ?, ?, ?) ON CONFLICT(day) DO UPDATE SET sent_at = excluded.sent_at`).bind(day, at, at, at).run();
// Mon 9 Nov 2026, 06:00 Central.
const NOW = Date.parse("2026-11-09T12:00:00Z");
const EVENT = instantAt(HOME_TZ, 2026, 11, 19, 18, 30); // Thu 19 Nov, 6:30 pm Central
const REAL_NOW = Date.now;

async function pem(): Promise<string> {
  const kp = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", kp.privateKey)) as ArrayBuffer);
  let bin = ""; for (const b of der) bin += String.fromCharCode(b);
  return `-----BEGIN PRIVATE KEY-----\n${btoa(bin)}\n-----END PRIVATE KEY-----`;
}
const b64 = (s: string) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const ics = [
  "BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT",
  "DTSTART:20261120T000000Z", "DTEND:20261120T010000Z",
  "ORGANIZER;CN=Avery Host:mailto:avery@example.com", "UID:abc-123@google.com",
  `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Her:mailto:${HER}`,
  "SUMMARY:Board dinner", "LOCATION:The Peabody\\, Memphis", "STATUS:CONFIRMED", "END:VEVENT", "END:VCALENDAR",
].join("\r\n");
const msg = (id: string, headers: Record<string, string>, parts: any[]) => ({
  id, threadId: `t-${id}`,
  payload: { mimeType: "multipart/mixed", headers: Object.entries(headers).map(([name, value]) => ({ name, value })), parts },
});
const text = (s: string) => ({ mimeType: "text/plain", body: { data: b64(s), size: s.length } });
const MESSAGES: Record<string, any> = {
  m1: msg("m1", { From: "Avery Host <avery@example.com>", Subject: "Invitation: Board dinner @ Thu Nov 19", "Message-ID": "<m1@example.com>" },
    [text("Board dinner"), { mimeType: "text/calendar", filename: "invite.ics", body: { data: b64(ics), size: ics.length } }]),
  m2: msg("m2", { From: "Luma <calendar@lu.ma>", Subject: "Founders Supper", "List-Unsubscribe": "<https://lu.ma/unsub>", "Message-ID": "<m2@lu.ma>" },
    [text("You're invited to Founders Supper on Thursday, November 19, 2026 at 6:30 PM CST. RSVP: https://lu.ma/founders-supper  Unsubscribe https://lu.ma/unsubscribe")]),
  m3: msg("m3", { From: "Dana Example <dana@example.com>", Subject: "Dinner at ours?", "Message-ID": "<m3@example.com>" },
    [text("Would you join us for dinner on November 21 at 7pm? Let me know!")]),
  m4: msg("m4", { From: "Big Bank <events@bank.example.com>", Subject: "Join us for our markets webinar", "List-Unsubscribe": "<mailto:u@bank.example.com>" },
    [text("Join us on November 20 at 11am.")]),
  m5: msg("m5", { From: "Tickets <orders@tickets.example.com>", Subject: "Your tickets for the gala", "Message-ID": "<m5@example.com>" },
    [text("See you on November 22 at 8pm.")]),
};

/** A fake Google. Every request is recorded, method and URL, with its body. */
function fakeGoogle(opts: {
  failGmail?: boolean; gmailFail?: () => Response | null; failMessage?: string; refresh?: (refreshToken: string) => Response | null;
  /** What a connected account's OWN calendar answers (its token's name, the request URL); default: an empty calendar. */
  calendar?: (who: string, url: URL, method: string) => Response | unknown;
  /** The connected accounts' one mail is an invitation mail carrying this calendar UID. */
  oauthIcsUid?: string;
} = {}) {
  const calls: { method: string; url: string; body: string; auth: string }[] = [];
  const f = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const method = String(init?.method ?? "GET").toUpperCase();
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    calls.push({ method, url, body: typeof init?.body === "string" ? init.body : String(init?.body ?? ""), auth });
    if (url.includes("oauth2.googleapis.com/token")) {
      const form = new URLSearchParams(String(init?.body ?? ""));
      // An account she connected herself: its refresh token buys an access token of its own.
      if (form.get("grant_type") === "refresh_token") {
        return opts.refresh?.(form.get("refresh_token")!) ?? Response.json({ access_token: `oauth-access-${form.get("refresh_token")}` });
      }
      return Response.json({ access_token: "t" });
    }
    if (auth.startsWith("Bearer oauth-access-") && url.includes("/calendar/v3/")) {
      const out = opts.calendar?.(auth.slice("Bearer oauth-access-".length), new URL(url), method);
      return out instanceof Response ? out : Response.json(out ?? { items: [] });
    }
    if (auth.startsWith("Bearer oauth-access-") && url.includes("gmail.googleapis.com")) {
      const who = auth.slice("Bearer oauth-access-".length);
      if (/\/messages\?/.test(url)) return Response.json({ messages: [{ id: `p-${who}` }] });
      if (opts.oauthIcsUid && (url.endsWith(`/messages/p-${who}`) || url.includes(`/messages/p-${who}?`))) {
        const mine = ics.replace("UID:abc-123@google.com", `UID:${opts.oauthIcsUid}`);
        return Response.json(msg(`p-${who}`, { From: "Avery Host <avery@example.com>", Subject: "Invitation: Mailed copy", "Message-ID": `<p-${who}@example.com>` },
          [text("Mailed copy"), { mimeType: "text/calendar", filename: "invite.ics", body: { data: b64(mine), size: mine.length } }]));
      }
      if (url.endsWith(`/messages/p-${who}`) || url.includes(`/messages/p-${who}?`)) {
        return Response.json(msg(`p-${who}`, { From: `Casey ${who} <casey.${who}@example.com>`, Subject: "Come to my birthday", "Message-ID": `<p-${who}@example.com>` }, [text("Would you come to my birthday on November 21 at 7pm?")]));
      }
      return new Response("unexpected", { status: 599 });
    }
    if (url.includes("/calendar/v3/") && method === "GET" && url.includes("iCalUID")) {
      return Response.json({ items: [{ id: "ev1", attendees: [{ email: HER, self: true, responseStatus: "needsAction" }] }] });
    }
    if (url.includes("/calendar/v3/") && method === "GET") {
      return Response.json({ items: [{ id: "ev1", iCalUID: "abc-123@google.com", summary: "Board dinner", start: { dateTime: "2026-11-20T00:00:00Z" }, end: { dateTime: "2026-11-20T01:00:00Z" }, organizer: { email: "avery@example.com", displayName: "Avery Host" }, attendees: [{ self: true, responseStatus: "needsAction" }] }] });
    }
    if (url.includes("/calendar/v3/")) return Response.json({ id: "new-ev" });
    if (url.includes("gmail.googleapis.com")) {
      if (opts.failGmail) return new Response("no", { status: 403 });
      const refused = opts.gmailFail?.();
      if (refused) return refused;
      if (opts.failMessage && url.includes(`/messages/${opts.failMessage}`)) return Response.json({ error: { code: 404, message: "Requested entity was not found.", errors: [{ reason: "notFound" }] } }, { status: 404 });
      if (url.includes("/messages/send")) return Response.json({ id: "sent-1" });
      if (/\/messages\?/.test(url)) return Response.json({ messages: Object.keys(MESSAGES).map((id) => ({ id })) });
      const id = /\/messages\/([^/?]+)/.exec(url)?.[1] ?? "";
      if (MESSAGES[id]) return Response.json(MESSAGES[id]);
    }
    return new Response("unexpected", { status: 599 });
  }) as typeof fetch;
  return { f, calls };
}

const sends = (calls: { method: string; url: string }[]) => calls.filter((c) => /messages\/send|drafts\/send/.test(c.url) || (c.url.includes("/calendar/v3/") && c.method !== "GET"));

async function tap(path: string, method = "GET") {
  const ctx = createExecutionContext();
  const res = await worker.fetch(new Request(`https://boss.test${path}`, { method, redirect: "manual" }), env as any, ctx);
  await waitOnExecutionContext(ctx);
  return { status: res.status, text: await res.text() };
}
async function section() {
  const row = await env.DB.prepare(`SELECT body FROM morning_sections WHERE section = 'invitations'`).first<{ body: string }>();
  return row ? JSON.parse(row.body) : null;
}
const rowBy = (kind: string) => env.DB.prepare(`SELECT * FROM owner_invitations WHERE kind = ?`).bind(kind).first<any>();

beforeEach(async () => {
  await env.DB.exec("DELETE FROM owner_invitations; DELETE FROM morning_sections WHERE section = 'invitations'; DELETE FROM settings WHERE key LIKE 'invitations_%'; DELETE FROM morning_digests; DELETE FROM boss_sent_mail WHERE id = 'sm_w4';");
  (env as any).GSC_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "bot@example.iam.gserviceaccount.com", private_key: await pem() });
  setInviteModel(async () => ({ invitation: true, title: "Dinner at Dana's", date: "2026-11-21", time: "19:00", where: "Dana's house", asks_answer: true }));
  Date.now = () => NOW;
  // West Peek Ventures mail is read only while her direct, time-limited OK runs (her choice B, 17 Dec 2026).
  // The cases below read it, so each starts with her OK running; the choice-B tests take it away.
  await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind("simone_google:until:" + HER).run();
  await enableSickDay(env as any, { address: HER, until: NOW + 3 * DAY }, NOW);
});
// The Google key is cleared after each test: the Boss suites share one runtime, and a key left on `env`
// changed buyerOutreach's "no Google key" case when the shards were re-cut (27 Nov 2026).
afterEach(() => { setCommandFetch(null); setInviteModel(null); vi.unstubAllGlobals(); Date.now = REAL_NOW; delete (env as any).GSC_SERVICE_ACCOUNT_JSON; });

/** A Gmail error body, the shape Google sends (the reason sits one field away from the status). */
const googleError = (status: number, reason: string, message: string, headers: Record<string, string> = {}) =>
  Response.json({ error: { code: status, message, status: reason === "failedPrecondition" ? "FAILED_PRECONDITION" : undefined, errors: [{ reason, message }] } }, { status, headers });

describe("a refused Gmail read keeps Google's reason (29 Nov 2026)", () => {
  it("a refused list names Google's reason in the repair job, and her line says it in plain words", async () => {
    const g = fakeGoogle({ gmailFail: () => googleError(400, "failedPrecondition", "Mail service not enabled") }); setCommandFetch(g.f);
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/NAMED STOP \[INVITES_MAILBOX_UNREAD\].*Gmail answered 400: FAILED_PRECONDITION, failedPrecondition — Mail service not enabled/);
    const s = await section();
    expect(s.lines.join(" ")).toMatch(/Google says that mailbox cannot be read as asked/);
    expect(s.lines.join(" ")).not.toMatch(/failedPrecondition|400/);
    const job = await env.DB.prepare(`SELECT input FROM tasks WHERE title LIKE 'Invitations: an inbox could not be read%' ORDER BY created_at DESC LIMIT 1`).first<{ input: string }>();
    expect(job?.input ?? "").toMatch(/Mail service not enabled/);
    expect(job?.input ?? "").not.toMatch(/Bearer|BEGIN PRIVATE KEY/);
  });

  it("a rate limit is waited out, not called an unread mailbox", async () => {
    let limited = 1;
    const g = fakeGoogle({ gmailFail: () => (limited-- > 0 ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : null) }); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.unread).toEqual([]);
    expect(r.output).toBe("OUTPUT 3 invitations");
    const failed = await env.DB.prepare(`SELECT COUNT(*) AS n FROM settings WHERE key = ?`).bind(`invitations_fix_job:${centralDay(NOW)}`).first<{ n: number }>();
    expect(failed?.n).toBe(0);
  });

  it("one refused message is skipped and counted; the rest are read and the read-through moves", async () => {
    const g = fakeGoogle({ failMessage: "m4" }); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.unread).toEqual([]);
    expect(r.read[HER]).toBe(4);
    expect(Object.entries(r.skipped).some(([why, n]) => /would not hand over/.test(why) && n >= 1)).toBe(true);
    const mark = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(`invitations_read_through:${HER}`).first<{ value: string }>();
    expect(Number(mark?.value)).toBe(NOW);
  });

  it("a message Google keeps rate-limiting is never skipped past: the mailbox is unread and the read-through stays", async () => {
    const before = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(`invitations_read_through:${HER}`).first<{ value: string }>();
    const g = fakeGoogle({ gmailFail: () => null }); setCommandFetch(g.f);
    const limited = (async (input: any, init?: any) => (String(input?.url ?? input).includes("/messages/m4")
      ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : g.f(input, init))) as typeof fetch;
    await expect(runInvitations(env as any, NOW, limited)).rejects.toThrow(/NAMED STOP \[INVITES_MAILBOX_UNREAD\]/);
    const mark = await env.DB.prepare(`SELECT value FROM settings WHERE key = ?`).bind(`invitations_read_through:${HER}`).first<{ value: string }>();
    expect(mark?.value ?? null).toBe(before?.value ?? null);
    const s = await section();
    expect(s.lines.join(" ")).toMatch(/Google was busy and asked us to slow down/);
  }, 30_000);
});

describe("the morning pass", () => {
  it("one card per invitation, each kind, deduped across inboxes and the calendar; not-invitations are left out", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.output).toBe("OUTPUT 3 invitations");
    const kinds = ((await env.DB.prepare(`SELECT kind FROM owner_invitations ORDER BY kind`).all<any>()).results ?? []).map((x) => x.kind);
    expect(kinds).toEqual(["calendar", "personal", "platform"]);
    const s = await section();
    expect(s.decide).toHaveLength(3);
    for (const d of s.decide) {
      expect(d.title).toMatch(/^Go\? /);
      expect(d.buttons.slice(0, 3).map((b: any) => b.label)).toEqual(["✓ Yes, go", "No", "Not sure"]);
      expect(d.body).toMatch(/ Central$/);
      expect(d.details.some((x: string) => /^From: /.test(x))).toBe(true);
      expect(d.details.some((x: string) => /^Where: /.test(x))).toBe(true);
      expect(d.details.some((x: string) => /^How it came in: /.test(x))).toBe(true);
    }
    const personal = s.decide.find((d: any) => /Dana/.test(d.title));
    expect(personal.draft.text).toMatch(/I'd love to come/);
    expect(r.skipped["a newsletter or list webinar"]).toBeGreaterThan(0);
    expect(r.skipped["a ticket receipt or a yes already given"]).toBeGreaterThan(0);
  });

  it("an inbox it cannot read is NAMED STOP [INVITES_MAILBOX_UNREAD], and her email says so", async () => {
    const g = fakeGoogle({ failGmail: true }); setCommandFetch(g.f);
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/NAMED STOP \[INVITES_MAILBOX_UNREAD\].*OUTPUT \d+ invitations/);
    const s = await section();
    expect(s.lines.join(" ")).toMatch(/could not read 2 places for invitations/);
  });

  /*
   * tsk_m8h0f3jhht7v3s7w (28 Nov 2026): the fix job's prompt named "West Peek inbox", intake's keyword
   * table called it restricted West Peek work, every model was refused, and the job died undiagnosed.
   * Its kind was also unknown to REPAIR_KINDS, so it was read as her work and never reached the Mac.
   */
  it("the fix job it opens is a repair on Danielle's lane, repository work, never restricted, and one a day", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE title LIKE 'Invitations: an inbox could not be read%'`).run();
    const g = fakeGoogle({ failGmail: true }); setCommandFetch(g.f);
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD/);
    const jobs = (await env.DB.prepare(`SELECT * FROM tasks WHERE title LIKE 'Invitations: an inbox could not be read%'`).all<any>()).results ?? [];
    expect(jobs).toHaveLength(1);
    const job = jobs[0];
    const input = JSON.parse(job.input);
    expect(input.prompt).toMatch(/West Peek inbox/);
    expect(job).toMatchObject({ employee_id: "emp_repo", intake_kind: "repository", risk: "high" });
    expect(job.sensitivity).not.toBe("restricted");
    expect(job.status).not.toBe("failed");
    expect(input.origin).toBe("repair");
    expect(input.repo_change).toMatchObject({ repo: "boss-os" });
    // Still one a day.
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD/);
    const again = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Invitations: an inbox could not be read%'`).first<any>())!.n;
    expect(again).toBe(1);
  });

  /*
   * #582 review finding 1 (27 Nov 2026): Simone's sick-day switch had put the West Peek and Spry inboxes
   * and her West Peek calendar out of this duty by default, with no line. The default (no sick-day email,
   * nothing switched) is the test above: all three inboxes and both calendars are read. Only the owner's
   * own Off on Simone's accounts page leaves one out, and the section says so without failing the duty.
   */
  it("an inbox she switched Off on Simone's page is not read, and the section names it", async () => {
    await switchSimoneAccount(env as any, inviteInboxes()[0]!.address, false, NOW - 1);
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(Object.keys(r.read).sort()).toEqual(inviteInboxes().slice(1).map((b) => b.address).sort());
    expect(g.calls.some((c) => c.url.includes(encodeURIComponent(inviteInboxes()[0]!.address)))).toBe(false);
    expect(r.unread).toEqual([]);
    const s = await section();
    expect(s.lines.join(" ")).toMatch(/did not look for invitations in West Peek calendar, West Peek inbox: you switched them Off on her accounts page/);
  });

  it("with her OK running, every inbox, the Spry one included, is read", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(Object.keys(r.read).sort()).toEqual(inviteInboxes().map((b) => b.address).sort());
    expect(r.leftAlone).toEqual([]);
    expect((await section()).lines).toEqual([]);
  });
});

/*
 * Her rulings of 17 Dec 2026: "spry ventures - A" (the Spry Ventures inbox is read for invitations) and
 * "westpeek ventures - B" (Simone leaves the West Peek Ventures inbox alone unless she gives a direct,
 * time-limited OK). Her calendar is not an inbox and stays on.
 */
describe("choice A and B (17 Dec 2026): Spry Ventures is read; West Peek Ventures mail waits for her OK", () => {
  const spry = () => inviteInboxes().find((b) => b.label === "your Spry Ventures inbox")!.address;
  // Gmail is read as users/me under a token signed for one inbox, so the inbox is the token's `sub`.
  const mailCallsFor = (calls: { url: string; body: string }[], address: string) => calls.filter((c) => {
    if (!c.url.includes("oauth2.googleapis.com/token")) return false;
    const part = new URLSearchParams(c.body).get("assertion")?.split(".")[1];
    if (!part) return false;
    const b64std = part.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(b64std + "===".slice((b64std.length + 3) % 4)));
    return claims.sub === address && /gmail\.readonly/.test(String(claims.scope));
  });
  const calendarLists = (calls: { method: string; url: string }[]) =>
    calls.filter((c) => c.method === "GET" && c.url.includes("/calendar/v3/") && !c.url.includes("iCalUID"));

  it("with no OK, West Peek Ventures mail is never listed or read, its calendar still is, and nothing fails", async () => {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind("simone_google:until:" + HER).run();
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.leftAlone).toEqual([HER]);
    expect(r.read[HER]).toBeUndefined();
    expect(mailCallsFor(g.calls, HER)).toEqual([]);
    expect(calendarLists(g.calls)).toHaveLength(inviteInboxes().filter((b) => b.writable).length);
    expect(r.read[spry()]).toBeGreaterThan(0);
    expect(r.unread).toEqual([]);
    expect((await section()).lines).toEqual([]);
  });

  it("an OK that has run out is no OK", async () => {
    await env.DB.prepare("DELETE FROM settings WHERE key = ?").bind("simone_google:until:" + HER).run();
    await enableSickDay(env as any, { address: HER, until: NOW - 1 }, NOW - 3 * DAY);
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.leftAlone).toEqual([HER]);
    expect(mailCallsFor(g.calls, HER)).toEqual([]);
  });

  it("while her OK runs, West Peek Ventures mail is read", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.leftAlone).toEqual([]);
    expect(r.read[HER]).toBeGreaterThan(0);
    expect(mailCallsFor(g.calls, HER).length).toBeGreaterThan(0);
    expect(r.read[spry()]).toBeGreaterThan(0);
  });
});

describe("guard 1: a Yes never sends without her tap", () => {
  it("the duty sends nothing; a GET sends nothing; one POST sends her shown words once; a second tap sends nothing", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    expect(sends(g.calls)).toEqual([]);
    const p = await rowBy("personal");
    const shown = p.reply_text;
    await tap(`/api/auth/tap/${p.tap_token}?do=yes`);
    expect(sends(g.calls)).toEqual([]);
    expect((await rowBy("personal")).status).toBe("open");
    const t = await tap(`/api/auth/tap/${p.tap_token}?do=yes`, "POST");
    expect(t.text).toMatch(/Your yes is sent/);
    const mail = g.calls.filter((c) => c.url.includes("messages/send"));
    expect(mail).toHaveLength(1);
    const raw = JSON.parse(mail[0]!.body).raw as string;
    const decoded = decodeURIComponent(escape(atob(atob(raw.replace(/-/g, "+").replace(/_/g, "/")).split("\r\n\r\n")[1]!)));
    expect(decoded).toBe(shown);
    await tap(`/api/auth/tap/${p.tap_token}?do=yes`, "POST");
    expect(g.calls.filter((c) => c.url.includes("messages/send"))).toHaveLength(1);
  });
});

describe("guard 2: an outside RSVP link is never clicked by the system", () => {
  it("the RSVP page is a button for her; the duty and her Yes never fetch it", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    const card = (await section()).decide.find((d: any) => /Founders/.test(d.title));
    expect(card.buttons.find((b: any) => /RSVP/.test(b.label)).url).toBe("https://lu.ma/founders-supper");
    const row = await rowBy("platform");
    const t = await tap(`/api/auth/tap/${row.tap_token}?do=yes`, "POST");
    expect(t.text).toContain("https://lu.ma/founders-supper");
    expect(g.calls.filter((c) => /lu\.ma|luma\.com/.test(new URL(c.url).host))).toEqual([]);
    expect(g.calls.filter((c) => c.url.includes("messages/send"))).toEqual([]);
  });
});

describe("guard 3: a Not sure comes back exactly once", () => {
  it("held, asked again 3 days before, then never again; an untapped card is asked twice and dropped on the day", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    const shownOn: Record<string, string[]> = { calendar: [], platform: [] };
    const eventDay = centralDay(EVENT);
    for (let k = 0; centralDay(NOW + k * DAY) <= addDays(eventDay, 1); k++) {
      const now = NOW + k * DAY;
      Date.now = () => now;
      await runInvitations(env as any, now, g.f).catch(() => null);
      // Each morning's email went: only then does a card shown that morning count as asked.
      await morningWent(centralDay(now), now);
      const s = await section();
      for (const d of s?.decide ?? []) {
        if (/Board dinner/.test(d.title)) shownOn.calendar!.push(centralDay(now));
        if (/Founders/.test(d.title)) shownOn.platform!.push(centralDay(now));
      }
      if (k === 0) {
        const cal = await rowBy("calendar");
        const t = await tap(`/api/auth/tap/${cal.tap_token}?do=unsure`, "POST");
        expect(t.text).toMatch(/Simone will ask again on Mon 16 Nov/);
        expect((await rowBy("calendar")).status).toBe("unsure");
      }
    }
    // The Board dinner is Thu 19 Nov at 6 pm Central: Not sure on the 9th, back on the 16th, once.
    expect(shownOn.calendar).toEqual(["2026-11-09", "2026-11-16"]);
    // The untapped Luma card: the first morning, once more 3 days before, never a third time.
    expect(shownOn.platform).toEqual(["2026-11-09", "2026-11-16"]);
    expect((await rowBy("platform")).status).toBe("dropped");
    expect(sends(g.calls)).toEqual([]);
  });
});

describe("an ask counts only when its morning email went (13 Nov 2026: the 10 Nov email was held, the card dropped unseen)", () => {
  const shownTitles = async () => ((await section())?.decide ?? []).map((d: any) => String(d.title));
  it("a card on a morning email that never went is asked again the next morning, as a first ask", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    expect((await shownTitles()).some((t: string) => /Founders/.test(t))).toBe(true);
    expect((await rowBy("platform")).asks).toBe(1);
    // Tuesday: Monday's email never went (no sent mark, nothing in the sent log).
    const tue = NOW + DAY; Date.now = () => tue;
    await runInvitations(env as any, tue, g.f);
    expect((await shownTitles()).some((t: string) => /Founders/.test(t)), "the card is in Tuesday's email").toBe(true);
    const row = await rowBy("platform");
    expect(row.asks, "Monday's unsent ask was taken back; Tuesday's is the first").toBe(1);
    expect(row.last_asked_day).toBe(centralDay(tue));
  });
  it("negative: when the morning email went, the card is NOT asked again the next morning", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    await morningWent(centralDay(NOW), NOW);
    const tue = NOW + DAY; Date.now = () => tue;
    await runInvitations(env as any, tue, g.f);
    expect((await shownTitles()).some((t: string) => /Founders/.test(t))).toBe(false);
    expect((await rowBy("platform")).asks).toBe(1);
  });
  it("the sent log alone proves it went (the morning record was never kept)", async () => {
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    await env.DB.prepare(`INSERT INTO boss_sent_mail (id, message_id, sent_at, delivery_state, from_addr, to_addr, subject, object_key, thread_id, layout) VALUES ('sm_w4', '<w4@example.com>', ?, 'sent', 'simone@example.com', 'owner@example.com', 'Monday: 2 decisions', 'k', 't', 'digest')`).bind(NOW + 45 * 60_000).run();
    const tue = NOW + DAY; Date.now = () => tue;
    await runInvitations(env as any, tue, g.f);
    expect((await shownTitles()).some((t: string) => /Founders/.test(t))).toBe(false);
  });
});

/*
 * HER CONNECTED GOOGLE ACCOUNTS (her yes 21 Dec 2026, to her connected personal
 * accounts alongside the ones already read; "st@time-2-read is gone i took it away"). Invented
 * addresses only; the real ones are never written in this public repo.
 */
describe("her connected Google accounts (21 Dec 2026)", () => {
  const ONE = "invented.one@gmail.com";
  const TWO = "invented.two@gmail.com";
  const DELETED = "st@time-2-read.com";
  const subs = (calls: { url: string; body: string }[]) => calls.filter((c) => c.url.includes("oauth2.googleapis.com/token"))
    .map((c) => new URLSearchParams(c.body).get("assertion")?.split(".")[1]).filter(Boolean)
    .map((part) => { const b = part!.replace(/-/g, "+").replace(/_/g, "/"); return JSON.parse(atob(b + "===".slice((b.length + 3) % 4))).sub as string; });
  const refreshes = (calls: { url: string; body: string }[], who?: string) => calls.filter((c) => c.url.includes("oauth2.googleapis.com/token") &&
    c.body.includes("grant_type=refresh_token") && (!who || c.body.includes(`refresh_token=${who}`)));
  const oauthCalls = (calls: { auth: string; method: string; url: string }[]) => calls.filter((c) => c.auth.startsWith("Bearer oauth-access-"));
  const configured = () => Object.assign(env as any, {
    BOSS_SIMONE_GOOGLE_CLIENT_ID: "fixture-client", BOSS_SIMONE_GOOGLE_CLIENT_SECRET: "fixture-secret", BOSS_OS_SECRET_HANDOFF_KEY: btoa("0123456789abcdef0123456789abcdef"),
  });
  /** The real connect flow, as the page runs it; Google answers like a consumer account that allowed all three reads. */
  async function connect(address: string, refresh: string, emailVerified = true) {
    configured();
    const url = new URL(await startSimoneGoogle(env as any, `session-${refresh}`));
    const restore = stubFetch(async (req) => {
      const u = new URL(req.url);
      if (u.pathname === "/token") return Response.json({ access_token: "a", refresh_token: refresh, scope: url.searchParams.get("scope") });
      if (u.pathname === "/v1/userinfo") return Response.json({ email_verified: emailVerified, email: address });
      return new Response("unexpected", { status: 599 });
    });
    try { await connectSimoneGoogle(env as any, `session-${refresh}`, url.searchParams.get("state")!, "code"); } finally { restore(); }
    return url;
  }
  afterEach(async () => {
    await env.DB.prepare(`DELETE FROM settings WHERE key LIKE 'simone_google:account:%' AND json_valid(value) AND json_type(value, '$.tokenRef') = 'text'`).run();
    delete (env as any).BOSS_SIMONE_GOOGLE_CLIENT_ID; delete (env as any).BOSS_SIMONE_GOOGLE_CLIENT_SECRET; delete (env as any).BOSS_OS_SECRET_HANDOFF_KEY;
  });
  const fixJobs = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE title LIKE 'Invitations: an inbox could not be read%'`).first<any>())!.n;

  it("the deleted mailbox is in no list, and a plain morning never signs in to it", async () => {
    expect(BRAND_MAILBOXES).toEqual([]);
    expect(WORKSPACE_MAILBOXES).toEqual([DEFAULT_MAILBOX]);
    expect(inviteInboxes().map((b) => b.address)).not.toContain(DELETED);
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.unread).toEqual([]);
    expect([...new Set(subs(g.calls))].sort()).toEqual(inviteInboxes().map((b) => b.address).sort());
    expect(g.calls.some((c) => /time-2-read/i.test(decodeURIComponent(c.url)) || /time-2-read/i.test(c.body))).toBe(false);
  });

  it("the connect flow takes a consumer Gmail account with the three read-only scopes and nothing wider", async () => {
    const url = await connect(ONE, "one");
    const scopes = url.searchParams.get("scope")!.split(" ").filter((x) => x.startsWith("https://"));
    expect(scopes.sort()).toEqual(["calendar.readonly", "drive.readonly", "gmail.readonly"].map((x) => `https://www.googleapis.com/auth/${x}`).sort());
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toMatchObject({ enabled: true, canDisconnect: true });
    // Google not vouching for the address is refused, never guessed.
    await expect(connect(TWO, "two", false)).rejects.toThrow(/did not confirm the account address/);
  });

  it("every connected account is read, labelled your personal Gmail, read-only, and a Yes on its card sends nothing", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.unread).toEqual([]);
    expect(r.read[ONE]).toBe(1); expect(r.read[TWO]).toBe(1);
    expect(r.output).toBe("OUTPUT 5 invitations");
    // Read-only by construction: under their tokens only GETs on Gmail and GET events.list on the primary calendar went
    // out (21 Dec 2026: the calendar read was added; nothing else was allowed), never a send, never a calendar write.
    const used = oauthCalls(g.calls);
    expect(used.length).toBeGreaterThan(0);
    const gmailGet = (c: { method: string; url: string }) => c.method === "GET" && c.url.includes("gmail.googleapis.com") && !/\/(send|drafts|modify|trash)/.test(decodeURIComponent(c.url));
    const calendarGet = (c: { method: string; url: string }) => c.method === "GET" && /^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/primary\/events\?/.test(c.url);
    expect(used.filter((c) => !(gmailGet(c) || calendarGet(c))).map((c) => `${c.method} ${c.url}`)).toEqual([]);
    const rows = (await env.DB.prepare(`SELECT * FROM owner_invitations WHERE inbox IN (?, ?)`).bind(ONE, TWO).all<any>()).results ?? [];
    expect(rows).toHaveLength(2);
    const section_ = await section();
    const card = section_.decide.find((d: any) => d.details.some((x: string) => /Casey one/.test(x)));
    expect(card.details.join(" ")).toMatch(/How it came in: an email to your personal Gmail/);
    expect(card.details.join(" ")).not.toMatch(/Spry Ventures/);
    // Her Yes: it lands on her own West Peek calendar and nothing is mailed from the personal Gmail.
    const mine = rows.find((x) => x.inbox === ONE)!;
    const t = await tap(`/api/auth/tap/${mine.tap_token}?do=yes`, "POST");
    expect(t.text).toMatch(/Answer them yourself in Gmail; Simone never sends from this inbox/);
    expect(g.calls.filter((c) => /messages\/send|drafts\/send/.test(c.url))).toEqual([]);
    expect(oauthCalls(g.calls).every((c) => c.method === "GET")).toBe(true);
    expect(card.buttons.length).toBeGreaterThan(0);
  });

  it("an account she switched Off is not read, and the section says so", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    await switchSimoneAccount(env as any, TWO, false, NOW - 1);
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(r.read[ONE]).toBe(1);
    expect(r.read[TWO]).toBeUndefined();
    expect(refreshes(g.calls, "two")).toEqual([]);
    expect((await section()).lines.join(" ")).toMatch(/did not look for invitations in personal Gmail in\*\*@gmail\.com: you switched it Off/);
  });

  it("a refusal about our own OAuth client never marks the account refused for good", async () => {
    await connect(ONE, "one");
    for (const error of ["invalid_client", "unauthorized_client"]) {
      const g = fakeGoogle({ refresh: () => Response.json({ error }, { status: 400 }) }); setCommandFetch(g.f);
      await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD/);
      const rows = (await env.DB.prepare(`SELECT value FROM settings WHERE key LIKE 'simone_google:account:%'`).all<{ value: string }>()).results ?? [];
      expect(rows.map((r) => JSON.parse(r.value).refusedAt ?? null)).toEqual(rows.map(() => null));
    }
  });

  it("an account Google refuses for good is one named stop and one fix job, then skipped with a plain line, never retried each morning", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    const refuse = (token: string) => (token === "one" ? Response.json({ error: "invalid_grant" }, { status: 400 }) : null);
    const g = fakeGoogle({ refresh: refuse }); setCommandFetch(g.f);
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/NAMED STOP \[INVITES_MAILBOX_UNREAD\] personal Gmail in\*\*@gmail\.com \(Google refused the saved sign-in \(invalid_grant\)\)/);
    expect(await fixJobs()).toBe(1);
    // The healthy account and the service-account inboxes were still read that morning.
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM owner_invitations WHERE inbox = ?`).bind(TWO).first<any>())!.n).toBe(1);
    // Next morning: no sign-in attempt for it, the duty is not failed, her line says what to do.
    const g2 = fakeGoogle({ refresh: refuse }); setCommandFetch(g2.f);
    const r2 = await runInvitations(env as any, NOW + DAY, g2.f);
    expect(refreshes(g2.calls, "one")).toEqual([]);
    expect(r2.unread).toEqual([]);
    expect((await section()).lines.join(" ")).toMatch(/did not look for invitations in personal Gmail in\*\*@gmail\.com: Google refused its saved sign-in, so connect it again/);
    expect(await fixJobs()).toBe(1);
  });

  it("a Google outage or a missing OAuth client is unread, never 'read, nothing found', and is retried next morning", async () => {
    await connect(ONE, "one");
    const down = fakeGoogle({ refresh: () => new Response("{}", { status: 503 }) }); setCommandFetch(down.f);
    await expect(runInvitations(env as any, NOW, down.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD.*Google's sign-in answered 503/);
    const back = fakeGoogle(); setCommandFetch(back.f);
    const r = await runInvitations(env as any, NOW + DAY, back.f);
    expect(r.read[ONE]).toBe(1);
    delete (env as any).BOSS_SIMONE_GOOGLE_CLIENT_ID;
    const noClient = fakeGoogle(); setCommandFetch(noClient.f);
    await expect(runInvitations(env as any, NOW + 2 * DAY, noClient.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD.*OAuth client is not set/);
    configured();
    const again = fakeGoogle(); setCommandFetch(again.f);
    await expect(runInvitations(env as any, NOW + 3 * DAY, again.f)).resolves.toMatchObject({ unread: [] });
    expect(refreshes(again.calls, "one").length).toBe(1);
  });

  it("a connected address already on the service-account list keeps its own path", async () => {
    await connect(ONE, "one");
    await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.address', ?) WHERE key LIKE 'simone_google:account:%' AND json_valid(value) AND json_extract(value, '$.address') = ?`).bind(DEFAULT_MAILBOX, ONE).run();
    const g = fakeGoogle(); setCommandFetch(g.f);
    const r = await runInvitations(env as any, NOW, g.f);
    expect(refreshes(g.calls)).toEqual([]);
    expect(Object.keys(r.read)).not.toContain(ONE);
  });

  // ── Calendar read for connected accounts (21 Dec 2026) ───────────────────────────────────────────────────────
  const invite = (who: string, id: string, uid: string, title: string, extra: Record<string, unknown> = {}) => ({
    id, iCalUID: uid, summary: title, start: { dateTime: "2026-11-25T18:00:00Z" }, end: { dateTime: "2026-11-25T19:00:00Z" },
    organizer: { email: "host.invented@example.com", displayName: "Host Invented" },
    attendees: [{ email: who, self: true, responseStatus: "needsAction" }], ...extra,
  });
  const calRows = async (inbox: string) => (await env.DB.prepare(`SELECT * FROM owner_invitations WHERE inbox = ? AND source = 'calendar'`).bind(inbox).all<any>()).results ?? [];
  const calendarCalls = (calls: { method: string; url: string; auth: string }[], who: string) =>
    calls.filter((c) => c.auth === `Bearer oauth-access-${who}` && c.url.includes("/calendar/v3/"));

  it("a connected account's own calendar is read GET-only for the next 60 days and only invites waiting for her answer become cards", async () => {
    await connect(ONE, "one");
    const g = fakeGoogle({ calendar: (who) => who === "one" ? { items: [
      invite(ONE, "e1", "wait-1@example.com", "Neighbour supper"),
      invite(ONE, "e2", "done-1@example.com", "Already answered", { attendees: [{ email: ONE, self: true, responseStatus: "accepted" }] }),
      invite(ONE, "e3", "gone-1@example.com", "Cancelled", { status: "cancelled" }),
      invite(ONE, "e4", "mine-1@example.com", "My own event", { attendees: [{ email: ONE, self: true, organizer: true, responseStatus: "needsAction" }] }),
    ] } : { items: [] } });
    setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    const rows = await calRows(ONE);
    expect(rows.map((x) => x.title)).toEqual(["Neighbour supper"]);
    expect(rows[0]).toMatchObject({ kind: "calendar", ics_uid: "wait-1@example.com", from_address: "host.invented@example.com" });
    const cals = calendarCalls(g.calls, "one");
    expect(cals).toHaveLength(1);
    expect(cals[0]!.method).toBe("GET");
    const q = new URL(cals[0]!.url).searchParams;
    expect(q.get("timeMin")).toBe(new Date(NOW).toISOString());
    expect(q.get("timeMax")).toBe(new Date(NOW + 60 * DAY).toISOString());
    expect(q.get("singleEvents")).toBe("true");
    expect(g.calls.filter((c) => c.auth.startsWith("Bearer oauth-access-") && c.method !== "GET")).toEqual([]);
  });

  it("one token fetch per connected account per run, shared by its calendar and its mail", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    const g = fakeGoogle(); setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    expect(refreshes(g.calls, "one")).toHaveLength(1);
    expect(refreshes(g.calls, "two")).toHaveLength(1);
    expect(calendarCalls(g.calls, "one")).toHaveLength(1);
    expect(g.calls.filter((c) => c.auth === "Bearer oauth-access-one" && c.url.includes("gmail.googleapis.com")).length).toBeGreaterThan(0);
  });

  it("a card from a connected calendar says to answer in Google Calendar, and a Yes sends and answers nothing", async () => {
    await connect(ONE, "one");
    const g = fakeGoogle({ calendar: (who) => ({ items: who === "one" ? [invite(ONE, "e1", "wait-1@example.com", "Neighbour supper")] : [] }) });
    setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    const card = (await section()).decide.find((d: any) => /Neighbour supper/.test(d.title));
    expect(card.details.join(" ")).toMatch(/answer the invite yourself in Google Calendar/);
    expect(card.details.join(" ")).not.toMatch(/in Gmail/);
    expect(card.buttons.map((b: any) => b.label)).toContain("Answer in Google Calendar ›");
    expect(card.buttons.find((b: any) => /Google Calendar/.test(b.label)).url).toMatch(/^https:\/\/calendar\.google\.com\/calendar\/u\/0\/r\?authuser=invented\.one%40gmail\.com$/);
    const before = g.calls.length;
    const row = (await calRows(ONE))[0]!;
    const t = await tap(`/api/auth/tap/${row.tap_token}?do=yes`, "POST");
    expect(t.text).toMatch(/Answer the invite yourself in Google Calendar/);
    const after = g.calls.slice(before);
    expect(after.filter((c) => /messages\/send|drafts\/send/.test(c.url))).toEqual([]);
    expect(after.filter((c) => c.auth.startsWith("Bearer oauth-access-"))).toEqual([]);
  });

  it("the same invite in a connected calendar and in its mail, or on two connected calendars, is one card", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    const same = { items: [invite(ONE, "e1", "dup-1@example.com", "Shared supper")] };
    const g = fakeGoogle({ oauthIcsUid: "dup-1@example.com", calendar: () => same });
    setCommandFetch(g.f);
    await runInvitations(env as any, NOW, g.f);
    const n = async () => (await env.DB.prepare(`SELECT COUNT(*) AS n FROM owner_invitations WHERE ics_uid = 'dup-1@example.com'`).first<any>())!.n;
    expect(await n()).toBe(1);
    await runInvitations(env as any, NOW + DAY, fakeGoogle({ oauthIcsUid: "dup-1@example.com", calendar: () => same }).f);
    expect(await n()).toBe(1);
  });

  it("a calendar Google will not hand over is unread with Google's reason code only, and the account's mail is still read", async () => {
    await connect(ONE, "one");
    const g = fakeGoogle({ calendar: () => Response.json({ error: { code: 403, message: "Google Calendar API has not been used in project 123", errors: [{ reason: "accessNotConfigured" }] } }, { status: 403 }) });
    setCommandFetch(g.f);
    const err = await runInvitations(env as any, NOW, g.f).catch((e) => e as Error);
    expect(String((err as Error).message)).toMatch(/NAMED STOP \[INVITES_MAILBOX_UNREAD\] personal Gmail in\*\*@gmail\.com calendar \(the calendar could not be read \(403 accessNotConfigured\)\)/);
    expect(String((err as Error).message)).not.toMatch(/has not been used in project/);
    expect(await fixJobs()).toBe(1);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM owner_invitations WHERE inbox = ?`).bind(ONE).first<any>())!.n).toBe(1); // its mail card
  });

  it("an unreadable or short calendar answer is unread, never 'nothing waiting'", async () => {
    await connect(ONE, "one");
    for (const answer of [() => new Response("<html>nope</html>", { status: 200 }), () => Response.json({ kind: "calendar#events" }), () => { throw new Error("socket closed"); }]) {
      const g = fakeGoogle({ calendar: answer as any }); setCommandFetch(g.f);
      await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD.*personal Gmail in\*\*@gmail\.com calendar \(/);
    }
  });

  it("a long calendar is read page by page, and more than six pages is unread rather than short", async () => {
    await connect(ONE, "one");
    const pages = fakeGoogle({ calendar: (_w, url) => url.searchParams.get("pageToken") === "p2"
      ? { items: [invite(ONE, "late", "late-1@example.com", "On page two")] }
      : { items: [invite(ONE, "e1", "first-1@example.com", "On page one")], nextPageToken: "p2" } });
    setCommandFetch(pages.f);
    await runInvitations(env as any, NOW, pages.f);
    expect((await calRows(ONE)).map((x) => x.title).sort()).toEqual(["On page one", "On page two"]);
    expect(calendarCalls(pages.calls, "one")).toHaveLength(2);
    const endless = fakeGoogle({ calendar: () => ({ items: [], nextPageToken: "more" }) }); setCommandFetch(endless.f);
    await expect(runInvitations(env as any, NOW + DAY, endless.f)).rejects.toThrow(/personal Gmail in\*\*@gmail\.com calendar \(the calendar has more events/);
    expect(calendarCalls(endless.calls, "one")).toHaveLength(6);
  });

  it("a switched-Off or Google-refused account's calendar is never read, and a refused token is said once, not once for mail and once for calendar", async () => {
    await connect(ONE, "one"); await connect(TWO, "two");
    await switchSimoneAccount(env as any, TWO, false, NOW - 1);
    const refuse = (token: string) => (token === "one" ? Response.json({ error: "invalid_grant" }, { status: 400 }) : null);
    const g = fakeGoogle({ refresh: refuse, calendar: () => ({ items: [invite(TWO, "e1", "off-1@example.com", "Must not appear")] }) }); setCommandFetch(g.f);
    const err = await runInvitations(env as any, NOW, g.f).catch((e) => e as Error);
    const said = (String((err as Error).message).match(/personal Gmail in\*\*@gmail\.com \(/g) ?? []).length;
    expect(said).toBe(1);
    expect(refreshes(g.calls, "one")).toHaveLength(1);
    expect(calendarCalls(g.calls, "two")).toEqual([]);
    expect(await calRows(TWO)).toEqual([]);
    const g2 = fakeGoogle({ refresh: refuse }); setCommandFetch(g2.f);
    await runInvitations(env as any, NOW + DAY, g2.f);
    expect(g2.calls.filter((c) => c.auth === "Bearer oauth-access-one")).toEqual([]);
    expect(refreshes(g2.calls, "one")).toEqual([]);
  });

  it("a Google outage on the token is one unread line for the account and the calendar is not guessed", async () => {
    await connect(ONE, "one");
    const g = fakeGoogle({ refresh: () => new Response("{}", { status: 503 }) }); setCommandFetch(g.f);
    const err = await runInvitations(env as any, NOW, g.f).catch((e) => e as Error);
    expect((String((err as Error).message).match(/personal Gmail in\*\*@gmail\.com \(/g) ?? []).length).toBe(1);
    expect(refreshes(g.calls, "one")).toHaveLength(1);
    expect(await calRows(ONE)).toEqual([]);
  });

  // ── The accounts page's refused state, and Disconnect then Connect (21 Dec 2026) ─────────────────────────────
  it("the accounts list says when Google refused a saved sign-in, and Disconnect then Connect clears it and switches the account on", async () => {
    await connect(ONE, "one");
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toMatchObject({ refusedAt: null });
    const refuse = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    const g = fakeGoogle({ refresh: refuse }); setCommandFetch(g.f);
    await expect(runInvitations(env as any, NOW, g.f)).rejects.toThrow(/INVITES_MAILBOX_UNREAD/);
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toMatchObject({ refusedAt: NOW, canDisconnect: true });
    // Disconnect: Google already revoked the grant, which answers 400 invalid_token and is not a failure.
    configured();
    const restore = stubFetch(async (req) => new URL(req.url).pathname === "/revoke" ? Response.json({ error: "invalid_token" }, { status: 400 }) : new Response("unexpected", { status: 599 }));
    try { await disconnectSimoneGoogle(env as any, ONE); } finally { restore(); }
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toBeUndefined();
    await connect(ONE, "one-again");
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toMatchObject({ refusedAt: null, enabled: true, canDisconnect: true });
    const ok = fakeGoogle(); setCommandFetch(ok.f);
    const r = await runInvitations(env as any, NOW + DAY, ok.f);
    expect(r.read[ONE]).toBe(1);
  });

  it("a refused account that is connected again WITHOUT disconnecting first is refused (already has a connection), so a stale refusal is never overwritten silently", async () => {
    await connect(ONE, "one");
    await env.DB.prepare(`UPDATE settings SET value = json_set(value, '$.refusedAt', ?) WHERE key LIKE 'simone_google:account:%' AND json_extract(value, '$.address') = ?`).bind(NOW, ONE).run();
    await expect(connect(ONE, "one-again")).rejects.toThrow(/already has an OAuth connection/);
    expect((await simoneAccounts(env as any)).find((a) => a.address === ONE)).toMatchObject({ refusedAt: NOW });
  });
});

describe("the invitations duty run says what it owed and read (25 Dec 2026)", () => {
  /** The duty fired the way the tick fires it; its newest duty run is what the daily check reads. */
  const fire = async (google: ReturnType<typeof fakeGoogle>, only?: string) => {
    setCommandFetch(google.f);
    vi.stubGlobal("fetch", google.f);
    await env.DB.prepare(`DELETE FROM duty_runs WHERE duty_id = 'duty_invitations'`).run();
    await env.DB.prepare(`UPDATE standing_duties SET next_due_at = ?, suspended = 0 WHERE id = 'duty_invitations'`).bind(NOW - 1000).run();
    await materialiseDueDuties(env as any, NOW, only);
    return env.DB.prepare(`SELECT outcome, owed_count, output_count, output_metric, reason, source, local_job FROM duty_runs WHERE duty_id = 'duty_invitations'`)
      .first<{ outcome: string; owed_count: number; output_count: number; output_metric: string; reason: string | null; source: string; local_job: string }>();
  };

  it("records every message and calendar invite it found, and the one Gmail would not hand over is not done", async () => {
    const whole = await fire(fakeGoogle());
    expect(whole).toMatchObject({ outcome: "ok", source: "worker", local_job: "worker:invitations", output_metric: "mail_and_invites" });
    expect(whole!.owed_count).toBeGreaterThan(0);
    expect(whole!.output_count).toBe(whole!.owed_count);
    const short = await fire(fakeGoogle({ failMessage: "m4" }));
    expect(short!.owed_count - short!.output_count).toBeGreaterThan(0);
  });

  it("a personal message no model read is not counted as done", async () => {
    setInviteModel(async () => null);
    const row = await fire(fakeGoogle());
    expect(row!.output_count).toBeLessThan(row!.owed_count);
  });

  it("an unread mailbox is a failed run whose owed count was not read, never zero", async () => {
    const row = await fire(fakeGoogle({ gmailFail: () => googleError(400, "failedPrecondition", "Mail service not enabled") }));
    expect(row).toMatchObject({ outcome: "failed", owed_count: -1 });
    expect(row!.reason).toMatch(/INVITES_MAILBOX_UNREAD/);
  });

  it("a run she starts by hand is marked manual", async () => {
    const row = await fire(fakeGoogle(), "duty_invitations");
    expect(row!.source).toBe("manual");
  });
});
