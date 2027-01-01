/**
 * DECIDED FOR YOU — THE PURE PARTS (owner, 28 Nov 2026: "I have an central place to look for all
 * decisions you made for me (that are consequential in any way)"; her yes "yes and yes"). Shared by the
 * Worker (routes/decisions.ts, Simone's and Noelle's hooks, the morning section), the page
 * (pages/DecidedForYou.tsx) and the `npm run decided` command, so what a decision is, what her answer
 * writes into a brain and what her email says are one rule in one place. No node imports.
 *
 * What counts as consequential: docs/boss/DECIDED_FOR_YOU.md.
 */
import { dayOf } from "../schedule/clock.mjs";

export const KINDS = Object.freeze(["money", "public", "data", "account", "business-rule", "hard-to-undo", "her-taste"]);
/** The chip on each row: her words, never the code word. */
export const KIND_WORDS = Object.freeze({
  money: "Money", public: "Public", data: "People's data", account: "Account",
  "business-rule": "Business rule", "hard-to-undo": "Hard to undo", "her-taste": "Your taste",
});
export const STATUSES = Object.freeze(["standing", "changed", "undone"]);
export const SOURCES = Object.freeze(["pr", "cli", "agent"]);
export const ANSWERS = Object.freeze(["keep", "change", "undo"]);
export const PAGE_PATH = "/?tab=decided";
export const ALL = "all";
/** "all" decisions are her own rulings: their answer goes into the personal brain. */
export const brainFor = (business) => (business === ALL ? "personal" : business);
/**
 * THE FUND STAYS IN WEST PEEK OS. Boss OS has no masking (her ruling 24 Nov 2026), and fund text (LP
 * names, deal terms) is masked only by West Peek OS's router; so a West Peek Ventures decision is refused
 * here by name, never stored unmasked.
 */
export const FUND_SLUG = "west-peek-ventures";
export const FUND_REFUSED = "FUND_DECISION_REFUSED";
export const SECTION = "Settled decisions";
export const MAX_EMAIL_LINES = 5;

const LIMIT = Object.freeze({ by: 40, what: 300, why: 600, alternatives: 600, undo: 400, link: 500, source_ref: 300 });
const LINK_RE = /^https:\/\/\S+$/;
const BY_RE = /^[A-Za-z][A-Za-z0-9 ._-]*$/;
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** What is wrong with a decision as sent, by name. `[]` means it can be stored. Pure. */
export function decisionProblems(b, { slugs = [] } = {}) {
  if (!b || typeof b !== "object") return ["not an object"];
  const p = [];
  const need = (k, words) => { const v = str(b[k]); if (!v || v.length > LIMIT[k]) p.push(`${k} is ${words}, up to ${LIMIT[k]} characters`); };
  need("by", "who decided (coordinator, builder, Simone, Noelle…)");
  if (str(b.by) && !BY_RE.test(str(b.by))) p.push("by is a name: letters, digits, spaces, . _ -");
  need("what", "what was decided, one plain sentence");
  need("why", "why it was decided");
  need("undo", "how to undo it");
  need("source_ref", "the caller's own id for this decision (a retry sends the same one)");
  if (!KINDS.includes(b.kind)) p.push(`kind is one of ${KINDS.join(", ")}`);
  if (!SOURCES.includes(b.source)) p.push(`source is one of ${SOURCES.join(", ")}`);
  const business = b.business ?? ALL;
  if (business === FUND_SLUG) p.push(`NAMED STOP [${FUND_REFUSED}] West Peek Ventures decisions stay in West Peek OS, where fund text is masked; Boss OS never stores them`);
  else if (business !== ALL && !slugs.includes(business)) p.push(`business is "all" or a brain: ${slugs.join(", ")}`);
  if (b.alternatives != null && b.alternatives !== "" && (typeof b.alternatives !== "string" || b.alternatives.length > LIMIT.alternatives)) p.push(`alternatives is plain words, up to ${LIMIT.alternatives} characters`);
  if (b.link != null && b.link !== "" && !(typeof b.link === "string" && LINK_RE.test(b.link) && b.link.length <= LIMIT.link)) p.push("link is an https:// address");
  if (b.at != null && !(Number.isSafeInteger(b.at) && b.at > 0)) p.push("at is a time in milliseconds");
  return p;
}

/** The row to store, trimmed. Call only after decisionProblems() is empty. `now` caps a future `at`. Pure. */
export function cleanDecision(b, now = Date.now()) {
  return {
    at: Number.isSafeInteger(b.at) && b.at > 0 ? Math.min(b.at, now) : now,
    by: str(b.by), business: b.business ?? ALL, what: str(b.what), why: str(b.why),
    alternatives: str(b.alternatives) || null, undo: str(b.undo), kind: b.kind,
    link: str(b.link) || null, source: b.source, source_ref: str(b.source_ref),
  };
}

/**
 * Her answer as sent: { answer: "keep" } · { answer: "change", text } · { answer: "undo" }.
 * Returns { answer, text } or { problem }. Pure.
 */
export function readAnswer(b) {
  const answer = b?.answer;
  if (!ANSWERS.includes(answer)) return { problem: 'answer is "keep", "change" or "undo"' };
  const text = str(b?.text);
  if (answer === "change" && !text) return { problem: "Say what it should be instead" };
  if (text.length > 600) return { problem: "Keep the change to 600 characters" };
  return { answer, text: answer === "change" ? text : (text || null) };
}

/** What her answer stores in her_answer. Pure. */
export const herAnswerWords = ({ answer, text }) => (answer === "change" ? `change: ${text}` : text ? `${answer}: ${text}` : answer);
/** The status her answer leaves. "keep" leaves it standing (she can still undo it later). Pure. */
export const statusAfter = (answer) => (answer === "change" ? "changed" : answer === "undo" ? "undone" : "standing");

/** "Sat 28 Nov" for a timestamp, in Central. Pure. */
export function dayWordsAt(at) {
  const d = dayOf(at);
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
}

/**
 * THE DATED SETTLED-DECISIONS LINE her change or undo writes into the decision's brain, in the brains'
 * own shape (`- YYYY-MM-DD — decision — why`). Carries the decision's id, so a retry finds it already
 * written and never writes it twice (`alreadyWritten`). Pure.
 */
export function settledLine(d, { answer, text }, now = Date.now()) {
  const day = dayOf(now);
  const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  const decided = `${one(d.by)} decided "${one(d.what)}" on ${dayWordsAt(d.at)}`;
  const body = answer === "change"
    ? `Changed: ${one(text)} — her answer on Decided for you; ${decided}`
    : `Undo: ${one(d.what)} — her answer on Decided for you${text ? ` ("${one(text)}")` : ""}; ${decided}`;
  return `- ${day} — ${body} [${d.id}]`;
}
export const alreadyWritten = (sectionText, d) => String(sectionText ?? "").includes(`[${d.id}]`);

/** The section's new body: everything it held, blank lines kept, plus the line. Pure. */
export function withLine(sectionText, line, missing = "[MISSING]") {
  const cur = String(sectionText ?? "").trim();
  return cur && cur !== missing && cur !== `- ${missing}` ? `${cur}\n${line}` : line;
}

/**
 * THE OPEN LOOPS ROW for the coordinator when a change or undo needs work: nothing in Boss OS reverses a
 * decision by itself, so every change and undo opens one (the title carries the id: one row per answer). Pure.
 */
export function loopFor(d, { answer, text }) {
  const what = String(d.what).replace(/\s+/g, " ").trim();
  return {
    title: `Decided for you: ${answer === "change" ? "change" : "undo"} "${what.slice(0, 140)}" [${d.id}]`.slice(0, 200),
    finish_line: (answer === "change" ? `Done her way: ${text}` : `Undone: ${what}`).slice(0, 300),
    next_step: `How to undo it: ${String(d.undo).slice(0, 360)}`.slice(0, 400),
    owner: "claude",
    business: brainFor(d.business),
  };
}

/** Newest first, grouped by Central day: [{ day, words, rows }]. Pure. */
export function groupByDay(rows) {
  const sorted = [...(rows ?? [])].sort((a, b) => b.at - a.at || String(b.id).localeCompare(String(a.id)));
  const out = [];
  for (const r of sorted) {
    const day = dayOf(r.at);
    let g = out[out.length - 1];
    if (!g || g.day !== day) { g = { day, words: dayWordsAt(r.at), rows: [] }; out.push(g); }
    g.rows.push(r);
  }
  return out;
}

/**
 * THE MORNING SECTION ("decided"): the count since the last copy, the newest five, and the page. Written
 * every morning, an empty window included ("Nothing decided for you yesterday"), so a missing copy means
 * the writer did not run (rule 0); a store that could not be read says so, never "nothing". Pure.
 */
export function morningSection(rows, { origin = "", failed = false } = {}) {
  const url = `${origin}${PAGE_PATH}`;
  const link = { label: "See every decision made for you →", url };
  if (failed) return { title: "Decided for you: couldn't read decisions", lines: [{ text: "Couldn't read decisions this morning. Nothing is lost; the page has them once it loads." }], link };
  const list = [...(rows ?? [])].sort((a, b) => b.at - a.at);
  // Read by ship-review sr_mx0wfpw5vy4c (28 Nov 2026): say these are done and what she can do; plain
  // sentences (the what, then who), no bare kind tags, one page link instead of a button per row.
  const title = (n) => `Decided for you since yesterday${n ? ` (${n})` : ""}`;
  if (!list.length) return { title: title(0), lines: [{ text: "Nothing decided for you yesterday." }], link };
  const lines = list.slice(0, MAX_EMAIL_LINES).map((r) => ({ key: `decision:${r.id}`, text: `${sentence(r.what)} (${who(r.by)})`, links: [] }));
  const note = "Already done; nothing is needed unless you disagree. On the page you can keep, change or undo each one.";
  return { title: title(list.length), note, list: true, lines, link: { ...link, label: list.length > MAX_EMAIL_LINES ? `See all ${list.length}: keep, change or undo them →` : "Keep, change or undo them →" } };
}
const WHO = Object.freeze({ coordinator: "Claude", builder: "Claude, builder", reviewer: "Claude, reviewer" });
function who(by) { const b = String(by ?? "").trim(); return WHO[b.toLowerCase()] ?? b; }
function sentence(what) { const t = String(what ?? "").replace(/\s+/g, " ").trim().replace(/[.\s]+$/, ""); return t.charAt(0).toUpperCase() + t.slice(1) + "."; }

// ─── The agents' own records, read as decisions (no second log) ─────────────────────────────────────

/**
 * SIMONE'S CONSEQUENTIAL TOOLS. Her tool route already records each action where it lands (duty
 * versions, settings, brain revisions, commands); a successful call of one of these also becomes a
 * decision. Reads, calendar blocks she asked for, and code changes (they reach her as PRs) are not here.
 * Returns { what, kind, undo } or null. Pure.
 */
export function simoneDecision(tool, result, args = null) {
  if (!result || result.ok !== true) return null;
  const q = (s) => `"${String(s ?? "").slice(0, 120)}"`;
  switch (tool) {
    case "pause_failed_duty":
      return result.state === "paused" ? { what: `Paused the job ${q(result.name)} after it failed`, kind: "business-rule", undo: "Resume it on Team → Duties, or tell Simone to resume it" } : null;
    case "model_routing":
      return result.changed ? { what: `Changed the model ${args?.employee ?? "an employee"} uses for ${args?.kind ?? "a kind of work"} to ${result.selected ?? args?.model}`, kind: "business-rule", undo: "Set it back on Settings → Models, or tell Simone" } : null;
    case "change_duty":
      return { what: `Changed the job ${q(result.name)}`, kind: "business-rule", undo: "Team → Duties keeps every version: put the earlier one back" };
    case "edit_brain":
      return { what: `Edited a brain${result.note ? `: ${String(result.note).slice(0, 200)}` : ""}`, kind: "business-rule", undo: "Brains → the brain's history: restore the version before it" };
    case "record_constraint":
      return { what: `Recorded a standing rule${result.added ? `: ${String(typeof result.added === "string" ? result.added : JSON.stringify(result.added)).slice(0, 200)}` : ""}`, kind: "business-rule", undo: "Tell Simone to drop the rule" };
    case "time2read_access_code":
      return { what: "Made a Time-2-Read access code", kind: "account", undo: "Tell Simone to switch the code off" };
    case "stop_commitment":
      return result.state === "killed" ? { what: `Stopped ${q(result.name)}`, kind: "hard-to-undo", undo: "Tell Simone to start it again" } : null;
    case "route_partner_campaign":
      return { what: `Handled a partner campaign email${result.outcome ? ` (${String(result.outcome).slice(0, 60)})` : ""}`, kind: "public", undo: "Write to the partner yourself, or tell Simone what to say instead" };
    case "create_invite":
      return result.state === "created" ? { what: `Sent a calendar invite${result.line ? `: ${String(result.line).slice(0, 200)}` : ""}`, kind: "public", undo: "Cancel the invite in Google Calendar" } : null;
    case "add_record":
      return { what: `Added a new ${result.record === "follow_up" ? "follow-up" : result.record === "person" ? "person" : "organization"} to your records: ${q(result.name)}`,
        kind: "her-taste", undo: `Mark that ${result.record === "follow_up" ? "follow-up dropped" : "row archived"} (${result.receipt}); nothing is deleted` };
    case "queue_errand":
      return { what: `Queued an errand${result.venue ? ` with ${String(result.venue).slice(0, 80)}` : ""}`, kind: "her-taste", undo: "Tell Simone to cancel the errand" };
    default:
      return null;
  }
}

/** Why Simone did it, from the message her run answers. Pure. */
export function simoneWhy(message) {
  if (message?.scheduled) return "A follow-up Simone had booked for herself, and it found this needed doing.";
  if (!message || message.source === "simone_daily") return "Simone's own daily check of everything Boss OS runs found it needed doing.";
  if (message.source === "grader_regression" || message.source === "capability_test") return "The morning’s outside check filed this job, and Simone’s run found it needed doing.";
  if (message.source === "simone_stuck") return "Boss OS had stopped work to clear, and Simone's stuck-work turn found it needed doing.";
  // Her own words first (the message body), cut short; the subject only when there are none.
  const one = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
  const said = one(message.body) || one(message.subject);
  return said ? `To do what you asked: "${said.length > 160 ? `${said.slice(0, 159)}…` : said}"` : "To do what you asked her.";
}

/** NOELLE'S PUBLISHED NOTICE ("Noelle published: …") read as a decision: something went public. Pure. */
export function noelleDecision({ label, what, where, link, key, why, business }) {
  return {
    by: "Noelle", business, kind: "public", source: "agent", source_ref: key,
    what: `Published ${String(what).trim()} on ${String(where).trim()} for ${label}`.slice(0, 300),
    why: (typeof why === "string" && why.trim() ? why.trim() : `Part of Noelle's growth plan for ${label}.`).slice(0, 600),
    undo: `Take it down on ${String(where).trim()}, or tell Noelle to`.slice(0, 400),
    link: typeof link === "string" && LINK_RE.test(link) ? link : null,
  };
}
