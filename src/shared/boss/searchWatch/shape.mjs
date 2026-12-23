/**
 * WHAT KIND OF FALL, so the line never says steady views were lost when they were not. Pure, from the
 * days read. "new": Google had shown the site for under six weeks. "thin": under three weeks of days
 * with views stand behind the "before" figure. "rise": the "before" figure was a short rise over what
 * the site usually had. Null: an ordinary fall, said with its own numbers.
 */
import { addDays, daysBetween, fill, median, THRESHOLDS } from "./rules.mjs";

export const SHAPE = Object.freeze({
  edgeDays: 3,      // a sharp fall opens 3 days after it starts: opened this soon, it began by the first day replayed
  newDays: 42,      // first view this short a time before the fall: a new site
  thinDays: 21,     // fewer days with views than this is not steady traffic
  riseTimes: 3,     // "before" at this many times the usual day, and
  riseDays: 21,     // held for fewer days than this, is a short rise
  usualFrom: 70,    // the usual day is the median of the days from 70 to 21 before the fall
  usualTo: 21,
});

/** The first day of the low stretch: walked back from the last day judged while views stay that low. */
function fallStart(byDate, last, low, first) {
  let start = last;
  while (addDays(start, -1) >= first && (byDate[addDays(start, -1)] ?? 0) <= low) start = addDays(start, -1);
  return start;
}

/**
 * `event` is `{ since, from, level }` as the rules made it. `since` is the day this level began, not the
 * day the fall first opened: in a two-step fall the low line and `from` belong to the later step.
 */
export function fallShape(byDate, { since, from, level }, t = THRESHOLDS, c = SHAPE) {
  const seen = Object.keys(byDate ?? {}).filter((d) => byDate[d] > 0).sort();
  if (!seen.length || !since) return null;
  const share = level === "red" ? t.red.share : t.yellowA.share;
  const start = fallStart(byDate, addDays(since, -t.lagDays), share * from, seen[0]);
  const days = seen.filter((d) => d < start).length;
  if (!days) return null; // no day above the low line is on record: nothing to say about what came before
  if (daysBetween(seen[0], start) < c.newDays) return { kind: "new", days, start };
  if (days < c.thinDays) return { kind: "thin", days, start };
  if (daysBetween(seen[0], start) < c.usualFrom) return null;
  const usual = median(fill(byDate, addDays(start, -c.usualFrom), addDays(start, -c.usualTo - 1)));
  const high = fill(byDate, addDays(start, -2 * c.riseDays), addDays(start, -1)).filter((v) => v >= from / 2).length;
  return from >= c.riseTimes * usual && high < c.riseDays ? { kind: "rise", usual, start } : null;
}
