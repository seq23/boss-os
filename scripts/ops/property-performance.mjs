/**
 * WHAT IS WORKING AND WHAT IS NOT — Camille's weekly read of the properties.
 *
 * Her ask: "the employees should also be looking for ways to help me improve my side hustles.
 * checking google search console and figuring out whats working and whats fucking not."
 *
 * ─── This is deliberately NOT the daily check I argued against ──────────────
 *
 * Search Console lags two to three days, so a daily number is yesterday's weather with no decision
 * attached — a habit rather than a system. Weekly, compared against the previous week, is the
 * shortest window where a change means anything.
 *
 * Views count here too, not only clicks (22 Dec 2026). A sudden or slow loss of views is caught
 * daily by search-watch.mjs; this stays the weekly read of queries and pages. One reader for both:
 * src/shared/boss/searchWatch/gsc.mjs.
 *
 * ─── It reports MOVEMENT, not totals ────────────────────────────────────────
 *
 * A table of impressions is a dashboard: she reads it, feels something, and does nothing. What can
 * actually be acted on is what CHANGED — a query that gained a hundred impressions and no clicks is
 * a title tag problem; a page that lost half its clicks is a ranking slip; a query newly appearing
 * is a foothold. Those have different fixes, so they are reported as different things.
 *
 * ─── Why a local script and not an agent ────────────────────────────────────
 *
 * The Claude Code runner strips every credential from its environment on purpose — nothing matching
 * KEY, TOKEN, SECRET or PASSCODE survives — so an agent cannot authenticate to her Search Console
 * and should not be able to. Agents research the open web; local jobs read her accounts. That split
 * is the architecture rather than an inconvenience, and it is why this runs as her.
 */

import { gscToken, listSites, query } from "../../src/shared/boss/searchWatch/gsc.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const JSON_OUT = process.argv.includes("--json");
const MIN_IMPRESSIONS = Number(process.env.GSC_MIN_IMPRESSIONS ?? 50);

const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

/** Rows for one dimension, or null when Google could not be read (never an empty week). */
async function rowsBy(token, site, dimension, startDate, endDate) {
  const r = await query(token, site, { startDate, endDate, dimensions: [dimension], rowLimit: 500 });
  return r.ok ? r.rows : null;
}

/** Views (impressions) as Search Console totals them: by date, so rare searches are not left out. */
async function totalViews(token, site, startDate, endDate) {
  const rows = await rowsBy(token, site, "date", startDate, endDate);
  return rows && rows.reduce((n, r) => n + r.impressions, 0);
}

/**
 * Week over week, per key.
 *
 * THE LAG IS BUILT IN. Search Console is two to three days behind, so "this week" ends three days
 * ago rather than today — otherwise the most recent days are always partial and every property
 * looks like it is collapsing.
 */
function compare(current, previous) {
  const prev = new Map((previous ?? []).map((r) => [r.keys[0], r]));
  const out = [];
  for (const row of current ?? []) {
    const key = row.keys[0];
    const was = prev.get(key);
    out.push({
      key,
      clicks: row.clicks,
      impressions: row.impressions,
      position: row.position,
      clicks_delta: row.clicks - (was?.clicks ?? 0),
      impressions_delta: row.impressions - (was?.impressions ?? 0),
      position_delta: was ? was.position - row.position : null, // positive = improved
      is_new: !was,
    });
  }
  // Anything that vanished entirely: the loudest signal and invisible if you only read what is there.
  for (const [key, was] of prev) {
    if (!(current ?? []).some((r) => r.keys[0] === key) && was.clicks > 0) {
      out.push({
        key, clicks: 0, impressions: 0, position: null,
        clicks_delta: -was.clicks, impressions_delta: -was.impressions,
        position_delta: null, is_new: false, vanished: true,
      });
    }
  }
  return out;
}

async function main() {
  const creds = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON ?? "null");
  if (!creds) { console.error("No service account in the environment."); process.exitCode = 1; return; }
  const auth = await gscToken(JSON.stringify(creds));
  if (!auth.ok) throw new Error(auth.why);
  const { token } = auth;

  const list = await listSites(token);
  if (!list.ok) {
    throw new Error(
      `Search Console refused (${list.why}). The service account must be added as a user on ` +
      `each property: Search Console → Settings → Users and permissions → Add user → ` +
      `${creds.client_email} (Full or Restricted).`,
    );
  }
  const { sites } = list;

  // This week ends 3 days ago because the data does; the week before it is the comparison.
  const thisWeek = [day(10), day(3)];
  const lastWeek = [day(17), day(10)];

  const report = [];
  for (const site of sites) {
    const [qNow, qPrev, pNow, pPrev, views, viewsPrev] = await Promise.all([
      rowsBy(token, site, "query", ...thisWeek),
      rowsBy(token, site, "query", ...lastWeek),
      rowsBy(token, site, "page", ...thisWeek),
      rowsBy(token, site, "page", ...lastWeek),
      totalViews(token, site, ...thisWeek),
      totalViews(token, site, ...lastWeek),
    ]);
    if (qNow === null) continue;

    const queries = compare(qNow, qPrev).filter((r) => r.impressions >= MIN_IMPRESSIONS || r.vanished);
    const pages = compare(pNow, pPrev);

    report.push({
      site,
      clicks: (qNow ?? []).reduce((n, r) => n + r.clicks, 0),
      clicks_prev: (qPrev ?? []).reduce((n, r) => n + r.clicks, 0),
      // null is "not read", never zero. A site can lose its views while its few clicks hold.
      views,
      views_prev: viewsPrev,
      /*
       * THE THREE THINGS THAT HAVE DIFFERENT FIXES.
       * Rising = do more of it. Impressions up with no clicks = the title or snippet is wrong, not
       * the ranking. Falling = something slipped, and it is the only one that is urgent.
       */
      rising: queries.filter((r) => r.clicks_delta > 0).sort((a, b) => b.clicks_delta - a.clicks_delta).slice(0, 5),
      seen_not_clicked: queries
        .filter((r) => r.impressions_delta > 20 && r.clicks_delta <= 0 && r.clicks === 0)
        .sort((a, b) => b.impressions_delta - a.impressions_delta).slice(0, 5),
      falling: queries.filter((r) => r.clicks_delta < 0).sort((a, b) => a.clicks_delta - b.clicks_delta).slice(0, 5),
      pages_falling: pages.filter((r) => r.clicks_delta < -2).sort((a, b) => a.clicks_delta - b.clicks_delta).slice(0, 3),
    });
  }

  if (JSON_OUT) { console.log(JSON.stringify({ checked_at: new Date().toISOString(), report }, null, 2)); return; }

  console.log(`Property performance — ${thisWeek[0]} to ${thisWeek[1]} vs the week before\n`);
  console.log(owedLines(sites.length, "property reads", "the service account has no Search Console property"));
  console.log(`OUTPUT ${report.length} property reads\n`);
  for (const r of report) {
    const delta = r.clicks - r.clicks_prev;
    const arrow = delta > 0 ? "↑" : delta < 0 ? "↓" : "→";
    console.log(`${r.site}`);
    console.log(`  ${r.clicks} clicks ${arrow} ${delta >= 0 ? "+" : ""}${delta}; views ${r.views ?? "not read"} (week before ${r.views_prev ?? "not read"})`);
    for (const q of r.rising) console.log(`    rising    "${q.key}" +${q.clicks_delta} clicks`);
    for (const q of r.seen_not_clicked) console.log(`    seen only "${q.key}" +${q.impressions_delta} impressions, 0 clicks — title/snippet, not ranking`);
    for (const q of r.falling) console.log(`    falling   "${q.key}" ${q.clicks_delta} clicks`);
    for (const p of r.pages_falling) console.log(`    page down ${p.key} ${p.clicks_delta} clicks`);
    if (!r.rising.length && !r.seen_not_clicked.length && !r.falling.length) console.log("    nothing moved enough to act on");
    console.log();
  }
}

main().catch((err) => {
  console.error(`property performance failed: ${err?.message ?? err}`);
  process.exitCode = 1;
});
