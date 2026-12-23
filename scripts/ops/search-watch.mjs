#!/usr/bin/env node
/**
 * THE DAILY SEARCH WATCH (owner, 22 Dec 2026: "figure out how to auotmatically find out and fix").
 * Reads every Search Console property, applies src/shared/boss/searchWatch/rules.mjs and, with
 * `--act`, keeps its memory. Without `--act` it only prints: nothing is written, paused or sent.
 *   npm run -s vault:run -- node scripts/ops/search-watch.mjs                 (dry run)
 *   node scripts/ops/search-watch.mjs --act                                   (the cloud job)
 *   ... --replay [--days 119] [--all]   what would have been said, day by day
 *   ... --today YYYY-MM-DD --state <dir>
 * A run that reads nothing, or finds Google's data late, stops by name and is never green.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { addDays, replay, THRESHOLDS } from "../../src/shared/boss/searchWatch/rules.mjs";
import { advance } from "../../src/shared/boss/searchWatch/run.mjs";
import { publicName, siteInfo } from "../../src/shared/boss/searchWatch/sites.mjs";
import { dailyViews, gscToken, listSites, pacificDay, pagesWithViews, siteName } from "../../src/shared/boss/searchWatch/gsc.mjs";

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
  const said = events.filter((e) => e.say);
  const hers = said.filter((e) => e.type === "outage" || siteInfo(e.site).tell);
  const unread = Object.values(series).filter((s) => !s).length;
  console.log(`OUTPUT ${list.sites.length - unread} properties replayed, ${unread} not read; ${days} days to ${today}`);
  console.log(`said ${said.length} (${said.filter((e) => e.type !== "recovered").length} falls, ${said.filter((e) => e.type === "recovered").length} recoveries); recorded only ${events.length - said.length}; to her (client and dropped sites left out) ${hers.length} messages; thresholds ${JSON.stringify(THRESHOLDS.red)}`);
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

const run = advance(prior, series, today, { pages });
for (const e of run.events) {
  const who = e.site ? publicName(e.site) : `${e.red} of ${e.of} sites red`;
  console.log(`${e.day} ${e.say ? "SAY  " : "noted"} ${e.type}${e.rule ? ` ${e.rule}` : ""} ${who}${e.from ? ` ${Math.round(e.from)} -> ${Math.round(e.to ?? 0)}` : ""}${e.pause ? " [pause]" : ""}`);
}
if (run.notRead.length) console.log(`not read: ${run.notRead.map(publicName).join(", ")}`);

if (act) {
  mkdirSync(stateDir, { recursive: true });
  writeFileSync(stateFile, JSON.stringify(run.state));
}
console.log(`OUTPUT ${run.judged} properties judged, ${run.notRead.length} not read, to ${run.upTo}${run.firstRun ? " (first run)" : ""}${act ? "" : " (dry run: nothing written, paused or sent)"}`);
if (run.late) stop("GSC_DATA_LATE", `Google's newest day ends the watch at ${run.upTo}, not ${today}`);
