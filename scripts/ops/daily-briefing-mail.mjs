/**
 * THE DAILY BRIEFING, IN HER EMAIL (owner, 19 Sep 2026: "Delivered automatically daily to me only";
 * 24 Dec 2026: "Boss OS is not and should come daily -----where is it?").
 *
 * One email a day from Camille holding the whole Executive Intelligence Report, not before 06:00
 * Central, to her own address only. It runs on the morning email's ticks (job-your-day.yml) before
 * that email, so it needs no schedule of its own. Once means once: a marker per day, and Resend's
 * Idempotency-Key for a run whose marker was lost. A morning with no report gets one short line that
 * says so, and why. A briefing that cannot be READ is neither: the run stops by name.
 */
import fs from "node:fs";
import path from "node:path";
import { segment } from "sentencex";
import { ownerTo, sendersFor, employeeMail, postEmployeeMail, responseDuplicate } from "./notify.mjs";
import { ownerEmail } from "../../src/shared/boss/mail/ownerLayout.mjs";
import { proseRuns, cleanText } from "../../src/shared/boss/mail/plain.mjs";
import { BRIEFING_CAP_MINUTE, morningMinute } from "../../src/shared/boss/briefing/morning.mjs";
import { CENTRAL, dayOf as dayIn } from "../../src/shared/boss/schedule/clock.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
export const BRIEFING_URL = `${ORIGIN}/?view=briefing`;
/** Under Gmail's ~102KB clip with room to spare (24 Oct 2026). Pinned by tests/yourDaySize.test.ts. */
export const EMAIL_HTML_BUDGET = 80_000;
/** Under the mail layout's own cap for a whole-page email, so the layout never trims a line itself. */
export const BRIEF_TEXT_BUDGET = 55_000;
export const BRIEF_NOT_BEFORE_MINUTE = 6 * 60;
/** By now the line that says there is no briefing goes, whatever is still being retried. */
export const NO_BRIEF_LATEST_MINUTE = 9 * 60 + 30;
/** The last tick of job-your-day.yml: a report filed after it is not emailed. */
export const LAST_TICK_MINUTE = 12 * 60 + 30;

/** Today's executive report has landed. */
export function briefingReady(briefing, today) {
  return Boolean(briefing && briefing.status !== "failed" && briefing.for_day === today && (briefing.headline || briefing.summary || (briefing.sections ?? []).length));
}

/** A source link the mail gate accepts: a plain http(s) page, never an API address. */
const linkable = (u) => /^https?:\/\/[^\s"'<>]+$/.test(u) && !/^https?:\/\/[^/]+\/api(\/|$|\?)/i.test(u);

/** Where citation n of a report opens: its source on the web, else the briefing screen. */
export function briefingSourceUrl(briefing) {
  return (n) => {
    const u = String((briefing?.sources ?? [])[Number(n) - 1]?.url ?? "");
    return linkable(u) ? u : `${BRIEFING_URL}#brief-src-${n}`;
  };
}

const textOf = (v) => (typeof v === "string" ? v : v && typeof v === "object" ? (v.text ?? v.wanted ?? v.claim ?? v.title ?? v.summary ?? "") : "");
const said = (v) => typeof v === "string" && v.trim().length > 0;

const INSIGHT_PARTS = [["synthesis", ""], ["how_reached", "How it was reached: "], ["transferable_frame", "Ask this next time: "], ["falsified_by", "What would break it: "]];

/**
 * THE WHOLE BRIEFING: every section in the report's order, each with its reasoning, the dashboard,
 * what is missing in plain words, and the numbered sources, each a link. Pure.
 */
export function briefingFull(briefing) {
  if (!briefing) return [];
  const src = briefingSourceUrl(briefing);
  const runs = (l, label = "", { bold = false } = {}) => {
    const body = proseRuns(String(l), src);
    return { runs: label ? [{ text: label, ...(bold ? { bold: true } : {}) }, ...body] : body };
  };
  const toScreen = (words) => ({ runs: [{ text: words }, { text: "open the briefing", url: BRIEFING_URL }] });
  const blocks = [];
  for (const sec of briefing.sections ?? []) {
    if (!sec) continue;
    const lines = [];
    if (said(sec.so_what)) lines.push(runs(sec.so_what, "What it means: "));
    for (const b of sec.bullets ?? []) if (said(textOf(b))) lines.push(runs(textOf(b)));
    for (const it of sec.items ?? []) {
      if (typeof it === "string") { if (said(it)) lines.push(runs(it)); continue; }
      const head = it?.headline ?? it?.title;
      if (said(head)) lines.push({ runs: proseRuns(`**${head.replace(/\*\*/g, "")}**`, src) });
      if (said(it?.summary ?? it?.text)) lines.push(runs(it.summary ?? it.text));
      for (const n of it?.numbers ?? []) if (said(textOf(n))) lines.push(runs(textOf(n), "• "));
      for (const b of it?.bullets ?? []) if (said(textOf(b))) lines.push(runs(textOf(b), "• "));
      if (said(it?.why_it_matters)) lines.push(runs(it.why_it_matters, "Why it matters: "));
      if (it?.importance) lines.push(runs(String(it.importance), "Investor importance: "));
    }
    if (said(sec.body)) for (const p of sec.body.split(/\n{2,}/)) if (p.trim()) lines.push(runs(p));
    // The investor insight: the report's own field, or the screen's copy of it when the section is bare.
    const own = sec.insight && typeof sec.insight === "object" ? sec.insight : null;
    const insight = own ?? (sec.key === "investor_insight" ? briefing.insight?.insight : null);
    if (insight) {
      for (const [k, label] of INSIGHT_PARTS) if (said(insight[k])) lines.push(runs(insight[k], label));
      for (const c of insight.cites ?? []) if (said(c?.fact)) lines.push(runs(c.fact, "Built from: "));
    } else if (sec.key === "investor_insight" && said(briefing.insight?.withheld_because)) {
      lines.push(runs(briefing.insight.withheld_because));
    }
    const rows = sec.table?.rows ?? [];
    if (rows.length) {
      const cols = sec.table.columns ?? [];
      for (const row of rows) {
        const [first, ...rest] = Array.isArray(row) ? row : [row];
        const cells = rest.map((c, i) => (cols[i + 1] ? `${cols[i + 1]} ${c}` : String(c))).join(" · ");
        lines.push(runs(cells, `${first}: `, { bold: true }));
      }
      if (sec.table_built_by === "system") lines.push(runs("Figures fetched by the system from the feeds in the source list, not typed by the run."));
    }
    if (sec.dropped_for_sourcing > 0) {
      const one = sec.dropped_for_sourcing === 1;
      lines.push(runs(`${sec.dropped_for_sourcing} line${one ? "" : "s"} dropped here: ${one ? "it" : "they"} carried figures with no source.`));
    }
    if (!lines.length) lines.push(runs("Nothing was written for this section today."));
    blocks.push({ key: sec.key ?? null, heading: String(sec.heading ?? sec.title ?? "").trim() || headingFromKey(sec.key), lines });
  }
  const missing = (briefing.missing_sections ?? []).filter(Boolean);
  if (missing.length) blocks.push({ heading: "Not in today's report", lines: missing.map((m) => runs(said(m.why) ? `${m.title ?? m.key}: ${m.why}` : String(m.title ?? m.key))) });
  for (const [key, heading] of [["corrections", "Corrections to earlier briefings"], ["gaps", "What Camille could not confirm"], ["watching", "Watching for"]]) {
    const list = (briefing[key] ?? []).map(textOf).filter(said);
    if (list.length) blocks.push({ heading, lines: list.map((l) => runs(l)) });
  }
  const sources = (briefing.sources ?? []).map((s, i) => ({ runs: [{ text: `${i + 1}. ` }, { text: cleanText(String(s?.name ?? s?.title ?? ""), { prose: true }) || `Source ${i + 1}`, url: src(i + 1) }] }));
  if (sources.length) blocks.push({ key: "sources", heading: "Sources", lines: sources, toScreen });
  return blocks;
}

/** A section with no heading of its own is named from its key, never left nameless. */
const headingFromKey = (key) => {
  const words = String(key ?? "").replace(/_/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : "More";
};

const SHORT_DAY = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
const LONG_DAY = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const bare = (s) => String(s ?? "").replace(/\*\*/g, "").replace(/\s*\[\d{1,3}(?:\s*,\s*\d{1,3})*\]/g, "").trim();

/* The screen's label reads "Claude Code on her Max seat (model)". This email is read by the owner, so it names the
 * writer alone: no "her", no plan wording (the mail door rewrites "seat"), no model id. */
const writerName = (label) => String(label ?? "").split(/ on her | \u2014 | \(/)[0].trim();

/** The edition stamp and every honest caveat the screen puts above the report. */
function editionSection(b, src) {
  const e = b.edition ?? {};
  const lines = [
    [e.day_label, e.edition_label].filter(said).join(" • "),
    e.checked_through_label ?? "",
    said(writerName(b.written_by?.label)) ? `Written by ${writerName(b.written_by.label)}.` : "",
    (b.shortfalls ?? []).filter((s) => said(textOf(s)) && !/^could not verify:/i.test(textOf(s))).length
      ? `Partial because: ${(b.shortfalls ?? []).map(textOf).filter((s) => said(s) && !/^could not verify:/i.test(s)).join("; ")}`
      : "",
    b.standing?.incomplete ? b.standing.thin_label ?? "Today's report is incomplete." : "",
    b.standing?.could_not_verify ? `Could not verify: ${textOf(b.standing.could_not_verify)}` : "",
  ].filter(said);
  const items = [b.headline, ...(said(b.summary) ? [b.summary] : [])].filter(said).map((l, i) => ({ runs: proseRuns(i === 0 ? `**${bare(l)}**` : l, src) }));
  return { title: "This edition", items: [...lines.map((l) => ({ runs: proseRuns(l, src) })), ...items], empty: null, link: { label: "Open the briefing", url: BRIEFING_URL } };
}


/**
 * THE EMAIL, UNDER BUDGET. `{ msg, bytes, chars }`. Over budget, the source list is cut first, then
 * the longest section, and each cut says so and links to the screen: never silently.
 */
export function composeDailyBrief(briefing, day, { to = ownerTo() } = {}) {
  const src = briefingSourceUrl(briefing);
  const blocks = briefingFull(briefing);
  const kept = blocks.map((b) => b.lines.length);
  const rest = (b, n) => {
    const cut = b.lines.length - n;
    const words = b.key === "sources" ? `${cut} more source${cut === 1 ? " is" : "s are"} on the screen: ` : "The rest of this section is on the screen: ";
    return { runs: [{ text: words }, { text: "open the briefing", url: BRIEFING_URL }] };
  };
  const headline = bare(briefing.headline) || "your Executive Intelligence Report";
  const build = () => {
    const sections = [
      editionSection(briefing, src),
      ...blocks.map((b, i) => ({ title: b.heading, items: kept[i] < b.lines.length ? [...b.lines.slice(0, kept[i]), rest(b, kept[i])] : b.lines, empty: null })),
    ];
    return {
      to,
      subject: `${SHORT_DAY(day)}: ${headline}`,
      owner: { why: `Your Executive Intelligence Report for ${LONG_DAY(day)}.`, act: "Nothing to do.", kind: "report", subject: `${SHORT_DAY(day)}: ${headline}`, sections },
    };
  };
  const sizeOf = (msg) => {
    const p = ownerEmail({ who: "Camille", ...msg.owner });
    return { bytes: Buffer.byteLength(p.html, "utf8"), chars: p.text.length };
  };
  let msg = build();
  let size = sizeOf(msg);
  const over = () => size.bytes > EMAIL_HTML_BUDGET || size.chars > BRIEF_TEXT_BUDGET;
  const weight = (i) => blocks[i].lines.slice(0, kept[i]).reduce((n, l) => n + JSON.stringify(l).length, 0);
  while (over()) {
    const sources = blocks.findIndex((b) => b.key === "sources");
    let at = sources >= 0 && kept[sources] > 0 ? sources : -1;
    if (at < 0) {
      for (let i = 0; i < blocks.length; i += 1) if (kept[i] > 1 && (at < 0 || weight(i) > weight(at))) at = i;
    }
    if (at < 0) break;
    kept[at] -= 1;
    msg = build();
    size = sizeOf(msg);
  }
  // Her mail is held when its subject fails the plain check; the same email under a plain subject goes.
  const plainSubject = `${SHORT_DAY(day)}: your Executive Intelligence Report`;
  msg.plain = { ...msg, subject: plainSubject, owner: { ...msg.owner, subject: plainSubject } };
  return { msg, ...size };
}

/** The one short line of a morning with no report, and why. Never a failed report dressed as one. */
export function composeNoBrief(why, day, minute, { to = ownerTo() } = {}) {
  const subject = `${SHORT_DAY(day)}: no briefing yet today`;
  const items = [{ runs: proseRuns(`Why: ${why}`) }];
  if (minute < LAST_TICK_MINUTE) items.push({ runs: proseRuns("If it is written by the 12:30 Central check, it is emailed to you then.") });
  return {
    to, subject,
    owner: { why: `No Executive Intelligence Report yet for ${LONG_DAY(day)}.`, act: "Nothing to do.", subject, sections: [{ title: "What happened", items, empty: null, link: { label: "Open the briefing", url: BRIEFING_URL } }] },
  };
}

/** A report the mail check will not let through: say it is written, and where it is. */
export function composeHeldBrief(day, { to = ownerTo() } = {}) {
  const subject = `${SHORT_DAY(day)}: your briefing is on the screen`;
  const items = [{ runs: proseRuns("Today's report is written, but the mail check would not let its full text into an email. Read it on the screen.") }];
  return {
    to, subject,
    owner: { why: `Your Executive Intelligence Report for ${LONG_DAY(day)}.`, act: "Open it when you are ready.", subject, sections: [{ title: "Where it is", items, empty: null, link: { label: "Open the briefing", url: BRIEFING_URL } }] },
  };
}

/** Why there is no report, in one plain sentence. */
export function noBriefWhy(briefing, unavailable) {
  if (unavailable === "quota") return "every AI plan that could write it is out of room.";
  const raw = [briefing?.status === "failed" ? briefing.summary : "", briefing?.recovery_why, briefing?.reason].find(said);
  const first = raw ? String(segment("en", String(raw).trim().split(/\n+/)[0])[0] ?? "").trim() : "";
  return first ? cleanText(first) : "no writer filed today's report.";
}

/**
 * WHAT THIS TICK DOES: "report", "none" (say there is no briefing) or "wait". `unread` when the
 * Today page carried no briefing block at all: unknown, never "no briefing". Pure.
 */
export function briefDecision(briefing, now, { day = dayIn(now, CENTRAL), unavailable = null } = {}) {
  const minute = morningMinute(now);
  if (minute < BRIEF_NOT_BEFORE_MINUTE) return "wait";
  if (!briefing || typeof briefing !== "object") return "unread";
  if (briefingReady(briefing, day)) return "report";
  if (unavailable === "paused") return "wait";
  if (minute >= NO_BRIEF_LATEST_MINUTE) return "none";
  return minute >= BRIEFING_CAP_MINUTE && briefing.recovery_pending !== true ? "none" : "wait";
}

/**
 * ONE SEND UNDER ONE KEY. `{ ok }`, `{ ok: false, held: true }` or `{ ok: false, error }`. A refused
 * key moves to the fallback sender; a lost answer or a busy server is tried once more with the same
 * sender and the same key, so a first copy that did arrive is never sent twice.
 */
export async function sendOnce(msg, key, fetchImpl = fetch) {
  const senders = sendersFor("Camille");
  if (!senders.length) return { ok: false, error: "no mail key in the environment" };
  let last = "no answer";
  for (const sender of senders) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let res;
      try {
        res = await postEmployeeMail(sender, employeeMail(sender, msg), fetchImpl, { idempotencyKey: key, plain: msg.plain ?? null, alert: "daily-email" });
      } catch (e) {
        last = String(e?.message ?? e);
        continue;
      }
      if (res.ok) return { ok: true };
      const duplicate = await responseDuplicate(res);
      if (duplicate === "sent_elsewhere") return { ok: true, elsewhere: true };
      const body = await res.clone().json().catch(() => ({}));
      if (body?.held) return { ok: false, held: true, error: "the mail check held it" };
      last = `${res.status} ${String(body?.message ?? "").slice(0, 160)}`;
      if (duplicate === "busy" || (res.status < 500 && res.status !== 429)) break;
    }
    if (!/^40[13] /.test(last)) break;
  }
  return { ok: false, error: last };
}

/**
 * THE TICK. Reads today's report and sends what is owed, at most once per day. Sets no exit code and
 * throws nothing: `{ did, stop }`, where `stop` is the NAMED STOP the caller prints and fails on.
 */
export async function mailTheBriefing({ openApi, dir, now = Date.now(), fetchImpl = fetch, unavailableReason = () => null }) {
  const day = dayIn(now, CENTRAL);
  const marker = path.join(dir, `brief-${day}`);
  const noneMarker = path.join(dir, `brief-none-${day}`);
  if (fs.existsSync(marker)) return { did: "already" };
  if (morningMinute(now) < BRIEF_NOT_BEFORE_MINUTE) return { did: "wait" };
  let briefing;
  try {
    const api = await openApi();
    const today = await api.get("/today");
    briefing = today.blocks.find((b) => b.key === "executive_briefing")?.content ?? null;
  } catch (e) {
    return { did: "unread", stop: `NAMED STOP [BRIEF_UNREAD] today's briefing could not be read, so nothing about it was sent: ${String(e?.message ?? e).slice(0, 200)}` };
  }
  const unavailable = unavailableReason(briefing);
  const decision = briefDecision(briefing, now, { day, unavailable });
  if (decision === "unread") return { did: "unread", stop: "NAMED STOP [BRIEF_UNREAD] the Today page carried no briefing block, so nothing about it was sent." };
  if (decision === "wait") return { did: "wait" };
  if (decision === "none" && fs.existsSync(noneMarker)) return { did: "already-said" };

  const mark = (file) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, `${new Date(now).toISOString()}\n`); };
  if (decision === "none") {
    const sent = await sendOnce(composeNoBrief(noBriefWhy(briefing, unavailable), day, morningMinute(now)), `daily-brief-none-${day}`, fetchImpl);
    if (!sent.ok) return { did: "failed", stop: `NAMED STOP [BRIEF_NOT_SENT] the line saying there is no briefing did not go: ${sent.error}` };
    mark(noneMarker);
    return { did: "none" };
  }
  const sent = await sendOnce(composeDailyBrief(briefing, day).msg, `daily-brief-${day}`, fetchImpl);
  if (sent.ok) { mark(marker); return { did: "report" }; }
  if (!sent.held) return { did: "failed", stop: `NAMED STOP [BRIEF_NOT_SENT] today's briefing did not go, and the next tick tries again: ${sent.error}` };
  const short = await sendOnce(composeHeldBrief(day), `daily-brief-held-${day}`, fetchImpl);
  if (!short.ok) return { did: "failed", stop: `NAMED STOP [BRIEF_NOT_SENT] the mail check held today's briefing and the short note did not go: ${short.error}` };
  mark(marker);
  return { did: "held", stop: "NAMED STOP [BRIEF_HELD] the mail check held today's briefing; she got a line with the link instead of the text." };
}
