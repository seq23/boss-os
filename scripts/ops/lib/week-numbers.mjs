/**
 * Reads the two weeks of every row in src/shared/boss/growth/weekNumbers.mjs, on the spot, through the
 * readers that already exist (no store, no schedule of its own). Every source is read apart: one that
 * is down, slow, refused or not finished makes its own rows "not read", with the last day the daily
 * growth reading got a number for it, and the email still goes. Nothing is written anywhere.
 */
import { readFileSync } from "node:fs";
import { d1Query, googleAccess, macContext, mustBeInAStore, revenuecatProject, NamedStop } from "./scorecard-readers.mjs";
import { peopleWindows, appSalesWindows } from "./revenuecat-people.mjs";
import { rumCount } from "./site-leads-read.mjs";
import { plannedRows, weekWindows } from "../../../src/shared/boss/growth/weekNumbers.mjs";

const MANIFEST = new URL("../../../src/shared/boss/scorecard/manifest.json", import.meta.url);
const GOOGLE = "https://www.googleapis.com/webmasters/v3/sites";
const stamp = (ms) => new Date(ms).toISOString().replace("T", " ").slice(0, 19);
const round = (n) => Math.round(Number(n) * 100) / 100;

/** The measure's own 28-day query, cut at three edges in one statement: the week before and last week. */
export function d1WeeksSql(row, windows) {
  if (!/:since_iso/.test(row.params.sql)) throw new NamedStop("ROW_SHAPE", `${row.id}'s query has no window.`);
  const at = (i) => row.params.sql.replaceAll(":since_iso", `'${row.dates ? `${windows.edges[i]} 00:00:00` : stamp(windows.instants[i])}'`);
  return `SELECT (${at(0)}) AS a, (${at(1)}) AS b, (${at(2)}) AS c`;
}

async function d1Weeks(row, ctx, windows) {
  const [r] = await d1Query(ctx, row.params.db, d1WeeksSql(row, windows));
  if (![r?.a, r?.b, r?.c].every((n) => typeof n === "number")) throw new NamedStop("D1_SHAPE", `${row.params.db} did not return three numbers.`);
  return { now: round(r.b - r.c), before: round(r.a - r.b) };
}

/** Search Console by day, fresh data included so Google itself says which days it has not finished. */
async function searchWeeks(row, ctx, windows, google) {
  const { headers, have } = await google();
  const { prevStart, start, end } = windows.search;
  const out = { now: 0, before: 0 };
  for (const domain of row.params.sites) {
    const site = [`sc-domain:${domain}`, `https://${domain}/`, `https://www.${domain}/`].find((s) => have.has(s));
    if (!site) throw new NamedStop("GSC_UNREADABLE", `Search Console has no property for ${domain}.`);
    const r = await ctx.fetch(`${GOOGLE}/${encodeURIComponent(site)}/searchAnalytics/query`, { method: "POST", headers, body: JSON.stringify({ startDate: prevStart, endDate: end, dimensions: ["date"], dataState: "all" }) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new NamedStop("GSC_UNREADABLE", `Search Console refused ${domain} (${r.status}).`);
    const unfinished = j.metadata?.first_incomplete_date ?? j.metadata?.firstIncompleteDate;
    if (unfinished && unfinished <= end) throw new NamedStop("NOT_FINISHED", `Google has not finished ${unfinished}.`);
    for (const x of j.rows ?? []) out[x.keys[0] >= start ? "now" : "before"] += Number(x.clicks ?? 0);
  }
  return out;
}

async function leadWeeks(row, ctx, windows) {
  const [a, b, c] = windows.instants;
  return { now: await rumCount(ctx, row.params, b, c), before: await rumCount(ctx, row.params, a, b) };
}

async function appWeeks(row, ctx, windows) {
  const key = ctx.env[row.params.key];
  if (!key) throw new NamedStop("KEY_MISSING", `${row.params.key} is not here.`);
  if (row.params.storeId) await mustBeInAStore(row.params.storeId, ctx);
  const project = await revenuecatProject(row.params.key, ctx);
  const read = row.sales ? appSalesWindows : peopleWindows;
  return read(ctx, { key, keyName: row.params.key, project }, windows);
}

/** Plain words for her email; the code and the detail go to the run's log. */
export function whyWords(error) {
  const code = /NAMED STOP \[([A-Z0-9_]+)\]/.exec(String(error?.message ?? error))?.[1];
  if (code === "KEY_REFUSED" || code === "GOOGLE_REFUSED") return "the key was refused or lacks the permission";
  if (code === "KEY_MISSING") return "the key was not there";
  if (code === "NOT_FINISHED") return "the source has not finished those days";
  return "the source did not answer properly";
}

const within = (ms, promise) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new NamedStop("TOO_SLOW", "the source took too long.")), ms);
  promise.then(resolve, reject).finally(() => clearTimeout(t));
});

/** The newest day each measure was read with a number by the daily growth reading; empty when Boss OS's database cannot be read. */
async function lastGoodDays(ctx) {
  try {
    const rows = await d1Query(ctx, "boss-os", "SELECT measure, MAX(day) AS day FROM growth_readings WHERE value IS NOT NULL GROUP BY measure");
    return new Map(rows.map((r) => [r.measure, r.day]));
  } catch (e) {
    console.error(`week-numbers: the last good days were not read (${e.message})`);
    return new Map();
  }
}

export async function gatherWeekNumbers({ env = process.env, now = Date.now(), fetchImpl = fetch, manifest = JSON.parse(readFileSync(MANIFEST, "utf8")), callMs = 20_000, rowMs = 90_000 } = {}) {
  // `ctx.now` stays the real clock: it signs the Google sign-in. `now` only says which weeks to read.
  const ctx = { ...macContext({ env }), fetch: (url, init = {}) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(callMs) }) };
  const windows = weekWindows(now);
  let sites = null;
  const google = () => (sites ??= (async () => {
    const headers = { authorization: `Bearer ${await googleAccess(ctx, "https://www.googleapis.com/auth/webmasters.readonly")}`, "content-type": "application/json" };
    const r = await ctx.fetch(GOOGLE, { headers });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j) throw new NamedStop("GSC_UNREADABLE", `Search Console's site list was refused (${r.status}).`);
    return { headers, have: new Set((j.siteEntry ?? []).map((s) => s.siteUrl)) };
  })());
  const READ = { d1: d1Weeks, gsc: (row) => searchWeeks(row, ctx, windows, google), leads: leadWeeks, revenuecat: appWeeks };
  const lastGood = lastGoodDays(ctx);

  const rows = await Promise.all(plannedRows(manifest).map(async (row) => {
    try {
      const read = READ[row.reader];
      if (!read) throw new NamedStop("UNKNOWN_READER", `no weekly read for ${row.reader}.`);
      return { ...row, ...(await within(rowMs, read(row, ctx, windows))) };
    } catch (e) {
      const msg = String(e?.message ?? e);
      console.error(`week-numbers: ${row.id} not read (${msg.slice(0, 200)})`);
      if (msg.startsWith("NAMED STOP [NOT_IN_STORE]")) return { ...row, unread: "not in the stores yet", notInStore: true };
      // A key that may not read a week's sales never has: the daily money reading's date would not be its own.
      const own = row.sales && msg.startsWith("NAMED STOP [KEY_REFUSED]") ? null : (await lastGood).get(row.id) ?? null;
      return { ...row, unread: whyWords(e), lastGood: own };
    }
  }));
  await lastGood;
  return { windows, rows };
}

/** The email's gather: Mondays only, and it never throws, so the email goes whatever happens here. */
export async function weekNumbersFor(monday, gather = gatherWeekNumbers, now = Date.now()) {
  if (!monday) return null;
  try {
    const result = await gather({ now });
    console.log(`week-numbers: ${result.rows.length} rows, ${result.rows.filter((r) => r.unread).length} not read`);
    return result;
  } catch (e) {
    console.error(`week-numbers: the growth numbers were not gathered (${e.message})`);
    return { failed: true };
  }
}
