/**
 * THE MORNING EMAIL'S VERDICT, SYSTEM LINE AND FAULTS (her ask 21 Dec 2026: "they suck"; panel decision 1).
 *
 * Everything here is built from counts the email already has, so the first sentence and the blocks can never
 * disagree (the old email opened "Nothing to do." over a reply that was owed). Pure, no I/O.
 *
 * Rules, in her words and the panel's:
 *  - the verdict says what is owed, from the same counts the Decide list and "Still yours" show;
 *  - "Nothing to do." is said only when nothing is owed, nothing stopped and no gate was missed;
 *  - a check that COULD NOT RUN is never "Done" and never "all clear": it is counted on the system line;
 *  - system status is ONE line; real faults are at most three plain lines, with no pull-request links.
 */
import { NOTHING_TO_DO } from "./plain.mjs";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The most real-fault lines the email shows; the rest is one "and N more" on the Systems page. */
export const MAX_FAULT_LINES = 3;

/**
 * Line 1's second sentence. `owed` is the replies still hers to send ("Still yours to answer").
 * `missed` is whole days without a gate (null when the streak could not be read: said, never "on track").
 */
export function verdictLine({ decide = 0, owed = 0, faults = 0, missed = null } = {}) {
  const parts = [];
  if (decide > 0) parts.push(`${plural(decide, "decision")} for you`);
  if (owed > 0) parts.push(`${plural(owed, "reply", "replies")} still waiting on you`);
  if (Number.isInteger(missed) && missed > 0) parts.push(missed === 1 ? "yesterday's gate missed" : `${missed} days without the morning gate`);
  if (faults > 0) parts.push(`${plural(faults, "thing")} stopped`);
  if (!parts.length) return NOTHING_TO_DO;
  const body = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${body.charAt(0).toUpperCase()}${body.slice(1)}.`;
}

/** A fault in plain words: no link, no pull request, no repo path, one short line. */
export function plainFault(text) {
  return String(text ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\b[\w.-]+\/[\w.-]+#\d+\b/g, "")
    .replace(/\(?\s*(?:PR|pull request)\s*#?\d+\s*\)?/gi, "")
    .replace(/\(?#\d+\)?/g, "")
    .replace(/^(NOT WORKING|COULDN'T CHECK|NOT CHECKED)\s*[:—-]\s*/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim()
    .slice(0, 160);
}

/** A check that could not run: its structural key says so (never read off its words). */
export const isUnchecked = (line) => typeof line === "object" && /^outcome:.*:not-checked:/.test(String(line?.key ?? ""));

/**
 * ONE system line, then up to three faults. `unchecked` is how many checks could not run; they are never
 * "all clear" and never "Done". Faults over three are "and N more", on the Systems page.
 */
export function systemBlock({ faults = [], unchecked = 0, systemsUrl = null } = {}) {
  const plain = [...new Set((faults ?? []).map(plainFault).filter(Boolean))];
  const shown = plain.slice(0, MAX_FAULT_LINES);
  const more = plain.length - shown.length;
  let line;
  if (plain.length) line = `${plural(plain.length, "thing")} stopped${unchecked ? `, and ${plural(unchecked, "check")} could not run` : ""}.`;
  else if (unchecked) line = `Nothing has stopped, but ${plural(unchecked, "check")} could not run.`;
  else line = "All clear.";
  return { line, faults: shown, more: more > 0 ? { text: `and ${more} more`, url: systemsUrl } : null, count: plain.length };
}

/**
 * The briefing's one "for you" line, read only when the briefing carries one (#1049 adds the field).
 * Read defensively: a string `for_you`, or the section keyed `what_this_means_for_you`. Null when absent.
 */
export function briefingForYou(briefing) {
  if (!briefing || typeof briefing !== "object") return null;
  const first = (v) => {
    if (typeof v === "string") return v.trim().split(/\n+/)[0].trim();
    if (Array.isArray(v)) { for (const x of v) { const t = first(x); if (t) return t; } return ""; }
    if (v && typeof v === "object") return first(v.text ?? v.summary ?? v.body ?? v.bullets ?? v.items ?? "");
    return "";
  };
  const direct = first(briefing.for_you ?? briefing.what_this_means_for_you);
  const sec = (briefing.sections ?? []).find((s) => s?.key === "what_this_means_for_you");
  const line = direct || (sec ? first(sec.so_what ?? sec.body ?? sec.bullets ?? sec.items ?? sec) : "");
  return line ? line.slice(0, 240) : null;
}

/** Items that come back every morning until she acts: the only ones that carry "Drop for good". */
export const DROP_KINDS = Object.freeze(["decide", "still", "catchup"]);
export const dropsHere = (kind) => DROP_KINDS.includes(kind);
