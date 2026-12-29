#!/usr/bin/env node
/**
 * THE DAILY SEARCH WATCH (owner, 22 Dec 2026: "figure out how to auotmatically find out and fix").
 * Reads every Search Console property, applies src/shared/boss/searchWatch/rules.mjs and, with
 * `--act`, works out why, pauses new pages on a falling site, opens a repair card, hands Google a
 * missing sitemap, and writes her morning lines (effects.mjs). Without `--act` it only prints what it
 * would do and say: it reads, and writes, pauses and sends nothing.
 * Then it reads every page her own sites list and, for a page changed outside the search engine,
 * says what Google showed it in the 14 days before and after (searchWatch/edits.mjs, edits.json).
 * Last, once a week a site: which main pages of each selling site Google does not list
 * (searchWatch/mainPages.mjs, pages.json).
 *   npm run -s vault:run -- node scripts/ops/search-watch.mjs                 (dry run)
 *   node scripts/ops/search-watch.mjs --act                                   (the cloud job)
 *   ... --replay [--days 119] [--all]   what would have been said, day by day
 *   ... --today YYYY-MM-DD --state <dir>
 * A run that reads nothing, leaves more than a quarter of the sites unread, or finds Google's data
 * late, stops by name and is never green.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { addDays, listedPages, replay, risingFast, THRESHOLDS } from "../../src/shared/boss/searchWatch/rules.mjs";
import { advance, partlyRead, surgeDays } from "../../src/shared/boss/searchWatch/run.mjs";
import { DROPPED, OURS, publicName, siteInfo } from "../../src/shared/boss/searchWatch/sites.mjs";
import { dailyViews, gscToken, inspect, listSitemaps, listSites, pacificDay, pagesWithViews, pageViews, siteName, submitSitemap } from "../../src/shared/boss/searchWatch/gsc.mjs";
import { classify } from "../../src/shared/boss/searchWatch/cause.mjs";
import { gather, github } from "../../src/shared/boss/searchWatch/gather.mjs";
import { applyHold, CONFIG } from "../../src/shared/boss/searchWatch/hold.mjs";
import { respond } from "../../src/shared/boss/searchWatch/effects.mjs";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";
import { runEdits } from "../../src/shared/boss/searchWatch/edits.mjs";
import { checkMainPages, pagesText, sellingSites, workFor } from "../../src/shared/boss/searchWatch/mainPages.mjs";
import { offDesk } from "../../src/shared/boss/intake/mail.mjs";
import { readMain } from "./lib/main-pages.mjs";
import { chicagoDay } from "../../src/shared/boss/switches/posting.mjs";
import { readPages } from "./lib/page-reads.mjs";
import { bossApi } from "./lib/duty-kit.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const stop = (code, why) => { console.log(`NAMED STOP [${code}] ${why}`); process.exit(2); };
const act = args.includes("--act");
const today = opt("--today", pacificDay());
const stateDir = opt("--state", join(homedir(), ".boss-os", "search-watch"));
const stateFile = join(stateDir, "state.json");

/** No file is a first run. A file that will not parse is never treated as one. */
function readState() {
  let raw;
  try { raw = readFileSync(stateFile, "utf8"); } catch (e) {
    if (e?.code === "ENOENT") return null;
    stop("STATE_UNREADABLE", "the watch's memory could not be opened");
  }
  try {
    const s = JSON.parse(raw);
    if (s?.version === 1) return s;
  } catch { /* said below */ }
  return stop("STATE_UNREADABLE", "the watch's memory is not what this run wrote");
}

/** The changed-page and main-page memories: no file is a first read, a file that will not parse never is one. */
function readMemory(file, what) {
  let raw;
  try { raw = readFileSync(file, "utf8"); } catch (e) {
    if (e?.code === "ENOENT") return null;
    throw new Error(`the ${what} memory could not be opened`);
  }
  const s = JSON.parse(raw);
  if (s?.version !== 1) throw new Error(`the ${what} memory is not what this run wrote`);
  return s;
}

const auth = await gscToken(process.env.GSC_SERVICE_ACCOUNT_JSON ?? "");
if (!auth.ok) stop("GSC_NOT_READ", auth.why);
const list = await listSites(auth.token);
if (!list.ok) stop("GSC_NOT_READ", list.why);

const days = Number(opt("--days", "119"));
const span = args.includes("--replay") ? days + 120 : 240;
const series = {};
const urls = {};
for (const url of list.sites) {
  const r = await dailyViews(auth.token, url, addDays(today, -span), today);
  series[siteName(url)] = r.ok ? r.byDate : null;
  urls[siteName(url)] = url;
}
if (Object.values(series).every((s) => !s)) stop("GSC_NOT_READ", "no property could be read");

if (args.includes("--replay")) {
  const events = replay(series, addDays(today, -days), today);
  const shown = events.filter((e) => args.includes("--all") || e.say);
  for (const e of shown) {
    console.log(e.type === "outage"
      ? `${e.day} data problem or shared outage (${e.red} of ${e.of} sites red)`
      : `${e.day} ${e.say ? "SAID " : "noted"} ${e.type} ${e.rule} ${publicName(e.site)} ${Math.round(e.from)} -> ${Math.round(e.to ?? 0)}${e.pause ? " [pause]" : ""}`);
  }
  // Quiet warnings, judged against the pages each site lists today: Google keeps no history of that.
  let warned = 0;
  for (const [site, url] of Object.entries(urls)) {
    const rises = surgeDays(series[site], addDays(today, -days), today);
    if (!rises.length || !(listedPages(await listSitemaps(auth.token, url)) >= THRESHOLDS.surge.minListed)) continue;
    for (const r of rises) console.log(`${r.day} rising fast ${publicName(site)} ${Math.round(r.from)} -> ${Math.round(r.to)} (pages as listed today)`);
    if (siteInfo(site).tell) warned += rises.length;
  }
  const said = events.filter((e) => e.say);
  // A client's fall reaches her as one line too; a client's recovery does not.
  const hers = said.filter((e) => e.type === "outage" || siteInfo(e.site).tell || (siteInfo(e.site).kind === "client" && e.type !== "recovered"));
  const unread = Object.values(series).filter((s) => !s).length;
  console.log(`OUTPUT ${list.sites.length - unread} properties replayed, ${unread} not read; ${days} days to ${today}`);
  console.log(`said ${said.length} (${said.filter((e) => e.type !== "recovered").length} falls, ${said.filter((e) => e.type === "recovered").length} recoveries); recorded only ${events.length - said.length}; to her ${hers.length} messages and ${warned} quiet warnings; thresholds ${JSON.stringify(THRESHOLDS.red)}`);
  process.exit(0);
}

const prior = readState();
// Distinct pages with a view, the last two weeks against the two before. A failed read is no finding.
const pages = {};
const w = THRESHOLDS.pages.window;
const end = addDays(today, -THRESHOLDS.lagDays);
for (const [site, url] of Object.entries(urls)) {
  if (!series[site]) continue;
  const now = await pagesWithViews(auth.token, url, addDays(end, -(w - 1)), end);
  const before = await pagesWithViews(auth.token, url, addDays(end, -(2 * w - 1)), addDays(end, -w));
  pages[site] = now.ok && before.ok ? { now: now.count, before: before.count } : null;
}

// Only a site whose views are shooting up is asked how many pages it lists.
const listed = {};
for (const [site, url] of Object.entries(urls)) {
  if (risingFast(series[site], end)) listed[site] = listedPages(await listSitemaps(auth.token, url));
}

const run = advance(prior, series, today, { pages, listed, ours: OURS, dropped: DROPPED });
for (const e of run.events) {
  const who = e.site ? publicName(e.site) : `${e.red} of ${e.of} sites red`;
  console.log(`${e.day} ${e.say ? "SAY  " : "noted"} ${e.type}${e.rule ? ` ${e.rule}` : ""} ${who}${e.from ? ` ${Math.round(e.from)} -> ${Math.round(e.to ?? 0)}` : ""}${e.pause ? " [pause]" : ""}`);
}
if (run.notRead.length) console.log(`not read: ${run.notRead.map(publicName).join(", ")}`);

const keep = (state) => {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile, JSON.stringify(state));
};
const check = async (site, opened) => {
  const who = siteInfo(site);
  const ev = await gather(site, opened, { token: auth.token, siteUrl: urls[site], repo: who.repo ? `seq23/${who.repo}` : null, githubToken: process.env.GH_TOKEN, today });
  return { cause: classify(site, ev), sitemap: ev.sitemap, submitted: ev.submitted };
};
let api;
const boss = async () => (api ??= await bossApi());
const hands = act
  ? {
      check, save: keep,
      publish: async (domain, action) => (await boss()).post("/search-watch/publishing", { domain, action, date: today }),
      card: async ({ title, prompt }) => (await boss()).post("/tasks", { title: title.slice(0, 160), lane: "ops", employee_id: "emp_repo", input: { origin: "repair", repair_kind: "site_fall", prompt } }),
      // One alarm with an owner per fall; until the route is deployed this throws, the memory keeps nothing, and the next run tries again.
      alarm: async (body) => (await boss()).post("/search-watch/falls", body),
      resubmit: async (site, url) => {
        const write = await gscToken(process.env.GSC_SERVICE_ACCOUNT_JSON ?? "", { scope: "https://www.googleapis.com/auth/webmasters" });
        return write.ok ? submitSitemap(write.token, urls[site], url) : write;
      },
    }
  : {
      // The dry run reads each settings file and works out the change it would make, without making it.
      check, save: () => {}, card: async () => {}, alarm: async () => ({ done: true, why: "dry run" }), resubmit: async () => ({ ok: true }),
      publish: async (domain, action) => {
        const file = await github(`repos/seq23/${siteInfo(domain).repo}/contents/${CONFIG}`, { token: process.env.GH_TOKEN });
        if (!file.ok) return { done: false, why: `GitHub refused the read (${file.why})` };
        if (!file.data) return { done: false, why: "no_switch" };
        const { done, why } = applyHold(Buffer.from(file.data.content, "base64").toString("utf8"), domain, { action, date: today });
        return { done, why };
      },
    };
const out = await respond(run, prior, today, hands);
console.log(`${act ? "did" : "would do"}: ${Object.entries(out.did).map(([k, n]) => `${k} ${n}`).join(", ")}`);
for (const line of out.lines) console.log(`${act ? "LINE" : "WOULD SAY"} ${line}`);

const say = (lines) => writeMorningSection("search_watch", { title: "Your sites' Google views", lines });
if (act) {
  say(out.lines);
  keep(out.state);
}

// Changed pages, after the fall watch is safely written: a slow or failed page read never costs it.
const editsFile = join(stateDir, "edits.json");
let editLines = [];
let editsFailed = null;
// A subdomain with no property of its own is counted in its domain's.
const property = (site) => urls[site] ?? (urls[site.split(".").slice(1).join(".")]?.startsWith("sc-domain:") ? urls[site.split(".").slice(1).join(".")] : null);
try {
  const memory = readMemory(editsFile, "changed-page");
  const readDay = opt("--today", chicagoDay(Date.now()));
  const began = Date.now(); // the job is cut at 30 minutes and saves nothing then
  const { reads, notRead, late } = await readPages(OURS.filter((d) => siteInfo(d).tell), memory?.pending, { deadline: began + 12 * 60_000 });
  const newest = Object.values(series).flatMap((s) => Object.keys(s ?? {})).sort().at(-1);
  const views = async (site, url, from, to) => (property(site) ? pageViews(auth.token, property(site), url, from, to) : { ok: false, why: "no property" });
  const edits = await runEdits(memory, reads, readDay, { newest, views, deadline: began + 18 * 60_000 });
  editLines = edits.lines;
  if (notRead.length) editLines = [...editLines, `Changed pages on ${notRead.join(", ")} could not be checked today: the page list or most pages did not answer.`];
  if (late) editLines = [...editLines, `Changed pages: ${late} pages were not reached in time today and are read tomorrow.`];
  console.log(`pages: ${reads.filter((r) => r.status === "ok").length} read, ${reads.filter((r) => r.status === "unread").length} not read, ${reads.filter((r) => r.status === "engine").length} engine pages, ${edits.changed} changed, ${edits.judged} judged, ${edits.waiting} waiting`);
  // The job's log is public and these lines carry view numbers: a real run logs the counts above only.
  if (!act) for (const line of editLines) console.log(`WOULD SAY ${line}`);
  if (act) {
    say([...out.lines, ...editLines]);
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(editsFile, JSON.stringify(edits.state));
  }
} catch (e) {
  editsFailed = String(e?.message ?? e).slice(0, 160);
  editLines = ["Changed pages could not be checked today."];
  if (act) say([...out.lines, ...editLines]);
}

// Main pages Google does not list, after the rest is safely written and on its own clock.
const pagesFile = join(stateDir, "pages.json");
let pagesStop = null;
try {
  const memory = readMemory(pagesFile, "main-page");
  const day = opt("--today", chicagoDay(Date.now()));
  const noelleOff = Boolean(offDesk("Noelle"));
  const answers = { asked: 0, got: 0 };
  const checked = await checkMainPages(memory, day, {
    read: readMain,
    ask: async (domain, url) => {
      const siteUrl = property(domain);
      if (!siteUrl) return { ok: false, why: "no Search Console property" };
      const r = await inspect(auth.token, siteUrl, url);
      answers.asked += 1;
      if (r.ok) answers.got += 1;
      return r;
    },
    file: act
      ? async (body) => (await boss()).post("/search-watch/pages", body)
      : async (body) => {
          if (body.action === "raise") console.log(`WOULD FILE ${pagesText({ ...body, card: workFor(body.domain).card, noelleOff })}`);
          return { done: true, why: "dry run" };
        },
    card: act ? hands.card : async ({ title, prompt }) => console.log(`WOULD OPEN CARD ${title} | ${prompt}`),
    // The job is cut at 30 minutes and saves nothing then: no site is started after minute 24 of the run.
    deadline: Math.min(Date.now() + 10 * 60_000, Date.now() + (24 * 60 - process.uptime()) * 1000),
    noelleOff,
  });
  if (!act) {
    // Never in a real run: the job's log is public and names friends' and clients' pages.
    for (const j of checked.report) {
      console.log(`SITE ${j.domain}: ${j.listed.length} listed, ${j.missing.length} missing, ${j.young.length} under 21 days, ${j.unchecked.length} not checked`);
      for (const u of j.listed) console.log(`  listed       ${u}`);
      for (const m of j.missing) console.log(`  MISSING      ${m.url} (${m.words}; live since ${j.seen[m.url]} or earlier)`);
      for (const m of j.young) console.log(`  young        ${m.url} (${m.words}; first known ${m.since})`);
      for (const m of j.unchecked) console.log(`  not checked  ${m.url} (${m.words})`);
    }
    for (const n of checked.notChecked) console.log(`SITE ${n.domain}: not checked, ${n.why}`);
    if (checked.line) console.log(`WOULD SAY ${checked.line}`);
  } else {
    if (checked.line) say([...out.lines, ...editLines, checked.line]);
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(pagesFile, JSON.stringify(checked.memory));
  }
  console.log(`main pages: ${checked.due} of ${sellingSites().length} sites due, ${checked.checked} fully checked, ${checked.report.filter((j) => j.unchecked.length).length} with a page not checked, ${checked.notChecked.length} not read, ${checked.late} left for tomorrow, ${checked.report.filter((j) => j.missing.length).length} with pages not listed, ${answers.got} of ${answers.asked} pages answered by Google`);
  for (const n of checked.notChecked) if (act) console.log(`main pages not checked: ${publicName(n.domain)}, ${n.why}`);
  if (checked.outage) pagesStop = ["PAGES_OUTAGE", "Google data problem or shared outage: nothing about main pages was opened or closed"];
  else if (checked.failed.length) pagesStop = ["PAGES_NOT_FILED", `${checked.failed.length} main-page findings could not be filed: ${checked.failed.map((f) => publicName(f.domain)).join(", ")}`];
  // Sites were due, Google answered nothing and no site is checked this week: the check did not happen. One site that
  // cannot be read while the others were checked is said in the morning line instead.
  else if (checked.due && !answers.got && !checked.checkedThisWeek) pagesStop = ["PAGES_NOT_READ", answers.asked ? `Google answered about none of ${answers.asked} pages` : `${checked.due} site${checked.due === 1 ? " was" : "s were"} due and Google was asked about no page`];
} catch (e) {
  pagesStop = ["PAGES_NOT_READ", String(e?.message ?? e).slice(0, 160)];
}
console.log(owedLines(run.judged + run.notRead.length, "properties judged"));
console.log(`OUTPUT ${run.judged} properties judged, ${run.notRead.length} not read, ${out.lines.length} morning lines, to ${run.upTo}${run.firstRun ? " (first run)" : ""}${act ? "" : " (dry run: nothing written, paused or sent)"}`);
if (editsFailed) stop("EDITS_NOT_READ", editsFailed);
if (partlyRead(run)) stop("GSC_PARTLY_READ", `${run.notRead.length} of ${run.notRead.length + run.judged} sites were not read: ${run.notRead.map(publicName).join(", ")}`);
if (run.late) stop("GSC_DATA_LATE", `Google's newest day ends the watch at ${run.upTo}, not ${today}`);
if (pagesStop) stop(...pagesStop);
