/**
 * NOELLE'S BET LOG (Noelle plan phase 3, "Memory of results", her yes 4 Dec 2026: "i want it all done").
 *
 * Every bet she runs, one row: business, channel, the number it moves, its floor, start, judge date (4 weeks on),
 * verdict and a one-line lesson. She writes it only through her tool (noelle-tool bet open|judge), which carries the
 * playbook version she acted on; the Growth page's Bets tab reads it (BET_COLUMNS in cards.mjs is the shape).
 *
 * The rules, in code, so a run cannot drift from the charter:
 *   - only a business the map gives her and that is live (a paused, parked or held business is refused);
 *   - one open bet per business at a time (BET_OPEN);
 *   - judged on or after its judge date, never before (TOO_EARLY);
 *   - a verdict is keep, double, changed or stop, with a lesson; "held" keeps it open with the reason the number
 *     could not be read (unread is never zero, never a pass);
 *   - a missed floor gets ONE changed version: a bet that is itself a changed version cannot be changed again
 *     (SECOND_CHANGE), only kept, doubled or stopped.
 * Pure: the Worker (growth/bets.ts) does the reads and writes; the tests drive these.
 */
import { BUSINESS_MAP } from "../businessMap.mjs";
import { noelleHomes } from "./cards.mjs";

export const JUDGE_AFTER_DAYS = 28;
export const VERDICTS = Object.freeze(["keep", "double", "changed", "stop", "held"]);
export const CLOSING = Object.freeze(["keep", "double", "changed", "stop"]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The playbook version receipt: pb:<business key>:<12 hex of the entry's sha256>, issued at her wake. */
export const VERSION_RE = /^pb:([a-z0-9-]{1,60}):([0-9a-f]{12})$/;

const line = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const stop = (code, why) => ({ error: `NAMED STOP [${code}] ${why}` });

export function addDays(day, n) {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The receipt's business, or null when it is not a well-formed receipt for that business. */
export function receiptFor(version, business) {
  const m = VERSION_RE.exec(String(version ?? ""));
  return m && m[1] === business ? version : null;
}

/** The live home for a business key, or a refusal: off her list, or not live on the map. */
export function liveHome(business, map = BUSINESS_MAP) {
  const home = noelleHomes(map).find((h) => h.key === business);
  if (!home) return stop("NOT_HERS", `"${String(business ?? "").slice(0, 60)}" is not a business the map gives Noelle`);
  if (home.held) return stop("PLAYBOOK_HELD", `${home.label} is ${home.held}; nothing is acted on for it`);
  return { home };
}

/**
 * A new bet, checked. `open` is the business's open bet (or null); `parent` the bet this one is a changed
 * version of (or null). Returns { row } or { error }.
 */
export function newBet(body, { today, open = null, parent = null, map = BUSINESS_MAP }) {
  const business = line(body?.business, 60);
  const h = liveHome(business, map);
  if (h.error) return h;
  const version = receiptFor(body?.playbook, business);
  if (!version) return stop("NO_PLAYBOOK_VERSION", `a bet carries the playbook version it acted on (pb:${business}:<12 hex>), from your wake`);
  const channel = line(body?.channel, 60), number = line(body?.number, 160), floor = line(body?.floor, 160);
  if (!channel || !number || !floor) return stop("BET_SHAPE", "a bet names its channel, the number it moves and its floor");
  if (open) return stop("BET_OPEN", `${h.home.label} already has an open bet (${open.id}: ${open.number}); judge it first`);
  const start = DAY_RE.test(String(body?.start ?? "")) ? body.start : today;
  if (start < addDays(today, -7) || start > addDays(today, 7)) return stop("BET_SHAPE", `a bet starts within a week of today (${today}), not ${start}`);
  let changedOf = null;
  if (body?.changed_of != null) {
    if (!parent || parent.business !== business || parent.verdict !== "changed") return stop("BET_SHAPE", "changed_of names this business's bet that was judged \"changed\"");
    changedOf = parent.id;
  }
  return { row: { business, channel, number, floor, start_day: start, judge_day: addDays(start, JUDGE_AFTER_DAYS), changed_of: changedOf, playbook_version: version } };
}

/** A verdict on an open bet, checked. Returns { update } or { error }. */
export function judgeBet(body, { today, bet, map = BUSINESS_MAP }) {
  if (!bet) return stop("NO_SUCH_BET", "no open bet with that id");
  if (bet.verdict && bet.verdict !== "held") return stop("BET_CLOSED", `${bet.id} was already judged ${bet.verdict}`);
  const h = liveHome(bet.business, map);
  if (h.error) return h;
  const version = receiptFor(body?.playbook, bet.business);
  if (!version) return stop("NO_PLAYBOOK_VERSION", `a verdict carries the playbook version it acted on (pb:${bet.business}:<12 hex>)`);
  const verdict = line(body?.verdict, 10).toLowerCase();
  if (!VERDICTS.includes(verdict)) return stop("BET_SHAPE", `the verdict is one of ${VERDICTS.join(", ")}`);
  const reading = line(body?.reading, 200);
  if (verdict === "held") {
    if (!/^not read: \S/.test(reading)) return stop("BET_SHAPE", "held is for a number that could not be read: reading \"not read: <why>\"");
    return { update: { verdict: "held", reading, lesson: null, playbook_version: version, closed: false } };
  }
  if (today < bet.judge_day) return stop("TOO_EARLY", `${bet.id} is judged on or after ${bet.judge_day}, not ${today}`);
  if (!reading || /^not read/i.test(reading)) return stop("BET_SHAPE", "a closing verdict names the number it read; an unread number is \"held\"");
  const lesson = line(body?.lesson, 300);
  if (!lesson) return stop("BET_SHAPE", "a closing verdict carries a one-line lesson (it goes in the playbook's Learned too)");
  if (verdict === "changed" && bet.changed_of) return stop("SECOND_CHANGE", `${bet.id} is already the one changed version of ${bet.changed_of}: keep, double or stop it`);
  return { update: { verdict, reading, lesson, playbook_version: version, closed: true } };
}

/** The Bets tab's rows, in BET_COLUMNS' keys, newest first; an open bet past its judge date says so. */
export function betRows(rows, today, labels = {}) {
  return [...(rows ?? [])].sort((a, b) => String(b.start_day).localeCompare(String(a.start_day)) || String(b.id).localeCompare(String(a.id))).map((r) => ({
    business: labels[r.business] ?? r.business,
    channel: r.channel,
    number: r.reading ? `${r.number} (read: ${r.reading})` : r.number,
    floor: r.floor,
    start: r.start_day,
    judge: r.judge_day,
    verdict: r.verdict && r.verdict !== "held" ? r.verdict : r.verdict === "held" ? "held: not read" : today >= r.judge_day ? "due to judge" : "running",
    lesson: r.lesson ?? "",
  }));
}

/** Bets due to judge today (open or held, judge date reached): what the 4-week judging session works through. */
export function dueBets(rows, today) {
  return (rows ?? []).filter((r) => (!r.verdict || r.verdict === "held") && today >= r.judge_day);
}
