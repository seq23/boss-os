#!/usr/bin/env node
/**
 * IMANI'S SUNDAY LIFE REVIEW (overhaul plan gap 7, 4 Dec 2026; her words: "personal life is whatever u think an
 * ai system can help track and cover").
 *
 * Every Sunday at 05:30 Central (duty_life_review, launchd com.seq.boss-life-review) Imani reads the next two weeks
 * of her calendars and the last eight days of her personal Gmail (sender, subject and date only, never a body) and
 * writes ONE section of Sunday's morning email, "At home this week", in three parts:
 *   Money       bills due, subscriptions and renewals about to charge, refunds owed to her;
 *   People      birthdays and anniversaries, follow-ups she owes family and friends;
 *   Life admin  documents and IDs to renew, appointments to book, tax dates.
 *
 * PRIVATE, END TO END. Her calendar text and mail headers go only to `readAnyModel` kind 5 (her sessions: her Claude
 * plan, Antigravity on her plan, then the capped Claude API) with `private: true`, which skips any free lane in any
 * kind, fail closed (tests/lifeReview.test.ts). The
 * result lives in Boss OS's own store (the morning section) and her email; nothing is written to the repo, and
 * the fixtures in tests are invented. What a message MEANS (a bill, a birthday) is read by the model, never a word
 * list here. The US federal tax dates are facts, so code adds them.
 *
 * RULE 0. Neither source read → NAMED STOP [LIFE_REVIEW_NOTHING_READ] exit 2, no section. No private model
 * answered → NAMED STOP [LIFE_REVIEW_NO_PRIVATE_MODEL] exit 3 and a section line saying it was not read (never an
 * "all clear"). One source unread → the review of the other, a line naming the gap, exit 4.
 *
 *   npm run life-review             # write Sunday's section
 *   npm run life-review -- --dry    # print the section, write nothing
 */
import { readAnyModel } from "./lib/any-model.mjs";

export const HORIZON_DAYS = 14;
export const MAIL_DAYS = 8;
export const MAIL_MAX = 250;
export const PER_PART = 4;
export const PARTS = Object.freeze([
  { key: "money", label: "Money" },
  { key: "people", label: "People" },
  { key: "admin", label: "Life admin" },
]);

/** US federal dates every individual filer has (IRS: estimated tax quarters, the return, the extension). */
export const TAX_DATES = Object.freeze([
  ["01-15", "the last estimated tax payment for last year is due"],
  ["04-15", "your tax return and the first estimated tax payment are due"],
  ["06-15", "the second estimated tax payment is due"],
  ["09-15", "the third estimated tax payment is due"],
  ["10-15", "an extended tax return is due"],
]);

const dayOfIso = (t) => new Date(t).toISOString().slice(0, 10);
const addDays = (day, n) => dayOfIso(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000);
export const dateWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** Tax dates from `today` to `today + days`, as admin items. Pure. */
export function taxDatesWithin(today, days = 30) {
  const out = [];
  const end = addDays(today, days);
  for (const year of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
    for (const [md, what] of TAX_DATES) {
      const d = `${year}-${md}`;
      if (d >= today && d <= end) out.push({ text: `${dateWords(d)}: ${what}`, due: d, source: "tax" });
    }
  }
  return out;
}

const SCHEMA = {
  type: "object",
  required: ["money", "people", "admin"],
  properties: Object.fromEntries(PARTS.map((p) => [p.key, {
    type: "array",
    items: { type: "object", required: ["text"], properties: { text: { type: "string" }, due: { type: "string" } } },
  }])),
};

export const INSTRUCTION = [
  "You are Imani, who keeps the owner's personal life in order. Below are her calendar events for the next two weeks and the",
  "senders and subjects of her personal email from the last eight days. List only what she must remember or act on this week:",
  "money (a bill or payment due, a subscription or renewal about to charge, a refund owed to her, a failed payment),",
  "people (a birthday or anniversary, a reply or follow-up she owes a family member or friend), and",
  "admin (a document, ID, licence, policy or registration to renew, an appointment to book, a form or tax item).",
  `At most ${PER_PART} per list, most urgent first. Each item is one short plain sentence starting with what it is, with`,
  "the date in `due` as YYYY-MM-DD when one is known. Never invent an amount or a date. Leave out marketing, newsletters,",
  "receipts for things already paid, work meetings and anything about her businesses. An empty list is right when nothing fits.",
].join(" ");

/** The source text the model reads: events and headers, no bodies, no attendees. Pure. */
export function lifeSource({ events = [], mail = [] }) {
  const ev = events.map((e) => `- ${dayOfIso(e.scheduled_at)}${e.all_day ? "" : ` ${new Date(e.scheduled_at).toISOString().slice(11, 16)}Z`} ${String(e.title ?? "").replace(/\s+/g, " ").slice(0, 160)}`);
  const ml = mail.map((m) => `- ${dayOfIso(m.at)} from ${String(m.from ?? "").replace(/\s+/g, " ").slice(0, 80)}: ${String(m.subject ?? "").replace(/\s+/g, " ").slice(0, 160)}`);
  return [`CALENDAR (${ev.length})`, ...ev, "", `PERSONAL EMAIL (${ml.length})`, ...ml].join("\n");
}

/** The model's answer → three bounded lists, or null when the answer is not usable. Pure. */
export function readAnswer(text) {
  let obj = null;
  try { obj = JSON.parse(String(text).replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return null; }
  if (!obj || typeof obj !== "object") return null;
  const out = {};
  for (const { key } of PARTS) {
    if (!Array.isArray(obj[key])) return null;
    out[key] = obj[key]
      .filter((i) => i && typeof i.text === "string" && i.text.trim())
      .map((i) => ({ text: i.text.replace(/\s+/g, " ").trim().slice(0, 200), due: /^\d{4}-\d\d-\d\d$/.test(i.due ?? "") ? i.due : null }))
      .slice(0, PER_PART);
  }
  return out;
}

/**
 * The section's lines: one per item, "Money: …", tax dates last in Life admin, then one plain line for any source
 * that was not read. Pure.
 */
export function sectionLines({ found, tax = [], unread = [] }) {
  const lines = [];
  for (const { key, label } of PARTS) {
    const items = [...(found?.[key] ?? []), ...(key === "admin" ? tax : [])];
    for (const i of items) lines.push(`${label}: ${i.text.replace(/[.\s]+$/, "")}${i.due && !i.text.includes(dateWords(i.due)) ? ` (${dateWords(i.due)})` : ""}.`);
  }
  for (const u of unread) lines.push(`Not read this week: ${u}. The team is fixing it; Imani reads it again next Sunday.`);
  return lines;
}

export const SECTION_TITLE = "🏡 At home this week, from Imani";

/** Read the sources (injected for tests), ask the private reader, shape the section. */
export async function lifeReview({ today, readCalendar, readMail, read = readAnyModel }) {
  const unread = [];
  let events = [];
  let mail = [];
  const cal = await readCalendar().catch((e) => ({ error: String(e?.message ?? e) }));
  if (cal?.error || !cal || cal.read === 0) unread.push(`your calendars (${cal?.error ? "they did not answer" : "none could be read"})`);
  else events = cal.events ?? [];
  const m = await readMail().catch((e) => ({ error: String(e?.message ?? e) }));
  if (m?.error || !Array.isArray(m?.messages)) unread.push(`your personal email (${m?.why ?? "it did not answer"})`);
  else mail = m.messages.slice(0, MAIL_MAX);
  const tax = taxDatesWithin(today, 30);
  if (unread.length === 2) return { code: 2, stop: "NAMED STOP [LIFE_REVIEW_NOTHING_READ] neither her calendars nor her personal email could be read", lines: null };
  const answer = await read({ instruction: INSTRUCTION, source: lifeSource({ events, mail }), json: { name: "life_review", schema: SCHEMA }, kind: 5, private: true });
  const found = answer?.status === "ok" ? readAnswer(answer.text) : null;
  // Something already past (a birthday last Friday) is not this week's: dropped by its date, never by its words.
  if (found) for (const { key } of PARTS) found[key] = found[key].filter((i) => !i.due || i.due >= today);
  if (!found) {
    return {
      code: 3,
      stop: `NAMED STOP [LIFE_REVIEW_NO_PRIVATE_MODEL] no private model answered (${answer?.status ?? "no answer"}); nothing was sent to a free model`,
      lines: sectionLines({ found: null, tax, unread: ["your calendar and personal email (no private reader answered)", ...unread] }),
    };
  }
  return { code: unread.length ? 4 : 0, stop: unread.length ? `NAMED STOP [LIFE_REVIEW_PART_READ] ${unread.join("; ")}` : null, lines: sectionLines({ found, tax, unread }), counts: { events: events.length, mail: mail.length, items: PARTS.reduce((n, p) => n + found[p.key].length, 0) + tax.length } };
}

/** Her personal Gmail: ids from the last MAIL_DAYS outside promotions and social, then sender/subject/date. */
async function readPersonalMail() {
  const { personalGrant, readGmailJson, toniHeaders } = await import("./lib/toni-mail.mjs");
  const grant = await personalGrant();
  if (grant.state !== "ok") return { why: grant.state === "missing" ? "the read-only grant is not set up" : grant.state === "rejected" ? "Google refused the saved grant" : "Google did not answer" };
  const q = encodeURIComponent(`newer_than:${MAIL_DAYS}d -category:promotions -category:social -in:chats`);
  const ids = [];
  let page = "";
  do {
    const res = await readGmailJson(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=100${page ? `&pageToken=${page}` : ""}`, grant.token);
    ids.push(...(res.messages ?? []).map((x) => x.id));
    page = res.nextPageToken ?? "";
  } while (page && ids.length < MAIL_MAX);
  try { return { messages: await toniHeaders(ids.slice(0, MAIL_MAX), grant.token) }; }
  catch (e) { return e?.read?.length ? { messages: e.read } : { why: "Gmail stopped answering part way" }; }
}

export async function main(argv = process.argv.slice(2)) {
  const dry = argv.includes("--dry");
  const now = Date.now();
  const { dayOf } = await import("../../src/shared/boss/schedule/clock.mjs");
  const today = dayOf(now);
  const { readAllCalendars } = await import("./calendar-sync.mjs");
  const res = await lifeReview({ today, readCalendar: () => readAllCalendars({ horizonDays: HORIZON_DAYS, now }), readMail: readPersonalMail });
  if (res.stop) console.error(res.stop);
  if (!res.lines) return res.code;
  if (dry) { console.log([SECTION_TITLE, ...res.lines].join("\n")); }
  else {
    const { writeMorningSection } = await import("../../src/shared/boss/mail/morning.mjs");
    writeMorningSection("life_review", { title: SECTION_TITLE, lines: res.lines });
  }
  console.log(`OUTPUT ${res.counts?.items ?? 0} items (${res.counts?.events ?? 0} events, ${res.counts?.mail ?? 0} emails read)`);
  return res.code;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
