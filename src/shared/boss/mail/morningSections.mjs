/**
 * THE MORNING SECTIONS' PURE PARTS — shared by the writers (morning.mjs, on her Mac or a cloud runner)
 * and the Boss OS store (src/worker/boss/routes/morning.ts, D1 `morning_sections`), so the shape a
 * section must have and the way lines are appended are one rule in one place. No node imports: the
 * Worker bundles this file.
 */

import { HOME_TZ, civilIn, instantAt } from "../ownerTime.mjs";
import { BUSINESS_MAP, pausedReason, statusOf } from "../businessMap.mjs";
import SCHEDULE from "../schedule/manifest.json" with { type: "json" };
import { rowHoldReason } from "../schedule/heldDuties.mjs";
import { sectionChannelAsks } from "../growth/channelLock.mjs";

export const MORNING_EMAIL_HOUR = 6;
export const MORNING_EMAIL_MINUTE = 40;

/** The scheduled email instant on the Central calendar day containing now. */
export function morningEmailSlot(now = Date.now()) {
  const { y, m, d } = civilIn(now, HOME_TZ);
  return instantAt(HOME_TZ, y, m, d, MORNING_EMAIL_HOUR, MORNING_EMAIL_MINUTE);
}

/**
 * THE ONE SECTION REGISTRY. Producers: D writes deals + monique_found; L writes lp, prospects,
 * catchups; the Worker writes eightraise (L adds the live balance); E the rest. `expect` is the weekdays (Central) whose morning email must carry
 * a copy written within REPORT_IN_MS — the producer's schedule, said once here; a producer with
 * nothing to say posts an empty "all clear" so absence means it did not run (rule 0, 1 Nov 2026).
 * `null` = event-driven, never expected. `label` is the plain name her email uses when one is missing.
 *
 * `catchUp` (an expected section only, repair rc_m6gtk44dhfjq6rvj, 3 Nov 2026): the `npm run` args
 * that rewrite this section safely before the 06:32 Central catch-up's 06:40 deadline — only a
 * producer that sends nothing (proved against SENDING_PATTERNS by tests/morningCatchup.test.ts).
 * `catchUpWhy` is the plain reason it has none. Every expected section carries exactly one of the two.
 *
 * `catchUpLongWhy` (repair rc_m708yx6am3k3arpe, 9 Nov 2026) marks a `catchUp` too long for the eight
 * minutes before the email, and says why: it is skipped before 06:40 Central and run after it, when
 * there is no deadline left (the Mac was off at 06:00 on 9 Nov, so the Monday audit never ran and
 * grid_repos stayed missing all day — the catch-up refused it for a deadline already past).
 */
const DAILY = Object.freeze(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]);
/**
 * Sections whose business the one business map (business-map.json, redo plan item 7, 4 Dec 2026) holds
 * paused, parked or off: never rendered in the morning email, never expected, never caught up. A section
 * names its `business`; the map alone says whether that business runs, so restarting the brokerage is one
 * line in the map, never an edit here.
 */
export const sectionPausedWhy = (spec, map = BUSINESS_MAP) => {
  if (!spec?.business) return null;
  const why = pausedReason(spec.business, map);
  return why ? `${spec.business} ${statusOf(spec.business, map)} ${why}` : null;
};
export const pausedSections = (specs = MORNING_SECTION_SPECS, map = BUSINESS_MAP) => new Set(specs.filter((s) => sectionPausedWhy(s, map)).map((s) => s.name));
/**
 * HOLDS ARE READ FROM THE SCHEDULE (rc_maewa6s74kdn8h1e, 31 Dec 2026): a section's `jobs` are the Schedule rows
 * that write it. When every one is held (the row's own `paused` sentence, or the business map), the section is
 * not expected, and is expected again the day the hold comes off. `jobs: []` = written by the Worker's own tick
 * (no Schedule row), never held.
 */
export const heldSections = (specs = MORNING_SECTION_SPECS, manifest = SCHEDULE, map = BUSINESS_MAP) =>
  new Set(specs.filter((s) => s.jobs?.length && s.jobs.every((id) => rowHoldReason(id, manifest, map))).map((s) => s.name));
export const MORNING_SECTION_SPECS = Object.freeze([
  // interest-grid.mjs, daily 05:30 on her Mac (com.seq.boss-capital). No email: safe to catch up.
  // The brokerage's: while the business map holds the brokerage paused (her ruling 4 Dec 2026, "we can pause all of
  // that until further notice") the section is neither expected nor caught up (a catch-up would run the grid); its
  // duties are paused through their own switch (POST /api/duties/:id/pause).
  { name: "deals", label: "New deals", expect: null, business: "brokerage" },
  { name: "monique_found", label: "Monique's matches", expect: null, business: "brokerage" },
  // lp-daily.mjs 06:15 (Mac); prospects Mon–Fri 09:30, so the next morning's email (Mac);
  // catchups 06:20 (cloud, job-catchups.yml). Eightraise: Worker hourly tick from 05:00 Central;
  // lp-eightraise.mjs replaces it at 06:25 (Mac) with the live balance when readable.
  { name: "lp", label: "LP updates", jobs: Object.freeze(["lp-daily"]), expect: DAILY, catchUpWhy: "lp-daily.mjs can act on live LP replies; never re-run blind before the email" },
  {
    name: "prospects", label: "Prospect emails", jobs: Object.freeze(["prospects"]), expect: Object.freeze(["Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]),
    catchUpWhy: "lp-prospects.mjs sends prospect outreach; never re-run blind before the email",
  },
  { name: "catchups", label: "Catch up with", jobs: Object.freeze(["catchups"]), expect: DAILY, catchUpWhy: "moved to the cloud (job-catchups.yml, 1 Nov 2026); not a Mac script to re-run" },
  // 8Raise is the brokerage's (an alias on the map): its footer line goes and comes back with the brokerage.
  { name: "eightraise", label: "the 8Raise credits", expect: null, business: "8Raise" },
  // risk-watch.mjs daily 10:35 (Mac), so the next morning's email; posts an empty all clear.
  { name: "risk", label: "Toni's money and mail check", jobs: Object.freeze(["risk-watch"]), expect: DAILY, catchUpWhy: "risk-watch.mjs can send an alert when money is at risk (sendAs); never re-run blind" },
  // business-loop-<key>.mjs daily 05:20 (Mac), one duty per business, the business kit (4 Dec 2026): only readings that moved since yesterday;
  // posts an empty all clear. Reads only, sends nothing: safe to catch up.
  { name: "businesses", label: "Your businesses", jobs: Object.freeze(["business-loop-wkys", "business-loop-time-2-read", "business-loop-industry-guides", "business-loop-youtube", "business-loop-kdp"]), expect: DAILY, catchUp: "business-loops -- --auto" },
  // The same run's full status, one line per business: the feed a screen reads; never in the email.
  { name: "business_status", label: "Business status", expect: null },
  // life-review.mjs Sundays 05:30 (Mac, Imani, duty_life_review): money, people and life admin for the week.
  // Reads her calendars and personal mail through the private reader only; sends nothing: safe to catch up.
  { name: "life_review", label: "Imani's life review", jobs: Object.freeze(["life-review"]), expect: Object.freeze(["Sunday"]), catchUp: "life-review" },
  // hours-measure.mjs Mondays 05:20 (Mac, Simone, duty_hours_measure): her typed messages last week against the
  // 20–30 Nov baseline. Sends nothing: safe to catch up.
  { name: "hours", label: "your hours last week", jobs: Object.freeze(["hours-measure"]), expect: Object.freeze(["Monday"]), catchUp: "hours:measure" },
  // archive-audit.mjs Fridays 10:35 (Mac), so Saturday's email; posts an empty all clear. No email: safe to catch up.
  { name: "archive", label: "Zora's archive check", jobs: Object.freeze(["archive-audit"]), expect: Object.freeze(["Saturday"]), catchUp: "archive:audit" },
  // One line per email she sent Boss OS (boss-mail-tail-report.mjs): event-driven.
  { name: "tail", label: "Your email jobs", expect: null },
  { name: "bounces", label: "Bounces", expect: null },
  { name: "notices", label: "Notices", expect: null },
  { name: "operations", label: "Simone’s operating check", expect: null },
  // The outside grader's line (GraderDoor, 05:45 Central). Never missing-flagged here: your-day says "could not check".
  { name: "agents", label: "Agent check", expect: null },
  // red-jobs.mjs daily 06:25 (Mac, Kendra): every com.seq job whose last run exited nonzero; an empty all clear.
  { name: "red_jobs", label: "Kendra's red Mac jobs", jobs: Object.freeze(["red-jobs"]), expect: DAILY, catchUp: "red:jobs" },
  // Every real reply to an agent's email, as Decide cards (owner, 28 Nov 2026: office replies never
  // reached her). Simone writes it on every tick (scripts/ops/agent-replies.mjs), an empty copy when none.
  { name: "agent_replies", label: "Replies to your agents' emails", jobs: Object.freeze([]), expect: DAILY, catchUp: "agent-replies" },
  // Mondays 06:00: the weekly Search Readiness check of the grid repo sites (scripts/ops/search-readiness-audit.mjs).
  {
    name: "grid_repos", label: "your sites' search check", jobs: Object.freeze([]), expect: Object.freeze(["Monday"]),
    catchUp: "sites:audit -- --morning",
    catchUpLongWhy: "the weekly Search Readiness audit (sites:audit) runs long — longer than the window before the email; it is caught up after the email instead",
  },
  // Camille's office outreach: a campaign that ends, so never expected.
  { name: "pnp_outreach", label: "Office outreach", expect: null },
  // Camille's Marketplace listings: the at-most-weekly ask for new real-job photos (scripts/ops/pnp-photo-ask.mjs).
  { name: "pnp_marketplace", label: "Marketplace photos", expect: null },
  // Mondays 06:10: "📊 Scorecard: N on track, M need a look" (scripts/ops/scorecard-monday.mjs; owner ruling, 1 Nov 2026).
  // Carries its own `title`; lists only switches, pauses and rows with no number. No email: safe to catch up.
  { name: "scorecard", label: "the Scorecard", jobs: Object.freeze(["scorecard"]), expect: Object.freeze(["Monday"]), catchUp: "scorecard:monday" },
  // Every morning from 05:00 Central: "Open loops: N, M overdue" + one line per overdue row, written by
  // the Worker's hourly tick (src/worker/boss/routes/openLoops.ts runOpenLoopsDaily; owner ruling, 1 Nov 2026).
  // Carries its own `title`; an empty list is still written, so absence means the tick did not run.
  // Sundays 05:40 Central (cloud, job-landing-times.yml): PR opened to live across every seq23 repo, the week's
  // median, slowest and where the time went (owner, 22 Nov 2026). Reads GitHub only: safe to catch up.
  { name: "landing", label: "Landing speed", jobs: Object.freeze(["landing-times"]), expect: Object.freeze(["Sunday"]), catchUp: "landing:times" },
  { name: "open_loops", label: "Open loops", jobs: Object.freeze([]), expect: DAILY, catchUpWhy: "written by the Worker's hourly tick (runOpenLoopsDaily); not a Mac script to re-run" },
  // Every morning from 05:00 Central: "Decided for you: N" + the newest five, written by the Worker's hourly
  // tick (src/worker/boss/routes/decisions.ts runDecidedDaily; owner, 28 Nov 2026). EXPECTED, not event-driven:
  // a copy is written every morning, an empty window included ("Nothing decided for you yesterday"), so a
  // missing copy means the tick did not run, never that nothing was decided.
  { name: "decided", label: "Decided for you", jobs: Object.freeze([]), expect: DAILY, catchUpWhy: "written by the Worker's hourly tick (runDecidedDaily); not a Mac script to re-run" },
  // Every morning at 06:00 Central: Simone's Go? cards, one per invitation (duty_invitations, a Worker
  // duty: src/worker/boss/invitations/run.ts; owner-approved 8 Nov 2026). Written even when empty.
  { name: "invitations", label: "Invitations", jobs: Object.freeze(["invitations"]), expect: DAILY, catchUpWhy: "written by the Worker's invitations duty (duty_invitations); run it from Team → Duties, not a Mac script" },
  // Every 14 days: Noelle's growth report, written when her run ends (recordDone in
  // src/worker/boss/growth/noelle.ts, 23 Nov 2026). Fortnightly, so never "expected" on a given day.
  { name: "growth", label: "Growth", expect: null },
  // Tuesdays, from the weekly AI answers read (scripts/ops/ai-mentions.mjs): pages AI engines cited that name a site of
  // hers with no link. Lines only when a page is new; a failed read is its own Open Loops row.
  { name: "mentions", label: "Named without a link", expect: null },
  // Every morning at 05:35 Central (cloud runner, growth-director-daily: scripts/ops/noelle-daily.mjs; the 16 Dec 2026
  // plan, step 1): Noelle's daily check (queues, yesterday's results, wrong facts, next posts banked). Its business is
  // Noelle herself on the map, so while she is off it is neither expected nor shown.
  { name: "growth_daily", label: "Noelle's daily check", jobs: Object.freeze(["growth-director-daily"]), expect: DAILY, business: "Noelle", catchUpWhy: "runs in the cloud (GitHub job growth-director-daily, 05:35 Central); not a Mac script to re-run" },
  // Mondays 05:25 Central (cloud runner, weekly-learn: scripts/ops/weekly-learn.mjs; the 16 Dec 2026 operating map,
  // build step 3): Simone's weekly learn (what worked, what did not, bets judged, tools on trial, tools adopted a week ago, test sets, her corrections).
  { name: "weekly_learn", label: "Simone's weekly learn", jobs: Object.freeze(["weekly-learn"]), expect: Object.freeze(["Monday"]), catchUpWhy: "runs in the cloud (GitHub job weekly-learn, Mondays 05:25 Central); not a Mac script to re-run" },
  // Mondays: the weekly briefing's email block (21 Dec 2026). Written by the Worker when duty_exec_weekly (Monday 02:30 Central)
  // delivers (duties/deliverWeekly.ts): under 120 words, one button to /?view=weekly. No `business` key: Boss OS's own.
  { name: "weekly", label: "Weekly briefing", jobs: Object.freeze(["exec-weekly"]), expect: Object.freeze(["Monday"]), catchUpWhy: "written by the Worker's weekly duty (duty_exec_weekly, Mondays 02:30 Central); run it from the Weekly briefing page (Run now), not a Mac script" },
  // Every morning at 05:45 Central (cloud runner, run-log: scripts/ops/run-log.mjs; the 16 Dec 2026 operating map,
  // build step 5): yesterday's runs, Claude API spend and estimated minutes saved, per agent.
  { name: "run_log", label: "Runs, cost and time saved", jobs: Object.freeze(["run-log"]), expect: DAILY, catchUpWhy: "runs in the cloud (GitHub job run-log, 05:45 Central); not a Mac script to re-run" },
  // Every morning 06:30 on her Mac (com.seq.night-shift-report, seq-bin night-shift report; 22 Dec 2026): what the overnight
  // plan shift finished with proof, what waits on her, what failed. Written only when a shift ran, so never "expected".
  { name: "night_shift", label: "Night shift", expect: null },
  // Every day 05:15 Central (cloud, search-watch.mjs; 22 Dec 2026): a site that lost its Google views, why, and what was
  // done. No lines on a quiet day, so it takes no room; missing means the watch did not run.
  { name: "search_watch", label: "Your sites' Google views", jobs: Object.freeze(["search-watch"]), expect: DAILY, catchUpWhy: "runs in the cloud (GitHub job search-watch, 05:15 Central); not a Mac script to re-run" },
  // Sundays 14:10 Central (cloud, pnp-inbox-test.mjs; 30 Dec 2026): where Gmail filed one TEST email from
  // porchandparty901.com. Its body also keeps the dated history, and Noelle's context reads the same row.
  { name: "pnp_inbox", label: "Porch & Party email test", jobs: Object.freeze(["pnp-inbox-test"]), expect: Object.freeze(["Monday"]), catchUpWhy: "runs in the cloud (GitHub job pnp-inbox-test, Sundays 2:10 PM Central); it sends a TEST email, so no Mac script re-runs it" },
].map((s) => Object.freeze(s)));
export const MORNING_SECTIONS = Object.freeze(MORNING_SECTION_SPECS.map((s) => s.name));

/** An expected section must have been written within this of the email (a daily job runs once a day). */
export const REPORT_IN_MS = 24 * 3_600_000;

/**
 * THE SECTIONS THAT DID NOT REPORT IN (rule 0, 1 Nov 2026): a producer whose post failed used to leave
 * its section silently out of the email. Every section expected on `weekday` with no copy written
 * within REPORT_IN_MS is returned `{ name, label }`, and `sections` comes back without those old
 * copies, so the email never shows yesterday's section as today's. Pure.
 * On 21 Nov 2026 the late safety tick flagged Friday’s prospects copy even though it was ready
 * for the scheduled email. Judge against 06:40 Central so a delayed tick gives the same answer.
 */
export function sectionsNotReported(sections, { weekday, now = Date.now(), judgeAt = morningEmailSlot(now), paused = pausedSections(), held = heldSections() }) {
  const kept = { ...(sections ?? {}) };
  const missing = [];
  for (const s of MORNING_SECTION_SPECS) {
    // Its business is paused, parked or off: its job is not meant to run, so nothing is missing (Noelle's check, 21 Dec 2026).
    if (!s.expect?.includes(weekday) || paused.has(s.name)) continue;
    const at = Date.parse(kept[s.name]?.at ?? "");
    if (Number.isFinite(at) && judgeAt - at <= REPORT_IN_MS) continue;
    delete kept[s.name];
    // Every job that writes it is held on the Schedule: not expected (a fresh copy above still shows).
    if (held.has(s.name)) continue;
    missing.push({ name: s.name, label: s.label });
  }
  return { sections: kept, missing };
}

/** The one thin line her email carries when sections are missing; null when none. Pure. */
export function notReportedLine(missing) {
  if (!missing?.length) return null;
  const names = missing.map((m) => m.label);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `⚠ Not in today's email: ${list} (${names.length === 1 ? "its job" : "their jobs"} did not report in). The team is fixing it.`;
}
/**
 * THE CATCH-UP PLAN (repair rc_m6gtk44dhfjq6rvj, 3 Nov 2026): the distinct `catchUp` commands the
 * sections in `missing` need, in registry order (so two sections sharing one producer — deals and
 * monique_found both run `capital:grid`— run it once), plus every section with none, named with why.
 * `long` (after the email only): a `catchUpLongWhy` section runs too; without it, it is named with
 * that reason. The default is the cautious before-email plan. Pure.
 */
export function catchUpPlan(missing, { long = false } = {}) {
  const commands = [];
  const cannotCatchUp = [];
  const ordered = [...(missing ?? [])].sort((a, b) => {
    const index = (name) => {
      const i = MORNING_SECTION_SPECS.findIndex((s) => s.name === name);
      return i < 0 ? MORNING_SECTION_SPECS.length : i;
    };
    return index(a.name) - index(b.name);
  });
  for (const m of ordered) {
    const spec = MORNING_SECTION_SPECS.find((s) => s.name === m.name);
    if (spec?.catchUp && (long || !spec.catchUpLongWhy)) { if (!commands.includes(spec.catchUp)) commands.push(spec.catchUp); }
    else if (spec?.catchUp) cannotCatchUp.push({ name: m.name, label: m.label, why: spec.catchUpLongWhy });
    else cannotCatchUp.push({ name: m.name, label: m.label, why: spec?.catchUpWhy ?? (sectionPausedWhy(spec) ? `paused: ${sectionPausedWhy(spec)}` : "no catch-up is defined for this section") });
  }
  return { commands, cannotCatchUp };
}

export const STALE_MS = 30 * 3_600_000;

const isButton = (b) => b && typeof b.label === "string" && typeof b.url === "string" && /^(?:https?:\/\/|mailto:)\S+$/.test(b.url);

/** What is wrong with a section object, by name. `[]` means it is shown. Pure. */
export function morningSectionProblems(obj) {
  const p = [];
  if (!obj || typeof obj !== "object") return ["not an object"];
  if (!MORNING_SECTIONS.includes(obj.section)) p.push(`unknown section "${obj.section}"`);
  if (!obj.at || Number.isNaN(Date.parse(obj.at))) p.push("no valid \"at\"");
  for (const [i, d] of (obj.decide ?? []).entries()) {
    if (!d || typeof d.title !== "string" || !d.title.trim()) p.push(`decide[${i}] has no title`);
    if (!Array.isArray(d?.buttons) || !d.buttons.length) p.push(`decide[${i}] has no one-tap button`);
    else if (!d.buttons.every(isButton)) p.push(`decide[${i}] has a button without a real link`);
  }
  for (const [i, r] of (obj.rows ?? []).entries()) if (!r || typeof r.company !== "string") p.push(`rows[${i}] has no company`);
  for (const [i, l] of (obj.lines ?? []).entries()) if (!(typeof l === "string" || (l && typeof l.text === "string"))) p.push(`lines[${i}] is not a line`);
  if (obj.link && !isButton(obj.link)) p.push("link is not { label, url }");
  // Channels and accounts are Noelle's call; only a sign-in (once per platform) or money reaches her (5 Dec 2026).
  p.push(...sectionChannelAsks(obj));
  return p;
}


/** Lines/decide appended to a section "today": a copy older than APPEND_FRESH_MS starts fresh. Pure. */
export const APPEND_FRESH_MS = 20 * 3_600_000;
export function appendToSection(prev, section, { lines = [], decide = [], settled = null } = {}, now = Date.now()) {
  const fresh = prev && Date.parse(prev.at) && now - Date.parse(prev.at) < APPEND_FRESH_MS;
  const base = fresh ? prev : { decide: [], rows: [], lines: [] };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const mergedLines = [...(base.lines ?? [])];
  for (const l of lines) if (!mergedLines.some((x) => same(x, l))) mergedLines.push(l);
  const mergedDecide = [...(base.decide ?? [])];
  for (const d of decide) if (!mergedDecide.some((x) => x.title === d.title)) mergedDecide.push(d);
  return { decide: [], rows: [], ...base, section, at: new Date(now).toISOString(), lines: mergedLines, decide: mergedDecide, ...(Array.isArray(settled) ? { settled: settled.map(String).slice(0, 200) } : {}) };
}

/**
 * THE CUTOVER RULE (1 Nov 2026): a section can be in the Boss OS store, in a Mac file, or both (a Mac
 * writer writes both). Per section the copy with the newer "at" wins WHOLE — never a union, so a
 * section a writer replaced today never brings back yesterday's lines from an older copy. Pure.
 */
export function newerSections(...sources) {
  const out = {};
  for (const src of sources) for (const [name, obj] of Object.entries(src ?? {})) {
    if (!out[name] || Date.parse(obj.at) > Date.parse(out[name].at)) out[name] = obj;
  }
  return out;
}

/**
 * Plain-English daily visibility line for Simone's runs and API spend in the morning email.
 * Visibility only — never enforces or implies any daily dollar budget cap (owner ruling, 7 Dec 2026).
 */
export function simoneActivityLine({ runs = 0, spendCents = 0 } = {}) {
  const count = Math.max(0, Math.floor(Number(runs) || 0));
  const cents = Math.max(0, Number(spendCents) || 0);
  const dollars = `$${(cents / 100).toFixed(2)}`;
  if (count === 0) return `Simone yesterday: no runs, ${dollars} API spend.`;
  return `Simone yesterday: ${count} ${count === 1 ? "run" : "runs"}, ${dollars} API spend.`;
}
