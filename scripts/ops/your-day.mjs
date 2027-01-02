#!/usr/bin/env node
/**
 * SIMONE'S ONE MORNING EMAIL (owner, 22 Oct 2026; reshaped 23 Oct 2026, rule 1 of the email fix).
 *
 * Her ruling: "ONE morning email from Simone (06:40)", in this order:
 *
 *   1. Decide — EVERY thing only she can decide (24 Oct 2026: "6 decisions" showed 3 and Today showed
 *      none), each with who, what they said, the history, the words that go out in her name word for
 *      word, one-tap buttons and a link to its own screen: her Inbox decisions, Danielle's plans and
 *      previews, work held for her word (the channel's comments by name), and every Decide item the
 *      other producers wrote (an intro to make, an LP reply to send) — highest priority first;
 *   2. New deals since yesterday (one row per company and side) and "Monique found" (the matches);
 *      "Prospect emails" only when someone answered;
 *   3. Camille's briefing: three one-line headlines and the link to the full briefing;
 *   4. Done for you — three lines at most (the bounce agent, comments left alone, the jobs she
 *      emailed, Zora's and Toni's quiet work);
 *   5. Your open loops — her own rows only, five at most, each for three mornings;
 *   6. Catch up with — 0–3, only when a live reason exists (rule 14);
 *   7. Porch & Party: To do for Valerie — only when the site's owner feed has something;
 *   8. the sign-off; the 8Raise line only when something is wrong with Monique's credits.
 *
 * A BLOCK WITH NOTHING IN IT IS LEFT OUT (owner, 13 Nov 2026): no "nothing here" lines. A thin
 * "Still yours to answer" row and an open-loop row show on three mornings, then leave the email.
 *
 * THE MORNING IS KEPT IN BOSS OS. Before it sends, the run posts every item (POST /morning); each
 * link in the email opens that item's screen (/?morning=<day>&item=<id>) and Today shows the same
 * Decide list. The email, Today and the item screen read one record and cannot disagree.
 *
 * On Mondays the same email carries "Your week ahead, from Simone" (src/shared/boss/mail/lookAhead.mjs);
 * there is no second Monday email.
 *
 * THE SECTIONS ARE FILES. Every other producer writes `~/.boss-os/morning/<section>.json`
 * (src/shared/boss/mail/morning.mjs is the interface); this renders whatever is present and fresh and
 * skips the rest. Nothing is invented: every line is a row read from Boss OS, a section file, or the
 * P&P owner feed. A source that did not load is said in one plain line and becomes a fix job for the
 * team — never "I could not read".
 *
 * "REPLY TO CHANGE ANYTHING." The email carries `yd_<date>` as its job code (hidden, X-Boss-Ref), and
 * `postEmployeeMail` records it with the email's text against the Message-ID her reply quotes, so her
 * reply to simone@ becomes a Simone task carrying this email.
 *
 *   npm run your-day                 # send today's — once per day
 *   npm run your-day -- --dry-run    # print what would be sent, send nothing
 *   npm run your-day -- --preview <dir>   # write the HTML and text to <dir>, send nothing
 */
import { addressList, brokerageMailbox } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import { BRIEFING_CAP_MINUTE, morningMinute, morningTime } from "../../src/shared/boss/briefing/morning.mjs";
export { BRIEFING_CAP } from "../../src/shared/boss/briefing/morning.mjs";

import { startedBySystem } from "../../src/shared/boss/mail/noticeGate.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { repliesNotCarried } from "../../src/shared/boss/mail/arrival.mjs";
import { doneForYou, failedDoneLine, jobFamily, jobName, splitRepeats, fixJobsToOpen, answeredUnderneath, withinShowings } from "../../src/shared/boss/mail/morningMemory.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sendAsEmployee, ownerTo } from "./notify.mjs";
import { BRIEFING_URL, EMAIL_HTML_BUDGET, briefingReady, briefingSourceUrl, mailTheBriefing } from "./daily-briefing-mail.mjs";
export { BRIEFING_URL, EMAIL_HTML_BUDGET, briefingReady, briefingSourceUrl, briefingFull } from "./daily-briefing-mail.mjs";
import { createHash, randomBytes } from "node:crypto";
import { isClientOutreach, theirWords } from "../../src/shared/boss/lp/plan.mjs";
import { publicList, isPublicCompany, publicFromHeadline } from "../../src/shared/boss/deals/publicCompanies.mjs";
import { ownerTime } from "../../src/shared/boss/ownerTime.mjs";
import { verdictLine, systemBlock, isUnchecked, isFault, plainOutcome, stillGroups } from "../../src/shared/boss/mail/morningVerdict.mjs";
import { briefingForYou } from "../../src/shared/boss/mail/forYouLine.mjs";
import { clockWords, lineProblems, proseRuns, proseText, cleanText, quotedSentence, NOTHING_TO_DO, toYou } from "../../src/shared/boss/mail/plain.mjs";
import { ownerEmail } from "../../src/shared/boss/mail/ownerLayout.mjs";
import { readMorningSections, clearToldSections } from "../../src/shared/boss/mail/morning.mjs";
import { sectionsNotReported, notReportedLine, pausedSections } from "../../src/shared/boss/mail/morningSections.mjs";
import { BUSINESS_MAP, mapDecisionSettled, mapLinesFor, pausedBy, statusOf } from "../../src/shared/boss/businessMap.mjs";
import { templateDecide } from "./lp-prospects.mjs";
import { failedRepairTarget } from "../../src/shared/boss/repoChange/lane.mjs";
import { systemRow } from "../../src/shared/boss/openLoops/openLoops.mjs";
import { missingCapabilities } from "../../src/shared/boss/fullAgents.mjs";
import { yoursThisWeek } from "../../src/shared/boss/waiting/register.mjs";
import { dedupeEvents, isAttending, others } from "../../src/shared/boss/meetingPrep/prep.mjs";
import { lookAheadSection, lookAheadBroke } from "../../src/shared/boss/mail/lookAhead.mjs";
import { gratitudeFromBrain, coachPressure } from "../../src/shared/boss/mail/morningReply.mjs";
import { stallBanners } from "../../src/shared/boss/duties/stall.mjs";
import { CENTRAL, dayOf as dayIn, wallClock } from "../../src/shared/boss/schedule/clock.mjs";
import { weekSection } from "../../src/shared/boss/growth/weekNumbers.mjs";
import { weekNumbersFor } from "./lib/week-numbers.mjs";

const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
const FEED = process.env.PNP_OWNER_FEED_URL ?? "https://porchandparty901.com/api/owner-feed";
const TZ = CENTRAL;
const SENT_DIR = path.join(os.homedir(), ".boss-os", "your-day");
const DAY_MS = 86_400_000;

// ─── Time, in her zone ─────────────────────────────────────────────────────────

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function parts(at) {
  const w = wallClock(at, TZ);
  return { date: dayIn(at, TZ), weekday: WEEKDAYS[w.dow], hour: w.h, minute: w.min };
}
export const dayOf = (at) => parts(at).date;
// A time she reads: her current zone, Central in brackets when away ("10 am ET (9 am CT)"); 6 Nov 2026.
export const timeOf = (at, tz = null) => ownerTime(at, { tz, clock: clockWords });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function dayWords(iso, { weekday = true } = {}) {
  const d = new Date(`${iso}T12:00:00Z`);
  const wd = d.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
  return `${weekday ? `${wd}, ` : ""}${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
const shortDay = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ─── The pieces, from data (pure: tests build them from fixtures) ─────────────

const OPEN = new Set(["queued", "running", "awaiting_approval", "classified", "assigned"]);

function callsOn(diary, iso) {
  return (diary ?? []).filter((r) => r.scheduled_at && dayOf(r.scheduled_at) === iso).sort((a, b) => a.scheduled_at - b.scheduled_at);
}

/** "Harris, Felicia" → "Felicia Harris"; a guest with no name is their address. */
const guestName = (a) => {
  const n = String(a.name ?? "").trim();
  if (!n) return a.email ?? null;
  const m = /^([^,]+),\s*([^,]+)$/.exec(n);
  return m ? `${m[2]} ${m[1]}` : n;
};

/**
 * HER CALENDAR LINE: EVERY MEETING SHE IS GOING TO, FROM BOTH CALENDARS, REAL TITLE, REAL PEOPLE
 * (owner, 18 Nov 2026: the line listed one meeting, called the City of Memphis "38126 Project
 * Discussion" a "West Peek partner meeting with Scooter", and listed a meeting she had answered maybe
 * to). Built from the calendars themselves (`events`, every copy merged by `dedupeEvents`), never
 * from the diary's merged row: a meeting she answered maybe or no is left out (`isAttending`). A row
 * she typed (or the standing Wednesday) is added only when no calendar event that day names it, so a
 * declined standing meeting is gone and an un-calendared one still shows. With no calendar read,
 * the diary as before. Pure. Returns [{ at, text }] in time order.
 */
export function calendarItems({ events = null, diary = [], today, her = [], tz = null }) {
  const typed = callsOn((diary ?? []).filter((r) => r.source !== "calendar"), today);
  if (!Array.isArray(events)) return callsOn(diary, today).map((c) => ({ at: c.scheduled_at, text: `${timeOf(c.scheduled_at, tz)} ${c.title}${c.with ? ` with ${c.with}` : ""}${/^https:\/\/\S+$/.test(String(c.location ?? "")) ? ` (join: ${c.location})` : ""}` }));
  const day = dedupeEvents(events.filter((e) => !e.all_day && dayOf(e.scheduled_at) === today));
  const names = (e) => `${e.title} ${(e.attendees ?? []).map((a) => `${a.name ?? ""} ${a.email ?? ""}`).join(" ")}`.toLowerCase();
  const out = day.filter((e) => isAttending(e, her)).map((e) => {
    const people = others(e, her).map(guestName).filter(Boolean);
    const shown = people.slice(0, 4).join(", ") + (people.length > 4 ? ` and ${people.length - 4} more` : "");
    return { at: e.scheduled_at, text: `${timeOf(e.scheduled_at, tz)} ${e.title.trim()}${shown ? ` with ${shown}` : ""}${e.join_url ? ` (join: ${e.join_url})` : ""}` };
  });
  for (const r of typed) {
    const who = String(r.with ?? "").toLowerCase().trim();
    const t = String(r.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const named = day.some((e) => (who && names(e).includes(who)) || (t && e.title.toLowerCase().replace(/[^a-z0-9]+/g, "") === t));
    if (!named) out.push({ at: r.scheduled_at, text: `${timeOf(r.scheduled_at, tz)} ${r.title}${r.with ? ` with ${r.with}` : ""}` });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Every item in the email opens its own screen (owner, 24 Oct 2026): the morning, kept in Boss OS. */
export const itemUrl = (day, id) => `${ORIGIN}/?morning=${day}&item=${encodeURIComponent(id)}`;
export const taskUrl = (id) => `${ORIGIN}/?task=${encodeURIComponent(id)}`;
/** Long lists stop here in the email; the rest is one tap away on its screen. */
export const MAX_DEAL_ROWS = 10;
export const MAX_FOUND_LINES = 8;
/** What goes first when a heavy day is still over budget, in order; each step keeps the ones before. */
export const CUT_ORDER = Object.freeze([
  ["Monique's lines to three", { foundMax: 3 }],
  ["deal rows to five", { foundMax: 3, dealMax: 5 }],
]);
/** A short stable id for an item, from what it is (the same item keeps its screen across re-runs). */
export function itemId(kind, key) {
  return `${kind}-${createHash("sha256").update(String(key)).digest("hex").slice(0, 10)}`;
}

/** The channel Monique reads comments on, by its name (24 Oct 2026: "which channel?"). */
export const CHANNEL = "How We Know on YouTube";
const COMMENT_CHOICE = {
  hide: "hide it (it disappears for everyone except the person who wrote it)",
  reply: "answer it in public as the channel",
  ignore: "leave it alone (nothing changes on the channel)",
};

/** The comment-watch digest behind a task, with its rows, from GET /comment-watch-items. */
function digestOf(data, task) {
  let input = {};
  try { input = typeof task.input === "string" ? JSON.parse(task.input) : (task.input ?? {}); } catch { input = {}; }
  if (input?.kind !== "youtube_comment_watch") return null;
  return (data.commentWatch ?? []).find((d) => d.id === input.digest_id || d.task_id === task.id) ?? { id: input.digest_id, items: [] };
}

/**
 * Words the system writes for itself — intake's assignment and policy reasons — never shown to her
 * (2 Nov 2026: "Intake assigned this user only. Trading job work. No model receives execution
 * authority here." and "Risk: high." reached a Decide item).
 */
const SYSTEM_TEXT = /\b(?:intake assigned|USER_ONLY|AI_DRAFT|AI_EXECUTE|HUMAN_CONTRACTOR|DEFER|execution authority|lane work|agent creation gate)\b/i;

/**
 * AN APPROVAL'S OWN LINE, ONLY WHEN IT IS ONE PLAIN LINE (owner, 13 Nov 2026: a card's summary read
 * "Based on the provided information, I will outline the tasks and responsibilities…", a model's
 * output). The Worker now writes a plain line (queue/consumer.ts `approvalSummary`, routes/backends.ts);
 * a row written before that, or by any writer that passes text through, is never printed: a finished
 * result's old summary is skipped whole, an old run's keeps only the reason before the dash, and
 * anything with several lines, markup, or a model's opening words is dropped. Null = say nothing. Pure.
 */
const MODEL_VOICE = /\*\*|`|^#|^(?:based on|to address|i will|i'll|i have|i am|i'm|here is|here's|here are|sure|certainly|okay|as an ai)\b/i;
const fitSentences = (p, max) => {
  if (p.length <= max) return p;
  let out = "";
  for (const sen of p.split(/(?<=[.!?])\s+/)) { const next = `${out} ${sen}`.trim(); if (next.length > max) break; out = next; }
  return out || null;
};
export function plainSummary(a) {
  if (a?.kind === "task_output") return null;
  for (const x of [a?.summary, a?.reason]) {
    if (typeof x !== "string") continue;
    // The first paragraph, cut at a sentence end to fit (23 Nov 2026 live read: a search-fix plan's
    // 600-character summary and a two-paragraph one were dropped whole, so three cards said only
    // "Yes: your team goes ahead with <its own title>").
    const para = (a.kind === "backend_run" ? x.split(" — ")[0] : x).trim().split(/\n/)[0].trim();
    const t = fitSentences(para, 240);
    if (!t || SYSTEM_TEXT.test(x) || MODEL_VOICE.test(t) || /\b[A-Z]{4,}:/.test(t)) continue;
    return /[.!?]$/.test(t) ? t : `${t}.`;
  }
  return null;
}

function inputOf(task) {
  try { return typeof task?.input === "string" ? JSON.parse(task.input) : (task?.input ?? {}); } catch { return {}; }
}

/** One line: emailed asks whose backup draft still waits to be finished. `null` jobs means they could not be read. */
export function waitingDraftsLine(jobs) {
  if (jobs === undefined) return null;
  if (jobs === null) return { text: "The emailed asks still waiting could not be counted this morning.", links: [] };
  const drafts = jobs.filter((t) => {
    const i = inputOf(t);
    return ["queued", "running"].includes(t.status) && i.source === "boss_inbound_mail" && Boolean(i.simone_draft?.text) && !i.held_by_her && !i.taken_over;
  });
  if (!drafts.length) return null;
  const oldest = drafts.reduce((a, b) => (Number(b.created_at) < Number(a.created_at) ? b : a));
  // The list is capped at 100 jobs each, so a full one is a floor, never the count.
  const atLeast = ["queued", "running"].some((s) => jobs.filter((t) => t.status === s).length >= 100) ? "At least " : "";
  const text = drafts.length === 1 ? `${atLeast}1 emailed ask has a backup draft waiting to be finished.` : `${atLeast}${drafts.length} emailed asks have a backup draft waiting to be finished.`;
  return { text, links: [{ label: drafts.length === 1 ? "Open it \u203a" : "Open the oldest \u203a", url: `${ORIGIN}/?task=${encodeURIComponent(oldest.id)}` }] };
}

/** The task an approval is about, by its origin or its payload. */
function approvalTaskId(a) {
  if (a?.origin_type === "tasks" && a.origin_id) return a.origin_id;
  try { return (typeof a?.payload === "string" ? JSON.parse(a.payload) : a?.payload)?.task_id ?? null; } catch { return null; }
}

/**
 * AN APPROVAL INTAKE RAISED ON A DUTY'S OWN RUN IS THE TEAM'S, NOT HERS (14 Nov 2026 live read:
 * Kendra's monthly quality read quoted her briefing, intake matched "shares" and "stock" as trading
 * work, assigned USER_ONLY, and the morning asked her "Kendra waits for your word" with nothing to
 * decide). Intake's guess is marked by `assignment` in the payload; a real decision on a duty's run
 * (money, a send in her name) is an approval of its own and still reaches Decide. Pure.
 */
export function intakeHeldDutyRun(a, task) {
  if (!task || !startedBySystem(task.input) || a?.lane === "trading" || task.lane === "trading") return false;
  try { return Boolean((typeof a?.payload === "string" ? JSON.parse(a.payload) : a?.payload)?.assignment); } catch { return false; }
}

/**
 * WHAT YES DOES, IN ONE PLAIN LINE (14 Nov 2026: "Kendra waits for your word. Yes lets it go ahead"
 * did not say what she was approving). The approval's own plain line when it has one; otherwise who
 * goes ahead with what, named. Pure.
 */
export function yesLine(a, task, worker) {
  const own = plainSummary(a);
  const what = String(a?.title ?? task?.title ?? "").replace(/\s+/g, " ").trim().replace(/[.?!]+$/, "");
  const who = worker ?? "Your team";
  const yes = what ? `Yes: ${who} goes ahead with “${what}”. No: nothing happens.` : `Yes: ${who} goes ahead. No: nothing happens.`;
  // With its own plain line the card already says what it is, under its title: yes and no are named
  // once, without quoting the title a second time (23 Nov 2026 live read: every approval card read
  // "…Yes: Your team goes ahead with “<the title above>”. No: nothing happens.").
  return own ? `${own} Yes lets ${who === "Your team" ? "your team" : who} go ahead; no changes nothing.` : yes;
}

/**
 * A change to a teammate's standing duty, in plain words: who wants what, and what yes and no do
 * (2 Nov 2026). Null when the item is not a duty change. Pure.
 */
/**
 * THE CHANGE ITSELF, IN ONE LINE (7 Nov 2026 live read: the card quoted "Change to Camille's
 * Marketplace listings duty (my ruling, 1 Nov)." — a label, so she could not say yes or no). Her
 * words' label and sign-off sentences are skipped; the first sentence that says what to do is kept.
 * Pure.
 */
export function theChange(words) {
  const sentences = String(words ?? "").replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
  const label = (x) => /^(?:change (?:to|for)\b|re:|your call\b|no need to ask\b|thanks?\b|thank you\b|ok\b)/i.test(x) || x.split(/\s+/).length < 4;
  const kept = sentences.filter((x) => !label(x));
  // Strongest cue first: "Add this:", "instead", "from now on"; then a verb that changes something.
  // "Keep doing it as now" is what stays, never the change.
  const cues = [/^(?:add this|change this|new rule)\s*:/i, /\b(?:instead|from now on|no longer)\b/i, /\b(?:add|stop|start|only|never|always|should|must|drop|move|ask)\b/i];
  const changes = kept.filter((x) => !/\bkeep (?:doing|it|them)\b.*\bas (?:now|is|before)\b/i.test(x));
  const pick = cues.map((re) => changes.find((x) => re.test(x))).find(Boolean) ?? changes[0];
  if (!pick) return null;
  // A run of shouted words is her emphasis, said in ordinary case ("OUR REAL WORK" → "our real work").
  const one = pick.replace(/^(?:add this|change this|new rule|also|and)\s*:\s*/i, "").replace(/\b[A-Z]{2,}(?:\s+[A-Z]{2,})+\b/g, (m) => m.toLowerCase()).replace(/^./, (c) => c.toUpperCase());
  return one.length > 200 ? `${one.slice(0, 199).replace(/\s+\S*$/, "")}…` : one;
}

export function dutyChangeCard(title, task, worker) {
  const t = String(title ?? "");
  const m = /^Change how (?:the )?(?:(.+?)(?:'s)? )?duty "(.+)" works$/.exec(t) ?? /^Change (.+?)'s duty\s*[:—-]\s*(.+)$/.exec(t);
  if (!m) return null;
  const seat = m[1] && !/^the$/i.test(m[1]) ? m[1].trim() : null;
  const duty = m[2].trim().replace(/^"|"$/g, "");
  const input = inputOf(task);
  const raw = String(input.body ?? input.prompt ?? "");
  const words = /Her words:\s*([\s\S]+)/.exec(raw)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const said = theChange(words);
  const who = worker ?? "Danielle";
  const whose = seat ? `${seat}'s` : "a";
  return {
    title: `Change how ${seat ?? "your team"} handles "${duty}"?`,
    // The duty is named once, in the title (7 Nov 2026 live read: the long name came twice in one breath).
    body: `${said ? `The change: ${cleanText(said).replace(/[.!?…]*$/, ".")} ` : ""}${who} makes it as you asked. Yes lets ${who} make it; no keeps ${whose === "a" ? "the duty" : `${whose} duty`} as it is.`,
  };
}

/**
 * An approval whose kind (`payload.resume_kind`) a paused business-map entry lists under `jobs.decide` (her ruling
 * 5 Dec 2026: no KDP line in her morning email while KDP is paused). It stays in the Inbox, untouched, and comes
 * back to Decide the day the entry is live again. A payload that cannot be read is shown, never hidden. Pure.
 */
export function mapHeldApproval(a, map = BUSINESS_MAP) {
  let kind = null;
  try { kind = (typeof a?.payload === "string" ? JSON.parse(a.payload) : a?.payload)?.resume_kind ?? null; } catch { kind = null; }
  return kind ? pausedBy("decide", kind, map) : null;
}

/**
 * Boss OS's own decisions for her: Inbox approvals, Danielle's plans and previews, work held for her
 * word. Each says what she is deciding and what each choice does, and opens its own screen. An
 * approval and the task that waits on it are ONE decision, shown once (2 Nov 2026: the same duty
 * change came as items 3 and 4).
 */
export function bossDecisions(data) {
  const out = [];
  const tasks = data.tasks ?? [];
  const approvalIds = new Set((data.approvals ?? []).map((a) => a.id));
  const covered = new Set((data.approvals ?? []).map(approvalTaskId).filter(Boolean));
  for (const a of data.approvals ?? []) {
    // The approval's own task, wherever it sits: the task list is the newest 100 only, so `read`
    // fetches any older one by id (`approvalTasks`). An old repair's approval printed as a card
    // ('Kendra's alarm: "Kendra's alarm: …"', 13 Nov 2026) because its task had left that window.
    const task = [...tasks, ...(data.approvalTasks ?? [])].find((t) => t.id === approvalTaskId(a)) ?? null;
    if (task && isRepairTask(task)) continue; // a repair is the team's, never her decision (7 Nov 2026)
    if (intakeHeldDutyRun(a, task)) continue; // intake's guess on a duty's run: the team's (selfStartedWaiting)
    if (mapHeldApproval(a, data.map ?? BUSINESS_MAP)) continue; // its business is paused on the map: Inbox only (KDP, 5 Dec 2026)
    const worker = a.employee_name ?? task?.employee_name ?? null;
    const duty = dutyChangeCard(a.title, task, worker);
    out.push({
      key: `approval:${a.id}`, title: duty?.title ?? a.title,
      body: duty?.body ?? yesLine(a, task, worker),
      details: [],
      // Says where it goes (23 Nov 2026 live read: "Open it to approve or decline" beside "Open ›").
      buttons: [{ label: "Answer it in your Inbox", url: `${ORIGIN}/?tab=inbox&approval=${encodeURIComponent(a.id)}` }], priority: 2,
    });
  }
  // A superseded plan email no longer waits on her (25 Oct 2026); only a row still asking counts.
  for (const r of (data.repoChanges ?? []).filter((x) => (x.phase === "asking" || x.phase === "previewing") && !x.superseded_at)) {
    const firstLine = String(r.instruction ?? "").split("\n")[0].trim();
    out.push(r.phase === "asking"
      ? { key: `rc:${r.id}`, title: `Start Danielle's plan for ${r.repo ?? "your change"}?`, body: `${firstLine ? `You asked: "${firstLine}". ` : ""}Danielle wrote a plan and builds nothing until you say yes.`, details: ["Yes: reply approved to her email and she starts the build.", "No: reply with what to change, or drop it."], plan: r.plan_text ?? null, buttons: [], priority: 1 }
      : { key: `rc:${r.id}`, title: `Make Danielle's preview of ${r.repo ?? "your change"} live?`, body: `${firstLine ? `You asked: "${firstLine}". ` : ""}The preview is built; nothing is live until you say so.`, details: ["Yes: reply approved to her email and it goes live.", "No: reply with what to change."], plan: r.plan_text ?? null, buttons: [], priority: 1 });
  }
  // A REPAIR IS NEVER A DECISION (owner, 7 Nov 2026: Kendra's reports "should not need my constant
  // approval"). A task Boss OS opened to fix itself that stops on approval is the team's to unblock.
  // A task whose approval she already answered (it is no longer pending) is not asking again: it is
  // held up, and the team's to move (`selfStartedWaiting`; 13 Nov 2026: a change she approved on
  // 2 Nov came back as a card every morning).
  for (const t of tasks.filter((x) => x.status === "awaiting_approval" && !covered.has(x.id) && !x.approval_id && !isRepairTask(x))) {
    const dg = digestOf(data, t);
    // WORK BOSS OS STARTED ITSELF NEVER WAITS FOR HER WORD (owner, 2 Nov and 13 Nov 2026): with no
    // approval of hers behind it there is nothing for her to decide. It is one Done line and a repair
    // (`selfStartedWaiting`). A real decision (money, a send in her name) is an approval, shown above.
    if (!dg && startedBySystem(t.input)) continue;
    if (dg) {
      const items = dg.items ?? [];
      const open = items.filter((i) => !i.instructed_at);
      if (!open.length) continue; // answered: nothing waits for her
      out.push({
        key: `task:${t.id}`,
        title: `${CHANNEL}: ${plural(open.length, "comment needs", "comments need")} your word`,
        body: `${t.employee_name ?? "Monique"} read the channel's new comments. Hiding or answering one speaks for the channel, so it waits for you.`,
        details: [
          ...open.map((i) => `${i.n}. On the video "${i.video_title ?? "a video"}", ${i.author ?? "a viewer"} wrote: "${String(i.text).slice(0, 300)}". Monique suggests: ${COMMENT_CHOICE[i.proposed_action] ?? i.proposed_action}${i.proposed_action === "reply" && i.proposed_reply ? `, with: "${i.proposed_reply}"` : ""}.`),
          "Your choices for each: hide, reply or ignore. Answer by replying to Monique's email about these comments with the number and the word, for example \"1 ignore\".",
        ],
        buttons: [{ label: "See the comments", url: taskUrl(t.id) }], priority: 1,
      });
      continue;
    }
    const duty = dutyChangeCard(t.title, t, t.employee_name ?? null);
    out.push({
      key: `task:${t.id}`, title: duty?.title ?? `${t.employee_name ?? "Your team"} is waiting for your word: ${toYou(t.title)}`,
      body: duty?.body ?? "Nothing happens on it until you answer.",
      buttons: [{ label: "Open it", url: taskUrl(t.id) }], priority: 1,
    });
  }
  return out;
}

/**
 * HELD WITH NOTHING OF HERS TO ANSWER: never a Decide card. A job Boss OS started itself that sits
 * "awaiting approval" with no approval of hers behind it and no comments to answer (the Worker no
 * longer parks these; this catches one parked before), and any job whose approval she has already
 * answered and which still has not moved. `read`-shaped data in, the tasks out. Pure.
 */
export function selfStartedWaiting(data) {
  const approvalIds = new Set((data.approvals ?? []).map((a) => a.id));
  const covered = new Set((data.approvals ?? []).map(approvalTaskId).filter(Boolean));
  const guessed = new Set((data.approvals ?? []).filter((a) => intakeHeldDutyRun(a, (data.tasks ?? []).find((t) => t.id === approvalTaskId(a)))).map(approvalTaskId));
  return (data.tasks ?? []).filter((t) => t.status === "awaiting_approval" && !isRepairTask(t) && !digestOf(data, t)
    && (guessed.has(t.id) || (!covered.has(t.id) && !approvalIds.has(t.approval_id) && (Boolean(t.approval_id) || startedBySystem(t.input)))))
    .map((t) => (guessed.has(t.id) ? { ...t, intake_held: true } : t));
}

/** What Monique did with the comments that did not need her (owner, 24 Oct 2026: fix it, then tell me). */
function commentDoneLines(data, now) {
  const out = [];
  for (const d of data.commentWatch ?? []) {
    if (d.task_id || !(d.items ?? []).length || now - Number(d.created_at) > DAY_MS) continue;
    const faults = d.items.filter((i) => i.product_note);
    out.push({
      text: `What happened: ${plural(d.items.length, "new comment")} on ${CHANNEL}${faults.length ? `, ${faults.length} pointing at a fault in a video (${faults.map((i) => i.product_note).join("; ")})` : ""}. What we did: Monique left ${d.items.length === 1 ? "it" : "them"} alone, as none needed an answer${faults.length ? ", and Danielle has the fault to fix for future videos" : ""}. Status: done.`,
    });
  }
  return out;
}

/**
 * ─── SEQUOIA'S COPY OF VALERIE'S LIST, CALM (owner, 25 Oct 2026; make-it-calm) ───
 *
 * Only Simone's copy changes; the site's feed and Valerie's own 7 am email are untouched. Read-only,
 * short, ONE line per customer: the booking and the money for the same customer merge, feed codes
 * ("① All of it · now $180") are dropped or said in words, the money keeps the wording every P&P
 * screen uses ("$180 due ($130 + $50 refundable deposit)"), and a hold says what happens next —
 * never a time already passed as if it were current. Pure.
 */
const FEED_CODE = /[①②③④⑤⑥⑦⑧⑨⑩]\s*([^·]*?)\s*·\s*now\s*(\$[\d,.]+)/;
function holdWords(text, now) {
  return String(text).replace(/\b(?:games\s+)?reserved until (today|tomorrow)\s+(\d{1,2}):(\d{2})\s*([AP]M)\b/gi, (_m, when, h, mi, ap) => {
    const clock = `${Number(h)}:${mi} ${ap.toUpperCase()}`;
    if (when.toLowerCase() === "tomorrow") return `hold ends ${clock} tomorrow`;
    const p = parts(now);
    const hour24 = (Number(h) % 12) + (ap.toUpperCase() === "PM" ? 12 : 0);
    const passed = p.hour > hour24 || (p.hour === hour24 && p.minute >= Number(mi));
    return passed ? `hold ended ${clock}: still no deposit` : `hold ends ${clock} today`;
  });
}
const lower = (t) => (t ? t[0].toLowerCase() + t.slice(1) : t);
export function valerieItems(feed, now = Date.now()) {
  if (!feed) return null;
  const order = [];
  const byCustomer = new Map();
  const loose = [];
  for (const i of feed.items ?? []) {
    const bits = String(i.title ?? "").split(/\s+·\s+/).map((x) => x.trim()).filter(Boolean);
    if (/^Your week\b/.test(bits[0] ?? "")) continue;
    if (i.kind === "renewal" || i.kind === "id_delete") {
      loose.push(`${i.kind === "renewal" ? "Marketplace" : "ID photo"}: ${holdWords([bits.join(" · "), i.detail].filter(Boolean).join(" · "), now)}`);
      continue;
    }
    // "9:00 AM · Riley M. · Party setup": a time first, then the customer.
    const timed = /^\d{1,2}:\d{2}\s*[AP]M$/i.test(bits[0] ?? "");
    const who = (timed ? bits[1] : bits[0]) ?? "A customer";
    if (!byCustomer.has(who)) { byCustomer.set(who, { booking: [], money: [] }); order.push(who); }
    const c = byCustomer.get(who);
    const detail = String(i.detail ?? "").trim();
    if (i.kind === "money") {
      const amount = lower(bits.slice(1).join(" · "));
      const code = FEED_CODE.exec(detail);
      const rest = detail.replace(FEED_CODE, "").split(/\s*·\s*/).map((x) => x.trim()).filter(Boolean);
      const words = amount || (code ? `owes ${lower(code[1])}: ${code[2]}` : "");
      c.money.push([words, ...rest.map(lower)].filter(Boolean).join(", "));
    } else {
      if (timed) { c.booking.push([`${bits[0]} ${lower(bits.slice(2).join(" · "))}`.trim(), lower(holdWords(detail, now))].filter(Boolean).join(" · ")); continue; }
      // "Rentals · asked for Fri 30 Oct" → "Fri 30 Oct rental"; "Party & decor · Thu 10 Dec" → "Thu 10 Dec party & decor".
      const kind = bits[1] ? lower(bits[1].replace(/^Rentals$/i, "rental")) : "";
      const date = (bits[2] ?? "").replace(/^asked for\s+/i, "");
      c.booking.push([[date, kind].filter(Boolean).join(" "), lower(holdWords(detail, now))].filter(Boolean).join(" · "));
    }
  }
  const lines = order.map((who) => {
    const c = byCustomer.get(who);
    return [who, ...c.booking, ...c.money].filter(Boolean).join(" · ");
  });
  // The feed's own page has a "They paid" button; this email does not, so it never tells her to tap one.
  return [...lines, ...loose].map((l) => l.replace(/\s*tap ['‘’"“”]they paid['‘’"“”][^.]*\.?/i, "").trim());
}

/** How many headlines of Camille's briefing the email carries; the rest is one link away. */
export const MAX_BRIEFING_LINES = 3;

/** The one-minute summary's first lines, as Camille wrote them. `null` when today's report is not in. */
/**
 * THE BRIEFING TELLS BOSS OS WHEN A COMPANY GOES PUBLIC (owner, 18 Nov 2026). Every sentence of
 * Camille's briefing is read for an IPO priced, a first trade or a direct listing
 * (`publicFromHeadline`); each company found and not yet on the list is returned with the sentence as
 * its evidence. The run adds them (POST /capital/public) before it builds the email, so the same
 * morning carries no match or deal on them. Pure.
 */
export function publicFromBriefing(briefing, list = []) {
  const texts = [];
  const walk = (v) => { if (typeof v === "string") texts.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
  walk(briefing?.sections ?? briefing ?? []);
  const out = [];
  for (const s of texts.flatMap((t) => t.split(/\n+|(?<=[.!?])\s+/)).map((x) => x.replace(/^[-*•\d.)\s]+/, "").trim()).filter((x) => x.length >= 12)) {
    const company = publicFromHeadline(s);
    if (company && !isPublicCompany(company, [...list, ...out]) && !out.some((o) => o.company === company)) out.push({ company, evidence: s.slice(0, 220) });
  }
  return out;
}

function briefingRaw(briefing, today) {
  if (!briefingReady(briefing, today)) return null;
  const sec = (briefing.sections ?? []).find((s) => s?.key === "one_minute_summary" || /one[- ]minute/i.test(String(s?.heading ?? s?.title ?? "")));
  const raw = [];
  if (sec) {
    if (Array.isArray(sec.bullets)) raw.push(...sec.bullets.map((b) => (typeof b === "string" ? b : b?.text ?? "")));
    if (Array.isArray(sec.items)) raw.push(...sec.items.map((b) => (typeof b === "string" ? b : b?.text ?? b?.title ?? "")));
    if (!raw.length && typeof sec.body === "string") raw.push(...sec.body.split(/\n+|(?<=[.!?])\s+/));
    if (!raw.length && typeof sec.so_what === "string") raw.push(sec.so_what);
  }
  if (!raw.length && typeof briefing.summary === "string") raw.push(...briefing.summary.split(/(?<=[.!?])\s+/));
  if (!raw.length && briefing.headline) raw.push(String(briefing.headline));
  return raw.map((l) => String(l).replace(/^[-*•]\s+/, "").trim()).filter(Boolean).slice(0, MAX_BRIEFING_LINES);
}

/**
 * A HEADLINE IS ONE LINE (owner, 13 Nov 2026): a summary line as Camille wrote it when it is short;
 * a long one stops at its last whole sentence inside HEADLINE_CHARS (its citation kept), or, with no
 * sentence end there, at a word with "…". Never cut mid-word. Pure.
 */
export const HEADLINE_CHARS = 140;
export function headline(line) {
  const t = String(line ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= HEADLINE_CHARS) return t;
  let end = -1;
  for (const m of t.matchAll(/[.!?](?:\s*\[\d+\])*(?=\s+["“*A-Z])/g)) {
    const at = m.index + m[0].length;
    if (at >= 40 && at <= HEADLINE_CHARS) end = at;
  }
  return end > 0 ? t.slice(0, end) : `${t.slice(0, HEADLINE_CHARS).replace(/\s+\S*$/, "")}…`;
}

/**
 * CAMILLE'S BRIEFING IN THREE ONE-LINE HEADLINES, from the report's One-Minute Executive Summary section
 * (key `one_minute_summary`, or its heading on older reports); the report's `summary` sentences when
 * the section is absent. `null` when today's report has not landed. Plain words, no markdown.
 */
export function briefingLines(briefing, today) {
  const raw = briefingRaw(briefing, today);
  return raw ? raw.map((l) => proseText(proseRuns(headline(l))).replace(/⁣/g, "").replace(/[.!?]?\s*$/, ".")) : null;
}

const BRIEFING_AI_UNAVAILABLE_RE = /\b(FREE_SEARCH_CAP|AI_USAGE_EXHAUSTED|[A-Z]+_LIMIT|QUOTA|usage limit|weekly limit|rate limit|allowance.*(?:used|exhausted|out)|out of (?:credit|usage)|quota.*(?:exhausted|exceeded|limit|refus)|ai.*(?:paused|unavailable))\b/i;
const BRIEFING_PAUSED_RE = /\b(suspended|paused|operations are paused)\b/i;

/**
 * Returns "paused" | "quota" | null when the Executive Intelligence Report is intentionally
 * skipped/unavailable (duty suspended, operations/AI paused, or AI quota exhausted) rather than
 * genuinely broken (14 Dec 2026: stop false-alarm failure lines). Pure.
 */
export function briefingUnavailableReason(briefing) {
  if (!briefing || typeof briefing !== "object") return null;
  if (briefing.paused || briefing.suspended || briefing.ai_paused) return "paused";
  if (briefing.quota_exhausted || briefing.ai_available === false) return "quota";
  const text = [briefing.recovery_why, briefing.staleness, briefing.summary, briefing.error].filter(Boolean).join(" ");
  if (BRIEFING_PAUSED_RE.test(text)) return "paused";
  if (BRIEFING_AI_UNAVAILABLE_RE.test(text)) return "quota";
  return null;
}

/**
 * THE BRIEFING IS LATE: ONE LINE THAT SAYS WHEN (owner, 13 Nov 2026). The email went without its
 * briefing section on 3, 9 and 13 Nov. Today's block carries `arriving_by` when a run is on its way
 * (routes/today.ts `briefingArrivingBy`); with none on its way the line says so, never a made-up time.
 * Returns null when the briefing is intentionally paused or gated on AI quota exhaustion (14 Dec 2026).
 */
export function briefingLateLine(briefing, now, tz = null) {
  if (briefingUnavailableReason(briefing)) return null;
  const by = Number(briefing?.arriving_by);
  if (Number.isFinite(by) && by > now) return `Briefing late, arriving by ${timeOf(by, tz)}. It will be on your Today page.`;
  if (briefing?.recovery_why) return `Briefing late. ${briefing.recovery_why}`;
  return "Briefing late: no run is on its way right now, so it may not arrive today. The team is fixing it.";
}

/**
 * A BRIEFING BELOW THE STANDARD SAYS SO (owner, 13 Nov 2026): when no route reached the floor, the
 * best attempt is delivered and this line leads it, in the report's own words (deliverReport.ts).
 */
export function briefingBelowLine(briefing) {
  const first = String((briefing?.shortfalls ?? [])[0] ?? "");
  if (briefing?.status !== "partial" || !first.startsWith("Below the standard today")) return null;
  return `Best attempt today, below the usual standard: ${first.replace(/^Below the standard today:\s*/, "").replace(/\.$/, "")}.`;
}

/**
 * THE TIMING RULE (coordinator finding, 23 Oct 2026: the report lands about 07:10, the email went at
 * 06:40 and could never carry it). From 06:40 the run waits for today's report and sends the moment
 * it lands; at 07:45 Central it sends without it, says "Briefing late" in one line, and opens a fix
 * job. When AI quota is exhausted or the duty/AI is paused, returns "send_skipped" so the morning
 * email goes out without waiting or filing a false-alarm repair (14 Dec 2026).
 * `"send" | "wait" | "send_late" | "send_skipped"`. Pure.
 */
export function briefingDecision(briefing, now, { inProgress = true } = {}) {
  const today = dayOf(now);
  if (briefingReady(briefing, today)) return "send";
  if (briefingUnavailableReason(briefing)) return "send_skipped";
  // Nobody is writing it (13 Nov 2026: the report's job had stopped at 06:10, out of usage, and the
  // email waited an hour for a briefing that could not land): send now, as at the cap.
  if (!(briefing?.recovery_pending ?? inProgress)) return "send_late";
  return morningMinute(now) >= BRIEFING_CAP_MINUTE ? "send_late" : "wait";
}

/**
 * IS TODAY'S BRIEFING STILL BEING WRITTEN? Read from the task list: the newest briefing job made today
 * (Central) and whether it is running. None today, or one that failed, was cancelled or went back to
 * the queue to wait for usage, means there is nothing to wait for. Pure.
 */
export function briefingInProgress(tasks, now) {
  const today = dayOf(now);
  const mine = (tasks ?? []).filter((t) => { const i = inputOf(t); return (i?.spec_module === "executive_briefing" || i?.delivers === "executive_reports") && dayOf(Number(t.created_at)) === today; })
    .sort((a, b) => Number(b.created_at) - Number(a.created_at))[0];
  return Boolean(mine) && mine.status === "running";
}

/**
 * STOPPED TEAM JOBS, NAMED (owner, 18 Nov 2026: "'5 team jobs stopped' is not done-for-you: name the
 * jobs + whether money/outreach is affected"). Each by its plain name; whether any touches money or
 * outreach is said either way. Null when none stopped. Pure.
 */
export const MONEY_OR_OUTREACH = /\b(?:outreach|send|sends|sender|follow-?ups?|invoice|payment|stripe|gumroad|kdp|publish|price|checkout|nudge|campaign|drip)\b/i;
export function teamStopsLine(tasks) {
  const list = (tasks ?? []).filter(Boolean);
  if (!list.length) return null;
  // "Paid AI calls on OpenRouter — switch them back to free": the job is what comes before the dash.
  const nameOf = (t) => { const n = jobName(t).name.split(/\s+—\s+/)[0].replace(/[.:]/g, ","); return n.length > 52 ? n.slice(0, 52).replace(/[\s,(]+\S*$/, "") : n; };
  const names = [...new Set(list.map(nameOf))];
  const shown = names.slice(0, 4).join("; ");
  /*
   * The job that opened the fix says whether it touches money or outreach (input.touches, from
   * fixJob); the title words are read only for a task that did not say (23 Nov 2026 live read: "Paid
   * AI calls on OpenRouter" went to her as "none of them touches money or outreach").
   */
  const declared = (t) => { try { return (typeof t.input === "string" ? JSON.parse(t.input) : t.input)?.touches ?? null; } catch { return null; } };
  const kindOf = (t) => declared(t) ? (["money", "outreach"].includes(declared(t)) ? declared(t) : null) : MONEY_OR_OUTREACH.test(`${t.title ?? ""} ${jobName(t).name}`) ? "outreach or money" : null;
  const hit = list.map((t) => ({ name: nameOf(t), kind: kindOf(t) })).filter((x) => x.kind);
  const kinds = [...new Set(hit.map((x) => x.kind))];
  const what = kinds.length === 1 ? kinds[0] : "outreach or money";
  const who = [...new Set(hit.map((x) => x.name))];
  // "Touches nothing" is said only when every job said so: a title word can warn, never clear.
  const effect = who.length
    ? `${who.slice(0, 2).join(" and ")} ${who.length === 1 ? "touches" : "touch"} ${what}${what === "money" ? "" : `, so nothing goes out from ${who.length === 1 ? "it" : "them"} until it is fixed`}`
    : !list.every(declared) ? null
    : names.length === 1 ? "it does not touch money or outreach" : "none of them touches money or outreach";
  // One sentence: Done for you keeps the first sentence of a line.
  return `Stopped, and Danielle is fixing ${names.length === 1 ? "it" : "them"}: ${shown}${names.length > 4 ? ` and ${names.length - 4} more` : ""}${effect ? ` (${effect})` : ""}.`;
}

/** The exit code that tells duty-run.sh "not yet, ask me again on the next tick": named, never recorded as a run. */
export const NOT_YET = 75;

/** The one "done" line for the bounce agent (rule 4), from GET /outreach/bounce-fixes. */
export function bounceLine(b) {
  if (!b || !(b.replaced || b.dropped || b.restarted?.length)) return null;
  const bits = [];
  if (b.replaced) bits.push(`Replaced ${plural(b.replaced, "outreach address", "outreach addresses")} that bounced with working ones from each company's own site`);
  if (b.dropped) bits.push(`${b.replaced ? "removed" : "Removed"} ${plural(b.dropped, "bounced address", "bounced addresses")} for good (no working address was published)`);
  // Why it stopped and how many went out since (owner, 18 Nov 2026: "say why it stopped and how many went out").
  const restarts = Array.isArray(b.restarts) && b.restarts.length ? b.restarts : null;
  if (restarts) for (const r of restarts) bits.push(`${bits.length ? "" : ""}${r.business} outreach restarted: it was paused because ${r.why}; that is back under 3%, and ${plural(Number(r.sent_since) || 0, "email")} went out since`);
  else if (b.restarted?.length) bits.push(`${bits.length ? "outreach restarted" : "Outreach restarted"} (${b.restarted.join(", ")})`);
  return `${bits.join("; ")}.`;
}


const nameOf = (r) => r.name || r.email || "someone";
const whoLine = (r) => `${nameOf(r)}${[r.firm, r.email].filter(Boolean).length ? ` (${[r.firm, r.email].filter(Boolean).join(", ")})` : ""}`;
export const PROSPECTS_URL = `${ORIGIN}/?tab=capital&view=prospects`;

/**
 * "PROSPECT EMAILS": REPLIES ONLY (owner, 13 Nov 2026). Who answered since the last morning and what
 * they said, and who asked not to be written to again. What was sent, what is due, the totals and
 * the emails' words are on the Prospects screen; a morning with no reply has no section at all.
 *
 * ONE LINE MORE, ONLY FOR A REAL STOP: follow-ups that are due and held by something that is wrong
 * (a spam complaint's pause, the kill switch, her lists unreadable), with since when. The clock is
 * never that: before 9 am, after 5 and at weekends they simply go at the next window, so nothing is
 * said (her 6:45 email read "not going out. Why: outside the sending window" every day). No approved
 * email at all is already a Decide card (`prospectDecisions`).
 * From GET /lp/prospects/activity. Pure. `null` when there is nothing to say or it did not load.
 */
const shortDate = (ms) => new Date(Number(ms)).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: TZ });
const KIND_WORDS = {
  family_office: "family office", sovereign_wealth: "sovereign wealth fund", fund_of_funds: "fund of funds",
  pension_endowment_foundation: "pension, endowment or foundation", secondary_fund: "secondaries fund",
  crossover_growth: "crossover or growth fund", spv_manager: "SPV manager", inbox_buyer: "buyer from your inbox", other: "investor",
};
const OOO = /\b(?:out of (?:the )?office|automatic reply|auto-?reply|on (?:annual )?leave|away from (?:my|the) (?:desk|office)|limited access to email|thank you for contacting)\b/i;
const NO_THANKS = /\b(?:not interested|no thanks|no thank you|not a fit|pass\b|please remove|unsubscribe|not at this time|not right now)\b/i;
const linkedInSearch = (name, firm) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent([name, firm].filter(Boolean).join(" "))}`;

/**
 * PROSPECT EMAILS: YESTERDAY IN ONE LINE, THEN EACH REAL REPLY (owner, 18 Nov 2026; every prospect is
 * a brokerage prospect). "Yesterday: 18 sent · 1 reply · 2 bounces · 0 opt-outs", then per reply:
 * the firm and its type (and AUM when recorded), two or three people there from her own list with a
 * LinkedIn search for each, what they said in one line, and what happens next (the ready reply in
 * Decide; "closed" for a no). An out-of-office is never a reply. `people` are the prospect rows. Pure.
 */
export function prospectSection(a, now = Date.now(), people = []) {
  if (!a) return null;
  const items = [];
  const replies = (a.replies ?? []).filter((r) => !(r.status === "replied" && OOO.test(String(r.reply_note ?? ""))));
  const n = (s) => replies.filter((r) => r.status === s).length;
  const answered = replies.filter((r) => !["bounced", "opted_out"].includes(r.status));
  items.push(`Yesterday: ${(a.sent ?? []).filter((r) => !Number(r.sent_at) || Number(r.sent_at) >= now - 36 * 3_600_000).length} sent · ${plural(answered.length, "reply", "replies")} · ${plural(n("bounced"), "bounce")} · ${plural(n("opted_out"), "opt-out")}.`);
  for (const r of replies) {
    if (r.status === "bounced") continue;
    if (r.status === "opted_out") { items.push(`${whoLine(r)} asked not to be written to again (done: they are off every list).`); continue; }
    const rec = (people ?? []).find((p) => String(p.email ?? "").toLowerCase() === String(r.email ?? "").toLowerCase()) ?? r;
    const domain = String(r.email ?? "").split("@")[1] ?? "";
    const there = (people ?? []).filter((p) => domain && String(p.email ?? "").toLowerCase().endsWith(`@${domain.toLowerCase()}`) && p.name).slice(0, 3);
    const peopleRuns = (there.length ? there : [{ name: r.name, firm: r.firm }]).flatMap((p, i) => [{ text: `${i ? ", " : ""}${p.name}` }, { text: " (LinkedIn search)", url: linkedInSearch(p.name, r.firm) }]);
    const kind = KIND_WORDS[rec.kind] ?? "investor";
    const aum = rec.aum ?? rec.aum_usd ?? null;
    const said = r.reply_note ? quotedSentence(theirWords(r.reply_note)) : null;
    const next = NO_THANKS.test(String(r.reply_note ?? "")) ? "Next: closed, nothing more goes to them." : r.has_draft ? "Next: your reply is ready in Decide above." : "Next: Monique is drafting your reply; it will be in Decide.";
    items.push({ runs: [{ text: `${r.name || r.email} at ${r.firm || domain} (${kind}${aum ? `, AUM ${typeof aum === "number" ? `$${Math.round(aum / 1e6)}M` : aum}` : ", AUM not on record"}). ${said ? `They said: ${said}` : "They wrote back; their words are in the thread."} ${next} People there: ` }, ...peopleRuns, { text: "." }], key: `prospect:${r.email}`, text: `${r.name || r.email} at ${r.firm || domain}` });
  }
  const stops = (a.stops ?? []).filter((x) => !/sending window/i.test(String(x)));
  const due = (a.next ?? []).filter((r) => r.next_at && r.next_at <= now);
  if (due.length && stops.length && (a.approved || a.pending)) {
    const oldest = Math.min(...due.map((r) => Number(r.next_at)));
    const late = now - oldest > 36 * 3_600_000 ? ` since ${shortDate(oldest)} (${Math.floor((now - oldest) / DAY_MS)} days)` : "";
    items.push(`${plural(due.length, "follow-up is", "follow-ups are")} due${late} and not going out. Why: ${stops.join(" ")}`);
  }
  // Only when anything went or came back (a quiet day leaves the block out, 13 Nov 2026).
  // No reply, no section (13 Nov 2026): the totals line opens a section that has replies or a stop to tell.
  if (!(a.replies ?? []).length && items.length === 1) return null;
  return { title: "Prospect emails", items, link: { label: "See every prospect", url: PROSPECTS_URL }, empty: null };
}

/**
 * EVERYTHING AWAITING HER ON PROSPECTS IS A DECISION (owner, 24 Oct 2026, Rule 0): the email waiting
 * for her OK, and follow-ups that are due but cannot go because no email is approved — with why and
 * what unblocks them. Pure; `existingKeys` stops a second copy of what a producer already wrote.
 */
export function prospectDecisions(a, existingKeys = new Set(), now = Date.now()) {
  if (!a) return [];
  const out = [];
  if (a.pending && a.pending.tap_token && !existingKeys.has(`prospect-template:${a.pending.id ?? a.pending.hash ?? ""}`)) {
    out.push({ ...templateDecide(a.pending, { forecast: a.forecast ?? null }), priority: 3 });
  }
  const due = (a.next ?? []).filter((r) => r.next_at && r.next_at <= now + 18 * 3_600_000);
  if (due.length && !a.approved && !a.pending) {
    out.push({
      key: "prospects-stuck",
      title: `${plural(due.length, "prospect follow-up is", "prospect follow-ups are")} due and cannot go out`,
      body: "No prospect email is approved, and Monique has fewer than three fresh names on your list to write one, so nothing goes.",
      details: [
        `Waiting: ${due.slice(0, 8).map(whoLine).join("; ")}${due.length > 8 ? `; and ${due.length - 8} more` : ""}.`,
        "To unblock: add at least three company names to feature, on Your team under the lists Monique keeps, or by replying to any Monique email (for example \"add Company A, Company B, Company C\"). Monique then writes the email and puts it here for your Approve.",
      ],
      buttons: [{ label: "Add the names", url: `${ORIGIN}/?tab=team` }, { label: "See who is waiting", url: PROSPECTS_URL }],
      priority: 3,
    });
  }
  return out;
}

// ─── Spirit (owner-approved sample, 24 Oct 2026) ──────────────────────────────

export const SPIRIT_URL = `${ORIGIN}/?tab=spirit`;
export const SPIRIT_LINK_LABEL = "See the full sky, body and practice in Boss OS →";
const BAND_WORDS = { peak_green: "Peak money week", green: "Good money week", yellow: "Steady money week", orange: "Careful money week", red: "Quiet money week" };
const MOON_ICON = { full_moon: "🌕", new_moon: "🌑", first_quarter: "🌓", last_quarter: "🌗" };
const STEP_WORDS = [[/breath/i, "breathe"], [/cent(er|re)|ground/i, "center"], [/gratitude/i, "gratitude"], [/visuali/i, "visualize"], [/affirm/i, "affirm"], [/embod/i, "embody"], [/action|standard/i, "name today's one action"]];
const HARD = new Set(["square", "opposition"]);
const EASY = new Set(["trine", "sextile"]);
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

/** "Sunday night", "this afternoon", in her zone. */
function whenWords(at, now) {
  const p = parts(at);
  const part = p.hour < 12 ? "morning" : p.hour < 17 ? "afternoon" : "night";
  if (p.date === dayOf(now)) return part === "night" ? "tonight" : `this ${part}`;
  return `${p.weekday} ${part}`;
}

/**
 * THE ANCESTRAL HOUR, ABOVE THE FOLD (owner, 31 Oct 2026: "on the last day of the month and 3 days
 * before u should make the ancestral hour urgent and noticeable"). In the window and not yet done, one
 * line right after the greeting with the same countdown as the Today card — the Worker computes it
 * (`ancestral_hour` on /spirit/day, spirit/ancestralHour.ts); this only says it. Done → no line. Pure.
 */
export function ancestralLine(day) {
  const a = day?.ancestral_hour;
  if (!a?.show || a.done || !a.headline) return null;
  return `${a.headline}. When it's finished, tap Done on Today or in the reminder email.`;
}

/**
 * NEVER MISS TWICE (owner, 18 Nov 2026; personal brain, Settled decisions: "harder - i want to be a
 * successful billionaire i need discipline and i cant miss twice … i need high pressure coaching").
 * `missed` is whole days with no gate and no coach talk before today. One missed day: a firm line,
 * first in Spirit. Two or more: a call-out at the TOP of the email, above Decide — the streak said
 * plainly, her goal named, what it is costing in this morning's real numbers, and ONE non-negotiable
 * action with a deadline; firmer from four days. Null on a day she is on track. Pure.
 */
export function neverMissTwice(missed, { waiting = 0, owed = 0, oldestWait = 0, action = null, deadline = "9 am", pressure = "softer" } = {}) {
  const m = Number(missed);
  if (!Number.isInteger(m) || m < 1) return { line: null, banner: null };
  const todo = action ? `${action}` : "close today's morning gate";
  // Her reply "be harder on me" (kept in the personal brain) makes the first missed day the call-out.
  if (m === 1 && pressure !== "harder") return { line: `You missed yesterday's gate. Never miss twice: do the gate below before your feet touch the floor, then ${todo.charAt(0).toLowerCase()}${todo.slice(1)} by ${deadline}.`, banner: null };
  // The same counts the email shows (23 Nov 2026: "5 decisions are waiting" over "Decide (3)" plus two
  // still-yours lines read as two missing decisions).
  const more = owed ? `${waiting ? ", " : ""}${owed} ${owed === 1 ? "reply is" : "replies are"} still yours to send` : "";
  const cost = waiting || owed
    ? `${waiting ? `${waiting} ${waiting === 1 ? "decision is" : "decisions are"} waiting on you this morning` : ""}${more}${oldestWait > 0 ? `, and someone has waited ${oldestWait} day${oldestWait === 1 ? "" : "s"} for your answer` : ""}.`.replace(/^./, (c) => c.toUpperCase())
    : "Every day without a gate is a day the habit you said you are done with gets stronger.";
  const title = m === 1 ? "You missed yesterday's gate. Never miss twice starts this morning." : m >= 4 ? `${m} days without a gate. This is how people stay where they are.` : `${m} days without a gate. You said you never miss twice. You just did.`;
  return {
    line: null,
    banner: {
      tone: "coach",
      title,
      lines: [
        `You told me you are building a billionaire's life. Billionaires are built on the days nobody sees, and you have skipped ${m === 1 ? "one" : `${m} of them in a row`}.`,
        `What it is costing: ${cost}`,
        `Non-negotiable, by ${deadline}: do the three steps under "Before you get up" in bed, reply "gate done", then ${todo.charAt(0).toLowerCase()}${todo.slice(1)}. No negotiating with yourself.`,
      ],
    },
  };
}

/*
 * THE GRATITUDE LINE (owner, 18 Nov 2026, hostile review accepted). Most days a REAL win from the last
 * 48 hours (from the record, never invented); otherwise a line from HER list (she adds by replying
 * "grateful for …", kept in the personal brain); otherwise the Spirit tab's sentence, unless it
 * invents a detail. No theme twice in 7 days, no sentence twice in 60. `history` is
 * [{ day, sentence, theme }]. Returns { sentence, theme } or null. Pure.
 */
export const INVENTED_DETAIL = /\b(?:coffee|kitchen|laugh|song|stranger|picks up when I call)\b/i;
export function gratitudeLine({ wins = [], herList = [], fallback = null, history = [], today }) {
  const back = (n) => addDays(today, -n);
  const usedSentence = new Set(history.filter((h) => h.day >= back(60)).map((h) => String(h.sentence).toLowerCase()));
  const usedTheme = new Set(history.filter((h) => h.day >= back(6)).map((h) => h.theme));
  const ok = (c) => c?.sentence && !usedSentence.has(c.sentence.toLowerCase()) && !usedTheme.has(c.theme) && !INVENTED_DETAIL.test(c.sentence);
  const mine = (herList ?? []).map((t) => String(t).trim().replace(/[.!]+$/, "")).filter(Boolean)
    .map((t) => ({ sentence: `Grateful for ${t.replace(/^(?:grateful for\s+)/i, "")}.`, theme: `mine:${t.toLowerCase().slice(0, 40)}` }));
  // A real win most days; her own list on the day after a win, so the line is not always business.
  const lastWasWin = history.some((h) => h.day === back(1) && String(h.theme).startsWith("win:"));
  const order = lastWasWin && mine.length ? [...mine, ...wins] : [...wins, ...mine];
  return order.find(ok) ?? (fallback && ok({ sentence: fallback, theme: "spirit" }) ? { sentence: fallback, theme: "spirit" } : null);
}

/** Real wins in the last 48 hours, from the record: a call held or booked, a real reply, new deals. Pure. */
export function winsFrom({ lpRows = [], prospects = null, deals = 0, now = Date.now() }) {
  const out = [];
  const since = now - 48 * 3_600_000;
  for (const r of lpRows ?? []) {
    const at = Number(r.picked_start ?? 0) || Number(r.invite_sent_at ?? 0);
    if (r.status === "scheduled" && at >= since && at <= now + 14 * DAY_MS && r.name) out.push({ sentence: `Grateful ${r.name}${r.firm ? ` at ${r.firm}` : ""} made time to talk with me.`, theme: "win:call" });
  }
  for (const r of prospects?.replies ?? []) {
    if (r.status === "replied" && r.name && !/\b(?:out of (?:the )?office|automatic reply|not interested|no thanks)\b/i.test(String(r.reply_note ?? ""))) out.push({ sentence: `Grateful ${r.name}${r.firm ? ` at ${r.firm}` : ""} wrote back to me.`, theme: "win:reply" });
  }
  if (deals > 0) out.push({ sentence: `Grateful for ${deals === 1 ? "the new deal that" : `the ${deals} new deals that`} came in since yesterday.`, theme: "win:deals" });
  return out;
}

/**
 * THE MORNING GATE, IN BED (owner, 18 Nov 2026): one to three things to do right now, before getting
 * up, no questions asked, then reply "gate done" and Boss OS ticks the gate. Her gate order (personal
 * brain): gratitude aloud, then breath; today's one action named last. Null once the gate is done. Pure.
 */
export function gateLine({ gratitude = null, action = null, done = false }) {
  if (done) return null;
  const steps = [gratitude ? `say aloud: “${gratitude.replace(/^“|”$/g, "")}”` : "say one thing you are grateful for, aloud", "three slow breaths", `name today's one action: ${action ?? "the one thing that matters most today"}`];
  return `Before you get up: ${steps.map((s, i) => `${i + 1}. ${s}`).join(" ")}. Then reply "gate done" and your morning gate is ticked.`;
}

/**
 * THE SPIRIT SECTION, AT MOST FIVE LINES, COACHING FIRST (owner, 18 Nov 2026, hostile review
 * accepted): the coaching line on a missed day; the sky only when it points at a real decision; the
 * if-then plan filled in with today's one action, never a template; giving as a plain count; the
 * Ancestors hour only in the month's last two weeks, with no target fraction. The money-map week and
 * the moon are on the Spirit tab, one link away. The gratitude line is in the gate, above. Pure.
 */
export function spiritSection(day, week, now = Date.now(), lapseLine = null, { coach = null, action = null } = {}) {
  if (!day) return null;
  const items = [];
  if (coach) items.push(String(coach));
  else if (lapseLine) items.push(String(lapseLine));
  const active = day.sky?.active ?? [];
  if (active.length && action) {
    const hard = active.filter((a) => HARD.has(a.aspect)).length;
    const easy = active.filter((a) => EASY.has(a.aspect)).length;
    items.push(hard >= easy ? `⚡ The sky favours deciding over waiting today: start with ${action}.` : `⚡ An easy sky today: reach for ${action} first.`);
  }
  const how = String(week?.practice?.how_to_try_it ?? week?.practice?.claim ?? "").replace(/\s+/g, " ").trim();
  const plan = /['"‘“](If [^'"’”]{8,160}?)['"’”]/i.exec(how)?.[1]?.trim();
  const cue = plan && !/\[[^\]]+\]/.test(plan) ? /^If ([^,]+?),?\s+then\b/i.exec(plan)?.[1] : null;
  if (action) items.push(`Your if-then for today: if ${cue ? cue.replace(/^I\s/, "I ") : "it is 9 am"}, then I ${action.charAt(0).toLowerCase()}${action.slice(1)}.`);
  const anc = day.ancestors;
  const con = day.contribution;
  const [y, mo] = dayOf(now).split("-").map(Number);
  const left = Number.isInteger(day.ancestral_hour?.days_left) ? day.ancestral_hour.days_left : new Date(Date.UTC(y, mo, 0)).getUTCDate() - Number(dayOf(now).slice(8, 10));
  const month = [];
  if (con) month.push(Number(con.count) > 0 ? `🤝 Giving: ${con.count} this month ✓` : "🤝 Giving: none yet this month");
  if (anc && left <= 14) month.push(`🕯 Ancestors hour: ${Number(anc.minutes ?? 0) > 0 ? `${anc.minutes} min so far` : "not yet"}, ${plural(left, "day")} left this month`);
  if (month.length) items.push(`${month.join(" · ")}.`);
  if (!items.length) return null;
  return { title: "✨ Spirit", items: items.slice(0, 5).map((i) => ({ runs: [{ text: i }], key: `spirit:${i.slice(0, 12)}` })), link: { label: SPIRIT_LINK_LABEL, url: SPIRIT_URL }, empty: null };
}

/**
 * A TASK THAT FAILED IS THE TEAM'S TO FIX, AND SHE IS TOLD AS DONE (owner, 24 Oct 2026). Each one
 * that failed since yesterday is a done line — What happened / What we did / Status — and the run
 * opens a fix job for it (main). Pure.
 */
export function failedTaskLines(tasks, now = Date.now()) {
  return (tasks ?? []).filter((t) => t.status === "failed" && Number(t.finished_at ?? t.created_at) >= now - 26 * 3_600_000)
    .map((t) => ({ id: t.id, text: `What happened: ${t.employee_name ?? "A teammate"}'s ${((j) => (j.quoted ? `"${j.name.slice(0, 80)}"` : j.name))(jobName(t))} stopped (${String(t.error ?? "no reason given").split("\n")[0].slice(0, 120)}). What we did: Danielle has a job to find the cause and fix it at source. Status: being fixed.` }));
}

const DONE_SOURCES = ["pnp_outreach", "bounces", "lp", "prospects", "tail", "notices", "risk", "archive", "businesses"];
const MAX_DONE = 3;
/** Decide cards the email shows (panel 21 Dec 2026): the rest is "And N more", linked; every card stays in the digest and answerable by number. */
export const MORNING_MAX_DECIDE = 3;
/**
 * Live outcome verdicts lead Done for you (her order 24 Nov 2026, "u said nothing yesterday"): seq-bin's
 * post-land-check writes them to "notices" keyed `outcome:<repo>#<pr>:<verdict>` (scripts/ops/outcome-notice.mjs).
 * NOT CHECKED first, so three lines never hide one; a pass writes no line since 31 Dec 2026 (NOT WORKING is a red banner instead:
 * outcomeBanners). Pure.
 */
export function outcomeRank(line) {
  const k = String(line?.key ?? "");
  if (!k.startsWith("outcome:")) return 3;
  return k.endsWith(":not-working") ? 0 : k.includes(":not-checked:") ? 1 : 2;
}

/**
 * A live outcome that is NOT WORKING is never a "Done for you" line (review of #567, 24 Nov 2026: it sat first in
 * the green box, lower-cased). It is a red banner at the top, beside stopped jobs, saying NOT WORKING in her words
 * ("the next-day live check posts its verdict … 'NOT WORKING' when it fails"). Pure.
 */
export const isNotWorking = (l) => typeof l === "object" && String(l?.key ?? "").startsWith("outcome:") && String(l.key).endsWith(":not-working");

function latestOutcomeLines(lines) {
  const seen = new Set();
  // Morning sections append notices in arrival order. Only the latest verdict for a PR is current.
  return [...lines].reverse().filter((line) => {
    const pr = /^outcome:([\w.-]+\/[\w.-]+#\d+):(?:working|not-working|not-checked:\d{4}-\d{2}-\d{2})$/.exec(String(line?.key ?? ""))?.[1];
    if (!pr) return true;
    if (seen.has(pr)) return false;
    seen.add(pr);
    return true;
  }).reverse();
}

export function outcomeBanners(lines) {
  const bad = latestOutcomeLines(lines ?? []).filter(isNotWorking).map((l) => String(l.text ?? "").trim()).filter(Boolean);
  return bad.length ? [{ tone: "red", title: bad.length === 1 ? "NOT WORKING: one thing checked live last night" : `NOT WORKING: ${bad.length} things checked live last night`, lines: bad }] : [];
}

/** 8Raise is said only when something is wrong (owner, 24 Oct 2026: "drop the footer unless"). */
export function eightRaiseLine(credits) {
  if (!credits) return null;
  const budget = Number(credits.budget ?? 75);
  const kept = Number(credits.kept ?? 30);
  const used = Number(credits.used ?? 0);
  if (credits.error) return `8Raise: Monique could not check her credits this month (${credits.error}); the team is on it.`;
  if (used >= budget - kept) return `8Raise: Monique has used ${used} of her ${budget} credits this month, so she has stopped searching; the last ${kept} stay kept for you.`;
  return null;
}

/**
 * The one morning email, and THE MORNING it describes. `data` is everything read; `data.morning` the
 * section files by name. Returns the laid-out email plus `digest`: every item the email shows, each
 * with its full context and an id, which the run posts to Boss OS before it sends — so every link in
 * the email opens that item's own screen, and Today lists exactly the email's decisions.
 */
export const BRAINS_URL = `${ORIGIN}/?tab=brains`;
export const SCOREBOARD_URL = `${ORIGIN}/?tab=brains&view=scoreboard`;
/** Key numbers per business in the monthly grid: the first few rows of its Numbers table. */
export const SCOREBOARD_KEY_METRICS = 3;

/**
 * MONDAYS: ONE PLAIN LINE ABOUT THE WHOLE SETUP (owner, 31 Oct 2026; Company Brains plan step 10).
 * "Cohesion: all clear", or what the check fixed and what it could not: stale brains, memory strays,
 * repos missing their brain pointer, skills that contradict the house rules, a stale local copy
 * (`cohesionCheckLine`). Never red. A check that did not load, or a Mac check that did not run this
 * week, says so plainly rather than leaving the line out (Rule 0).
 */
export function brainsSectionFor(data, now = Date.now()) {
  if (parts(now).weekday !== "Monday") return null;
  // The email's short line (cohesionEmailLine); the full detail stays on the Brains page.
  const line = data.brainsCheck?.email_line ?? data.brainsCheck?.line ?? "Weekly check of the setup: it did not load this morning; the team is looking.";
  return { title: "Weekly check", tone: "done", items: [{ text: line, links: [{ label: "The Brains page ›", url: BRAINS_URL }] }], empty: null };
}

/**
 * FULL AGENTS STILL MISSING SOMETHING (owner, 5 Dec 2026: "how do i sotp this fucking stupidity form happening").
 * One line per capability a full agent still lacks, with its due day, from `src/shared/boss/full-agents.json`
 * (the list CI holds: scripts/validate/every-full-agent-has-every-capability.mjs), put on the data by `read`.
 * Nothing when every one is had.
 */
export function fullAgentsSectionFor(data = {}) {
  const rows = data.fullAgentsMissing ?? [];
  if (!rows.length) return null;
  const items = rows.map((r) => ({ text: `${r.agent}: ${r.what}. Due ${dayWords(r.due)}.`, links: [] }));
  return { title: "Full agents: still missing", items, link: { label: "Open Loops ›", url: `${ORIGIN}/?tab=loops` }, empty: null };
}

/** The same list as one Systems line: how many, and the first due day. The full list is on Open Loops. */
export function fullAgentsLine(rows) {
  const first = [...rows].map((r) => String(r.due)).sort()[0];
  const who = [...new Set(rows.map((r) => String(r.agent)))].join(" and ");
  return `${plural(rows.length, "thing")} ${who} still cannot do, the first due ${dayWords(first)}.`;
}

/**
 * MONDAYS: ONE PLAIN LINE ABOUT TIME-2-READ GROUPS (owner, 31 Oct 2026): "Time-2-Read groups: N
 * emailed, N replied, N codes in use", from Monique's groups duty (the Worker's own counts). A count
 * that did not load says so, rather than leaving the line out (Rule 0).
 */
export function t2rGroupsSectionFor(data, now = Date.now()) {
  if (parts(now).weekday !== "Monday") return null;
  const line = data.t2rGroups?.line ?? "Time-2-Read groups: the counts did not load this morning; the team is looking.";
  return { title: "Time-2-Read groups", tone: "done", items: [{ text: line, links: [] }], empty: null };
}

/**
 * MONDAYS: THE QUALITY CHECK (owner, 13 Nov 2026, drift prevention). One line per deliverable: what
 * it measured this week beside its best run and the last four weeks; the lines that slipped or missed
 * their standard come first. The monthly read (her Claude seat, on substance) follows for the week
 * after it lands. Built by the Worker (duties/drift.ts); a check that did not load says so (Rule 0),
 * and a week with nothing measured reads "not measured", never as fine.
 */
export const QUALITY_URL = "https://boss.sequoiataylor.com/?tab=today";
export function qualitySectionFor(data, now = Date.now()) {
  if (parts(now).weekday !== "Monday") return null;
  const q = data.quality;
  if (!q || !Array.isArray(q.lines) || q.lines.length === 0) {
    return { title: "Quality check", tone: "done", items: [{ text: "The weekly quality check did not load this morning; the team is looking.", links: [] }], empty: null };
  }
  // Deliverables with no checked run this week share one line, each still named: never left out, never "fine".
  const measured = q.lines.filter((l) => l.runs_this_week !== 0);
  const blank = q.lines.filter((l) => l.runs_this_week === 0);
  const lines = [...measured.filter((l) => l.flagged), ...measured.filter((l) => !l.flagged)].map((l) => ({ text: String(l.text), links: [] }));
  if (blank.length === 1) lines.push({ text: String(blank[0].text), links: [] });
  if (blank.length > 1) lines.push({ text: `No run was checked this week, so there is no number for: ${blank.map((l) => l.label).join(", ")}.`, links: [] });
  const reads = (Array.isArray(q.reads) ? q.reads : []).map((r) => ({ text: `This month's read of ${r.label}: ${r.verdict === "slipped" ? "it has slipped" : "it holds up"}. ${String(r.why)}`, links: [] }));
  const flagged = q.lines.filter((l) => l.flagged).length;
  return { title: flagged ? `Quality check: ${flagged} to look at` : "Quality check: all keeping their standard", tone: "done", items: [...lines, ...reads], empty: null };
}

/**
 * THE 1ST OF THE MONTH: ONE CALM GRID, business × key numbers, from each brain's Numbers table.
 * "not tracked yet" where a value is missing; never an invented number.
 */
export function scoreboardSectionFor(data, now = Date.now()) {
  if (!/-01$/.test(parts(now).date)) return null;
  const rows = data.scoreboard;
  if (!Array.isArray(rows)) {
    return { title: "Scoreboard", items: [{ text: "The scoreboard did not load this morning; it is on its page.", links: [{ label: "Open the scoreboard ›", url: SCOREBOARD_URL }] }], empty: null };
  }
  const byBiz = new Map();
  for (const r of rows) {
    const list = byBiz.get(r.business) ?? [];
    list.push(r);
    byBiz.set(r.business, list);
  }
  const data2 = [...byBiz.entries()].map(([business, list]) => {
    const tracked = list.filter((r) => r.metric);
    const shown = tracked.slice(0, SCOREBOARD_KEY_METRICS).map((r) => `${r.metric}: ${r.value ?? "not tracked yet"}`);
    const latest = tracked.map((r) => r.last_updated).filter(Boolean).sort().pop() ?? null; // ISO days sort as dates
    return { business, numbers: shown.length ? shown.join(" · ") : "not tracked yet", updated: !latest ? "not yet" : /^\d{4}-\d{2}-\d{2}$/.test(latest) ? dayWords(latest, { weekday: false }) : latest };
  });
  return {
    title: "Scoreboard: this month",
    rows: { columns: [{ key: "business", label: "Business" }, { key: "numbers", label: "Key numbers" }, { key: "updated", label: "Last updated" }], data: data2 },
    link: { label: "See the full scoreboard →", url: SCOREBOARD_URL },
    empty: null,
  };
}

/** A company's name as two rows share it: "Fireworks" and "Fireworks AI, Inc." are one company. Pure. */
const COMPANY_TAIL = /\s+(?:ai|inc|incorporated|corp|corporation|co|company|llc|ltd|limited|plc|labs?|technologies|technology|holdings|group)$/;
export function companyKey(name) {
  let k = String(name ?? "").toLowerCase().replace(/[.,'’()]/g, "").replace(/&/g, " and ").replace(/\s+/g, " ").trim();
  for (let i = 0; i < 3 && COMPANY_TAIL.test(k); i++) k = k.replace(COMPANY_TAIL, "");
  return k;
}

/**
 * ONE ROW PER COMPANY AND SIDE (owner, 13 Nov 2026: "Fireworks" and "Fireworks AI" were two rows for
 * one order). Rows that name the same company on the same side fold into the first (the newest): the
 * fuller name is kept, a missing size or price is filled from the copy that has one, and a second
 * sender is said as "+N more" in From. Order is kept. Pure.
 */
export function mergeDealRows(rows) {
  const out = new Map();
  for (const r of rows ?? []) {
    const k = `${companyKey(r.company)}|${String(r.side ?? "").toLowerCase()}`;
    const kept = out.get(k);
    if (!kept) { out.set(k, { ...r, _from: new Set([String(r.from ?? "")]) }); continue; }
    const blank = (v) => v == null || v === "" || v === "—";
    if (String(r.company).length > String(kept.company).length) kept.company = r.company;
    if (blank(kept.size) && !blank(r.size)) kept.size = r.size;
    if (blank(kept.price) && !blank(r.price)) kept.price = r.price;
    kept._from.add(String(r.from ?? ""));
  }
  return [...out.values()].map(({ _from, ...r }) => (_from.size > 1 && r.from ? { ...r, from: `${r.from} (+${_from.size - 1} more)` } : r));
}

export function buildDay(data, now = Date.now()) {
  const yours = yoursThisWeek(data.waiting ?? [], now);
  const today = dayOf(now);
  const p = parts(now);
  const monday = p.weekday === "Monday";
  // One producer's bad line never holds the whole email: it is dropped here, named, and the run opens
  // a fix job for it (main). What is left is only what passes the gate's content checks.
  const dropped = [];
  const passes = (where, ...texts) => {
    const problems = lineProblems(texts.filter(Boolean).join(" "));
    if (problems.length) dropped.push(`${where}: ${problems.join("; ")}`);
    return problems.length === 0;
  };
  /*
   * CLIENT OUTREACH IS NEVER HER ANSWER LIST (owner, 18 Nov 2026: "Ron Brooks" was a reply to the
   * WHA senior-housing outreach sent from her West Peek mailbox, listed as an LP to nudge). The
   * client's own sequence runs its follow-ups; a row whose thread is client work is treated as quiet.
   */
  const quiet = [...(data.quietPeople ?? []), ...(data.lpRows ?? []).filter(isClientOutreach)];
  const isQuiet = (d) => quiet.some((r) =>
    [`lp:${r.id}`, `lp-again:${r.id}`, `lpnudge:${r.id}`, `lp:${r.address}`, `lp-again:${r.address}`, `lpnudge:${r.address}`].includes(d.key) ||
    (r.name && String(d.title ?? "").toLowerCase().includes(r.name.toLowerCase())) ||
    (r.address && JSON.stringify(d).toLowerCase().includes(r.address.toLowerCase())));
  /*
   * DROP FOR GOOD (owner, 18 Nov 2026): every item in every block carries one tap that dismisses it
   * permanently (`decide_dismissed`, the one store Today already reads), and her reply "drop 2" or
   * "drop Ron Brooks" does the same. A dropped item never comes back unless that person sends a
   * genuinely new message (`fresh_at` later than the drop). Each link is a random token posted with
   * the kept morning (`drops`); the tap page acts on POST only (routes/lpTap.ts).
   */
  const gone = new Map((data.dropped ?? []).map((r) => [r.item_id, Number(r.dropped_at) || 0]));
  const isGone = (id, freshAt = null) => gone.has(id) && !(Number(freshAt) > gone.get(id));
  const drops = [];
  const mint = data.mintToken ?? (() => `drop_${randomBytes(18).toString("base64url")}`);
  const dropLink = (id, label) => { const token = mint(); drops.push({ token, item_id: id, label: String(label ?? "").slice(0, 160) }); return { label: "Drop for good", url: `${ORIGIN}/tap/${token}` }; };
  const m = {};
  // A section whose business the business map holds paused (the brokerage grids and the 8Raise line since 4 Dec 2026)
  // never shows, not even a stale copy. `data.paused` is the map's set unless a caller names another (the tests that still prove the grids render when resumed).
  const paused = data.paused ?? pausedSections();
  for (const [name, sec] of Object.entries(data.morning ?? {})) {
    if (paused.has(name)) continue;
    m[name] = {
      ...sec,
      decide: (sec.decide ?? []).filter((d, i) => !isQuiet(d) && passes(`${name} decide ${i + 1}`, d.title, d.body, ...(d.details ?? []), ...(d.buttons ?? []).map((b) => b.label))),
      rows: (sec.rows ?? []).filter((r, i) => !isQuiet(r) && passes(`${name} row ${i + 1}`, r.company, r.side, r.size, r.price, r.from)),
      lines: (sec.lines ?? []).filter((l, i) => !isQuiet(typeof l === "string" ? { title: l } : { ...l, title: l.text }) && passes(`${name} line ${i + 1}`, typeof l === "string" ? l : l.text)),
    };
  }
  const used = new Set();
  const idFor = (kind, key) => { let id = itemId(kind, key); let n = 2; while (used.has(id)) id = itemId(kind, `${key}#${n++}`); used.add(id); return id; };
  const more = (url) => ({ label: "See everything ›", url });

  // 1. Decide: Boss OS's own, then every producer's (catch-ups have their own section). ALL of them.
  const decideRaw = [...bossDecisions(data)];
  // The business map's decisions (business-map.json through mapLinesFor): The Table's day for the brokerage, and
  // "switch Noelle on?" on Fridays. Her call each time, so a Decide card; stable key (`map:<key>`) so KET/Walker
  // never create a new duplicate card every morning (14 Dec 2026).
  for (const l of data.mapLines ?? []) decideRaw.push({ key: `map:${l.key}`, title: l.text, body: "Your call. Nothing changes until you say.", buttons: [{ label: "See every business", url: `${ORIGIN}/?tab=schedule` }], priority: 1, from: "business_map" });
  /*
   * A PRODUCER'S PROSPECT-TEMPLATE CARD IS CHECKED AGAINST THE LIVE TEMPLATE (26 Oct 2026). Monday's
   * email asked her to approve a template retired the evening before (her "only 3 companies" change
   * had been recorded and a new one approved), from a section file written that morning, and its
   * counts contradicted the live Prospect emails section. With the live activity loaded, only the
   * template actually waiting for her may be a Decide card.
   */
  const livePending = data.prospects ? String(data.prospects.pending?.id ?? data.prospects.pending?.hash ?? "") : null;
  const staleTemplate = (d) => livePending !== null && String(d.key ?? "").startsWith("prospect-template:") && String(d.key).slice("prospect-template:".length) !== livePending;
  for (const [name, sec] of Object.entries(m)) if (name !== "catchups") for (const d of sec.decide ?? []) if (!staleTemplate(d)) decideRaw.push({ priority: 0, from: name, ...d });
  decideRaw.push(...prospectDecisions(data.prospects ?? null, new Set(decideRaw.map((d) => d.key).filter(Boolean)), now));
  // A marked TEST proves a path; it is never hers to answer (21 Dec 2026: one was decision 1).
  const isTest = (d) => /\bTEST\b/.test(String(d.title ?? ""));
  for (let i = decideRaw.length - 1; i >= 0; i--) if (isQuiet(decideRaw[i]) || isTest(decideRaw[i])) decideRaw.splice(i, 1);
  // A carried card whose approval she already answered, or whose job no longer waits, is not hers
  // any more (morningMemory.mjs `answeredUnderneath`; Today applies the same rule).
  // An approval intake raised on a duty's run is the team's (`intakeHeldDutyRun`): not pending on her.
  const taskOf = (a) => [...(data.tasks ?? []), ...(data.approvalTasks ?? [])].find((t) => t.id === approvalTaskId(a)) ?? null;
  const underneath = { pending: new Set((data.approvals ?? []).filter((a) => !intakeHeldDutyRun(a, taskOf(a))).map((a) => a.id)), waiting: new Set((data.tasks ?? []).filter((t) => t.status === "awaiting_approval").map((t) => t.id)) };
  data = { ...data, carried: (data.carried ?? []).filter((d) => !isQuiet(d) && !isTest(d) && !answeredUnderneath(d.key, underneath) && !mapDecisionSettled(d.key, today, data.map ?? BUSINESS_MAP)) };
  decideRaw.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  // One card per decision: dedupe by canonical key (collapsing dated `map:<k>:<day>` keys), Open Loops id,
  // and normalized title so the same decision never repeats across producers or days (14 Dec 2026).
  const cardKeys = new Set();
  const cardTitles = new Set();
  const cardLoopIds = new Set();
  for (let i = 0; i < decideRaw.length; i++) {
    const d = decideRaw[i];
    const k = canonicalDecisionKey(d.key);
    // A reply card is one message, so only its key repeats it: every message from one office carries the
    // same title, and folding by title dropped the second one unread (27 Dec 2026).
    const t = String(d.key ?? "").startsWith("reply:") ? "" : normalizedDecisionTitle(d.title);
    const lid = loopIdOf(d);
    if ((k && cardKeys.has(k)) || (lid && cardLoopIds.has(lid)) || (t && cardTitles.has(t))) {
      decideRaw.splice(i--, 1);
      continue;
    }
    if (k) cardKeys.add(k);
    if (lid) cardLoopIds.add(lid);
    if (t) cardTitles.add(t);
  }
  /*
   * EVERY DECIDE CARD SAYS HOW TO ANSWER IT BY REPLY (owner, 25 Oct 2026): its number in this email.
   * The prospect-email card's reply goes to Monique's template (src/worker/boss/lp/templateReply.ts),
   * which reads the number against this morning as kept in Boss OS.
   */
  const replyHint = (d, n) => (String(d.key ?? "").startsWith("prospect-template:")
    ? `Reply "${n}: your changes" to change it, "${n}: try again" for a different draft, or "${n}: approved" to approve it.`
    : `Reply "${n}: …" to this email to answer this one.`);
  /*
   * A DECIDE ITEM SHE HAS ALREADY SEEN IS ONE THIN LINE (owner, 26 Oct 2026: "kenneth goodwin should
   * be a thin line not taking up much space after the first time"). Full the first morning; on later
   * days "Still yours to answer: name · N days · Open ›", kept in the list, not counted as fresh.
   */
  const repeats = splitRepeats(decideRaw, { told: data.told?.decide ?? {}, today, now });
  // A row that names nothing is left out by name, never sent as "· 2 days" (14 Nov 2026).
  for (const key of repeats.nameless ?? []) console.error(`your-day: NAMED SKIP [STILL_YOURS_NO_TITLE] the "Still yours to answer" row for ${key} has no title or name, so it was left out of the email; it stays on Today`);
  const notGone = (d) => !isGone(itemId("decide", d.key ?? d.title), d.fresh_at);
  const decide = repeats.full.filter(notGone).map((d, i) => {
    const id = idFor("decide", d.key ?? d.title);
    const screen = itemUrl(today, id);
    return { ...d, id, screen, details: [...(d.details ?? []), replyHint(d, i + 1)], buttons: [...cardButtons(d.buttons, screen), dropLink(id, d.title)] };
  });
  const stillYours = repeats.thin.filter(notGone).map((d) => {
    const id = idFor("decide", d.key ?? d.title);
    const screen = itemUrl(today, id);
    return { ...d, id, screen, buttons: [more(screen)] };
  });
  const shownDecisionTitles = new Set([...decide, ...stillYours].map((d) => normalizedDecisionTitle(d.title)).filter(Boolean));
  const shownDecisionLoopIds = new Set([...decide, ...stillYours].map(loopIdOf).filter(Boolean));
  const shownDecisionKeys = new Set(decideRaw.map((d) => canonicalDecisionKey(d.key)).filter(Boolean));
  stillYours.push(...carriedLines(data.carried ?? [], { shown: new Set([...decide, ...stillYours].map((d) => d.id)), keys: shownDecisionKeys, titles: shownDecisionTitles, loopIds: shownDecisionLoopIds, today }));
  // What its own check says is fine again is no longer hers (risk-watch.mjs `settledTitles`).
  const settled = new Set((m.risk?.settled ?? []).map(String));
  if (settled.size) stillYours.splice(0, stillYours.length, ...stillYours.filter((d) => !settled.has(String(d.title ?? "").trim())));
  // Track every decision/carried item shown so Open Loops never repeats an already-shown decision.
  for (const d of stillYours) {
    const t = normalizedDecisionTitle(d.title);
    const lid = loopIdOf(d);
    if (t) shownDecisionTitles.add(t);
    if (lid) shownDecisionLoopIds.add(lid);
  }
  // A row here shows on three mornings, then leaves the email; it stays on Today until she answers it.
  const stillSeen = withinShowings(stillYours.map((d) => ({ ...d, seenKey: d.id })), data.told?.still ?? {});
  stillYours.length = 0;
  stillYours.push(...stillSeen.shown);
  // A held reply rides its line: "✓ Send as is" only with the words shown word for word (docs/boss/FEATURE_RULES.md:
  // "Send as is" never sends what was not shown), then "✎ Change it" on Today.
  for (const d of stillYours) {
    const c = (data.carried ?? []).find((x) => x.id === d.id);
    if (c?.send_url && c.reply?.text) { d.reply_text = c.reply.text; d.send_url = c.send_url; d.change_url = c.change_url; }
  }
  // One person, one line, the true turn (owner, 18 Nov 2026: Cecelia was "yours to answer" and
  // "nudge?" in one email); a dropped one stays dropped unless they wrote since.
  const stillOne = onePerPerson(stillYours.filter((d) => !isGone(d.id, d.fresh_at) && !isQuiet(d)));
  stillYours.length = 0;
  stillYours.push(...stillOne);
  const still = stillGroups(stillYours);
  for (const d of still.shown) d.drop = dropLink(d.id, d.title);
  // One press clears them all, with no sign-in (her words 21 Dec 2026: "cumbersome to have to log in").
  const paymentsDrop = still.paymentRows.length ? { ...dropLink(still.paymentRows.slice(0, 40).map((d) => d.id).join(","), still.payments), label: still.paymentCount === 1 ? "Drop for good" : (still.paymentRows.length > 40 ? "Drop the first 40" : `Drop all ${still.paymentCount}`) } : null;

  // 2. Deals: each opens its own screen there; the source email is one more tap from it.
  // A public company is not a live deal (owner, 18 Nov 2026): never in new deals or matches.
  const pubs = data.publicNames ?? publicList(null);
  const dealKey = (r) => `${r.company}|${r.side}|${r.size}|${r.from}|${r.received_on ?? r.when}`;
  const deals = mergeDealRows(m.deals?.rows ?? []).filter((r) => !isPublicCompany(r.company, pubs) && !isGone(itemId("deal", dealKey(r)))).map((r) => {
    const id = idFor("deal", dealKey(r));
    return { ...r, id, screen: itemUrl(today, id) };
  });
  const dealRowsAll = deals.map((r) => {
    // No "Drop for good" here (21 Dec 2026): a new deal is told once and does not come back.
    return {
      company: r.company, side: r.side ?? "—", size: [r.size, r.price && r.price !== "—" ? `@ ${r.price}` : ""].filter(Boolean).join(" ") || "—",
      from: r.from ?? "—", url: r.screen, url_label: "Open ›",
    };
  });
  /*
   * MONIQUE FOUND IS ONE GRID (owner, 25 Oct 2026, mock-up v2): company (+N more) | seller → buyer |
   * fit dots | "Open ›" to the trade's card in Boss OS, which holds the seller's ready email and
   * Dismiss. ⭐ first. No match is ever in Decide. Each row carries its pair and orders, so a match
   * she dismisses leaves Today at once (routes/morning.ts prunes them).
   */
  /*
   * ONLY A REAL MATCH, ON A PRIVATE COMPANY (owner, 18 Nov 2026): a named person each side, sizes
   * that fit, prices known and close (interest-grid.mjs `realMatch`); a copy written before the
   * producer learned that is read the same way here, by its own words.
   */
  const realRow = (r) => !/price unknown or far|size small/i.test(String(r.fit ?? "")) && !/\b(?:unnamed|undisclosed)\b|^—/i.test(String(r.trade ?? "")) && !isPublicCompany(r.company, pubs);
  const foundGrid = (m.monique_found?.grid ?? []).filter((r, i) => realRow(r) && passes(`monique_found grid ${i + 1}`, r.company, r.trade, r.fit)).map((r) => {
    const id = itemId("match", r.key ?? r.match_pair ?? r.company);
    if (isGone(id)) return null;
    return { id, company: String(r.company).replace(/\s*\(\+(\d+) more\)$/, (_, n) => ` (and ${n} other matches on it in Boss OS)`), trade: r.trade, fit: r.fit, url: r.url, url_label: "Open ›", match_pair: r.match_pair, match_sig: r.match_sig };
  }).filter(Boolean);
  // The old "Outside your email: public filings and press…" line is never shown (owner, 18 Nov 2026);
  // the producer now writes firms with one contact each, or nothing.
  const found = (m.monique_found?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : l))
    .filter((line) => !/^Outside your email:/i.test(line.text) && !(line.deal && isPublicCompany(line.deal, pubs))).map((line) => {
      const id = idFor("found", line.text);
      return { ...line, id, screen: itemUrl(today, id), holders: (m.monique_found?.rows ?? []).filter((h) => line.deal && h.company === line.deal) };
    }).filter((f) => !isGone(f.id));

  // The matches stay; the totals line and "Still looking" are gone (owner, 13 Nov 2026). A copy
  // written before the producer stopped sending them is read the same way.
  const foundItems = found.filter((f) => !f.counts && !/^Still looking:/.test(f.text)).map((f) => ({ text: f.text, links: [{ label: "See it", url: f.screen }] }));
  const foundShown = (max) => foundItems.slice(0, max);

  // 3. Briefing: its one "for you" line opens the email and its link closes it; the headlines are on its page (21 Dec 2026).
  const raw = briefingRaw(data.briefing, today);

  /*
   * 4. Done for you (owner, 26 Oct 2026: "no need to repeat ever and do not use a lot of space"): each
   * item once, the first morning after it happened; never twice in one email (a failed job's family
   * is one line however often it failed); one short plain line each, at most three, then "+N more on
   * Today ›". The full What happened / What we did / Status stays on Today (the digest), not here.
   */
  const doneRaw = [];
  const bl = bounceLine(data.bounceFixes);
  if (bl) doneRaw.push({ text: bl, links: [] });
  doneRaw.push(...commentDoneLines(data, now));
  /*
   * A TEAM JOB THAT STOPPED IS ONE COUNT LINE, NEVER A LINE EACH (owner, 7 Nov 2026: "Fix a held
   * email…", "Zora's archive audit", "Tools worth knowing about" in her Done for you). Danielle's
   * repairs and the duties' own runs live on Systems; only a job she asked for gets its own line.
   */
  const teamStopped = [];
  const failedAsks = new Map();
  for (const f of failedTaskLines(data.tasks, now)) {
    const t = (data.tasks ?? []).find((x) => x.id === f.id) ?? {};
    if (isTeamJob(t)) { teamStopped.push(t); continue; }
    // A job she asked for that stopped is not "moving": it is named first on the system line (21 Dec 2026).
    failedAsks.set(jobFamily(t.title).toLowerCase(), failedDoneLine(t));
  }
  const selfWaiting = selfStartedWaiting(data);
  if (selfWaiting.length) {
    // One job Boss OS started is said by name; one she already answered is said as that (its long
    // title, cut, read as a typo on 13 Nov 2026); several are one count.
    const one = selfWaiting.length === 1 ? selfWaiting[0] : null;
    const what = !one ? `${selfWaiting.length} of the team's jobs were held up`
      : one.approval_id && !one.intake_held ? "A job you already answered was held up"
      : `${one.employee_name ?? "The team"}'s ${((j) => (j.quoted ? `"${j.name.slice(0, 80)}"` : j.name))(jobName(one))} was held up`;
    doneRaw.push({ key: `self-waiting:${today}`, text: `${what}, and Danielle is getting ${one ? "it" : "them"} moving again.`, links: [] });
  }
  const stopsLine = teamStopsLine(teamStopped);
  const draftsLine = waitingDraftsLine(data.openJobs);
  const prospects = prospectSection(data.prospects ?? null, now, data.prospectRows ?? []);
  // Today's one action: the first decision, else the oldest "still yours" (18 Nov 2026: the if-then is filled in).
  // Title-free (21 Dec 2026: "answer decision 1 (Reply from ...)" put a card title where a verb belongs).
  const action = decide.length ? "answer decision 1" : still.replies ? "answer the reply that has waited longest" : still.shown.length ? "answer the first thing still waiting on you" : null;
  const oldestWait = Math.max(0, ...stillYours.filter((d) => still.isReply(d) && TURN_RANK(d) !== 0).map((d) => cardTopic(d.title).days ?? Number(/(\d+) days?/.exec(String(d.thin ?? ""))?.[1] ?? d.days ?? 0)));
  const coach = neverMissTwice(data.missedDays, { waiting: decide.length, owed: still.replies, oldestWait, action, pressure: data.pressure });
  // A paused business is not what this morning is about (the brokerage, paused 4 Dec 2026, was the gratitude line on 21 Dec).
  const current = (t) => statusOf("brokerage", data.map ?? BUSINESS_MAP) === "live" || !/\bbrokerage\b/i.test(String(t));
  const grat = gratitudeLine({ wins: winsFrom({ lpRows: data.lpRows ?? [], prospects: data.prospects ?? null, deals: deals.length, now }), herList: (data.gratitudeList ?? []).filter(current), fallback: [data.spirit?.practice?.gratitude?.sentence].find((t) => t && current(t)) ?? null, history: data.told?.gratitude ?? [], today });
  const gate = gateLine({ gratitude: grat?.sentence ?? null, action, done: Boolean(data.gateDone) });
  // The prospects producer's count line is in "Prospect emails" when that loaded; not said twice.
  for (const name of DONE_SOURCES.filter((n) => !(data.prospects && n === "prospects"))) {
    const lines = m[name]?.lines ?? [];
    for (const l of (name === "notices" ? latestOutcomeLines(lines) : lines).filter((x) => !isNotWorking(x) && !isUnchecked(x))) {
      doneRaw.push(typeof l === "string" ? { text: l, links: [] } : { links: [], ...l });
    }
  }
  // What happened with people comes before what was checked in the system (21 Dec 2026).
  const doneRank = (l) => (outcomeRank(l) === 2 ? 9 : outcomeRank(l));
  doneRaw.sort((a, b) => doneRank(a) - doneRank(b));
  const doneOnce = doneForYou(doneRaw, { told: new Set(data.told?.done ?? []), max: MAX_DONE });
  const done = doneOnce.all.map((l) => { const id = idFor("done", l.text); return { ...l, id, screen: itemUrl(today, id) }; }).filter((l) => !isGone(l.id));
  // A line that carries its own links inline (`runs`: the filed meeting preps, each with its "Open ›") keeps them.
  const doneShown = done.slice(0, MAX_DONE).map((l) => (Array.isArray(l.runs) && l.runs.some((r) => r.url) ? { runs: l.runs, links: [] } : { text: plainOutcome(l.text), links: [{ label: "See it", url: l.screen }] }));
  // Three lines and nothing after them (owner, 13 Nov 2026): no "+N more" and no count of the Updates
  // page. Everything done is on Today, and the updates are on their page.

  // 4b. The grid repos: the weekly Search Readiness check (Mondays; owner, 25 Oct 2026). Its own short
  // section — what is broken, what was fixed, what is being built — never pooled into "Done for you",
  // where three lines would hide it.
  const gridLines = (m.grid_repos?.lines ?? []).slice(0, 4).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l }));
  const gridRepos = gridLines.length ? { title: "Your sites: this week's search check", tone: "done", items: gridLines, link: m.grid_repos?.link ?? null, empty: null } : null;

  // 4b'. The Scorecard (Mondays; owner ruling, 1 Nov 2026): its own section with its own count title —
  // switches, pauses and rows with no number only; a quiet week is one line.
  const scLines = (m.scorecard?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l }));
  const scorecardSection = scLines.length ? { title: m.scorecard.title ?? "📊 Scorecard", tone: "done", items: scLines, empty: null } : null;
  const operatingLines = (m.operations?.lines ?? []).map((text) => ({ text }));
  const operatingSection = operatingLines.length ? { title: "Simone’s operating check", items: operatingLines, link: m.operations.link, empty: null } : null;
  // Kendra's red Mac jobs (4 Dec 2026, the 30-day plan: "Kendra gets a daily red-jobs list she fixes"): its own
  // short section, never pooled into Done for you where three lines would hide a stopped job. Empty = left out.
  const redLines = (m.red_jobs?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l }));
  const redJobsSection = redLines.length ? { title: m.red_jobs.title ?? "Kendra: Mac jobs that stopped", items: redLines, empty: null } : null;
  // Noelle's growth section (24 Nov 2026): her report, Sunday's "This week's schedule" and the results against floors
  // were written to it but never read here, so Monday's promised schedule could not reach her.
  // While Noelle is off there is no growth news: that she is off, and what waits on it, is on World (21 Dec 2026).
  const grLines = (m.growth?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l })).filter((l) => !/^Noelle is off\b/.test(l.text));
  // Imani's Sunday life review and Monday's hours re-measure (4 Dec 2026): each its own short block, never pooled
  // into "Done for you"; left out when empty.
  const ownBlock = (sec) => {
    const ls = (sec?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l }));
    return ls.length ? { title: sec.title, items: ls, empty: null } : null;
  };
  const lifeSection = ownBlock(m.life_review);
  const hoursSection = ownBlock(m.hours);
  // The daily search watch (22 Dec 2026): a site's Google views fell or came back; empty on every other day.
  const searchWatchSection = ownBlock(m.search_watch);
  // The weekly Porch & Party inbox test (30 Dec 2026): Mondays, one line on where Gmail filed Sunday's TEST email.
  const pnpInboxSection = ownBlock(m.pnp_inbox);
  const mentionsSection = ownBlock(m.mentions);
  // Noelle's daily check (16 Dec 2026 plan, step 1): its own short block; left out when empty or while she is off.
  const growthDailySection = ownBlock(m.growth_daily);
  // Simone's weekly learn (16 Dec 2026 operating map, step 3): Mondays, its own short block; left out when empty.
  const weeklyLearnSection = ownBlock(m.weekly_learn);
  // The run and cost log (16 Dec 2026 operating map, step 5): yesterday's runs, spend and time saved per agent.
  const runLogSection = ownBlock(m.run_log);
  // What the overnight plan shift finished while she slept (22 Dec 2026, seq-bin night-shift report, 06:30): its own short block, left out when no shift ran.
  const nightShiftSection = ownBlock(m.night_shift);
  // The weekly briefing's block (21 Dec 2026): Mondays, its lines (under 120 words, no table) and its ONE button; left out when not written.
  const weeklyBriefingSection = (() => {
    const b = ownBlock(m.weekly);
    return b ? { ...b, ...(m.weekly?.link ? { link: m.weekly.link } : {}) } : null;
  })();
  const growthSection = grLines.length ? { title: m.growth.title ?? "📈 Growth, from Noelle", items: grLines, link: m.growth.link ?? null, empty: null } : null;

  // 4b''. Your open loops (owner, 13 Nov 2026): her own overdue rows only (written by the Worker's
  // tick, openLoops.mjs `morningSection`), the same row once however many copies the list holds, five
  // at most, each on three mornings and then only on its page. No counts, no "+N more", no team line
  // (a copy written before the writer dropped them carries no "Open ›" to a row, and is skipped).
  // A row about the system's own work is never hers, whatever copy carries it (`systemRow`). A type wins over
  // the title's words, and a row nobody finished reaches her whatever it is about (`failed` on its line).
  const olSeenLoops = new Set(shownDecisionLoopIds);
  const olSeenTitles = new Set(shownDecisionTitles);
  const olFiltered = (m.open_loops?.lines ?? [])
    .map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l }))
    .filter((l) => (l.links ?? []).some((k) => /[?&]loop=/.test(String(k.url ?? ""))) && (l.failed === true || !systemRow({ title: l.text, row_type: l.row_type })))
    .filter((l) => {
      const lid = loopIdOf(l);
      const t = normalizedDecisionTitle(l.text);
      if ((lid && olSeenLoops.has(lid)) || (t && olSeenTitles.has(t))) return false;
      if (lid) olSeenLoops.add(lid);
      if (t) olSeenTitles.add(t);
      return true;
    })
    .map((l) => ({ ...l, seenKey: String(l.key ?? l.text).toLowerCase() }));
  const olSeen = withinShowings(olFiltered, data.told?.loops ?? {});
  const olLines = olSeen.shown.map((l) => ({ ...l, id: idFor("loop", l.seenKey) })).filter((l) => !isGone(l.id)).slice(0, MAX_OPEN_LOOP_LINES).map(({ text, links }) => ({ text, links: links ?? [] }));
  const openLoopsSection = olLines.length ? { title: "Your open loops", items: olLines, link: null, empty: null } : null;

  // 4b'''. Decided for you (owner, 28 Nov 2026: "an central place to look for all decisions you made for
  // me"): the count since the last email, the newest five, the page (written by the Worker's tick,
  // decisions.mjs `morningSection`). Her ask is the exception to "a block with nothing in it is left out":
  // an empty day is one line, "Nothing decided for you yesterday", so silence never reads as nothing decided.
  // A store that could not be read says "couldn't read decisions"; a copy that never came is the
  // not-reported line ("decided" is expected daily).
  const dfLines = (m.decided?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l })).filter((l) => String(l.text ?? "").trim());
  const decidedSection = dfLines.length ? { title: m.decided.title ?? "Decided for you", note: m.decided.note ?? null, list: Boolean(m.decided.list), items: dfLines.map(({ text, links }) => ({ text, links })), link: m.decided.link ?? null, empty: null } : null;

  // 4c. Brains (31 Oct 2026): Mondays one plain line, never red; the 1st of the month the scoreboard.
  const brainsSection = brainsSectionFor(data, now);
  const fullAgentsSection = fullAgentsSectionFor(data);
  const t2rGroupsSection = t2rGroupsSectionFor(data, now);
  const qualitySection = qualitySectionFor(data, now);
  const scoreSection = scoreboardSectionFor(data, now);

  // 5. Catch up with.
  const catchCards = (m.catchups?.decide ?? []).map((d) => { const id = idFor("catchup", d.key ?? d.title); const screen = itemUrl(today, id); return { ...d, id, screen, buttons: [...(d.buttons ?? []), more(screen), dropLink(id, d.title)] }; }).filter((d) => !isGone(d.id));
  const catchLines = (m.catchups?.lines ?? []).map((l) => (typeof l === "string" ? l : l));

  // Mondays: the week ahead, in the same email. Whatever goes wrong in it, the email still goes.
  let weekAhead = null;
  let weekAheadBroke = false;
  if (monday) {
    try {
      weekAhead = lookAheadSection({
        facts: data.weekAhead ?? null, events: data.calendar ?? null, calendarFailed: data.calendarFailed ?? 0, today,
        shown: { loopIds: new Set([...shownDecisionLoopIds, ...olLines.map(loopIdOf).filter(Boolean)]), saidTitle: (t) => olSeenTitles.has(normalizedDecisionTitle(t)) },
        decideCount: decide.length, her: data.herAddresses ?? [], time: (at) => timeOf(at, data.ownerTz), guestName, origin: ORIGIN,
      });
    } catch (e) {
      console.error(`your-day: the week ahead was not built (${e.message})`);
      weekAhead = lookAheadBroke();
      weekAheadBroke = true;
    }
  }

  const val = valerieItems(data.feed, now);
  // A section expected today that did not report in: one thin line near the top (rule 0, 1 Nov 2026).
  const notReported = notReportedLine(data.notReported);
  // Every call and meeting of the day, once (the diary merges a copy on a second calendar), with who
  // and the join link when there is one (owner, 26 Oct 2026: "tell me when i have calls").
  const calls = calendarItems({ events: data.calendar ?? null, diary: data.diary, today, her: data.herAddresses ?? [], tz: data.ownerTz }).map((c) => c.text);
  // The postscript is the 8Raise line, only when something is wrong (the seat-order line left 13 Nov 2026).
  const ps = eightRaiseLine(m.eightraise?.credits ?? null);

  const subjBits = [];
  if (decide.length) subjBits.push(plural(decide.length, "decision"));
  if (still.replies) subjBits.push(`${still.replies} ${still.replies === 1 ? "reply" : "replies"} waiting on you`);
  if (deals.length) subjBits.push(plural(deals.length, "new deal"));
  if (still.paymentRows.length) subjBits.push(`${plural(still.paymentCount, "payment")} to fix`);
  const subject = `${p.weekday}: ${subjBits.length ? subjBits.join(", ") : "nothing to decide"}`;

  /*
   * THE SIZE BUDGET (owner, 24 Oct 2026: "never risk the size limit"). Gmail clips an email over
   * ~102KB behind "View entire message". The full briefing is never in the email: the top five and
   * "Read the full briefing →" to its screen. Past EMAIL_HTML_BUDGET the email cuts, in CUT_ORDER:
   * the prospect emails' words, then Monique's lines to three, then the deal rows to five — each
   * "See all N" on its screen. Decisions are never cut. Measured in bytes, as Gmail measures.
   */
  /*
   * THE OWNER LAYOUT'S DIGEST (B, owner 7 Nov 2026): line 1 says why (her morning) and whether she must
   * do anything (the Decide count, or "Nothing to do."); the day's law, a report that did not arrive,
   * the ancestral hour and her calendar follow, each on its own line, above the fold (31 Oct 2026).
   */
  // Each its own line under line 1. A section that did not report in is the team's: it goes to the
  // Updates page (`teamNotes`, posted by the run), never her email (7 Nov 2026).
  // Her calendar stays right under line 1 (7 Nov 2026); the in-bed gate follows it (18 Nov 2026).
  // FAULTS AND CHECKS THAT COULD NOT RUN (21 Dec 2026): real faults are plain words, never "Done"; a check that could
  // not run is counted on the Systems line and is never "all clear". Structural keys and prefixes decide, not meaning.
  const opLines = (m.operations?.lines ?? []).map((l) => String(typeof l === "string" ? l : l?.text ?? ""));
  const outcomeNow = latestOutcomeLines(m.notices?.lines ?? []);
  const lateBriefing = raw ? null : briefingLateLine(data.briefing, now, data.ownerTz);
  const faultTexts = [
    // The outside grader's red line, first: it names each agent and what it could not do.
    ...(data.agentCheck?.red ? [{ whole: data.agentCheck.line }] : []),
    // A stop only she can clear is a red block above everything (below); one the team can clear is a Systems line.
    ...(data.stallBanners ?? []).filter((b) => !b.unchecked && !b.hers).map((b) => b.title),
    ...outcomeNow.filter(isNotWorking).map((l) => l.text),
    ...failedAsks.values(),
    ...redLines.filter(isFault).map((l) => l.text),
    ...(stopsLine ? [stopsLine] : []),
    ...opLines.filter((l) => /^NOT WORKING:/.test(l) && isFault(l)),
  ];
  const uncheckedCount = (data.stallBanners ?? []).filter((b) => b.unchecked).length + outcomeNow.filter(isUnchecked).length + opLines.filter((l) => /^COULDN'T CHECK:/.test(l)).length + (data.missedDays === null ? 1 : 0);
  const weeklyLines = (m.weekly?.lines ?? []).map((l) => (typeof l === "string" ? { text: l, links: [] } : { links: [], ...l })).filter((l) => String(l.text ?? "").trim());
  const decidedOneLine = decidedSection ? { title: "Decided for you", items: [{ text: decidedSection.list ? `${String(decidedSection.title).replace(/[.\s]+$/, "")}.` : String(decidedSection.items[0]?.text ?? ""), links: decidedSection.link ? [decidedSection.link] : [] }], empty: null } : null;
  const briefTopReady = briefingReady(data.briefing, today);
  const sysBlock = systemBlock({ faults: faultTexts, unchecked: uncheckedCount, systemsUrl: `${ORIGIN}/?tab=systems` });
  const verdict = verdictLine({ decide: decide.length, owed: still.replies, other: still.other, payments: still.paymentCount, faults: sysBlock.count, missed: data.missedDays });
  const forYou = briefingForYou(data.briefing);
  const sitesRed = gridLines.filter((l) => /^Red:/.test(l.text)).length;
  // One line for a missed gate in this email (her ruling 21 Dec 2026); the firm words are the separate tough-love email.
  const checkLines = [[scorecardSection, "scorecard"], [brainsSection, "brains"], [scoreSection, "brains"], [t2rGroupsSection, "growth"], [qualitySection, "systems"], [weeklyLearnSection, "systems"], [runLogSection, "systems"]]
    .filter(([s]) => s && ((s.items ?? []).length || s.rows)).map(([s, tab]) => {
      const only = (s.items ?? []).length === 1 ? s.items[0] : null;
      const text = String((typeof only === "string" ? only : only?.text) ?? s.title);
      return { text, links: [s.link ?? { label: "Open ›", url: `${ORIGIN}/?tab=${tab}` }] };
    });
  const missedLine = coach.banner ? `${coach.banner.title} Close the gate first, then ${action ?? "check the day"}.` : coach.line;
  const ancestral = ancestralLine(data.spirit);
  const morningRest = [ancestral, forYou ? `For you today: ${forYou}` : null, calls.length ? `On your calendar: ${calls.join("; ")}.` : null, gate].filter(Boolean);
  const lay = ({ foundMax = MAX_FOUND_LINES, dealMax = MAX_DEAL_ROWS } = {}) => ownerEmail({
    who: "Simone",
    layout: "digest",
    why: `Good morning. Here is your ${dayWords(today)}`,
    act: verdict,
    kind: "morning",
    maxDecide: MORNING_MAX_DECIDE,
    // Past three, each is still named with its number, so none is hidden and a reply still answers it (her ruling 24 Oct 2026).
    ...(decide.length > MORNING_MAX_DECIDE ? { moreDecide: `Also yours, by number: ${decide.slice(MORNING_MAX_DECIDE).map((d, i) => `${i + 1 + MORNING_MAX_DECIDE}. ${oneLine(d.title)}`).join(" · ")} · Open them on Today:` } : {}),
    moreDecideUrl: `${ORIGIN}/?tab=today`,
    subject,
    lineTail: morningRest,
    // Never miss twice (above Decide), then any job that has STOPPED (red), 18 Nov 2026.
    banners: [...(missedLine ? [{ tone: "coach", title: missedLine, lines: [] }] : []), ...(data.stallBanners ?? []).filter((b) => b.hers)],
    decide,
    sections: [
      ...(stillYours.length ? [{ title: "Still yours to answer", items: [...still.shown.map((d) => ({
        text: `${still.isReply(d) ? stillPreview(d) : /^approval:/.test(String(d.key ?? "")) ? approvalAsk(d, data.approvals) : `${endOnce(cardTopic(d.title).topic.trim())} Waiting ${d.days ?? 0} day${d.days === 1 ? "" : "s"}.`}${d.reply_text ? ` Your reply, word for word: “${oneLine(d.reply_text)}”` : ""}`,
        links: [...(d.send_url ? [{ label: "✓ Send as is", url: d.send_url }, { label: "✎ Change it", url: d.change_url }] : [{ label: still.isReply(d) ? "Read and answer ›" : "Read and decide ›", url: d.screen }]), d.drop],
      })), ...[[still.more ? `And ${still.more} more.` : null, "See them ›"], [still.invites, "See the invitations ›"], [still.payments, "See the payments ›", paymentsDrop]].filter(([text]) => text).map(([text, label, drop]) => ({ text, links: [{ label, url: `${ORIGIN}/?tab=today` }, ...(drop ? [drop] : [])] }))], empty: null }] : []),
      // A block with nothing in it is left out, never "nothing here" (owner, 13 Nov 2026).
      ...(deals.length ? [{ title: `New deals since yesterday (${deals.length})`, note: deals.length > dealMax ? `The ${dealMax} newest are here; all ${deals.length} are on the Deals screen.` : null, rows: { columns: [{ key: "company", label: "Company" }, { key: "side", label: "Side" }, { key: "size", label: "Size @ price" }, { key: "from", label: "From" }], data: dealRowsAll.slice(0, dealMax) }, link: m.deals?.link ?? null, empty: null }] : []),
      ...(foundGrid.length || foundItems.length ? [{ title: "Monique found", rows: foundGrid.length ? { columns: [{ key: "company", label: "Company" }, { key: "trade", label: "Seller → buyer" }, { key: "fit", label: "Fit" }], data: foundGrid } : null, items: foundShown(foundMax), link: m.monique_found?.link ?? { label: "See every match", url: `${ORIGIN}/?tab=capital&view=matches` }, empty: null }] : []),
      ...(prospects ? [prospects] : []),
      ...(doneShown.length || draftsLine ? [{ title: "Moving without you", tone: "done", items: [...doneShown, ...(draftsLine ? [draftsLine] : [])], empty: null }] : []),
      ...(nightShiftSection ? [nightShiftSection] : []),
      { title: "Systems", items: [...(data.agentCheck && !data.agentCheck.red ? [{ text: data.agentCheck.line }] : []), ...(lateBriefing && !sysBlock.count && !uncheckedCount ? [] : [{ text: sysBlock.line }]), ...(fullAgentsSection ? [{ text: fullAgentsLine(data.fullAgentsMissing) }] : []), ...sysBlock.faults.map((text) => ({ text })), ...(sysBlock.more ? [{ text: sysBlock.more.text, links: sysBlock.more.url ? [{ label: "Open ›", url: sysBlock.more.url }] : [] }] : []), ...(lateBriefing ? [{ text: lateBriefing }] : []), ...(sitesRed ? [{ text: `Your sites: ${sitesRed} need${sitesRed === 1 ? "s" : ""} a look this week.`, links: gridRepos?.link ? [gridRepos.link] : [] }] : [])], empty: null },
      // Her weekly and monthly reports, one line each and never dropped: the whole of each is on its own screen.
      ...(checkLines.length ? [{ title: "Weekly checks", items: checkLines, empty: null }] : []),
      ...(monday && weeklyLines.length ? [{ title: "Your week", items: weeklyLines, empty: null }] : []),
      ...(openLoopsSection ? [openLoopsSection] : []),
      ...(decidedOneLine ? [decidedOneLine] : []),
      ...(lifeSection ? [lifeSection] : []),
      ...(hoursSection ? [hoursSection] : []),
      ...(searchWatchSection ? [searchWatchSection] : []),
      ...(pnpInboxSection ? [pnpInboxSection] : []),
      ...(mentionsSection ? [mentionsSection] : []),
      ...(growthDailySection ? [growthDailySection] : []),
      ...(weeklyBriefingSection ? [weeklyBriefingSection] : []),
      ...(growthSection ? [growthSection] : []),
      { title: "Catch up with", cards: catchCards, items: catchLines, empty: null },
      // Her own to-dos (owner, 26 Oct 2026): told once, then Mondays or two days before a date. Reply
      // "add to my list: …" or "done: …" to change it.
      ...(yours.length ? [{ title: "Yours this week", note: "Reply \"add to my list: …\" or \"done: …\" to change it.", items: yours.map((i) => `${i.what}${i.due_on ? ` (by ${dayWords(i.due_on, { weekday: false })})` : ""}`), empty: null }] : []),
      ...(weekAhead ? [weekAhead] : []),
      // Monday's growth table (1 Jan 2027): this week against last, per live business (growth/weekNumbers.mjs).
      ...(monday && data.weekNumbers ? [weekSection(data.weekNumbers)] : []),
      // Valerie's list only when it holds something. A feed that did not load is the team's fix job
      // (main), never a line here; Valerie still gets her own copy at 7 am.
      ...(val?.length ? [{ title: "Porch & Party: To do for Valerie", note: `From the Porch & Party site at ${timeOf(now, data.ownerTz)}. Valerie gets her own copy at 7 am CT.`, boxed: true, items: val, empty: null }] : []),
    ],
    footerLinks: [{ label: "Open your day ›", url: ORIGIN }, ...(briefTopReady ? [{ label: "Read the full briefing →", url: BRIEFING_URL }] : data.briefing ? [{ label: "Read the last briefing →", url: BRIEFING_URL }] : [])],
    footer: 'Reply to change anything, for example "move the intro to Monday".',
    postscript: ps,
    refs: [`yd_${today.replace(/-/g, "")}`],
  });
  const bytes = (l) => Buffer.byteLength(l.html, "utf8");
  let laid = lay();
  const cuts = [];
  for (const [name, opts] of CUT_ORDER) {
    if (bytes(laid) <= EMAIL_HTML_BUDGET) break;
    laid = lay(opts);
    cuts.push(name);
  }

  const digest = {
    day: today, subject: laid.subject, built_at: new Date(now).toISOString(),
    // `key` rides along so her "N: …" reply reaches the card it numbers (src/worker/boss/lp/decideReply.ts).
    decide: decide.map(({ id, key, title, body, details, draft, buttons, plan, from, screen }) => ({ id, key: key ?? null, title, body: body ?? "", details: details ?? [], draft: draft ?? null, buttons, plan: plan ?? null, from: from ?? "boss", screen })),
    deals: deals.map(({ id, company, side, size, price, structure, from, when, received_on, url, screen }) => ({ id, company, side, size, price: price ?? "—", structure: structure ?? "—", from, when, received_on: received_on ?? null, email_url: /^https:\/\/mail\.google\.com\//.test(String(url ?? "")) ? url : null, screen })),
    found: found.map(({ id, text, links, deal, holders, screen }) => ({ id, text, links: links ?? [], deal: deal ?? null, holders, screen })),
    found_grid: foundGrid,
    done: done.map(({ id, text, full, links, screen }) => ({ id, text: full ?? text, links: links ?? [], screen })),
    // `key` rides here too: a thin line is still a reminder about that person (lp/reminders.ts counts it).
    // The whole preview rides along, so its screen shows what the email said (18 Nov 2026: "Open ›" opened nothing).
    still_yours: stillYours.map((d) => ({ id: d.id, key: d.key ?? null, title: d.title, line: d.thin, body: stillPreview(d), screen: d.screen })),
    // What its own check says is fine again, so Today and World drop it too (today/waiting.ts).
    settled: [...settled],
    drops,
    catchups: catchCards.map(({ id, title, body, details, draft, buttons, screen }) => ({ id, title, body: body ?? "", details: details ?? [], draft: draft ?? null, buttons, screen })),
    briefing: raw ? { for_day: data.briefing.for_day, top: raw.map((l) => proseText(proseRuns(l)).replace(/⁣/g, "")) } : null,
    prospects: data.prospects ? { items: (prospects?.items ?? []).map((i) => (typeof i === "string" ? i : i.text)), sent: (data.prospects?.sent ?? []).map((r) => ({ name: r.name, firm: r.firm, email: r.email, touch: r.touch_no, sent_at: r.sent_at, subject: r.sent_subject ?? r.subject, body: r.body ?? null })) } : null,
    eightraise: ps,
  };
  // What this email told her, so tomorrow's says it once more at most as a thin line (morningMemory.mjs).
  const memory = { gratitude: [...(data.told?.gratitude ?? []).filter((h) => h.day >= addDays(today, -60) && h.day !== today), ...(grat ? [{ day: today, sentence: grat.sentence, theme: grat.theme }] : [])], decide: repeats.memory, done: [...new Set([...(data.told?.done ?? []), ...doneOnce.keys])].slice(-500), still: stillSeen.memory, loops: olSeen.memory };
  // Received is what the producer handed over, before any filter here; shown is what the email carries.
  // Only a deliberate rule excuses the difference: a TEST, a quieted person, her own drop.
  const repliesLeftOff = repliesNotCarried(data.morning?.agent_replies?.decide, digest, {
    toldBefore: data.told?.decide ?? {},
    excused: (d) => isTest(d) || isQuiet(d) || isGone(itemId("decide", d.key), d.fresh_at),
  });
  return { ...laid, dropped, digest, cuts, repliesLeftOff, bytes: bytes(laid), memory, yoursTold: yours.map((i) => i.id), teamNotes: notReported ? [notReported] : [],
    // Mondays only: what the run says about the week-ahead section (`sayWeekAhead`).
    weekAhead: monday ? { lines: weekAhead?.items.length ?? 0, broke: weekAheadBroke } : null };
}

/**
 * THE MONDAY RUN SAYS WHETHER THE WEEK AHEAD WAS BUILT (the check on #1222, 29 Dec 2026). A section that breaks
 * never holds the email, but a green run must not stand for it: the run ends failed, by name. Counts only,
 * never a line of the section.
 */
export function sayWeekAhead(report, out = console, proc = process) {
  if (!report) return;
  if (!report.broke) { out.log(`your-day: week ahead: ${report.lines} lines`); return; }
  out.error(`NAMED STOP [WEEK_AHEAD_NOT_BUILT] the email went without the week ahead; ${report.earlier ? "the log of the run that sent it" : "this log"} says why${report.earlier ? "" : " above"}`);
  proc.exitCode = 1;
}

/**
 * THE DAY'S SENT MARKER KEEPS WHAT THE SEND LACKED (30 Dec 2026: a red Monday run was hidden by the next
 * tick's "already sent" ending ok). A broken week ahead is written into the marker, and every later run that
 * finds it stays failed until a run sends an email that is not missing it.
 */
export function markSent(marker, now, weekAhead) {
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, [new Date(now).toISOString(), ...(weekAhead?.broke ? ["WEEK_AHEAD_NOT_BUILT"] : [])].join("\n"));
}

/** The later tick's answer. A marker that cannot be read throws: the run fails, never ok. */
export function alreadySent(marker, day, out = console, proc = process) {
  const kept = fs.readFileSync(marker, "utf8").split("\n");
  out.log(`your-day: already sent for ${day}`);
  out.log(owedLines(1, "emails sent"));
  out.log(outputLine(1, "emails sent"));
  if (kept.includes("WEEK_AHEAD_NOT_BUILT")) sayWeekAhead({ broke: true, earlier: true }, out, proc);
}

/**
 * What her reply carries to Simone's task. Her reply's task runs on a model, so the calendar (meeting
 * titles and the people in them) stays out of it. Everything else is Boss OS's own rows, the section
 * files and Valerie's list.
 */
/** A held reply on one line, every word kept. */
export const oneLine = (t) => String(t ?? "").split(/\n+/).map((l) => l.trim()).filter(Boolean).join(" ");

/**
 * THE CARRY-OVER IN THE EMAIL (owner, Today v4, 31 Oct 2026): every Decide item Boss OS still holds
 * as unanswered (`/practice/waiting`, src/worker/boss/today/waiting.ts) and that this morning's
 * producers did not send again is one thin "Still yours to answer" line, "waiting N days" from the
 * morning it first appeared. Pure, so it is pinned (tests/boss/todayV4.test.ts).
 */
/**
 * A DECISION'S LINKS (owner, 18 Nov 2026: "Two links per decision (Send as is, Change it), not
 * five"). A card with a held reply: Send as is, and Change it on the card's own screen (which holds
 * their email and the edit). Any other card: its own two answers at most, and Open › to its screen.
 * "Drop for good" is added by the caller. Pure.
 */
export function cardButtons(buttons, screen) {
  const list = buttons ?? [];
  const send = list.find((b) => /^send as is$/i.test(String(b.label ?? "")));
  if (send) return [send, { label: "Change it", url: screen }];
  const own = list.filter((b) => !/^(?:see everything|open their email|open their thread|open the thread|open ›|change it|edit in gmail)/i.test(String(b.label ?? ""))).slice(0, 2);
  return [...own, { label: "Open ›", url: screen }];
}

/** Who a card is about: its LP row id from the key, else the person's name from the title. */
const personOf = (d) => /^(?:lp|lp-again|lpnudge):(.+)$/.exec(String(d.key ?? ""))?.[1]
  ?? (/^(?:Still yours to answer:\s*)?(?:Waiting \d+ days?:\s*)?(?:No answer in \d+ days: nudge |Answer |Reply to |Nudge )?([A-Z][\w'’-]+ [A-Z][\w'’-]+)/.exec(String(d.title ?? ""))?.[1]?.toLowerCase() ?? null);
/** Yours to answer beats a nudge: they wrote last, so the turn is hers (18 Nov 2026). */
const TURN_RANK = (d) => (/^lpnudge:/.test(String(d.key ?? "")) || /\bnudge\b/i.test(String(d.title ?? "")) ? 0 : 1);
/**
 * ONE PERSON, ONE LINE, THE TRUE TURN (owner, 18 Nov 2026: the same person was "Still yours to answer"
 * and "No answer in 7 days: nudge?" in one email). Rows about the same person collapse to the one
 * whose turn is true: their newer message makes it hers. Pure.
 */
export function onePerPerson(rows) {
  const out = [];
  const by = new Map();
  for (const d of rows ?? []) {
    const p = personOf(d);
    if (!p) { out.push(d); continue; }
    const had = by.get(p);
    if (!had) { by.set(p, d); out.push(d); continue; }
    if (TURN_RANK(d) > TURN_RANK(had)) { out[out.indexOf(had)] = d; by.set(p, d); }
  }
  return out;
}

/**
 * A STILL-YOURS LINE IS A PREVIEW (owner, 18 Nov 2026): who they are, what they last said in one
 * line, whose turn it is, and how long — the day count saying which way ("they've waited 3 days",
 * "you've waited 3 days"). Pure.
 */
/**
 * A CARD TITLE SAID AS A TOPIC (23 Nov 2026 live read of the Monday email: "answer decision 1 (No
 * answer in 9 days)", "nudge Sami Ahmed?. … you've waited 2 days" beside the title's own 9, and "Go?
 * Flood Mason/Spry Intro." with no verb). A leading day count is lifted out as `days` (the true wait),
 * "Go? X" becomes a question. Pure.
 */
export function cardTopic(title) {
  let topic = String(title ?? "").replace(/\s+/g, " ").trim().replace(/^Still yours to answer:\s*/i, "");
  let days = null;
  const lead = /^(?:no answer|no reply|waiting)(?: in| for)? (\d+) days?:\s*/i.exec(topic);
  if (lead) { days = Number(lead[1]); topic = topic.slice(lead[0].length); }
  const go = /^Go\?\s+(.+)$/.exec(topic);
  if (go) topic = `Going to ${go[1].replace(/[.?!]+$/, "")}?`;
  return { topic, days };
}
/**
 * The outside grader's line for this morning. `rows` is its morning section, told or not: null = Boss OS did not
 * answer, [] = it has never reported: the daily check judges a job only once it has run, so this line is what says a
 * grader that never started. Yesterday's is never shown as today's.
 */
export function agentCheckLine(rows, now = Date.now()) {
  if (rows === null) return { line: "Agent check: could not check (Boss OS did not answer).", red: false };
  const body = rows[0]?.body;
  const day = (at) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  if (!body?.lines?.[0] || !Date.parse(body.at) || day(Date.parse(body.at)) !== day(now)) return { line: "Agent check: could not check (no result this morning).", red: false };
  return { line: String(body.lines[0].text ?? body.lines[0]), red: body.red === true };
}

/** A sentence ends once: "…Ahmed?" is never followed by a full stop. */
const endOnce = (t) => (/[.?!…”"]$/.test(t) ? t : `${t}.`);

/** An approval still waiting says what a yes does, from its own summary's first line; with none, it says it is a yes or no. */
export function approvalAsk(d, approvals = []) {
  const a = (approvals ?? []).find((x) => `approval:${x?.id}` === String(d.key));
  const what = String(a?.summary ?? "").split(/\n/)[0].split(/[:.]/)[0].trim();
  const days = d.days ?? 0;
  return `Yes or no: ${cardTopic(d.title).topic.trim().replace(/[.?!]+$/, "")}${what && what.length < 90 ? ` (${what})` : ""}. Waiting ${days} day${days === 1 ? "" : "s"}.`;
}

export function stillPreview(d) {
  const { topic, days: lifted } = cardTopic(String(d.title ?? d.thin ?? "").replace(/\s*·.*$/, ""));
  const title = topic.trim();
  const days = lifted ?? Number(/(\d+) days?/.exec(String(d.thin ?? ""))?.[1] ?? d.days ?? 0);
  const who = /^Who:\s*([^.]+)/.exec(String(d.body ?? ""))?.[1]?.trim() ?? null;
  const said = (d.details ?? []).map((x) => /^What they wrote:\s*(.+)$/.exec(String(x))?.[1]).find(Boolean) ?? null;
  const theirs = TURN_RANK(d) === 0;
  const unsure = /^Check first:/.test(title) ? " We could not confirm who sent it, so check before you answer." : "";
  const n = `${days} day${days === 1 ? "" : "s"}`;
  const turn = theirs ? `Their turn: you've waited ${n}` : `Your turn: they've waited ${n}`;
  const saidLine = said ? ` Last said: ${endOnce(said.length > 140 ? `${said.slice(0, 137).replace(/\s+\S*$/, "")}…”` : said)}` : "";
  return `${endOnce(`${title}${who ? ` (${who})` : ""}`)}${saidLine} ${turn}.${unsure}`;
}

/** Collapse dated business-map keys (`map:ket:2026-12-11` → `map:ket`) so the same map decision never repeats across days. Pure. */
export function canonicalDecisionKey(key) {
  const k = String(key ?? "").trim().toLowerCase();
  if (!k) return null;
  const m = /^map:([^:]+):\d{4}-\d{2}-\d{2}$/.exec(k);
  return m ? `map:${m[1]}` : k;
}

/** Normalize a decision or open-loop title for cross-section deduplication. Pure. */
export function normalizedDecisionTitle(title) {
  return String(title ?? "")
    .replace(/^Still yours to answer:\s*/i, "")
    .replace(/^Waiting \d+ days?:\s*/i, "")
    .replace(/\s*·\s*(?:waiting\s+)?\d+\s+days?.*$/i, "")
    .replace(/\s*\(due [^)]+\)\.\s*Did this happen\?$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function loopIdOf(item) {
  if (typeof item?.loop_id === "string" && item.loop_id) return item.loop_id;
  for (const link of [...(item?.links ?? []), ...(item?.buttons ?? [])]) {
    const m = /[?&]loop=([^&]+)/.exec(String(link?.url ?? ""));
    if (m) return decodeURIComponent(m[1]);
  }
  const m = /\b(olp_[a-z0-9]+)\b/i.exec(String(item?.key ?? item?.id ?? ""));
  return m ? m[1] : null;
}

export function carriedLines(carried, { shown = new Set(), keys = new Set(), titles = new Set(), loopIds = new Set(), today }) {
  const seenIds = new Set(shown);
  const seenKeys = new Set([...keys].map(canonicalDecisionKey).filter(Boolean));
  const seenTitles = new Set([...titles].map(normalizedDecisionTitle).filter(Boolean));
  const seenLoops = new Set([...loopIds].filter(Boolean));
  const out = [];
  for (const c of carried ?? []) {
    if (!c?.id || seenIds.has(c.id)) continue;
    if (!String(c.title ?? "").trim()) {
      console.error(`your-day: NAMED SKIP [STILL_YOURS_NO_TITLE] the carried row ${c.id} has no title, so it was left out of the email; it stays on Today`);
      continue;
    }
    const ck = canonicalDecisionKey(c.key);
    const ct = normalizedDecisionTitle(c.title);
    const cl = loopIdOf(c);
    if ((ck && seenKeys.has(ck)) || (cl && seenLoops.has(cl)) || (ct && seenTitles.has(ct))) continue;
    seenIds.add(c.id);
    if (ck) seenKeys.add(ck);
    if (cl) seenLoops.add(cl);
    if (ct) seenTitles.add(ct);
    out.push({
      id: c.id, key: c.key ?? null, title: c.title, body: c.body ?? "", days: c.days ?? 0, screen: `${ORIGIN}/?waiting=${encodeURIComponent(c.id)}`,
      thin: `Still yours to answer: ${c.title} · waiting ${c.days} day${c.days === 1 ? "" : "s"}`,
      buttons: [], first_day: c.first_day ?? today,
    });
  }
  return out;
}

/**
 * A task Boss OS opened to repair itself (input.origin "repair"). A dated waiting-on check-in is not:
 * its result can need her own account (the Friday unsubscribe taps in her personal Gmail). Pure.
 */
export function isRepairTask(t) {
  let input = {};
  try { input = typeof t?.input === "string" ? JSON.parse(t.input) : (t?.input ?? {}); } catch { input = {}; }
  return input?.origin === "repair" && input?.repair_kind !== "waiting_on";
}

/** A job the team started (a repair, a duty's run, Danielle's desk), not one she asked for. Pure. */
export function isTeamJob(t) {
  let input = {};
  try { input = typeof t?.input === "string" ? JSON.parse(t.input) : (t?.input ?? {}); } catch { input = {}; }
  if (typeof input?.from === "string" && input.from.includes("@") && input.origin !== "repair") return false;
  return t?.employee_id === "emp_repo" || input?.origin === "repair" || input?.delivers !== undefined || input?.duty_id !== undefined;
}

export function replyContext(text) {
  return String(text).split("\n").map((line) => line.replace(/\s*On your calendar: .*$/, "")).join("\n");
}

// ─── Reading ───────────────────────────────────────────────────────────────────

export async function session() {
  if (!process.env.BOSS_PASSCODE) throw new Error("NAMED STOP [NO_PASSCODE] run through the vault: npm run your-day");
  const u = await fetch(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }) });
  if (!u.ok) throw new Error(`NAMED STOP [UNLOCK_FAILED] Boss OS refused the passcode (${u.status})`);
  const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
  const get = async (p) => { const r = await fetch(`${ORIGIN}/api/boss${p}`, { headers: { cookie } }); if (!r.ok) throw new Error(`${p} → ${r.status}`); return (await r.json()).data; };
  const post = async (p, body) => { const r = await fetch(`${ORIGIN}/api/boss${p}`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`${p} → ${r.status}`); return (await r.json()).data; };
  return { get, post };
}

const briefingOf = (today) => today.blocks.find((b) => b.key === "executive_briefing")?.content ?? null;
const lawOf = (today) => today.blocks.find((b) => b.key === "coaching_focus")?.content?.law ?? null;

/**
 * TODAY'S LAW, THE EMAIL'S FIRST LINE (owner approved the new Today, 31 Oct 2026: "the law in the
 * morning email's first line"). The same law as the bold card on Today, read from the same block.
 * `null` when the coaching focus did not load: the email then opens as it always did.
 */
/** The most open-loop rows the morning email shows; the rest is one "See all ›" line. */
export const MAX_OPEN_LOOP_LINES = 5;

export function lawLine(law) {
  if (!law?.n || !law?.title || !law?.text) return null;
  // One line, the same shape every day: the law's name and its words (owner, 18 Nov 2026).
  return `Law ${law.n}, ${law.title}: "${law.text}"`;
}

export async function read(api, now) {
  // Read first: a missing address setting stops this by name before anything is read or written.
  const herAddresses = addressList(`${ownerTo()},${process.env.BOSS_HER_ADDRESSES ?? `sequoia@westpeek.ventures,${brokerageMailbox()}`}`);
  const [today, diary, tasks, approvals, rc] = await Promise.all([api.get("/today"), api.get("/diary"), api.get("/tasks"), api.get("/approvals"), api.get("/repo-changes")]);
  // Every job still held, however old: the list above is the newest 100 only, so a held job older
  // than that had no card and no repair (13 Nov 2026).
  const held = await api.get("/tasks?status=awaiting_approval").catch((e) => { console.error(`your-day: the held jobs were not read (${e.message})`); return []; });
  const seenTasks = new Set(tasks.map((t) => t.id));
  for (const t of held ?? []) if (!seenTasks.has(t.id)) { seenTasks.add(t.id); tasks.push(t); }
  // Every open job, for the waiting-draft count. Kept apart from `tasks`, so no other line changes.
  const openJobs = await Promise.all([api.get("/tasks?status=queued"), api.get("/tasks?status=running")]).then(([q, r]) => [...(q ?? []), ...(r ?? [])])
    .catch((e) => { console.error(`your-day: the open jobs were not read (${e.message})`); return null; });
  const withDue = tasks.map((t) => { let input = {}; try { input = typeof t.input === "string" ? JSON.parse(t.input) : (t.input ?? {}); } catch { input = {}; } return { ...t, due: input?.due ?? null }; });
  // The bounce agent's last day (rule 4): one "done" line. A failed read is said in the log, not to her.
  const bounceFixes = await api.get("/outreach/bounce-fixes").catch((e) => { console.error(`your-day: bounce fixes not read (${e.message})`); return null; });
  // The channel's comment digests: what a comment task is about, and the ones Monique left alone.
  const prospects = await api.get(`/lp/prospects/activity?since=${now - 30 * 3_600_000}`).catch((e) => { console.error(`your-day: prospect activity not read (${e.message})`); return null; });
  const spirit = await api.get("/spirit/day").catch((e) => { console.error(`your-day: spirit day not read (${e.message})`); return null; });
  const practiceWeek = await api.get("/spirit/practice-week").catch(() => null);
  const lapse = await api.get("/practice/lapse-line").catch((e) => { console.error(`your-day: the practice streak not read (${e.message})`); return null; });
  // A stalled job (src/shared/boss/duties/stall.mjs): a red line at the very top until its Open Loops row clears.
  const stalls = await api.get("/open-loops").then((d) => stallBanners(d?.loops, { origin: ORIGIN })).catch((e) => { console.error(`your-day: stalled jobs not read (${e.message})`); return stallBanners(null, { origin: ORIGIN }); });
  const missedDays = Number.isInteger(lapse?.missed) ? lapse.missed : null;
  const waiting = await api.get("/waiting-on").then((d) => d?.items ?? []).catch((e) => { console.error(`your-day: the waiting-on register not read (${e.message})`); return []; });
  // Every unanswered Decide item from earlier mornings (Today v4: they never drop off), with one-tap send.
  const quietPeople = await api.get("/lp/replies").then((d) => (d.rows ?? []).filter((r) => r.quiet));
  const carried = await api.get("/practice/waiting").then((d) => d?.items ?? []).catch((e) => { console.error(`your-day: the carried decisions not read (${e.message})`); return []; });
  const commentWatch = await api.get("/comment-watch-items").then((d) => d?.digests ?? []).catch((e) => { console.error(`your-day: comment digests not read (${e.message})`); return []; });
  // Brains (31 Oct 2026): Monday's one-line check and, on the 1st, the scoreboard grid.
  const brainsCheck = await api.get("/brains/cohesion").catch((e) => { console.error(`your-day: brains check not read (${e.message})`); return null; });
  // Monique's Time-2-Read groups (31 Oct 2026): Monday's one line.
  const t2rGroups = await api.get("/t2r-groups/summary").catch((e) => { console.error(`your-day: t2r groups not read (${e.message})`); return null; });
  const quality = await api.get("/quality/drift").catch((e) => { console.error(`your-day: the quality check not read (${e.message})`); return null; });
  const scoreboard = await api.get("/brains/scoreboard").then((d) => d?.rows ?? null).catch((e) => { console.error(`your-day: scoreboard not read (${e.message})`); return null; });
  // The sections live in Boss OS (1 Nov 2026, so cloud producers reach the email); the Mac files are
  // the cutover fallback, newer copy wins per section. A store that cannot be read leaves the files.
  const store = await api.get("/morning/sections").then((d) => d?.rows ?? []).catch((e) => { console.error(`your-day: the morning sections in Boss OS not read (${e.message}); the Mac files only`); return null; });
  const { sections, skipped } = readMorningSections({ now, store });
  for (const s of skipped) console.error(`your-day: morning section skipped — ${s}`);
  // A section expected today that did not report in is said in one line and repaired (rule 0).
  const reported = sectionsNotReported(sections, { weekday: parts(now).weekday, now });
  for (const m of reported.missing) console.error(`your-day: morning section not reported in — ${m.name}`);
  // Her zone for the times shown (Central when unread: never a guess).
  const ownerTz = await api.get("/system/owner-timezone").then((d) => d?.tz ?? null).catch((e) => { console.error(`your-day: her time zone not read (${e.message}); times in Central`); return null; });
  // Job 6: an approval whose task is older than the newest 100 is read by id, so a repair's approval is known as one.
  const known = new Set(tasks.map((t) => t.id));
  const approvalTasks = (await Promise.all([...new Set((approvals ?? []).map(approvalTaskId).filter((id) => id && !known.has(id)))].slice(0, 100)
    .map((id) => api.get(`/tasks/${encodeURIComponent(id)}`).then((d) => d?.task ?? null).catch((e) => { console.error(`your-day: the task behind an approval was not read (${e.message})`); return null; })))).filter(Boolean);
  // Her calendars themselves (both Workspace calendars and the feeds), for the calendar line: the real
  // title, the real guests and her own answer (18 Nov 2026). Not read = the diary, as before.
  const { readAllCalendars } = await import("./calendar-sync.mjs");
  // Monday reads the whole week for the week ahead; its own facts come from Boss OS, and an unread
  // one is said in that section.
  const monday = parts(now).weekday === "Monday";
  const weekAhead = monday ? await api.get("/morning/week-ahead").catch((e) => { console.error(`your-day: the week ahead was not read (${e.message})`); return null; }) : null;
  const cal = await readAllCalendars({ horizonDays: monday ? 8 : 2, now }).catch((e) => { console.error(`your-day: her calendars not read (${e.message}); the diary only`); return null; });
  const calendar = cal && cal.read > 0 ? cal.events : null;
  const calendarFailed = cal?.failed ?? 0;
  // The companies now public, learning from today's briefing first (18 Nov 2026).
  let publicNames = publicList(await api.get("/capital/public").then((d) => d?.companies ?? null).catch((e) => { console.error(`your-day: the public-company list not read (${e.message}); the seed only`); return null; }));
  for (const p of publicFromBriefing(briefingOf(today), publicNames)) {
    const r = await api.post("/capital/public", { company: p.company, via: "briefing", evidence: `${dayOf(now)}: ${p.evidence}`, since: dayOf(now) }).catch((e) => { console.error(`your-day: ${p.company} is public per the briefing but was not recorded (${e.message})`); return null; });
    publicNames = r?.companies ? publicList(r.companies) : [...publicNames, { company: p.company }];
    console.log(`your-day: marked public from the briefing: ${p.company}`);
  }
  // The LP rows (every one), so a client's outreach thread is never on her answer list.
  const lpRows = await api.get("/lp/replies").then((d) => d?.rows ?? []).catch(() => []);
  const prospectRows = await api.get("/lp/prospects").then((d) => d?.rows ?? []).catch(() => []);
  // What she dropped for good (decide_dismissed), so nothing dropped comes back.
  const dropped = await api.get("/morning/dropped").then((d) => d?.rows ?? []).catch((e) => { console.error(`your-day: the dropped items not read (${e.message})`); return []; });
  // Her own gratitude list (her replies "grateful for …", kept in the personal brain) and today's gate.
  const personal = await api.get("/brains/personal").catch((e) => { console.error(`your-day: the personal brain not read (${e.message})`); return null; });
  const gratitudeList = gratitudeFromBrain(personal?.body_md ?? "");
  const pressure = coachPressure(personal?.body_md ?? "");
  const gateDone = Boolean(today?.day?.morning_completed_at);
  return { agentCheck: agentCheckLine(await api.get("/morning/sections?section=agents").then((d) => d?.rows ?? []).catch((e) => { console.error(`your-day: the agent check not read (${e.message})`); return null; }), now), fullAgentsMissing: missingCapabilities(), stallBanners: stalls, weekAhead, calendarFailed, pressure, gratitudeList, gateDone, missedDays, publicNames, lpRows, prospectRows, dropped, calendar, herAddresses, approvalTasks, openJobs, ownerTz, quietPeople, brainsCheck, t2rGroups, quality, scoreboard, diary: diary?.rows ?? null, tasks: withDue, approvals, repoChanges: rc?.items ?? [], briefing: briefingOf(today), law: lawOf(today), bounceFixes, commentWatch, prospects, spirit, practiceWeek, waiting, carried, morning: reported.sections, notReported: reported.missing };
}

export async function feedOf(range) {
  if (!process.env.PNP_OWNER_FEED_TOKEN) return { feed: null, error: "the feed key is not in the vault" };
  const r = await fetch(`${FEED}?range=${range}`, { headers: { authorization: `Bearer ${process.env.PNP_OWNER_FEED_TOKEN}` } }).catch((e) => ({ ok: false, status: String(e?.message ?? e) }));
  return r.ok ? { feed: await r.json() } : { feed: null, error: `the site answered ${r.status}` };
}

/** A source that did not load is the team's job, never her email (rule 3). Best effort, logged. */
/** A repair Boss OS opens itself: Danielle builds and lands it without asking her (25 Oct 2026). */
async function fixJob(api, title, prompt, kind = "self_repair", about = {}) {
  try { await api.post("/tasks", { title, lane: "ops", employee_id: "emp_repo", input: { origin: "repair", repair_kind: kind, repair_target: "seq23/boss-os", ...about, prompt: `seq23/boss-os — ${prompt}` } }); console.log(`your-day: fix job opened — ${title}`); }
  catch (e) { console.error(`your-day: the fix job "${title}" was not opened (${e.message})`); }
}

/**
 * ONE REPAIR PER SECTION THAT DID NOT REPORT IN (rule 0, 1 Nov 2026), none while one for it is still
 * open, so a job broken for days is one repair, not one a morning. Pure.
 */
export function notReportedRepairs(missing, tasks = []) {
  const open = new Set((tasks ?? []).filter((t) => OPEN.has(t.status)).map((t) => t.title));
  return (missing ?? []).map((m) => ({
    title: `The morning section "${m.name}" did not report in`,
    prompt: `the section "${m.name}" (${m.label}) was expected in Simone's morning email today and Boss OS held no copy written in the last 24 hours (src/shared/boss/mail/morningSections.mjs MORNING_SECTION_SPECS). Its producer did not run, failed, or its post to /api/boss/morning/sections failed. Read the producer's log (on her Mac: ~/Library/Logs/boss-duty/ for a local_job's own dated run, ~/Library/Logs/boss-agent/ for the launchd chain it ran inside; in the cloud: the job's private R2 log), fix the cause at source, and run it again.`,
  })).filter((r) => !open.has(r.title));
}

/**
 * ONE REPAIR FOR REPLIES LEFT OFF THE MORNING (27 Dec 2026), none while one is open. Counts only: the
 * prompt names no office and carries nobody's words. Pure.
 */
export function replyLeftOffRepairs(left, tasks = []) {
  const title = "Office replies were left off the morning email";
  if (!left?.length || (tasks ?? []).some((t) => OPEN.has(t.status) && t.title === title)) return [];
  return [{ title, prompt: `${left.length} stored office reply card(s) (the agent_replies morning section) were neither on today's morning email, on an earlier one, nor dropped by the owner. Find which filter or fold in scripts/ops/your-day.mjs buildDay left them off, fix it at source with a test, and make sure the next morning carries them.` }];
}

/** ONE repair per self-started job held for a word nobody asked her for, none while one for it is open. Pure. */
export function selfWaitingRepairs(waiting, tasks = []) {
  const open = new Set((tasks ?? []).filter((t) => OPEN.has(t.status)).map((t) => t.title));
  return (waiting ?? []).map((t) => ({
    title: `Unblock "${String(t.title).slice(0, 80)}": it waits for an approval nobody was asked for`,
    prompt: `the task ${t.id} ("${t.title}") sits in awaiting_approval with no approval of hers to answer (none pending, or only intake's own word-match on a duty's run), so nothing releases it and the owner is not asked. Either Boss OS started it itself (a duty's run; her ruling, 2 Nov and 13 Nov 2026: the employee takes her own default) or she already answered its approval and the task never moved. Read its task_events and its approval to see what parked it; if she approved it, do what she approved; otherwise take the default (accept the result, or run it again). Fix at source whatever left it parked (money, a send in her name, legal and invitations stay approvals).`,
  })).filter((r) => !open.has(r.title));
}

/** Keep the morning in Boss OS (one retry). `true` when it is there. */
async function postDigest(api, digest) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try { await api.post("/morning", { day: digest.day, payload: digest }); console.log(`your-day: kept the morning in Boss OS (${digest.decide.length} decisions)`); return true; }
    catch (e) { console.error(`your-day: the morning was not kept in Boss OS (attempt ${attempt}: ${e.message})`); }
  }
  return false;
}

/** The morning sections this email told her once and clears after it goes (producers that append). */
const TOLD_ONCE = ["pnp_outreach", "pnp_marketplace", "tail", "risk", "archive", "notices", "grid_repos", "businesses", "life_review", "hours", "pnp_inbox"];

async function main() {
  const DRY = process.argv.includes("--dry-run");
  const pi = process.argv.indexOf("--preview");
  const PREVIEW = pi === -1 ? null : process.argv[pi + 1];
  const FORCE = process.argv.includes("--force");
  const NOW_WAIT = process.argv.includes("--no-wait");
  const day = dayOf(Date.now());
  const marker = path.join(SENT_DIR, `sent-${day}`);
  // HER DAILY BRIEFING GOES FIRST, ON THE SAME TICKS (daily-briefing-mail.mjs): its own email, once a
  // day, whatever has happened to Simone's. A failure is named and the run fails, so it is on Kendra's list.
  if (!DRY && !PREVIEW) {
    const brief = await mailTheBriefing({ openApi: session, dir: SENT_DIR, unavailableReason: briefingUnavailableReason });
    console.log(`your-day: daily briefing ${brief.did}`);
    if (brief.stop) { console.error(brief.stop); process.exitCode = 1; }
  }
  // The count is the day's morning email: a later tick that finds it sent says 1, the floor's "it went".
  if (!DRY && !PREVIEW && !FORCE && fs.existsSync(marker)) { alreadySent(marker, day); return; }

  const api = await session();
  // Wait for Camille's briefing (lands about 07:10), sending the moment it does; 07:45 at the latest.
  const toldFile = path.join(SENT_DIR, "told.json");
  let told = { decide: {}, done: [] }; try { told = { ...told, ...JSON.parse(fs.readFileSync(toldFile, "utf8")) }; } catch { /* first run */ }
  const week = weekNumbersFor(parts(Date.now()).weekday === "Monday");
  const data = { ...(await read(api, Date.now())), told, weekNumbers: await week };
  const briefingNow = Date.now();
  const decision = briefingDecision(data.briefing, briefingNow, {
    inProgress: briefingInProgress(data.tasks, briefingNow),
  });
  /*
   * THE WAIT IS THE NEXT TICK, NEVER A SLEEP (13 Nov 2026: the 06:40 run slept an hour inside the
   * runner, holding the 07:50 safety tick behind it). While the briefing is still being written this
   * run ends by name and the next tick (job-your-day.yml: 07:10, 07:30, then 07:50, past the cap)
   * asks again; duty-run.sh reads NOT_YET as "not a run", so nothing is recorded as sent or failed.
   */
  if (decision === "wait" && !DRY && !PREVIEW && !NOW_WAIT) {
    console.log(`NAMED WAIT [BRIEFING_NOT_IN] today's briefing is still being written; the next tick sends the morning email (${morningTime(BRIEFING_CAP_MINUTE)} at the latest).`);
    process.exit(process.exitCode || NOT_YET);
  }
  const now = Date.now();
  const d = await feedOf("day");
  // The business map's own day: a pause whose day has come, or an off agent asked on her weekday (redo plan item 7).
  const email = buildDay({ ...data, feed: d.feed, feedError: d.error, mapLines: mapLinesFor(dayOf(now)) }, now);

  if (PREVIEW) {
    fs.mkdirSync(PREVIEW, { recursive: true });
    fs.writeFileSync(path.join(PREVIEW, "your-day.html"), email.html, { mode: 0o600 });
    // The preview is what ships: the gate's invisible prose marks are stripped here as at the send.
    fs.writeFileSync(path.join(PREVIEW, "your-day.txt"), `${email.subject}\n\n${email.text.replace(/\u2063/g, "")}`, { mode: 0o600 });
    fs.writeFileSync(path.join(PREVIEW, "your-day.digest.json"), JSON.stringify(email.digest, null, 2), { mode: 0o600 });
    // --post-digest: keep the morning in Boss OS too (its screens and Today), still sending nothing.
    if (process.argv.includes("--post-digest")) await postDigest(api, email.digest);
    console.log(`your-day: wrote the preview (${email.bytes} bytes${email.cuts?.length ? `, cut: ${email.cuts.join(", ")}` : ""}) to ${PREVIEW}${email.problems.length ? ` — it would be HELD: ${email.problems.join("; ")}` : ""}`);
    return;
  }
  if (DRY) { console.log(`--- ${email.subject}\n${email.text}\n${email.problems.length ? `HELD: ${email.problems.join("; ")}` : ""}`); return; }

  if (decision === "send_late") await fixJob(api, "Camille's briefing was late for the morning email", `today's executive report had not landed by ${morningTime(BRIEFING_CAP_MINUTE)}, so Simone's morning email (scripts/ops/your-day.mjs) went without it. Find why the briefing duty ran late and fix it at source.`);
  if (email.dropped.length) await fixJob(api, "A morning-email section wrote a line that is not plain", `Simone's morning email dropped these lines because they failed the plain-email check (src/shared/boss/mail/plain.mjs lineProblems): ${email.dropped.join(" | ")}. Fix the producer that wrote them (~/.boss-os/morning/<section>.json, src/shared/boss/mail/morning.mjs).`);
  // Every task that failed since yesterday is the team's to fix (its done line says so).
  const failMarks = path.join(SENT_DIR, "failed-told.json");
  let failTold = []; try { failTold = JSON.parse(fs.readFileSync(failMarks, "utf8")); } catch { failTold = []; }
  // ONE fix job per failed job family, and none while a repair for that family is still open (26 Oct 2026).
  const failedNow = failedTaskLines(data.tasks, now);
  for (const j of fixJobsToOpen(failedNow, { tasks: data.tasks, repoChanges: data.repoChanges, told: failTold, now })) {
    const t = j.task;
    await fixJob(api, `Find why "${j.family.slice(0, 60)}" failed`, `the task ${j.id} (${t?.employee_name ?? "an employee"}) failed: ${String(t?.error ?? "").slice(0, 400)}. Find the cause, fix it at source with a test, and run the job again or close it with the reason.`, "failed_task", { failed_task_id: j.id, repair_target: failedRepairTarget(t) });
  }
  failTold.push(...failedNow.map((f) => f.id));
  try { fs.mkdirSync(SENT_DIR, { recursive: true }); fs.writeFileSync(failMarks, JSON.stringify(failTold.slice(-500))); } catch { /* best effort */ }

  for (const r of notReportedRepairs(data.notReported, data.tasks)) await fixJob(api, r.title, r.prompt);
  for (const r of selfWaitingRepairs(selfStartedWaiting(data), data.tasks)) await fixJob(api, r.title, r.prompt);
  for (const r of replyLeftOffRepairs(email.repliesLeftOff, data.tasks)) {
    console.error(`NAMED STOP [REPLY_NOT_CARRIED] ${email.repliesLeftOff.length} reply card(s) are not on this morning`);
    await fixJob(api, r.title, r.prompt);
  }
  // The team's own note (a section that did not report in) is a row on ☰ More → Updates, once a day.
  for (const line of email.teamNotes ?? []) {
    await api.post("/task-notices/update", { key: `morning-not-reported-${day}`, from_name: "Simone", subject: "Not in this morning's email", body: line })
      .catch((e) => console.error(`your-day: the Updates row for "${line}" was not written: ${e?.message ?? e}`));
  }
  if (d.error) await fixJob(api, "Valerie's list did not load for the morning email", `the Porch & Party owner feed answered: ${d.error}. Simone's morning email said so in one line. Fix the read (PNP_OWNER_FEED_TOKEN, ${FEED}).`);

  // The morning goes to Boss OS FIRST: every link in the email opens one of its items, and Today
  // lists its decisions. A failed post still sends (the email carries everything) and opens a fix job.
  const kept = await postDigest(api, email.digest);
  if (!kept) await fixJob(api, "The morning email's screens were not saved", `Simone's morning email (scripts/ops/your-day.mjs) could not post its items to Boss OS (POST /morning), so its "See everything" links and Today's contract are empty for ${email.digest.day}. Find why and fix it at source (src/worker/boss/routes/morning.ts).`);
  const r = await sendAsEmployee("Simone", { to: ownerTo(), subject: email.subject, text: email.text, prelaid: email, context: replyContext(email.text), alert: "daily-email" });
  if (!r.ok) { console.log(owedLines(1, "emails sent")); console.log(outputLine(0, "emails sent")); console.error(`NAMED STOP [SEND_REFUSED] "${email.subject}" was not sent: ${r.error}`); process.exit(9); }
  console.log(`your-day: sent "${email.subject}" from ${r.from}`);
  console.log(owedLines(1, "emails sent"));
  console.log(outputLine(1, "emails sent"));
  sayWeekAhead(email.weekAhead);
  if (kept) await api.post(`/morning/${email.digest.day}/sent`, {}).catch((e) => console.error(`your-day: the morning was not marked sent (${e.message})`));
  clearToldSections(TOLD_ONCE);
  await api.post("/morning/sections/told", { sections: TOLD_ONCE }).catch((e) => console.error(`your-day: the told sections not marked in Boss OS (${e.message})`));
  for (const id of email.yoursTold ?? []) await api.post(`/waiting-on/${id}`, { told_at: now }).catch((e) => console.error(`your-day: "yours this week" not marked told (${e.message})`));
  try { fs.writeFileSync(toldFile, JSON.stringify(email.memory)); } catch (e) { console.error(`your-day: what was told was not kept (${e.message})`); }
  markSent(marker, now, email.weekAhead);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(String(err?.message ?? err)); process.exit(1); });
}
