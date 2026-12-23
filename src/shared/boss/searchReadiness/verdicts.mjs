/**
 * WHAT A "NOT PASSING" RESULT MEANS (23 Dec 2026, her words: "77 problems for what sites and what was
 * checking?"). Four things were counted as one:
 *   - a problem on a site (the site or its repo is wrong: the only one that counts as a site problem);
 *   - our own data arriving late (a collector, watch or weekly report of ours that did not run in time);
 *   - not checked (a source could not be read);
 *   - paused (her dated ruling stopped the work, so nothing is collected and nothing is owed).
 * A check marks its own failure `late: true` ONLY when the thing ran before and is now overdue; never
 * ran, failed, never uploaded and unusable are problems. `applyRulings` turns a site's recurring checks
 * into `paused` on a dated ruling only: the business map says paused or off, or the site's own entry
 * carries `search_off` with the date and her words. "Parked" stops growth and outreach, never search
 * (her ruling 11 Dec 2026), so a parked business is checked in full.
 */
import { dayWords, findEntry } from "../businessMap.mjs";

/** Checks that only mean something while a business is being worked: collecting, watching, publishing. */
export const RECURRING_CHECKS = new Set([
  "gsc_truth_fresh", "index_coverage_fresh", "entity_watch_green",
  "search_loop_adopted", "publish_straight_away", "loop_discovery_weekly", "loop_pace", "loop_checks_248", "ai_measured",
]);

const NOT_WORKED = { paused: "paused", off: "switched off" };

/**
 * The map entry that holds this site's business, or null. A hold needs a dated ruling and ends on its
 * `until` day; without either, the failure stays a failure.
 */
export function heldBusiness(site, find = findEntry, now = Date.now()) {
  const e = find(site?.business);
  if (!e || !Object.hasOwn(NOT_WORKED, e.status) || !e.ruling?.date) return null;
  if (e.until && new Date(now).toISOString().slice(0, 10) >= e.until) return null;
  return e;
}

/** Why this site's recurring checks are not owed, as the end of "Paused, by ruling, since ...:"; null when they are. */
function holdOf(site, find, now) {
  const off = site?.search_off;
  if (off?.date && off?.words) return { date: off.date, why: `search is switched off for this site ("${off.words}")` };
  const e = heldBusiness(site, find, now);
  return e ? { date: e.ruling.date, why: `you ${NOT_WORKED[e.status]} ${site.business}` } : null;
}

/** The day new pages stopped being allowed on this site (her pause, or a hold on the whole business); null when they are allowed. */
export function newPagesPausedSince(site, now = Date.now(), find = findEntry) {
  return site?.new_pages_paused ?? holdOf(site, find, now)?.date ?? null;
}

/**
 * One site's results with her pauses applied. A pass stays a pass; a problem on the page stays a problem,
 * and so does a new page published against a pause (`breach`). Under a new-page pause only a result its
 * check marked `newPagesOnly` (engine off, or held by its cap) is paused: a stopped engine still fails.
 */
export function applyRulings(results, { site, checklist, find = findEntry, now = Date.now() }) {
  const held = holdOf(site, find, now);
  const noNewPages = site?.new_pages_paused;
  if (!held && !noNewPages) return results;
  const typeOf = new Map((checklist?.items ?? []).map((i) => [i.id, i.check?.type]));
  const since = (day) => (day ? `, since ${dayWords(day)}` : "");
  const paused = (r, detail) => ({ id: r.id, status: "skipped", paused: true, detail });
  return results.map((r) => {
    if (r.breach || (r.status !== "fail" && r.status !== "not_checked")) return r;
    const type = typeOf.get(r.id);
    if (held && RECURRING_CHECKS.has(type)) {
      return paused(r, `Paused, by ruling${since(held.date)}: ${held.why}, so this is not collected and nothing is owed.`);
    }
    if (noNewPages && r.newPagesOnly) {
      return paused(r, `New pages paused, by ruling${since(noNewPages)}: the pages already published are still checked in full.`);
    }
    return r;
  });
}

export const isSiteProblem = (r) => r.status === "fail" && !r.late;
export const isLate = (r) => r.status === "fail" && r.late === true;

/** One site's results, split. */
export function tally(results) {
  const all = results ?? [];
  return {
    problems: all.filter(isSiteProblem),
    late: all.filter(isLate),
    notChecked: all.filter((r) => r.status === "not_checked"),
    paused: all.filter((r) => r.status === "skipped" && r.paused),
    offOnPurpose: all.filter((r) => r.status === "skipped" && r.offOnPurpose),
  };
}

/** The site's known limit for one item, while it still excuses it on `now`; null once its review day has come. */
export function knownLimit(site, id, now = Date.now()) {
  return (site?.known_limits ?? []).find((k) => k.item === id && !(k.review_after && Date.parse(k.review_after) <= now)) ?? null;
}

/** A known limit as said beside the failing item, with the day it is measured again. */
export const knownWords = (limit) => (limit.review_after ? `known limit until ${limit.review_after}` : "known limit");

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** What is NOT a site problem, in one sentence; "" when there is nothing to say. */
export function notSiteWords(siteResults) {
  const sum = (key) => (siteResults ?? []).reduce((k, s) => k + tally(s.results)[key].length, 0);
  const parts = [
    sum("late") ? `${n(sum("late"), "check")} waiting on our own data arriving late` : null,
    sum("notChecked") ? `${n(sum("notChecked"), "check")} not checked` : null,
    sum("paused") ? `${n(sum("paused"), "check")} paused, by ruling` : null,
    sum("offOnPurpose") ? `${n(sum("offOnPurpose"), "check")} off on purpose` : null,
  ].filter(Boolean);
  return parts.length ? `Not site problems: ${parts.join(", ")}.` : "";
}
