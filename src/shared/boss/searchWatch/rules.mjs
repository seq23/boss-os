/**
 * WHEN A SITE HAS LOST ITS GOOGLE VIEWS (owner, 22 Dec 2026: "yes build alarm").
 * The weekly check compared clicks only and never saw a site go from 6,253 views in a week to 71.
 *
 * Pure. Views are Search Console impressions by day, `dataState: "all"`, a missing day is 0, and
 * only days up to LAG_DAYS ago are judged. RED, YELLOW_A and YELLOW_B were fitted by replaying 119
 * days of 37 properties, and chosen on the same weeks they were tested on: REVIEW THEM AFTER 60 DAYS
 * (20 Feb 2027). SLOW (28 days against the best 28) and the page counts are from the brief and were
 * not fitted.
 *
 * Who hears what: RED the same day, and it alone pauses publishing. YELLOW_A only if the site is still
 * down a week later. YELLOW_B (week against week) and SLOW never by themselves: they are kept for the
 * record and the cause check. One message a fall, and one when a fall she heard about ends.
 */
export const THRESHOLDS = Object.freeze({
  lagDays: 2,
  baseDays: 7,                 // M = the median day of the 7 before the 3 being judged
  red: { minM: 10, share: 0.15 },          // each of the last 3 days <= 15% of M
  yellowA: { minM: 50, share: 0.55 },      // average of the last 3 days <= 55% of M
  yellowB: { minPrev: 400, share: 0.6, minLost: 300 }, // week against week
  slow: { window: 28, minBest: 1000, share: 0.5 },     // last 28 days against the best 28 before
  rearm: { minDays: 7, backShare: 0.6, anyway: 28 },
  stillDownDays: 7,            // a yellow is said only if still down this long after
  slowReturnDays: 14,          // after recovery: publishing comes back slow this long, then as before
  outage: { share: 0.5, minRed: 3 },       // this many sites red on one day is Google or the data
  pages: { window: 14, minBefore: 20, left: 0.5 },          // distinct pages with a view
  surge: { times: 4, daysBack: 28, minViews: 100, minListed: 150 }, // a week against four weeks before
});

/** Strongest first. Only the ones in `SPEAKS` may ever reach her. */
export const RULES = Object.freeze(["RED", "YELLOW_A", "YELLOW_B", "SLOW"]);
const SPEAKS = Object.freeze(["RED", "YELLOW_A"]);

export const MANUAL_ACTIONS_SCREEN = "Search Console > Security & Manual Actions > Manual actions";

const DAY = 86_400_000;
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

const sum = (a) => a.reduce((s, v) => s + v, 0);
const avg = (a) => (a.length ? sum(a) / a.length : 0);
export function median(a) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** `{date: views}` → the daily values from `from` to `to`, a missing day 0. */
export function fill(byDate, from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(byDate[d] ?? 0);
  return out;
}

/**
 * One site, judged on the run day `today`. `byDate` null/undefined means NOT READ (never zero). The
 * result's `rules` holds every rule that is true today with the level it was falling FROM.
 */
export function judge(byDate, today, t = THRESHOLDS) {
  if (!byDate) return { read: false };
  const last = addDays(today, -t.lagDays);
  const days = fill(byDate, addDays(last, -119), last);
  const three = days.slice(-3);
  const base = days.slice(-3 - t.baseDays, -3);
  const M = median(base);
  const week = days.slice(-7);
  const prevWeek = days.slice(-14, -7);
  const rules = {};
  if (M >= t.red.minM && three.every((v) => v <= t.red.share * M)) rules.RED = { from: M, to: avg(three) };
  if (M >= t.yellowA.minM && avg(three) <= t.yellowA.share * M) rules.YELLOW_A = { from: M, to: avg(three) };
  const p = sum(prevWeek);
  const w = sum(week);
  if (p >= t.yellowB.minPrev && w <= t.yellowB.share * p && p - w >= t.yellowB.minLost) rules.YELLOW_B = { from: median(prevWeek), to: avg(week) };
  const n = t.slow.window;
  let best = 0;
  for (let end = n; end <= days.length - n; end++) best = Math.max(best, sum(days.slice(end - n, end)));
  const now = sum(days.slice(-n));
  if (best >= t.slow.minBest && now <= t.slow.share * best) rules.SLOW = { from: best / n, to: now / n };
  return { read: true, last, M, avg7: avg(week), median7: median(week), rules };
}

/**
 * Distinct pages that had a view, the last window against the one before. "leaving": Google is
 * showing far fewer pages (leaving the index, as far as views can tell). Not read is not a finding.
 */
export function pageTrend(pages, t = THRESHOLDS) {
  if (!pages) return { read: false, trend: null };
  const { now, before } = pages;
  const trend = before >= t.pages.minBefore && now <= t.pages.left * before ? "leaving" : null;
  return { read: true, trend, now, before };
}

/**
 * Views rising very fast: the week to `last` against the same week four weeks earlier. The other
 * half of the warning is how many pages Google lists for the site, which the caller reads.
 */
export function risingFast(byDate, last, t = THRESHOLDS) {
  if (!byDate) return null;
  const week = (end) => avg(fill(byDate, addDays(end, -6), end));
  const to = week(last);
  const from = week(addDays(last, -t.surge.daysBack));
  return to >= t.surge.minViews && to >= t.surge.times * Math.max(from, 1) ? { from, to } : null;
}

/** Pages Google lists for a site: its largest sitemap. A failed read is null, never nought. */
export function listedPages(reply) {
  if (!reply?.ok) return null;
  return Math.max(0, ...reply.sitemaps.map((m) => sum((m.contents ?? []).map((c) => Number(c.submitted) || 0))));
}

/**
 * One site's memory, moved on by one day. `state` is `{ item, fired }` or undefined; returns the new
 * state and what happened. `item` is the open fall: a stronger rule on it raises the same item.
 *   alarm      a fall opened                      raised      a stronger rule joined it
 *   still_down YELLOW_A still down a week later   recovered   the site is back
 * `say` marks the events that reach her; `pause` marks the ones that stop publishing.
 */
export function step(state, j, today, t = THRESHOLDS) {
  const fired = { ...(state?.fired ?? {}) };
  let item = state?.item ? { ...state.item } : null;
  const events = [];
  if (!j.read) return { state: { item, fired }, events };
  const armed = (rule) => {
    const f = fired[rule];
    if (!f) return true;
    const age = daysBetween(f.date, today);
    return age >= t.rearm.minDays && (j.avg7 >= t.rearm.backShare * f.from || age >= t.rearm.anyway);
  };
  // Recovery first, on the MEDIAN day: three good days inside a dead week are not a recovery.
  if (item && daysBetween(item.since, today) >= t.rearm.minDays && !j.rules.RED && j.median7 >= t.rearm.backShare * item.from) {
    events.push({ type: "recovered", level: item.level, rule: item.rule, from: item.from, to: j.median7, opened: item.opened, since: item.since, say: item.told, pause: false, ...(item.edge ? { edge: item.edge } : {}) });
    item = null;
  }
  const now = RULES.filter((rule) => j.rules[rule] && armed(rule));
  for (const rule of now) fired[rule] = { date: today, from: j.rules[rule].from };
  const rule = now[0]; // RULES is strongest first
  if (rule && (!item || RULES.indexOf(rule) < RULES.indexOf(item.rule))) {
    const type = item ? "raised" : "alarm";
    const level = rule === "RED" ? "red" : "yellow";
    const { from, to } = j.rules[rule];
    const say = rule === "RED" && !item?.told;
    item = { ...(item?.edge ? { edge: item.edge } : {}), opened: item?.opened ?? today, since: today, level, rule, from: item ? Math.max(item.from, from) : from, told: Boolean(item?.told) || say };
    events.push({ type, level, rule, from: item.from, to, opened: item.opened, since: item.since, say, pause: rule === "RED" });
  }
  if (item && !item.told && SPEAKS.includes(item.rule) && daysBetween(item.since, today) >= t.stillDownDays && j.avg7 < t.rearm.backShare * item.from) {
    item = { ...item, told: true };
    events.push({ type: "still_down", level: item.level, rule: item.rule, from: item.from, to: j.avg7, opened: item.opened, since: item.since, say: true, pause: false });
  }
  return { state: { item, fired }, events };
}

/**
 * Every site on one day. `series` is `{ site: byDate | null }`. When half or more of the sites big
 * enough to judge go red together, it is one "data problem or shared outage" and nothing else moves.
 */
export function stepAll(states, series, today, t = THRESHOLDS) {
  const judged = Object.fromEntries(Object.entries(series).map(([s, d]) => [s, judge(d, today, t)]));
  const big = Object.values(judged).filter((j) => j.read && j.M >= t.red.minM);
  const red = big.filter((j) => j.rules.RED).length;
  const notRead = Object.keys(judged).filter((s) => !judged[s].read);
  if (red >= t.outage.minRed && red >= t.outage.share * big.length) return { states: { ...states }, judged, events: [], notRead, outage: { red, of: big.length } };
  const next = { ...states };
  const events = [];
  for (const [site, j] of Object.entries(judged)) {
    const r = step(states[site], j, today, t);
    next[site] = r.state;
    events.push(...r.events.map((e) => ({ ...e, site })));
  }
  return { states: next, judged, events, notRead, outage: null };
}

/** Day-by-day replay: what would have been said, and when, had this run every day from `from`. */
export function replay(series, from, to, t = THRESHOLDS) {
  let states = {};
  const out = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const r = stepAll(states, series, day, t);
    states = r.states;
    if (r.outage) out.push({ day, type: "outage", say: true, ...r.outage });
    out.push(...r.events.map((e) => ({ day, ...e })));
  }
  return out;
}
