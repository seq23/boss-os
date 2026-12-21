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
export function verdictLine({ decide = 0, owed = 0, other = 0, payments = 0, faults = 0, missed = null } = {}) {
  const parts = [];
  if (decide > 0) parts.push(`${plural(decide, "decision")} for you`);
  if (owed > 0) parts.push(`${plural(owed, "reply", "replies")} still waiting on you`);
  if (other > 0) parts.push(`${plural(other, "other thing")} to answer`);
  if (payments > 0) parts.push(`${plural(payments, "payment")} that did not go through`);
  if (Number.isInteger(missed) && missed > 0) parts.push(missed === 1 ? "yesterday's gate missed" : `${missed} days without the morning gate`);
  // What stopped is the team's to fix: it is named on the system line, and opens the email only when nothing is hers.
  if (!parts.length) return faults > 0 ? `Nothing for you to do; ${plural(faults, "thing")} stopped and the team ${faults === 1 ? "has it" : "has them"}.` : NOTHING_TO_DO;
  const body = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${body.charAt(0).toUpperCase()}${body.slice(1)}.`;
}

/** A fault in plain words: no link, no pull request, no repo path, one short line. */
export function plainFault(text) {
  const t = String(text ?? "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\b[\w.-]+\/[\w.-]+#\d+\b/g, "")
    .replace(/\(?\s*(?:PR|pull request)\s*#?\d+\s*\)?/gi, "")
    .replace(/\(?#\d+\)?/g, "")
    .replace(/^(NOT WORKING|COULDN'T CHECK|NOT CHECKED)\s*[:—-]\s*/i, "")
    .replace(/\bcom\.seq\.(?:boss-)?([\w-]+)/g, (_, n) => `the ${n.replace(/-/g, " ")} job`)
    .replace(/listed, but the configured trigger or active duty is missing/i, "on the list, but nothing starts it")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
  return t.length > 320 ? `${t.slice(0, 317).replace(/\s+\S*$/, "")}…` : t;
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
  if (plain.length) line = `${plural(plain.length, "thing")} stopped, and the team has ${plain.length === 1 ? "it" : "them"}${unchecked ? `; ${plural(unchecked, "check")} could not run` : ""}.`;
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
  const direct = first(briefing.for_you_lead ?? briefing.for_you ?? briefing.what_this_means_for_you);
  const sec = (briefing.sections ?? []).find((s) => s?.key === "what_this_means_for_you");
  const line = direct || (sec ? first(sec.so_what ?? sec.body ?? sec.bullets ?? sec.items ?? sec) : "");
  const plain = line.replace(/\*\*/g, "").replace(/\s*\[\d+\]/g, "").trim();
  if (plain.length <= 320) return plain || null;
  // Whole sentences only: a line that stops mid-word reads as broken.
  let out = "";
  for (const s of plain.split(/(?<=[.!?])\s+/)) { if (`${out} ${s}`.trim().length > 320) break; out = `${out} ${s}`.trim(); }
  return out || `${plain.slice(0, 317).replace(/\s+\S*$/, "")}…`;
}

/** Items that come back every morning until she acts: the only ones that carry "Drop for good". */
export const DROP_KINDS = Object.freeze(["decide", "still", "catchup"]);
export const dropsHere = (kind) => DROP_KINDS.includes(kind);

/** A line that says a job is waiting or had nothing to do is not a fault (the older copies carry no `quiet` mark). */
export const isFault = (line) => !(typeof line === "object" && line?.quiet) && !/not broken|not a fault|\(target \d/i.test(typeof line === "string" ? line : String(line?.text ?? ""));

/** "repo #12 the thing: working — a count of 1…" said as a person would: the thing, and that it works. */
export function plainOutcome(text) {
  const t = String(text ?? "");
  if (!/: working\b/.test(t)) return t;
  const what = t.split(/: working\b/)[0].replace(/^[\w.-]+(?: #\d+)? /, "").trim();
  return `${what.charAt(0).toUpperCase()}${what.slice(1)}: checked, working.`;
}

/** The most waiting lines the email shows one by one; the rest are one count and a link. */
export const MAX_STILL_LINES = 7;
const isPayment = (d) => /could not take a payment$/i.test(String(d.title ?? "").trim());
const isInvite = (d) => /^invite:/.test(String(d.key ?? ""));
/** A domain that expired or is about to: it is lost by waiting, so it is named before any other ask. */
const isLapsing = (d) => /^Renew \S+\.\S+\?$|\bhas expired$/i.test(String(d.title ?? "").trim());
const isReply = (d) => /^(?:reply|lp|lp-again|lpnudge):/.test(String(d.key ?? ""));

/**
 * WHAT IS STILL HERS, SORTED BY WHAT IT IS (21 Dec 2026: a card that failed to pay YouTube TV read "Your turn: they've
 * waited 16 days"). People first, then what lapses (a domain), then other asks, seven lines at most; invitations and failed payments are one line each.
 */
export function stillGroups(rows) {
  const payments = rows.filter(isPayment);
  const invites = rows.filter((d) => !isPayment(d) && isInvite(d));
  const replies = rows.filter((d) => !isPayment(d) && isReply(d));
  const asks = rows.filter((d) => !isPayment(d) && !isInvite(d) && !isReply(d));
  const others = [...asks.filter(isLapsing), ...asks.filter((d) => !isLapsing(d))];
  const oldest = Math.max(0, ...payments.map((d) => Number(d.days ?? /(\d+) days?/.exec(String(d.thin ?? d.line ?? ""))?.[1] ?? 0)));
  const each = [...replies, ...others];
  const names = [...new Set(payments.map((d) => String(d.title).replace(/\s+could not take a payment$/i, "").replace(/,? (?:Inc\.?|PBC|LLC)$/i, "").trim()))];
  return {
    shown: each.slice(0, MAX_STILL_LINES), more: Math.max(0, each.length - MAX_STILL_LINES),
    paymentRows: payments, paymentCount: names.length, replies: replies.length, other: others.length + invites.length, isReply,
    invites: invites.length ? `${plural(invites.length, "invitation")} to say yes or no to.` : null,
    payments: names.length ? `${plural(names.length, "payment")} did not go through${oldest > 1 ? `, the oldest ${oldest} days ago` : ""}: ${names.slice(0, 4).join(", ")}${names.length > 4 ? ` and ${names.length - 4} more` : ""}.` : null,
  };
}
