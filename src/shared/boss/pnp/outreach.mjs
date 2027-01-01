/** Campaign decisions shared by the Mac runner and its authenticated D1 desk. No contact data. */
import { DAY_MS, TOUCH_DAYS } from "../outreach/cadence.mjs";
import { FREEMAIL } from "../outreach/freemail.mjs";
import { dayOf, startOfDay, wallClock } from "../schedule/clock.mjs";
export const DAILY_FIRST_CAP = 12;
export const DAILY_FOLLOWUP_CAP = 15;
/** The wait between two sends, so a bounce of the last one is back before the next: the sender reads
 * its mailbox before every send and pauses on bounces, which it cannot do for mail that left in a burst. */
export const SEND_GAP_MS = 90_000;
/** The one season setting in this repo. The same values are in the sending site's
 * functions/_lib/outreach-season.mjs (seq23/p-n-p): change both together.
 * `seasonFrom` is when this season's first emails can start: an older first email never gets this
 * season's follow-up. */
export const SEASON = Object.freeze({ name: "spring 2027", seasonFrom: "2026-12-30", lastSendDay: "2027-05-15", jobsFrom: "2027-03-15", jobsTo: "2027-06-30", goal: 4 });
export const chicagoDay = (now) => dayOf(now);
/** A NeverBounce check older than this is not a check: no first email goes on it. */
export const NB_MAX_AGE_DAYS = 30;
/** A row found before this season began carries an old season's line (the Christmas rows carry holiday
 * lines): it never gets a first email. It stays on the desk, untouched. */
export const thisSeason = (row) => Number.isFinite(row.found_at) && chicagoDay(row.found_at) >= SEASON.seasonFrom;
export const freshCheck = (row, now) => Number.isFinite(row.verified_at) && now - row.verified_at < NB_MAX_AGE_DAYS * DAY_MS;
export const weekday = (now) => ![0, 6].includes(wallClock(now).dow);
/** Central midnight of the day holding `now` (an hour off on clock-change days before 24 Nov 2026). */
export const dayStart = (now) => startOfDay(now);
const lower = (s) => String(s ?? "").trim().toLowerCase();
export const emailDomain = (email) => lower(email).split("@")[1] ?? "";
const domainMatches = (a, b) => a === b || a.endsWith(`.${b}`);

/** Over for good (full, or past the last sending day), as opposed to a pause a person can lift. */
export const seasonOver = (status, now) => Number(status.corporate_booked) >= SEASON.goal || chicagoDay(now) > SEASON.lastSendDay;

export function stopReason(status, now) {
  if (Number(status.corporate_booked) >= SEASON.goal) return `All ${SEASON.goal} business bookings are filled.`;
  if (chicagoDay(now) > SEASON.lastSendDay) return `The ${SEASON.name} outreach season has finished.`;
  return status.stopped || null;
}

// Copied from seq23/p-n-p functions/_lib/outreach.mjs (the sender): one reader of the do-not-contact
// list, so the two cannot read an entry differently. Change it there first, then here.
const emailOf = (v) => typeof v === 'string' && /^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(v.trim()) ? v.trim().toLowerCase() : '';
const domainOf = (email) => email.slice(email.lastIndexOf('@') + 1);
// A name as words: capitals, accents and punctuation aside, "&" is "and", in any script.
const norm = (v) => String(v || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
// One inbox, however it is written: a +tag is dropped, and Gmail also ignores dots and answers to googlemail.com.
const mailboxOf = (email) => email.replace(/(?<=.)\+[^@]*(?=@)/, '')
  .replace(/^([^@]*)@(?:gmail|googlemail)\.com$/, (_, local) => `${local.replaceAll('.', '')}@gmail.com`);
// The domain of "acme.com" or a web address, without "www."; '' for anything else.
const hostOf = (v) => {
  let host;
  try { host = new URL(v.includes('://') ? v : `https://${v}`).hostname.replace(/^www\./, ''); } catch { return ''; }
  return /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? host : '';
};
// One mailbox or one domain ("acme.com", "@acme.com", "*@acme.com" or a web address), or null.
function addressOf(text) {
  // Spaces at the ends or beside the "@" are typing.
  const typed = text.replace(/\s*@\s*/g, '@').trim().toLowerCase().replace(/^\*@/, '@');
  if (typed.includes('@')) {
    const wholeDomain = typed.startsWith('@');
    const email = emailOf(wholeDomain ? `x${typed}` : typed);
    if (!email || email.includes('*')) return null;
    if (!wholeDomain) return { mailbox: mailboxOf(email) };
    const domain = hostOf(domainOf(email));
    return domain ? { domain } : null;
  }
  // Spaces on both sides of a dot are typing ("acme . com"); "St. Jude" is a name, not a domain.
  const joined = typed.replace(/[\s,;.]+$/, '').replace(/\s+\.\s+/g, '.');
  const domain = /\s/.test(joined) ? '' : hostOf(joined);
  return domain ? { domain } : null;
}
// One do-not-contact row. A plain string is one address or one domain and nothing else. A company is
// its own field, {"company": "Acme Catering"}, with "domain", "email" and "note" beside it if wanted.
// null stops every send, because a row that quietly matches nobody emails the very person it was
// meant to protect. Free text is never read as a company name.
function dncEntry(row) {
  if (typeof row === 'string') {
    const found = addressOf(row);
    return found?.domain ? { ...found, typed: row } : found;
  }
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const { company, domain, email, note, ...other } = row;
  if (Object.keys(other).length || (note !== undefined && typeof note !== 'string')) return null;
  const entry = {};
  if (company !== undefined) {
    if (typeof company !== 'string' || !norm(company)) return null;
    entry.company = company;
  }
  if (domain !== undefined) {
    entry.domain = typeof domain === 'string' ? addressOf(domain)?.domain : undefined;
    if (!entry.domain) return null;
  }
  if (email !== undefined) {
    entry.mailbox = typeof email === 'string' ? addressOf(email)?.mailbox : undefined;
    if (!entry.mailbox) return null;
  }
  return Object.keys(entry).length ? entry : null;
}
// A company's name as words, without its legal form. Initials are joined, so "L.L.C." is "llc".
const LEGAL = new Set(['inc', 'incorporated', 'llc', 'llp', 'lp', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'pc', 'pllc', 'plc']);
// Words written more than one way are read as one.
const SAME_WORD = new Map([['saint', 'st'], ['street', 'st'], ['brothers', 'bros'], ['caterer', 'catering'], ['caterers', 'catering']]);
const nameOf = (v) => {
  const words = norm(v).replace(/(?<=(?:^| )\p{L}) (?=\p{L}(?: |$))/gu, '').split(' ');
  while (words.length > 1 && LEGAL.has(words[words.length - 1])) words.pop();
  return words;
};
// The listed company against the request's own company: the letters of one are a run of whole words in
// the other, however they are spaced. "Acme" blocks "Acme Catering", "Coca-Cola" blocks "CocaCola
// Bottling" and "AT&T" is "ATT". Part of a word never matches.
// An apostrophe is read both ways, dropped ("Jack's" is "Jacks") and as a space ("O'Reilly" is "O Reilly").
// Each is read as written, and again without "and" and with the words above made one.
const oneWay = (words) => words.filter((word) => word !== 'and').map((word) => SAME_WORD.get(word) || word);
const spellings = (v) => [String(v || '').replace(/['\u2019]/g, ''), v].map(nameOf).flatMap((words) => [words, oneWay(words)]);
const holds = (words, name) => words.some((_, from) => words.slice(from).some((__, more) => words.slice(from, from + more + 1).join('') === name));
const sameCompany = (listed, company) => spellings(listed).some((a) => spellings(company).some((b) => holds(a, b.join('')) || holds(b, a.join(''))));
// End of the copy.

/** Missing exclusions are unreadable, never an empty list. The sender remains the final guard. */
export function contactRules(status) {
  const list = status.do_not_contact ?? status.outreach_do_not_contact;
  if (!Array.isArray(list)) throw new Error("Do-not-contact settings could not be read.");
  // The row (1 is the first entry) is named, never its text: this message reaches logs.
  const unreadable = list.flatMap((e, i) => (dncEntry(e) ? [] : [i + 1]));
  if (unreadable.length) throw new Error(`The do-not-contact list has an entry that cannot be read (row ${unreadable.join(", ")}), so nothing is sent. A row is one email address, one domain, or {"company": "Acme Catering"}.`);
  return list;
}

/** What research may be told to skip: domains and company names, never a person's address. A full
 * address is dropped in code instead, by blocked(), after research and before planning. */
export const promptExclusions = (status) => contactRules(status).map(dncEntry).flatMap((e) => [e.domain, e.company].filter(Boolean));

export function blocked(row, status) {
  const domain = lower(row.domain);
  const email = lower(row.contact_email);
  const company = ` ${norm(row.company)} `;
  // A typed domain is also looked for as words in the company's name, as the sender does.
  const listed = (e) => (e.mailbox && e.mailbox === mailboxOf(email))
    || (e.domain && (domainMatches(domain, e.domain) || domainMatches(emailDomain(email), e.domain)))
    || (e.typed && company.includes(` ${norm(e.typed)} `))
    || (e.company && sameCompany(e.company, row.company));
  if (contactRules(status).map(dncEntry).some(listed)) return "skipped";
  // A reply from ANY address at a company ends its sequence, including a forwarded colleague.
  // A public mail host is not a company: there only that one mailbox is blocked, however it is written.
  const matches = (s) => mailboxOf(lower(s)) === mailboxOf(email) || (!FREEMAIL.has(domain) && domainMatches(domain, emailDomain(s) || lower(s)));
  if ((status.suppressed ?? []).some(matches)) return "suppressed";
  if ((status.taken_over ?? []).some(matches)) return "taken_over";
  if ((status.replies ?? []).some((r) => matches(r.email) && !/^(auto_reply|auto-reply|out_of_office|ooo|bounce|dsn|opt_out|unsubscribe)$/i.test(r.kind))) return "replied";
  return null;
}

export function validProspect(row) {
  if (!["company", "domain", "contact_first", "contact_email", "role", "line", "source_url", "line_source_url"].every((k) => typeof row[k] === "string" && row[k].trim() && !/[\r\n]/.test(row[k]))) return false;
  if (!/^[^@\s<>]+@[^@\s<>]+\.[a-z]{2,}$/i.test(row.contact_email) || emailDomain(row.contact_email) !== lower(row.domain)) return false;
  if (!["lobby", "party"].includes(row.kind)) return false;
  return [row.source_url, row.line_source_url].every((s) => { try { const u = new URL(s); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } });
}

/**
 * The words come from one private file on the Mac, never from git. Its shape:
 *   an unindented `Subject: ...` line; the first email from `Hi {First},` to its signature block;
 *   a `Follow-up:` line; the follow-up from `Hi {First},` to that same signature block (anything after
 *   it is notes, never sent). Line breaks are sent exactly as written.
 * `approved` and `approvedHash` come from one unindented `Approved: YYYY-MM-DD <fingerprint>` line,
 * else null: a live run sends nothing unless the fingerprint is that of these exact words.
 */
export function parseContract(source) {
  const bad = (why) => { throw new Error(`The outreach words are missing or unreadable: ${why}.`); };
  const text = String(source).replace(/\r\n?/g, "\n").replace(/^(?:Approved:.*)$/gm, "");
  const subjects = [...text.matchAll(/^Subject:[ \t]+(\S.*?)[ \t]*$/gm)];
  if (subjects.length !== 1) bad("there must be one Subject line");
  const after = text.slice(subjects[0].index + subjects[0][0].length);
  const headings = [...after.matchAll(/^Follow-up:[ \t]*$/gm)];
  if (headings.length !== 1) bad("there must be one Follow-up line");
  const tidy = (s) => s.trim().replace(/[ \t]+$/gm, "");
  const first = tidy(after.slice(0, headings[0].index));
  const rest = tidy(after.slice(headings[0].index + headings[0][0].length));
  const signature = first.split(/\n{2,}/).at(-1);
  const signed = rest.indexOf(`\n${signature}`);
  if (!first.startsWith("Hi {First},") || !rest.startsWith("Hi {First},")) bad("both emails must start with Hi {First},");
  if (signed < 0) bad("the follow-up must end with the same signature as the first email");
  const followup = rest.slice(0, signed + 1 + signature.length);
  const subject = subjects[0][1];
  for (const part of [subject, first, followup]) if (/\{(?!(?:Company|First|line)\})[^}\n]*\}?/.test(part)) bad("an unknown placeholder");
  if (!first.includes("{line}")) bad("the first email has no {line}");

  const stamps = [...String(source).matchAll(/^Approved:(.*?)\r?$/gm)].map((m) => m[1].trim());
  // "Approved: <day> <fingerprint>": the fingerprint ties that yes to these exact words (the runner checks it).
  const stamp = stamps.length === 1 ? /^(\d{4}-\d{2}-\d{2})(?:[ \t]+([0-9a-f]{16}))?$/.exec(stamps[0]) : null;
  const day = stamp?.[1] ?? null;
  const real = day && !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) && new Date(`${day}T12:00:00Z`).toISOString().startsWith(day);
  return { subject, party: first, lobby: first, followup, approved: real ? day : null, approvedHash: real ? stamp[2] ?? null : null };
}

export function renderEmail(template, row, followup = false) {
  const fill = (s) => s.replace(/\{(Company|First|line)\}/g, (_, k) => ({ Company: row.company, First: row.contact_first, line: row.line })[k]);
  return { subject: `${followup ? "Re: " : ""}${fill(template.subject)}`, text: fill(followup ? template.followup : template[row.kind]) };
}

/** Today's first emails: never above ours, and never above the sender's ramp. No answer = none. */
export const firstCap = (status) => Math.min(DAILY_FIRST_CAP, Number.isInteger(status.first_cap) && status.first_cap > 0 ? status.first_cap : 0);

export function planSends(rows, status, now) {
  if (stopReason(status, now) || !weekday(now)) return [];
  contactRules(status);
  const eligible = rows.filter((r) => validProspect(r) && !blocked(r, status) && r.nb_verdict === "valid");
  const usedFirst = rows.filter((r) => r.first_attempt_at && chicagoDay(r.first_attempt_at) === chicagoDay(now)).length;
  const usedFollow = rows.filter((r) => r.followup_attempt_at && chicagoDay(r.followup_attempt_at) === chicagoDay(now)).length;
  const first = eligible.filter((r) => r.state === "verified" && !r.first_attempt_at && thisSeason(r) && freshCheck(r, now))
    .sort((a, b) => Number(b.kind === "lobby") - Number(a.kind === "lobby"))
    .slice(0, Math.max(0, firstCap(status) - Math.max(status.sent_today, usedFirst)));
  // The follow-up goes on day 3 (owner ruling 6 Nov 2026, cadence.mjs). Emails 3 and 4 are not sent:
  // the approved contract holds only one follow-up, so the sequence stays at two emails until she
  // approves more words there (the rule allows four emails at most, never more).
  const follow = eligible.filter((r) => r.state === "sent1" && r.first_message_id && r.first_sent_at && chicagoDay(r.first_sent_at) >= SEASON.seasonFrom && !r.followup_attempt_at && !r.followup_sent_at && now - r.first_sent_at >= TOUCH_DAYS[1] * DAY_MS)
    .slice(0, Math.max(0, DAILY_FOLLOWUP_CAP - Math.max(status.followups_today, usedFollow)));
  return [...first.map((row) => ({ row, touch: 1 })), ...follow.map((row) => ({ row, touch: 2 }))];
}

export function assertStatus(s) {
  if (!s || ![s.sent_today, s.followups_today, s.corporate_booked, s.first_cap].every((n) => Number.isInteger(n) && n >= 0)
      || ![s.suppressed, s.taken_over, s.replies].every(Array.isArray) || !(s.stopped === null || typeof s.stopped === "string")) throw new Error("Outreach status could not be read safely.");
  return s;
}
