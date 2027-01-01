/**
 * How many of an app's RevenueCat customers can be told apart from our own test runs.
 *
 * RevenueCat makes a new customer for every fresh install: our Test Store builds, an iPhone Simulator or
 * Android emulator run with a store key, a store's review devices. Its customer list says when each was first
 * and last seen and from which country, never which build or device it was. So a customer is counted only
 * when something our runners do not do is on record: it was back an hour or more after it was first seen, or
 * it opened from outside the US. Everything else "could not separate", never people. A count is POSSIBLE
 * people, not confirmed ones: our own phones that reopen an app, a store's review device or a bot abroad
 * can pass either test.
 * No operating-system or device list, so a new Simulator or emulator version cannot start counting.
 *
 * Aggregates only: no customer id or attribute leaves this file.
 */
import { NamedStop } from "./scorecard-readers.mjs";
import { PEOPLE_NOTE } from "../../../src/shared/boss/growth/scoreboard.mjs";

const RC = "https://api.revenuecat.com";
const DAY_MS = 86_400_000;
const BACK_AFTER_MS = 3_600_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

/** One GET, waiting out RevenueCat's rate limit. The key goes to RevenueCat's own host and nowhere else. */
async function get(ctx, key, path) {
  const url = new URL(path, RC);
  if (url.origin !== RC) throw new NamedStop("REVENUECAT_SHAPE", "RevenueCat's next page points away from RevenueCat.");
  for (let tries = 1; ; tries++) {
    const r = await ctx.fetch(url.href, { headers: { authorization: `Bearer ${key}` } });
    if (r.status !== 429 || tries >= 5) return r;
    const wait = Math.min(Number(r.headers?.get("retry-after")) || 10, 60);
    await (ctx.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))))(wait * 1000);
  }
}

/** Every customer of the project, or a named stop: a list cut short is a low number that looks real. */
async function allCustomers(ctx, key, keyName, project) {
  const rows = [], seen = new Set();
  let next = `/v2/projects/${project}/customers?limit=100`;
  while (next) {
    if (seen.has(next)) throw new NamedStop("REVENUECAT_SHAPE", "RevenueCat's customer list repeats a page.");
    seen.add(next);
    const r = await get(ctx, key, next);
    if (r.status === 403) throw new NamedStop("KEY_REFUSED", `${keyName} lacks RevenueCat's customer_information:customers:read permission.`);
    if (!r.ok) throw new NamedStop("REVENUECAT_UNREADABLE", `RevenueCat's customer list stopped at page ${seen.size} (${r.status}); part of a list is not a count.`);
    const j = await r.json().catch(() => null);
    if (!Array.isArray(j?.items)) throw new NamedStop("REVENUECAT_SHAPE", `RevenueCat's customer list page ${seen.size} has no items.`);
    rows.push(...j.items);
    next = j.next_page ?? null;
  }
  return rows;
}

/** `{ people, unsure }` among the customers whose `field` time is at or after `since`. */
export function splitPeople(customers, field, since) {
  let people = 0, unsure = 0;
  for (const c of customers) {
    if (!Number.isFinite(c?.first_seen_at)) throw new NamedStop("REVENUECAT_SHAPE", "a RevenueCat customer has no first_seen_at.");
    if (!(c[field] >= since)) continue;
    const back = c.last_seen_at - c.first_seen_at >= BACK_AFTER_MS;
    const abroad = Boolean(c.last_seen_country) && c.last_seen_country !== "US";
    if (back || abroad) people++;
    else unsure++;
  }
  return { people, unsure };
}

/**
 * New customers from our Test Store builds, from RevenueCat's "new customers by first app" chart. It only names
 * some of the "could not separate" ones as ours; null (no permission, any failure) leaves them unnamed.
 */
async function testStoreInstalls(ctx, key, project, since) {
  try {
    const r = await get(ctx, key, `/v2/projects/${project}/charts/customers_new?segment=first_app_id&aggregate=total&resolution=0&start_date=${dayOf(since)}&end_date=${dayOf(ctx.now)}`);
    if (!r.ok) return null;
    const j = await r.json();
    const test = j.segments.filter((s) => !s.is_total && s.display_name.endsWith("(Test Store)"));
    const n = test.reduce((sum, s) => sum + Number(j.summary.total[s.display_name]["New Customers"]), 0);
    return Number.isInteger(n) ? n : null;
  } catch {
    return null;
  }
}

/**
 * New people in each of the two weeks of `windows` (weekNumbers.mjs), told apart the same way. A week
 * with no one countable and someone who could not be separated is "unsure", never 0.
 */
export async function peopleWindows(ctx, { key, keyName, project }, { instants: [a, b, c] }) {
  const customers = await allCustomers(ctx, key, keyName, project);
  // `!(>=)`, so a customer with no first_seen_at is still there for splitPeople to refuse.
  const week = (from, to) => splitPeople(customers.filter((x) => !(x?.first_seen_at >= to)), "first_seen_at", from);
  const now = week(b, c), before = week(a, b);
  return { now: now.people, before: before.people, unsureNow: !now.people && now.unsure > 0, unsureBefore: !before.people && before.unsure > 0 };
}

/**
 * Paid app transactions in each of the two weeks, from RevenueCat's revenue chart, by UTC day (the
 * chart's own day). Every day of both weeks must be there and finished: a week short of a day is not read.
 */
export async function appSalesWindows(ctx, { key, keyName, project }, { edges: [start, middle, end] }) {
  const last = dayOf(Date.parse(end) - DAY_MS);
  const r = await get(ctx, key, `/v2/projects/${project}/charts/revenue?resolution=0&start_date=${start}&end_date=${last}`);
  if (r.status === 403) throw new NamedStop("KEY_REFUSED", `${keyName} lacks RevenueCat's charts_metrics:charts:read permission.`);
  if (!r.ok) throw new NamedStop("REVENUECAT_UNREADABLE", `RevenueCat's revenue chart did not load (${r.status}).`);
  const j = await r.json().catch(() => null);
  const measure = j?.measures?.findIndex((m) => m.display_name === "Transactions") ?? -1;
  if (measure < 0 || !Array.isArray(j.values)) throw new NamedStop("REVENUECAT_SHAPE", "RevenueCat's revenue chart has no transactions.");
  const days = new Map(j.values.filter((v) => v.measure === measure && !v.incomplete && Number.isFinite(v.value)).map((v) => [dayOf(v.cohort * 1000), v.value]));
  const out = { now: 0, before: 0 };
  for (let t = Date.parse(start); t <= Date.parse(last); t += DAY_MS) {
    const day = dayOf(t);
    if (!days.has(day)) throw new NamedStop("NOT_FINISHED", `RevenueCat's chart has no finished ${day}.`);
    out[day >= middle ? "now" : "before"] += days.get(day);
  }
  return out;
}

/** The reading for `new_customers` or `active_users` over the last 28 days (today and the 27 before, UTC). */
export async function peopleCount(ctx, { key, keyName, project, metric }) {
  const since = Date.parse(dayOf(ctx.now - 27 * DAY_MS));
  const isNew = metric === "new_customers";
  const { people, unsure } = splitPeople(await allCustomers(ctx, key, keyName, project), isNew ? "first_seen_at" : "last_seen_at", since);
  const test = isNew && unsure ? await testStoreInstalls(ctx, key, project, since) : null;
  const ours = test > 0 && test <= unsure ? test : 0;
  const rest = unsure - ours;
  const what = isNew ? "new installs" : "active installs";
  if (!people && rest) {
    throw new NamedStop("COULD_NOT_SEPARATE", `could not separate ${rest} ${what} from our test runs (one short US visit each).${ours ? ` ${ours} more are from our Test Store builds.` : ""}`);
  }
  return {
    raw: people,
    note: `${PEOPLE_NOTE} Counted: back an hour or more later, or outside the US.${ours ? ` From our Test Store builds: ${ours}.` : ""}${rest ? ` Could not separate: ${rest} (one short US visit).` : ""}`,
  };
}
