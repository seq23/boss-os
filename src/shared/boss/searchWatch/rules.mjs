/**
 * WHEN A SITE HAS LOST ITS GOOGLE VIEWS (owner, 22 Dec 2026: "yes build alarm").
 * The weekly check compared clicks only and never saw a site go from 6,253 views in a week to 71.
 *
 * Pure. Views are Search Console impressions by day, `dataState: "all"`, a missing day is 0, and
 * only days up to LAG_DAYS ago are judged. RED, YELLOW_A and YELLOW_B were fitted by replaying 119
 * days of 37 properties, and chosen on the same weeks they were tested on: REVIEW THEM AFTER 60 DAYS
 * (20 Feb 2027). SLOW (28 days against the best 28) was added from the brief and was not fitted.
 * Only RED pauses publishing; a yellow reaches her only if the site is still down a week later.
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
});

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
 * One site's memory, moved on by one day. `state` is `{ item, fired }` or undefined; returns the new
 * state and what happened. `item` is the open fall (yellow then red is the same item, raised).
 *   alarm      a fall opened (level red|yellow)        raised      a yellow fall turned red
 *   still_down a yellow still down a week later        recovered   the site is back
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
  if (item && daysBetween(item.opened, today) >= t.rearm.minDays && !j.rules.RED && j.median7 >= t.rearm.backShare * item.from) {
    events.push({ type: "recovered", level: item.level, from: item.from, to: j.median7, opened: item.opened, say: item.told });
    item = null;
  }
  const now = Object.keys(j.rules).filter(armed);
  for (const rule of now) fired[rule] = { date: today, from: j.rules[rule].from };
  if (now.length) {
    const rule = now.includes("RED") ? "RED" : now[0];
    const level = rule === "RED" ? "red" : "yellow";
    const { from, to } = j.rules[rule];
    if (!item) {
      item = { opened: today, level, rule, from, told: level === "red" };
      events.push({ type: "alarm", level, rule, from, to, opened: today, say: level === "red", pause: level === "red" });
    } else if (level === "red" && item.level !== "red") {
      item = { ...item, level, rule, told: true };
      events.push({ type: "raised", level, rule, from: item.from, to, opened: item.opened, say: true, pause: true });
    }
  }
  if (item && !item.told && daysBetween(item.opened, today) >= t.stillDownDays && j.avg7 < t.rearm.backShare * item.from) {
    item = { ...item, told: true };
    events.push({ type: "still_down", level: item.level, rule: item.rule, from: item.from, to: j.avg7, opened: item.opened, say: true });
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
