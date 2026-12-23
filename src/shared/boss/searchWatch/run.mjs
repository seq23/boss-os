/**
 * ONE DAY OF THE SEARCH WATCH, pure. Takes what was remembered and what was read, returns what
 * happened and what to remember. It reads nothing and does nothing itself, so every rule below has a
 * test (tests/searchWatchRun.test.ts).
 *
 * - A run judges every day since the last one, so a missed day loses nothing and no day is told twice.
 * - A property that cannot be read, or that had views and now answers with no rows, is "not read".
 *   It is never zero. A site on our list that Google's list does not hold is not read either
 *   (`missing`). Every run names them all, and more than UNREAD_STOP of them stops the run by name.
 * - The first run has no memory: it rebuilds it from the days Search Console still holds, says nothing
 *   about falls already over, and reports each fall still open once ("standing").
 * - Google's data running late stops the clock at the last day it has.
 */
import { addDays, daysBetween, pageTrend, risingFast, stepAll, THRESHOLDS } from "./rules.mjs";
import { fallShape, SHAPE } from "./shape.mjs";

export const UNREAD_STOP = 0.25;
export const SURGE_QUIET_DAYS = 28;
export const HISTORY_DAYS = 119;

export const emptyState = () => ({ version: 1, lastDay: null, sites: {}, seen: {}, surge: {}, leaving: {}, outageSaid: null });

/** The days a warning about fast-rising views would have been given, for the replay. */
export function surgeDays(byDate, from, to, t = THRESHOLDS) {
  const out = [];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const rise = risingFast(byDate, addDays(day, -t.lagDays), t);
    if (rise && (!out.length || daysBetween(out.at(-1).day, day) >= SURGE_QUIET_DAYS)) out.push({ day, ...rise });
  }
  return out;
}

/** What the reader answered, with "had views, now none" and "no longer listed" turned into not read. */
export function readable(state, series) {
  const out = {};
  for (const [site, byDate] of Object.entries(series)) {
    out[site] = byDate && (Object.keys(byDate).length || !state.seen[site]) ? byDate : null;
  }
  for (const site of Object.keys(state.seen)) if (!(site in out)) out[site] = null;
  return out;
}

export const partlyRead = ({ notRead, judged }) => notRead.length > UNREAD_STOP * (notRead.length + judged);

/** `ours` is every site our list says is watched; `dropped` is what it says is not. */
export function advance(prior, rawSeries, today, { pages = {}, listed = {}, ours = [], dropped = [], t = THRESHOLDS } = {}) {
  const state = { ...emptyState(), ...structuredClone(prior ?? {}) };
  const series = readable(state, rawSeries);
  for (const site of ours) series[site] ??= null;
  for (const site of dropped) delete series[site];
  const notRead = Object.keys(series).filter((s) => !series[s]).sort();
  const missing = notRead.filter((s) => !(s in rawSeries));
  const newest = Object.values(series).flatMap((d) => (d ? Object.keys(d) : [])).sort().at(-1) ?? null;
  const base = { state, events: [], notRead, missing, judged: Object.keys(series).length - notRead.length, firstRun: !state.lastDay, late: false, upTo: null };
  if (!newest) return base;

  const upTo = [today, addDays(newest, t.lagDays)].sort()[0];
  base.late = upTo < today;
  base.upTo = upTo;
  if (state.lastDay && state.lastDay >= upTo) return base;

  const floor = addDays(upTo, -HISTORY_DAYS);
  const from = state.lastDay && state.lastDay >= floor ? addDays(state.lastDay, 1) : floor;
  const events = [];
  let outage = null;
  let judged = {};
  for (let day = from; day <= upTo; day = addDays(day, 1)) {
    const r = stepAll(state.sites, series, day, t);
    state.sites = r.states;
    outage = r.outage;
    judged = r.judged;
    if (!base.firstRun || day === upTo) events.push(...r.events.map((e) => ({ day, ...e })));
  }

  if (base.firstRun) {
    // A fall opened right at the first replayed day began before it: its "before" figure is not the peak.
    for (const s of Object.values(state.sites)) if (s.item && s.item.opened <= addDays(floor, SHAPE.edgeDays)) s.item.edge = floor;
    for (const [site, s] of Object.entries(state.sites)) {
      if (!s.item || !series[site] || events.some((e) => e.site === site)) continue;
      const { item } = s;
      const red = item.level === "red";
      if (!red && !item.told) continue;
      item.told = true;
      events.push({ day: upTo, type: "standing", site, level: item.level, rule: item.rule, from: item.from, to: judged[site].avg7, opened: item.opened, since: item.since, say: true, pause: red });
    }
  }

  if (!outage) state.outageSaid = null;
  else if (!state.outageSaid) {
    state.outageSaid = upTo;
    events.push({ day: upTo, type: "outage", say: true, pause: false, ...outage });
  }

  for (const [site, byDate] of Object.entries(series)) {
    if (!byDate) continue;
    if (Object.keys(byDate).length) state.seen[site] = true;
    const due = (kind) => !state[kind][site] || daysBetween(state[kind][site], upTo) >= SURGE_QUIET_DAYS;
    const rise = risingFast(byDate, addDays(upTo, -t.lagDays), t);
    if (rise && listed[site] >= t.surge.minListed && due("surge")) {
      state.surge[site] = upTo;
      events.push({ day: upTo, type: "surge", site, ...rise, listed: listed[site], say: true, pause: false });
    }
    const trend = pageTrend(pages[site], t);
    if (trend.trend === "leaving" && due("leaving")) {
      state.leaving[site] = upTo;
      events.push({ day: upTo, type: "pages_leaving", site, from: trend.before, to: trend.now, say: false, pause: false });
    }
  }

  for (const e of events) {
    if (!e.opened || !series[e.site]) continue;
    const edge = e.edge ?? state.sites[e.site]?.item?.edge;
    e.shape = edge ? { kind: "edge", since: edge } : fallShape(series[e.site], e, t);
  }

  state.lastDay = upTo;
  return { ...base, events };
}
