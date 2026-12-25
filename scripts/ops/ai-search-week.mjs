#!/usr/bin/env node
/**
 * SEARCH FOR AGENTS: IS IT WORTH IT? ONE LINE PER SITE, EVERY MONDAY (her ask 5 Dec 2026: "this the new cloudflare
 * thing that is supposed to help me get cited tho and we were measuring it to see if it was worth it").
 *
 * Cloudflare's Search for Agents stays on for the sites she kept (wekeepyouspry.com, aplayermode.com,
 * porchandparty901.com; pausing one takes the site off agent search, proven 5 Dec 2026). Each re-reads its site
 * every 24 hours and the re-reading is what costs (lib/ai-search-usage.mjs). This job sets that cost against what
 * the site got for it, for the 7 complete days before the run:
 *   - searches served: semantic + full-text searches the site's AI Search answered (any caller; no job of ours
 *     calls a site's agent search);
 *   - $ this week: the site's share of the ingestion tokens past the month's included 5M, at $0.75 per 1M;
 *   - ChatGPT: in how many of the week's buyer questions ChatGPT read, cited or named the site, from the nightly
 *     chatgpt-searches records (~/Work/tasks/logs/chatgpt-searches/<night>/<site>.json), with last week beside it.
 * The lines go to Notices in Simone's morning email (Monday 06:05 Central, before the 06:40 email), and each week's
 * numbers are kept in ~/Work/tasks/logs/ai-search-week/<last day>.json. In the week of 4 Jan 2027 it adds the
 * totals since 1 Dec, for the keep/stop verdict per site (an Open Loops row holds that verdict).
 *
 * Read-only on Cloudflare: no setting changes, no pausing, nothing spent. Vault token CLOUDFLARE_AI_SEARCH_TOKEN.
 *
 * Rule 0: `OUTPUT <n> site lines`. Cloudflare unreadable → COULDNT-CHECK (exit 75) with a Notices line. No site
 * with Search for Agents on, or no usage row at all for the week, → NAMED STOP (exit 3) with a Notices line. A
 * Notices line that cannot be written → NAMED STOP [NOTICE_UNWRITTEN] (exit 8).
 *
 *   npm run ai-search:week            # read, write the Notices lines and the week's record
 *   npm run ai-search:week -- --dry   # read and print only
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { dayOf } from "../../src/shared/boss/schedule/clock.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { AI_SEARCH_BILLED_FROM, AI_SEARCH_READABLE_DAYS, priceIngestion, readInstances, readUsage, searchesByInstance, usd } from "./lib/ai-search-usage.mjs";

export const VERDICT_FROM = "2027-01-04";
export const VERDICT_UNTIL = "2027-01-10";
export const MEASURED_SINCE = "2026-12-01";

const HOME = homedir();
const CSQ_OUT = process.env.CSQ_OUT || join(HOME, "Work/tasks/logs/chatgpt-searches");
const CSQ_SITES = process.env.CSQ_SITES || join(HOME, "bin/chatgpt-searches-sites.json");
const RECORDS = process.env.AI_SEARCH_WEEK_OUT || join(HOME, "Work/tasks/logs/ai-search-week");

const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dayWords = (day) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
const count = (n) => Math.round(n).toLocaleString("en-US");

/** ISO week of a YYYY-MM-DD, as chatgpt-searches writes it ("2026-W49"). Pure. */
export function isoWeek(day) {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow);
  const y = d.getUTCFullYear();
  const wk = Math.ceil(((d - Date.UTC(y, 0, 1)) / 86_400_000 + 1) / 7);
  return `${y}-W${String(wk).padStart(2, "0")}`;
}

/** The 7 complete days before the run, in Central: { from, to }. On a Monday that is Monday to Sunday. Pure. */
export function weekWindow(now) {
  const to = dayOf(now, undefined, -1);
  return { from: addDays(to, -6), to };
}

/**
 * ChatGPT's showings of one site for one ISO week from the nightly records. `nights` is
 * [{ night, verdict, line, sites: { <siteId>: { week, asked: { n: { status, ours } } } } }].
 * → { checked, ours } or { checked: 0, why } . Pure.
 */
export function chatgptWeek(siteId, week, nights) {
  const asked = {};
  let why = null;
  for (const n of [...(nights ?? [])].sort((a, b) => String(a.night).localeCompare(String(b.night)))) {
    const s = n.sites?.[siteId];
    if (s && s.week === week) for (const [k, r] of Object.entries(s.asked ?? {})) if (r?.status === "CHECKED") asked[k] = r;
    if (n.week === week && n.verdict && n.verdict !== "PASS") why = String(n.line ?? "").split(/[;:]/)[0].trim() || null;
  }
  const rows = Object.values(asked);
  if (!rows.length) return { checked: 0, ours: 0, why };
  return { checked: rows.length, ours: rows.filter((r) => r.ours === true).length, why: null };
}

/** The chatgpt-searches site whose first domain is this host (aplayermode.com is also a second domain elsewhere). Pure. */
export function siteForHost(host, sites) {
  return (sites ?? []).find((s) => String(s?.domains?.[0] ?? "").toLowerCase() === host) ?? null;
}

function chatgptWords(c, last) {
  const lastWords = last.checked ? `last week ${last.ours} of ${last.checked}` : "last week not checked";
  if (!c.checked) return `ChatGPT not checked this week${c.why ? ` (${c.why.replace(/\.$/, "")})` : ""}; ${lastWords}`;
  return `ChatGPT showed it in ${c.ours} of ${c.checked} buyer questions; ${lastWords}`;
}

/**
 * THE DAY STORE. Cloudflare answers only the last 31 days, but a week's price needs every day since the 1st of its
 * month, and the 4 Jan verdict every day since 1 Dec. So each run keeps what it read, per day and instance, with
 * the days it read whole (`covered`); a day never read is a gap, never a zero.
 * store: { ingest: {date: {instanceId: tokens}}, queries: {date: {instanceId: n}}, covered: [date] }
 */
export function mergeStore(store, { ingest, queries, since, to }) {
  const s = { ingest: { ...(store?.ingest ?? {}) }, queries: { ...(store?.queries ?? {}) }, covered: [...(store?.covered ?? [])] };
  for (let d = since; d <= to; d = addDays(d, 1)) { s.ingest[d] = {}; s.queries[d] = {}; if (!s.covered.includes(d)) s.covered.push(d); }
  for (const r of ingest) if (r.date >= since && r.date <= to && r.instanceId) s.ingest[r.date][r.instanceId] = (s.ingest[r.date][r.instanceId] ?? 0) + Number(r.tokens || 0);
  for (const r of queries) if (r.date >= since && r.date <= to && r.instanceId) s.queries[r.date][r.instanceId] = (s.queries[r.date][r.instanceId] ?? 0) + Number(r.count || 0);
  s.covered.sort();
  return s;
}

/** The store as rows again: { ingest: [{date, instanceId, tokens}], queries: [{date, instanceId, count}] }. Pure. */
export function storeRows(store) {
  const flat = (m, f) => Object.entries(m ?? {}).flatMap(([date, byId]) => Object.entries(byId).map(([instanceId, n]) => ({ date, instanceId, [f]: n })));
  return { ingest: flat(store?.ingest, "tokens"), queries: flat(store?.queries, "count") };
}

/** The first day pricing `from`..`to` needs that was never read, or null. Days before billing began need nothing. Pure. */
export function pricingGap(store, from, to) {
  const start = [`${from.slice(0, 7)}-01`, AI_SEARCH_BILLED_FROM].sort()[1];
  const covered = new Set(store?.covered ?? []);
  for (let d = start; d <= to; d = addDays(d, 1)) if (!covered.has(d)) return d;
  return null;
}

/**
 * Everything the week says, from what was read. Pure.
 * instances: [{id, host, paused}]; ingest/queries: rows from the 1st of `from`'s month to `to`;
 * chatgpt(host) → { now: {checked, ours, why}, last: {...} } | null; gap: the first unread day pricing needs, or null.
 * → { stop: null | {code, reason}, sites: [...], lines: [text] }
 */
export function buildWeek({ instances, ingest, queries, from, to, chatgpt, gap = null }) {
  const live = instances.filter((i) => !i.paused && i.host);
  if (!live.length) return { stop: { code: "NO_LIVE_SITES", reason: `Search for Agents is on for no site (${instances.length} instances, all paused)` }, sites: [], lines: [] };
  const inWindow = (r) => r.date >= from && r.date <= to;
  if (!ingest.some(inWindow) && !queries.some(inWindow)) {
    return { stop: { code: "NO_USAGE_ROWS", reason: `Cloudflare returned no AI Search usage at all for ${from} to ${to}, while ${live.length} site(s) re-read daily` }, sites: [], lines: [] };
  }
  const price = priceIngestion(ingest, from, to);
  const served = searchesByInstance(queries, from, to);
  const monthPrice = priceIngestion(ingest, `${to.slice(0, 7)}-01`, to);
  const sites = live.sort((a, b) => a.host.localeCompare(b.host)).map((i) => ({
    host: i.host,
    searches: served[i.id] ?? 0,
    tokens: price.byInstance[i.id]?.tokens ?? 0,
    cents: price.byInstance[i.id]?.cents ?? 0,
    chatgpt: chatgpt(i.host),
  }));
  const paused = instances.filter((i) => i.paused || !i.host);
  const pausedCents = paused.reduce((s, i) => s + (price.byInstance[i.id]?.cents ?? 0), 0);
  const pausedSearches = paused.reduce((s, i) => s + (served[i.id] ?? 0), 0);
  const money = (c) => (gap ? "$ not known" : usd(c));
  const lines = [
    `Search for Agents, ${dayWords(from)} to ${dayWords(to)}: what each site's agent search answered, what re-reading the site cost, and whether ChatGPT showed the site. ${gap ? `Cost not known: Cloudflare's numbers for ${dayWords(gap)} were never read.` : `AI Search so far this month: ${usd(monthPrice.cents)} past what the plan includes.`}`,
    ...sites.map((s) => `${s.host}: ${count(s.searches)} ${s.searches === 1 ? "search" : "searches"} served, ${money(s.cents)} this week (${count(s.tokens)} tokens re-read); ${s.chatgpt ? chatgptWords(s.chatgpt.now, s.chatgpt.last) : "ChatGPT not read for this site"}.`),
  ];
  if (pausedCents >= 0.5 || pausedSearches) lines.push(`${paused.length} paused ${paused.length === 1 ? "site" : "sites"} together: ${count(pausedSearches)} searches served, ${money(pausedCents)} this week.`);
  return { stop: null, sites: gap ? sites.map((x) => ({ ...x, cents: null })) : sites, lines, pausedCents: gap ? null : pausedCents, monthCents: gap ? null : monthPrice.cents };
}

/** Totals since 1 Dec per live site, for the keep/stop verdict. Pure. */
export function verdictLines({ instances, ingest, queries, to, gap = null }) {
  if (gap) return [`Keep or stop each Search for Agents site: the totals since ${dayWords(MEASURED_SINCE)} cannot be given, Cloudflare's numbers for ${dayWords(gap)} were never read.`];
  const price = priceIngestion(ingest, MEASURED_SINCE, to);
  const served = searchesByInstance(queries, MEASURED_SINCE, to);
  return instances.filter((i) => !i.paused && i.host).map((i) => {
    const n = served[i.id] ?? 0, c = price.byInstance[i.id]?.cents ?? 0;
    return `Keep or stop ${i.host}? Since ${dayWords(MEASURED_SINCE)}: ${count(n)} ${n === 1 ? "search" : "searches"} served for ${usd(c)}${n ? `, ${usd(c / n)} a search` : ""}.`;
  });
}

/** The nightly chatgpt-searches records, read from disk: [{ night, verdict, line, week, sites }]. */
export function readChatgptNights(dir = CSQ_OUT) {
  if (!existsSync(dir)) return null;
  const out = [];
  for (const night of readdirSync(dir).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) {
    const sites = {};
    let meta = {};
    for (const f of readdirSync(join(dir, night)).filter((x) => x.endsWith(".json"))) {
      try {
        const j = JSON.parse(readFileSync(join(dir, night, f), "utf8"));
        if (f === "night.json") meta = j; else if (j?.site) sites[j.site] = j;
      } catch { /* a half-written file is skipped; its site reads "not checked" */ }
    }
    out.push({ night, verdict: meta.verdict, line: meta.line, week: meta.week, sites });
  }
  return out;
}

function readSites(file = CSQ_SITES) {
  try { const s = JSON.parse(readFileSync(file, "utf8")); return Array.isArray(s) ? s : s.sites ?? null; } catch { return null; }
}

/**
 * One run. Everything outside is passed in, so a test drives the real path with a fake Cloudflare.
 * → { code, lines, out: [console lines] }
 */
export async function runWeek({ now = Date.now(), env = process.env, fetchImpl = fetch, notices, record, store = {}, saveStore = () => {}, nights = readChatgptNights(), sites = readSites(), dry = false }) {
  const out = [];
  const say = (s) => out.push(s);
  const { from, to } = weekWindow(now);
  const today = dayOf(now);
  const verdictWeek = today >= VERDICT_FROM && today <= VERDICT_UNTIL;
  // Read as far back as Cloudflare allows (the month so far and more), so the store carries every day forward.
  const since = addDays(new Date(now).toISOString().slice(0, 10), -AI_SEARCH_READABLE_DAYS);
  const acct = env.CLOUDFLARE_ACCOUNT_ID, token = env.CLOUDFLARE_AI_SEARCH_TOKEN;
  const tell = (key, text) => (dry ? true : notices([{ text, key: `ai-search-week:${key}:${to}`, links: [] }]));

  const inst = await readInstances(acct, token, fetchImpl);
  const use = inst.instances ? await readUsage(acct, token, since, to, fetchImpl) : { why: null };
  const why = inst.why ?? use.why;
  if (why) {
    say(owedLines(null, "site lines"));
    say(`COULDNT-CHECK [AI_SEARCH_UNREAD] ${why}`);
    if (!tell("unread", `Search for Agents: this week's numbers could not be read from Cloudflare (${why}). Nothing was changed; the next run tries again.`)) { say("NAMED STOP [NOTICE_UNWRITTEN] the could-not-read line did not reach Notices"); return { code: 8, lines: [], out }; }
    say("OUTPUT 0 site lines");
    return { code: 75, lines: [], out };
  }
  const merged = mergeStore(store, { ingest: use.ingest, queries: use.queries, since, to });
  const rows = storeRows(merged);

  const chatgpt = (host) => {
    const s = siteForHost(host, sites);
    if (!s || !nights) return null;
    return { now: chatgptWeek(s.id, isoWeek(to), nights), last: chatgptWeek(s.id, isoWeek(addDays(to, -7)), nights) };
  };
  const week = buildWeek({ instances: inst.instances, ingest: rows.ingest, queries: rows.queries, from, to, chatgpt, gap: pricingGap(merged, from, to) });
  if (week.stop) {
    // Instances to report and no numbers for them is not "nothing owed".
    say(owedLines(null, "site lines"));
    say(`NAMED STOP [${week.stop.code}] ${week.stop.reason}`);
    if (!tell("stop", `Search for Agents: no weekly numbers this week. ${week.stop.reason}.`)) { say("NAMED STOP [NOTICE_UNWRITTEN] the stop line did not reach Notices"); return { code: 8, lines: [], out }; }
    say("OUTPUT 0 site lines");
    return { code: 3, lines: [], out };
  }
  const verdict = verdictWeek ? verdictLines({ instances: inst.instances, ingest: rows.ingest, queries: rows.queries, to, gap: pricingGap(merged, MEASURED_SINCE, to) }) : [];
  const lines = [...week.lines, ...verdict];
  say(owedLines(week.sites.length, "site lines", "Cloudflare lists no site with a search instance"));
  for (const l of lines) say(`  ${l}`);
  if (!dry) {
    saveStore(merged);
    if (!notices(lines.map((text, i) => ({ text, key: `ai-search-week:${i === 0 ? "head" : week.sites[i - 1]?.host ?? `more-${i}`}:${to}`, links: [] })))) {
      say("OUTPUT 0 site lines");
      say("NAMED STOP [NOTICE_UNWRITTEN] the week's lines did not reach Notices");
      return { code: 8, lines, out };
    }
    record({ from, to, at: new Date(now).toISOString(), sites: week.sites, pausedCents: week.pausedCents, monthCents: week.monthCents });
  }
  say(`OUTPUT ${week.sites.length} site lines`);
  say(`AI-SEARCH-WEEK-COMPLETE ${from} to ${to}${dry ? " (dry)" : ""}`);
  return { code: 0, lines, out };
}

const STORE = join(RECORDS, "days.json");
function loadStore() {
  try { return JSON.parse(readFileSync(STORE, "utf8")); } catch { return {}; }
}
function saveStoreFile(s) {
  mkdirSync(RECORDS, { recursive: true });
  writeFileSync(`${STORE}.tmp`, JSON.stringify(s));
  renameSync(`${STORE}.tmp`, STORE);
}

function writeRecord(rec) {
  mkdirSync(RECORDS, { recursive: true });
  const f = join(RECORDS, `${rec.to}.json`);
  writeFileSync(`${f}.tmp`, JSON.stringify(rec, null, 2));
  renameSync(`${f}.tmp`, f);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dry = process.argv.includes("--dry");
  const { toMorning } = await import("./lib/duty-kit.mjs");
  const res = await runWeek({ dry, notices: (lines) => toMorning("notices", { lines }), record: writeRecord, store: loadStore(), saveStore: saveStoreFile }).catch((e) => ({ code: 1, out: [owedLines(null, "site lines"), `AI-SEARCH-WEEK FAILED: ${e?.message ?? e}`] }));
  for (const l of res.out) console.log(l);
  process.exit(res.code);
}
