/**
 * WHAT A "NOT PASSING" RESULT MEANS (23 Dec 2026, her words: "77 problems for what sites and what was
 * checking?"). Four things were counted as one:
 *   - a problem on a site (the site or its repo is wrong: the only one that counts as a site problem);
 *   - our own data arriving late (a collector, watch or weekly report of ours that did not run in time);
 *   - not checked (a source could not be read);
 *   - paused (she paused or parked the business, so nothing is collected and nothing is owed).
 * A check marks its own failure `late: true`; `applyRulings` turns the recurring checks of a paused or
 * parked business into `paused`, read from the business map (her rulings), never from a list here.
 */
import { dayWords, findEntry } from "../businessMap.mjs";

/** Checks that only mean something while a business is being worked: collecting, watching, publishing. */
export const RECURRING_CHECKS = new Set([
  "gsc_truth_fresh", "index_coverage_fresh", "entity_watch_green",
  "search_loop_adopted", "publish_straight_away", "loop_discovery_weekly", "loop_pace", "loop_checks_248", "ai_measured",
]);

/** Checks that measure publishing NEW pages. Checks on pages already published are not in this list. */
export const NEW_PAGE_CHECKS = new Set(["publish_straight_away", "loop_pace"]);

const NOT_WORKED = { paused: "paused", parked: "parked", off: "switched off" };

/** The map entry that holds this site's business, or null when it is live (or not on the map). */
export function heldBusiness(site, find = findEntry) {
  const e = find(site?.business);
  return e && Object.hasOwn(NOT_WORKED, e.status) ? e : null;
}

/** One site's results with her pauses applied. A pass stays a pass; a problem on the page stays a problem. */
export function applyRulings(results, { site, checklist, find = findEntry }) {
  const held = heldBusiness(site, find);
  const noNewPages = site?.new_pages_paused;
  if (!held && !noNewPages) return results;
  const typeOf = new Map((checklist?.items ?? []).map((i) => [i.id, i.check?.type]));
  const since = (day) => (day ? `, since ${dayWords(day)}` : "");
  const paused = (r, detail) => ({ id: r.id, status: "skipped", paused: true, detail });
  return results.map((r) => {
    if (r.status !== "fail" && r.status !== "not_checked") return r;
    const type = typeOf.get(r.id);
    if (held && RECURRING_CHECKS.has(type)) {
      return paused(r, `Paused, by ruling${since(held.ruling?.date)}: you ${NOT_WORKED[held.status]} ${site.business}, so this is not collected and nothing is owed.`);
    }
    if (noNewPages && NEW_PAGE_CHECKS.has(type)) {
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
  };
}

const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** What is NOT a site problem, in one sentence; "" when there is nothing to say. */
export function notSiteWords(siteResults) {
  const sum = (key) => (siteResults ?? []).reduce((k, s) => k + tally(s.results)[key].length, 0);
  const parts = [
    sum("late") ? `${n(sum("late"), "check")} waiting on our own data arriving late` : null,
    sum("notChecked") ? `${n(sum("notChecked"), "check")} not checked` : null,
    sum("paused") ? `${n(sum("paused"), "check")} paused, by ruling` : null,
  ].filter(Boolean);
  return parts.length ? `Not site problems: ${parts.join(", ")}.` : "";
}
