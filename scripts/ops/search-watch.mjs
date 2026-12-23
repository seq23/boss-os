#!/usr/bin/env node
/**
 * THE DAILY SEARCH WATCH. So far one mode, read-only: replay the fall rule day by day over what
 * Search Console still holds, and print what would have been said and when.
 *   npm run -s vault:run -- node scripts/ops/search-watch.mjs --replay [--days 119] [--all] [--today YYYY-MM-DD]
 * `--all` also prints the yellows that are only recorded.
 */
import { addDays, replay, THRESHOLDS } from "../../src/shared/boss/searchWatch/rules.mjs";
import { siteInfo } from "../../src/shared/boss/searchWatch/sites.mjs";
import { dailyViews, gscToken, listSites, pacificDay, siteName } from "../../src/shared/boss/searchWatch/gsc.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const stop = (code, why) => { console.error(`NAMED STOP [${code}] ${why}`); process.exit(2); };
if (!args.includes("--replay")) stop("NOT_BUILT", "only --replay exists yet");

const auth = await gscToken(process.env.GSC_SERVICE_ACCOUNT_JSON ?? "");
if (!auth.ok) stop("GSC_NOT_READ", auth.why);
const list = await listSites(auth.token);
if (!list.ok) stop("GSC_NOT_READ", list.why);

const today = opt("--today", pacificDay());
const days = Number(opt("--days", "119"));
const series = {};
for (const url of list.sites) {
  const r = await dailyViews(auth.token, url, addDays(today, -(days + 120)), today);
  series[siteName(url)] = r.ok ? r.byDate : null;
}
const unread = Object.keys(series).filter((s) => !series[s]);
if (unread.length === list.sites.length) stop("GSC_NOT_READ", "no property could be read");

const events = replay(series, addDays(today, -days), today);
const shown = events.filter((e) => args.includes("--all") || e.say);
for (const e of shown) {
  console.log(e.type === "outage"
    ? `${e.day} data problem or shared outage (${e.red} of ${e.of} sites red)`
    : `${e.day} ${e.say ? "SAID " : "kept "} ${e.type.padEnd(10)} ${e.level.padEnd(6)} ${String(e.rule ?? "").padEnd(8)} ${e.site}  ${Math.round(e.from)} -> ${Math.round(e.to)} a day`);
}
const count = (f) => events.filter(f).length;
const said = (type) => count((e) => e.say && type.includes(e.type));
console.log(`OUTPUT ${list.sites.length - unread.length} properties_read · not read: ${unread.length}`);
console.log(`said: ${count((e) => e.say)} (falls ${said(["alarm", "raised", "still_down"])}, recoveries ${said(["recovered"])}) · recorded only: ${count((e) => !e.say)} · lag ${THRESHOLDS.lagDays} days`);
const hers = events.filter((e) => e.say && siteInfo(e.site).tell);
console.log(`to her, client and dropped sites left out: ${hers.length} in ${days} days`);
