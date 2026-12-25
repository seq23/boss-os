/**
 * SIMONE'S INVITATIONS DUTY (owner-approved plan, 8 Nov 2026). `duty_invitations` (migration 0359)
 * runs here, on the Worker's existing hourly tick, when its clock says it is 06:00 in America/Chicago
 * (materialise.ts → `worker_job: "invitations"`). One pass:
 *
 *   1. READ, read-only. New mail since the last run in the inboxes Boss OS already reads through the
 *      service account (Spry Ventures — read-only, never written; her choice A, 17 Dec 2026) and the Google accounts
 *      she connected to Simone herself (read-only, never written),
 *      narrowed by a Gmail search, plus the invites still "awaiting reply" on her Workspace calendars and, read-only with its own token, the primary
 *      calendar of every Google account she connected (Google Calendar events.list, GET only, next 60 days); a place
 *      the owner switched Off on Simone's accounts page is left out and the section says so. West Peek
 *      Ventures MAIL is left alone unless her own direct, time-limited OK runs (her choice B, 17 Dec 2026;
 *      `mailOkRunning`); its calendar stays on. No daily line says so: it is her own standing choice. Headers,
 *      the .ics part and the first 800 characters only; nothing of the body is stored.
 *   2. SORT. Claude (the first_read chain) reads eligible subjects and the first 800 characters, Spry Ventures mail
 *      included (nothing in Boss OS is masked, her ruling 24 Nov 2026). When no model answers the rules decide.
 *   3. ONE ROW PER INVITATION (owner_invitations), deduped by calendar UID or sender + day + title.
 *   4. THE CARDS: the "invitations" morning section, so each card is in Simone's email and on Today.
 *
 * IT NEVER SENDS AND NEVER CLICKS. Nothing here calls Gmail send or writes a calendar; her tap does that
 * (tap.ts). An outside RSVP link is stored for her button and never fetched. Pinned by
 * tests/boss/invitations.test.ts.
 *
 * RULE 0: `OUTPUT n invitations` every run; an inbox it cannot read is NAMED STOP
 * [INVITES_MAILBOX_UNREAD] — a plain line in her email, the duty marked failed, one fix job a day.
 */
import { mailOkRunning, simoneAccountSwitchedOn } from "../agents/simoneAccounts";
import { putMorningSection } from "../mail/morningSection";
import { readJsonObject } from "../router/types";
import type { Env } from "../env";
import { newId } from "../lib/id";
import { getSetting, setSetting } from "../lib/settings";
import { logEvent } from "../lib/log";
import { admitTask } from "../tasks/admit";
import { serviceAccountFrom } from "../wealth/gmailDraft";
import { gmailRead, readToken, GoogleReadRefused } from "../lib/googleRead";
import { awaitingReply, connectedAwaitingReply, selfAnswer, mailboxAllowed } from "../commands/google";
import { simoneConnectedAccounts, simoneConnectedReadToken, markSimoneAccountRefused, ConnectedReadRefused } from "../agents/simoneAccounts";
import { MORNING_SECTIONS } from "../../../shared/boss/mail/morningSections.mjs";
import {
  inviteInboxes, connectedInbox, SECTION, FIRST_LOOKBACK_DAYS, EXCERPT_CHARS, MAX_PER_MAILBOX, mailQuery, parseIcs, readInvitation,
  dedupeKey, askPlan, cardFor, centralDay, outputLine, yesWords, noWords, platformOf, notInvitation,
} from "../../../shared/boss/invitations/invitations.mjs";

export const ORIGIN = "https://boss.sequoiataylor.com";
/** Bounded reads: a message part past this is not decoded (a deck must never be read whole). */
const PART_BOUND = 200_000;
const MAX_MODEL_READS = 15;

// ─── The model seam (tests swap in a fake; production reads on the first_read chain, Claude first) ───

export type ModelReading = { invitation: boolean; title?: string | null; date?: string | null; time?: string | null; where?: string | null; asks_answer?: boolean } | null;
export type Reader = (env: Env, input: { subject: string; excerpt: string; today: string }) => Promise<ModelReading>;

const NSTR = { type: ["string", "null"] } as const;
export const INVITE_JSON = {
  name: "invitation",
  schema: {
    type: "object",
    properties: { invitation: { type: "boolean" }, title: NSTR, date: NSTR, time: NSTR, where: NSTR, asks_answer: { type: "boolean" } },
    required: ["invitation", "title", "date", "time", "where", "asks_answer"],
    additionalProperties: false,
  } as Record<string, unknown>,
};
export const INVITE_PROMPT = 'You decide whether an email personally invites the reader to an event (a dinner, party, gathering, coffee, celebration). Answer with JSON only: {"invitation": true|false, "title": "short event name", "date": "YYYY-MM-DD" or null, "time": "HH:MM" 24-hour Central or null, "where": "place" or null, "asks_answer": true|false}. A newsletter, a webinar sent to a list, a ticket receipt, a sales pitch or a meeting someone already set is false.';

/*
 * HER INBOX IS READ BY CLAUDE (her ruling 9 Dec 2026: "stupid models shouldnt get the first read"). This reads the
 * subject and first 800 characters of mail in her own inboxes, so it walks the `first_read` chain (firstRead.ts
 * `readLadder`: Claude on her key through the cap's ledger, confidential spans cut). It is a preview read to sort the
 * mail (Invitations 5; her ruling 16 Dec 2026: "Yes, previews are fine"), so with her Mac down a free lane may sort it
 * before the capped API. No lane answers: null, and the message is left unread this run, never guessed.
 */
export const claudeInviteReader: Reader = async (env, input) => {
  const { readLadder } = await import("../intake/firstRead");
  const out = await readLadder<NonNullable<ModelReading>>(env, {
    prompt: `${INVITE_PROMPT}\n\nToday is ${input.today}.\nSubject: ${input.subject}\n\n${input.excerpt}`,
    json: INVITE_JSON, caller: "invitations_read", preview: true,
    read: (text) => {
      const j = readJsonObject(text) as ModelReading;
      return j && typeof j.invitation === "boolean" ? j : "not an invitation reading";
    },
  });
  return out.value;
};
let readerImpl: Reader = claudeInviteReader;
export function setInviteModel(f: Reader | null): void { readerImpl = f ?? claudeInviteReader; }

// ─── Gmail, read-only (the token and the GET live in ../lib/googleRead, the Worker's one read seam) ───

const fromB64url = (data: string): string => {
  try {
    const bin = atob(String(data).replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch { return ""; }
};
const stripHtml = (h: string) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
const hrefs = (h: string) => [...h.matchAll(/href="(https:\/\/[^"]+)"/gi)].map((m) => m[1]!.replace(/&amp;/g, "&")).slice(0, 60);

interface Part { mimeType?: string; filename?: string; body?: { data?: string; size?: number; attachmentId?: string }; parts?: Part[] }
function walk(p: Part | undefined, out: Part[] = []): Part[] { if (!p) return out; out.push(p); for (const c of p.parts ?? []) walk(c, out); return out; }

/** One message read to the bone: headers, the .ics, the first 800 characters, the links. Nothing stored. */
async function readMessage(get: (path: string) => Promise<any>, inbox: string, id: string) {
  const m = await get(`/messages/${encodeURIComponent(id)}?format=full`);
  const h: Record<string, string> = {};
  for (const x of m.payload?.headers ?? []) h[String(x.name).toLowerCase()] = String(x.value ?? "");
  const fromRaw = h["from"] ?? "";
  const fromAddress = (/<([^>]+)>/.exec(fromRaw)?.[1] ?? fromRaw).trim().toLowerCase();
  const fromName = (/^\s*"?([^"<]+?)"?\s*</.exec(fromRaw)?.[1] ?? "").trim() || null;
  const parts = walk(m.payload);
  const body = async (p: Part): Promise<string> => {
    if ((p.body?.size ?? 0) > PART_BOUND) return "";
    if (p.body?.data) return fromB64url(p.body.data).slice(0, PART_BOUND);
    if (p.body?.attachmentId) { const a = await get(`/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(p.body.attachmentId)}`); return fromB64url(a.data ?? "").slice(0, PART_BOUND); }
    return "";
  };
  const calPart = parts.find((p) => /^text\/calendar|^application\/ics/i.test(p.mimeType ?? "") || /\.ics$/i.test(p.filename ?? ""));
  const ics = calPart ? parseIcs(await body(calPart)) : null;
  const plain = parts.find((p) => p.mimeType === "text/plain" && !p.filename);
  const html = parts.find((p) => p.mimeType === "text/html" && !p.filename);
  const htmlText = html ? await body(html) : "";
  const text = plain ? await body(plain) : stripHtml(htmlText);
  return {
    inbox, gmailId: id, threadId: m.threadId ?? null, rfcMessageId: h["message-id"] ?? null,
    fromName, fromAddress, subject: h["subject"] ?? "",
    excerpt: text.replace(/\s+/g, " ").trim().slice(0, EXCERPT_CHARS),
    links: hrefs(htmlText), ics,
    listUnsubscribe: h["list-unsubscribe"] ?? null, precedence: h["precedence"] ?? null, autoSubmitted: h["auto-submitted"] ?? null,
  };
}

// ─── The duty ───────────────────────────────────────────────────────────────────────────────

const tapToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(30));
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return `iv${[...bytes].map((b) => abc[b % abc.length]).join("")}`.slice(0, 32);
};

async function upsert(env: Env, inv: any, now: number): Promise<boolean> {
  const key = dedupeKey({ uid: inv.uid, fromAddress: inv.fromAddress, start: inv.start, title: inv.title });
  const writable = mailboxAllowed(inv.inbox);
  const reply = inv.kind === "personal" && writable ? yesWords(inv) : null;
  const decline = inv.kind === "personal" && writable && inv.asksAnswer ? noWords(inv) : null;
  const r = await env.DB.prepare(
    `INSERT INTO owner_invitations (id, dedupe_key, kind, source, inbox, how, title, starts_at, ends_at, all_day, from_name, from_address, location, platform,
       rsvp_url, asks_answer, ics_uid, calendar_event_id, gmail_thread_id, rfc_message_id, subject, reply_text, decline_text, tap_token, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO NOTHING`,
  ).bind(
    newId("inv"), key, inv.kind, inv.source, inv.inbox, inv.how, inv.title, inv.start, inv.end ?? null, inv.allDay ? 1 : 0,
    inv.fromName ?? null, inv.fromAddress ?? null, inv.where ?? null, inv.platform ?? null, inv.rsvpUrl ?? null, inv.asksAnswer ? 1 : 0,
    inv.uid ?? null, inv.eventId ?? null, inv.threadId ?? null, inv.rfcMessageId ?? null, inv.subject ?? null, reply, decline, tapToken(), now, now,
  ).run();
  return (r.meta?.changes ?? 0) > 0;
}

/**
 * AN ASK COUNTS ONLY WHEN ITS EMAIL WENT (13 Nov 2026: the one real invitation was put on the 10 Nov
 * morning email, that email was held and never sent, the card was counted as asked once and dropped on
 * the day of the event without her ever seeing it in her inbox). Before today's cards are planned, an
 * ask made on an earlier morning whose email did not go (no sent mark on that morning's record and no
 * morning email in the sent log that Central day) is taken back, so `askPlan` asks it again. A Not
 * sure she tapped herself is never taken back: she saw that card. Returns how many were taken back.
 */
export async function uncountUnsentAsks(env: Env, today: string): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT id, status, unsure_asks, last_asked_day FROM owner_invitations WHERE status IN ('open','unsure') AND last_asked_day IS NOT NULL AND last_asked_day < ?`,
  ).bind(today).all<{ id: string; status: string; unsure_asks: number; last_asked_day: string }>();
  const went = new Map<string, boolean>();
  let taken = 0;
  for (const inv of results ?? []) {
    const day = inv.last_asked_day;
    if (!went.has(day)) {
      const kept = await env.DB.prepare(`SELECT sent_at FROM morning_digests WHERE day = ?`).bind(day).first<{ sent_at: number | null }>();
      const mailed = kept?.sent_at ? null : await env.DB.prepare(
        `SELECT 1 AS x FROM boss_sent_mail WHERE layout = 'digest' AND delivery_state = 'sent' AND date(sent_at / 1000, 'unixepoch', '-6 hours') = ? LIMIT 1`,
      ).bind(day).first<{ x: number }>();
      went.set(day, Boolean(kept?.sent_at || mailed));
    }
    if (went.get(day)) continue;
    if (inv.status === "unsure" && inv.unsure_asks < 1) continue;
    await env.DB.prepare(
      inv.status === "unsure"
        ? `UPDATE owner_invitations SET unsure_asks = MAX(unsure_asks - 1, 0), last_asked_day = NULL, updated_at = ? WHERE id = ? AND last_asked_day = ?`
        : `UPDATE owner_invitations SET asks = MAX(asks - 1, 0), last_asked_day = NULL, updated_at = ? WHERE id = ? AND last_asked_day = ?`,
    ).bind(Date.now(), inv.id, day).run();
    taken++;
  }
  if (taken) console.log(`invitations: ${taken} ask${taken === 1 ? "" : "s"} taken back; the morning email that carried ${taken === 1 ? "it" : "them"} never went`);
  return taken;
}

export interface InvitationsRun { written: number; found: number; shown: number; read: Record<string, number>; unread: string[]; skipped: Record<string, number>; leftAlone: string[]; output: string; owed: number; done: number; why?: string }

export async function runInvitations(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<InvitationsRun> {
  if (!MORNING_SECTIONS.includes(SECTION)) throw new Error("NAMED STOP [INVITES_SECTION_UNREGISTERED] the invitations section is not in MORNING_SECTION_SPECS");
  const today = centralDay(now);
  const creds = serviceAccountFrom(env);
  const unread: string[] = [];
  const plainWhy = new Set<string>();
  const read: Record<string, number> = {};
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  // A place the owner switched Off on Simone's accounts page: not read, and said so in the section.
  const off = new Set<string>();
  // Every Google account she connected to Simone by OAuth is read too (read-only, never writable). A Workspace
  // address already on the service-account list keeps that path; an account Google refused for good is not retried.
  const fixed = inviteInboxes();
  const connected = (await simoneConnectedAccounts(env)).filter((c) => !fixed.some((b) => b.address === c.address));
  const connectedRef = new Map(connected.map((c) => [c.address, c] as const));
  const inboxes = [...fixed, ...connected.map((c) => connectedInbox(c.address))];
  const refusedBefore: string[] = [];
  // Two connected Gmail accounts share one label, so her line names each by its masked address (first two letters, **).
  const placeOf = (box: { address: string; label: string; oauth?: boolean }) => {
    const base = box.label.replace(/^your /, "");
    return box.oauth ? `${base} ${box.address.replace(/^(.{1,2})[^@]*@/, "$1**@")}` : base;
  };
  const switchedOn = async (box: (typeof inboxes)[number], what: string) => {
    if (await simoneAccountSwitchedOn(env, box.address)) return true;
    off.add(what);
    return false;
  };
  // An inbox whose mail waits for her direct, time-limited OK and has none running: not read, not a failure.
  const leftAlone: string[] = [];
  let found = 0;
  let modelReads = 0;
  // The work record: the mail and invitations there were to read, how many were read, and whether anything was looked at.
  // A message Gmail would not hand over, or a personal one no model read (no lane, or past the run's read cap), is not done.
  let owed = 0;
  let done = 0;
  let looked = 0;

  // One token fetch per connected account per run, shared by its calendar read and its mail read, and one failure
  // report per account: a token Google refuses is said once, never once for the calendar and again for the mail.
  const tokens = new Map<string, Promise<string>>();
  const tokenFor = (address: string, tokenRef: string) => {
    let t = tokens.get(address);
    if (!t) { t = simoneConnectedReadToken(env, address, tokenRef, fetchImpl); tokens.set(address, t); }
    return t;
  };
  const failedConnected = new Set<string>();
  const failMail = async (box: (typeof inboxes)[number], err: unknown) => {
    // Google's own reason rides in the parenthesis (the repair job reads it); her line gets plain words.
    unread.push(`${placeOf(box)} (${err instanceof Error ? err.message : String(err)})`);
    if (err instanceof GoogleReadRefused) plainWhy.add(err.plain);
    const conn = connectedRef.get(box.address);
    if (err instanceof ConnectedReadRefused && err.permanent && conn) {
      // Deleted account or revoked grant: this morning is the one named stop and the one fix job; after it the
      // account is skipped with a plain line until she connects it again (Disconnect, then Connect).
      await markSimoneAccountRefused(env, box.address, conn.tokenRef, now).catch((e) => console.error("invitations: could not remember the refusal", e));
    }
  };

  // 1a. Her calendars: invites still waiting for her answer.
  for (const box of inboxes.filter((b) => b.writable)) {
    if (!creds) break;
    if (!await switchedOn(box, box.label.replace(/^your /, "").replace(/ inbox$/, " calendar"))) continue;
    const r = await awaitingReply(env, box.address, now, now + 60 * 86_400_000);
    if (!r.ok) { unread.push(`${box.label.replace(/^your /, "")} calendar (${r.why})`); continue; }
    looked++; owed += r.events.length; done += r.events.length;
    for (const e of r.events) {
      const inv = {
        kind: "calendar", source: "calendar", inbox: box.address, how: `on your calendar, waiting for your answer`,
        uid: e.uid, eventId: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay, where: e.where,
        fromName: e.organizer?.name ?? null, fromAddress: e.organizer?.email ?? null, asksAnswer: true,
      };
      if (await upsert(env, inv, now)) found++;
    }
  }

  // 1a (connected). A connected Gmail account's own primary calendar, read-only with its own token (Google Calendar
  // events.list, GET only): the same cards, never an answer written back. A calendar Google will not hand over is
  // unread, never "nothing waiting"; a refused token is reported once, for the account, and its mail is skipped too.
  for (const box of inboxes.filter((b) => b.oauth)) {
    const conn = connectedRef.get(box.address);
    if (!conn) continue;
    if (!await switchedOn(box, placeOf(box))) continue;
    if (conn.refusedAt) continue; // said once, in 1b
    let token: string;
    try {
      token = await tokenFor(box.address, conn.tokenRef);
    } catch (err) {
      failedConnected.add(box.address);
      await failMail(box, err);
      continue;
    }
    const r = await connectedAwaitingReply(token, now, now + 60 * 86_400_000, fetchImpl);
    if (!r.ok) { unread.push(`${placeOf(box)} calendar (${r.why})`); continue; }
    // She may have switched it Off while Google was answering: then nothing from it is kept.
    if (!await simoneAccountSwitchedOn(env, box.address)) continue;
    looked++; owed += r.events.length; done += r.events.length;
    for (const e of r.events) {
      const inv = {
        kind: "calendar", source: "calendar", inbox: box.address, how: `on your calendar, waiting for your answer`,
        uid: e.uid, eventId: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay, where: e.where,
        fromName: e.organizer?.name ?? null, fromAddress: e.organizer?.email ?? null, asksAnswer: true,
      };
      if (await upsert(env, inv, now)) found++;
    }
  }

  // 1b. Every inbox, new mail since the last run.
  for (const box of inboxes) {
    if (!await switchedOn(box, placeOf(box))) continue;
    const conn = connectedRef.get(box.address);
    if (conn?.refusedAt) { refusedBefore.push(box.address); continue; } // Google refused it for good on an earlier morning
    if (failedConnected.has(box.address)) continue; // its token failed in the calendar read this run: already reported
    if (box.mailWaitsForOk && !await mailOkRunning(env, box.address, now)) { leftAlone.push(box.address); continue; }
    const key = `invitations_read_through:${box.address}`;
    const since = Number(await getSetting(env.DB, key)) || now - FIRST_LOOKBACK_DAYS * 86_400_000;
    try {
      let token: string;
      if (conn) {
        token = await tokenFor(box.address, conn.tokenRef);
      } else {
        if (!creds) throw new Error("the Google key is not on the Worker");
        token = await readToken(creds, box.address, fetchImpl);
      }
      const guard = async () => {
        if (!await simoneAccountSwitchedOn(env, box.address)) throw new Error("switched off on Simone’s accounts page during the read");
      };
      const get = (path: string) => gmailRead(token, path, fetchImpl, { guard });
      // Only a refused LIST means the mailbox was not read; a refused message is counted and skipped.
      const list = await get(`/messages?${new URLSearchParams({ q: mailQuery(since / 1000 - 3600), maxResults: String(MAX_PER_MAILBOX) })}`);
      const ids: string[] = (list.messages ?? []).map((m: any) => String(m.id));
      looked++; owed += ids.length;
      read[box.address] = 0;
      for (const id of ids) {
        let msg: Awaited<ReturnType<typeof readMessage>>;
        try {
          msg = await readMessage(get, box.address, id);
        } catch (err) {
          if (/switched off on Simone/.test(err instanceof Error ? err.message : "")) throw err;
          // A message Google is still rate-limiting, or that never answered, after every try is NOT a bad message:
          // skipping it would move the read-through past it and that invitation would never be read. The mailbox
          // counts as unread instead, the mark stays, and the next run reads it (hostile review, 29 Nov 2026).
          if (err instanceof GoogleReadRefused && err.kind === "transient") throw err;
          skip(`a message Gmail would not hand over (${err instanceof GoogleReadRefused ? err.reason || err.status : "unreadable"})`);
          continue;
        }
        read[box.address] = (read[box.address] ?? 0) + 1;
        let model = null;
        const personal = !msg.ics && !platformOf(msg.fromAddress) && !notInvitation(msg);
        if (personal && modelReads < MAX_MODEL_READS) {
          modelReads++;
          model = await readerImpl(env, { subject: msg.subject, excerpt: msg.excerpt, today });
        }
        if (!personal || model) done++;
        const r = readInvitation(msg, { now, model });
        if (!r.invitation) { skip(r.why ?? "not an invitation"); continue; }
        // Already answered on her calendar (a mailed invite she accepted in Google Calendar) is not a card.
        if (r.invitation.kind === "calendar" && r.invitation.uid && box.writable) {
          const a = await selfAnswer(env, box.address, r.invitation.uid);
          if (a.ok && a.status && a.status !== "needsAction") { skip("already answered"); continue; }
          if (a.ok && a.eventId) r.invitation.eventId = a.eventId;
        }
        if (await upsert(env, r.invitation, now)) found++;
      }
      // Every message listed and none handed over is a mailbox not read, never "read, nothing found".
      if (ids.length && !read[box.address]) throw new Error(`Gmail listed ${ids.length} messages and refused every one`);
      // The window was listed and read, so the read-through moves on: one bad message can never freeze it for ever.
      await setSetting(env.DB, key, String(now));
    } catch (err) {
      await failMail(box, err);
    }
  }

  // 1c. An ask whose morning email never went is not an ask.
  await uncountUnsentAsks(env, today);

  // 2. Today's cards: first asks, the one ask-again, the one Not-sure return; drops on the event day.
  const { results } = await env.DB.prepare(`SELECT * FROM owner_invitations WHERE status IN ('open','unsure') ORDER BY starts_at`).all<any>();
  const decide: any[] = [];
  for (const inv of results ?? []) {
    const plan = askPlan(inv, today, now);
    if (plan.drop) {
      await env.DB.prepare(`UPDATE owner_invitations SET status = 'dropped', reply_text = NULL, decline_text = NULL, rsvp_url = NULL, subject = NULL, updated_at = ? WHERE id = ? AND status IN ('open','unsure')`).bind(now, inv.id).run();
      continue;
    }
    if (!plan.show) continue;
    decide.push(cardFor(inv, { origin: ORIGIN, ask: plan.ask!, today }));
    if (inv.last_asked_day !== today) {
      await env.DB.prepare(
        plan.ask === "unsure"
          ? `UPDATE owner_invitations SET unsure_asks = unsure_asks + 1, last_asked_day = ?, updated_at = ? WHERE id = ?`
          : `UPDATE owner_invitations SET asks = asks + 1, last_asked_day = ?, updated_at = ? WHERE id = ?`,
      ).bind(today, now, inv.id).run();
    }
  }

  // 3. The section, always written (an empty one says the duty ran), with any unread inbox in plain words.
  const lines = unread.length
    ? [`⚠ Simone could not read ${unread.length === 1 ? "one place" : `${unread.length} places`} for invitations this morning (${unread.map((u) => u.replace(/\s*\(.*\)$/, "")).join(", ")}), so an invitation there may be missing${plainWhy.size ? ` (${[...plainWhy].join("; ")})` : ""}. The team is fixing it.`]
    : [];
  if (refusedBefore.length) {
    lines.push(`Simone did not look for invitations in ${refusedBefore.map((a) => placeOf(inboxes.find((b) => b.address === a)!)).join(", ")}: Google refused its saved sign-in, so connect it again on her accounts page.`);
  }
  if (off.size) {
    lines.push(`Simone did not look for invitations in ${[...off].join(", ")}: you switched ${off.size === 1 ? "it" : "them"} Off on her accounts page.`);
  }
  const obj = { section: SECTION, at: new Date(now).toISOString(), title: "Invitations", decide, rows: [], lines };
  const problems = await putMorningSection(env.DB, { section: SECTION, job: "duty_invitations", day: today, obj, now });
  if (problems.length) throw new Error(`NAMED STOP [INVITES_SECTION_REFUSED] ${problems.join("; ")}`);

  const output = outputLine(decide.length);
  console.log(`invitations: ${output} (new ${found}; read ${JSON.stringify(read)}; skipped ${JSON.stringify(skipped)}; left alone without her OK ${leftAlone.length})`);
  if (unread.length) {
    // One fix job a day, never one per inbox; the duty is then marked failed with the stop's name.
    const flag = `invitations_fix_job:${today}`;
    if (!(await getSetting(env.DB, flag))) {
      await setSetting(env.DB, flag, "1");
      await admitTask(env, {
        title: `Invitations: an inbox could not be read (${today})`, lane: "ops", employee_id: "emp_repo",
        input: { origin: "repair", repair_kind: "invitations_mailbox_unread", prompt: `Simone's invitations duty (duty_invitations, src/worker/boss/invitations/run.ts) could not read: ${unread.join("; ")}. Find why at source (the service account's gmail.readonly or calendar.events delegation for that mailbox, or the key on the Worker) and fix it, then run the duty again from Team → Duties.` },
      } as any).catch((e) => console.error("invitations: the fix job was not admitted", e));
    }
    await logEvent(env.DB, { level: "error", scope: "duties", event: "invitations_mailbox_unread", detail: { unread } }).catch(() => {});
    throw new Error(`NAMED STOP [INVITES_MAILBOX_UNREAD] ${unread.join("; ")} — ${output}`);
  }
  const why = looked ? "no new mail and no invitation waiting on your calendars" : "no inbox or calendar was switched on and allowed to be read this run";
  return { written: decide.length, found, shown: decide.length, read, unread, skipped, leftAlone, output, owed, done, ...(owed === 0 && { why }) };
}
