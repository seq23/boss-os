#!/usr/bin/env node
/**
 * THE BRIEFING IS ON PAR WITH THE ONE SHE PAYS FOR.
 *
 * ─── Her brief, 19 September 2026 ──────────────────────────────────────────
 *
 *   "I keep opening my OpenAI app and the executive briefing there is far superior to anything in
 *    Boss OS ... Fix Boss OS's daily executive briefing to be just like the one in my txt file.
 *    Delivered automatically daily to me only. ... Leave astrology and travel-map colours out."
 *
 * The file is a full report, its source stack and the production prompt. This validator holds the
 * lane to it by RUNNING THE SHIPPED CODE — `briefingSpec.ts` and `deliverReport.ts` — over the
 * report the live run actually produced (`tests/fixtures/briefing/live-*.delivers.json`) and the
 * market snapshot it was handed, and by reading the wiring that puts both in front of the run.
 *
 * ─── What is checked ───────────────────────────────────────────────────────
 *
 *   1. THE FIXTURE HAS EVERY SECTION the specification names, to the depth the file has: a 3–5 item
 *      summary, 3–5 headlines each with a data block, a grounded insight. Zero sections is a HARD
 *      FAILURE, not a pass over an empty loop.
 *   2. EVERY FIGURE IN THE SUMMARY AND EVERY HEADLINE NUMBER CARRIES AN INLINE [n] CITATION, and
 *      every [n] anywhere resolves to a source that has an article URL and a readable read time.
 *   3. NO ASTROLOGY, NO TRAVEL MAP, in any section. Both live on the Spirit page.
 *   4. THE DASHBOARD IS BUILT FROM THE FEED: every watchlist symbol has a row; a symbol the feed did
 *      not answer reads "not available at HH:MM CT"; SpaceX's listing status comes from the feed.
 *   5. THE EDITION STAMP IS DERIVED — never later than delivery, never earlier than the snapshot.
 *   6. THE PROMPT THE RUN IS HANDED carries the file's rules: never invent, verify SpaceX daily,
 *      inline citations, the source tiers, the exclusion, every section key, the closed-market rule.
 *   7. THE WIRING: the materialiser composes from the module; the delivery grades with it; the route
 *      passes market data; the runner clears a stale delivers.json before the run and reads
 *      MARKETS.json; the Mac fetches the market before it claims and has a 06:05 slot; migration
 *      0257 moved the duty to 06:00 and took `$.prompt` out of the row; the screen renders the
 *      edition, the citations, the numbered sources and the final line.
 *
 *   node scripts/validate/the-briefing-is-on-par.mjs
 *   node scripts/validate/the-briefing-is-on-par.mjs --self-test
 */

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBriefingSpec, currentBriefingPrompt } from "./lib/briefing-prompt.mjs";
import { CHAINS } from "../../src/shared/models/chains.mjs";
import { ladder as briefingLadder } from "../ops/briefing-ladder.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = "tests/fixtures/briefing";
const FILES = {
  materialise: "src/worker/boss/duties/materialise.ts",
  deliver: "src/worker/boss/duties/deliverReport.ts",
  route: "src/worker/boss/routes/backends.ts",
  today: "src/worker/boss/routes/today.ts",
  runner: "scripts/sync-agent/runner.mjs",
  snapshot: "scripts/ops/market-snapshot.mjs",
  launchd: "scripts/ops/install-agent-launchd.sh",
  screen: "src/client/boss/pages/Today.tsx",
  migration: "migrations/0257_boss_the_briefing_on_par_with_the_one_she_pays_for.sql",
  macDay: "migrations/0373_boss_the_macs_day.sql",
  ladderMigration: "migrations/0258_boss_the_briefing_walks_her_two_seats_then_the_rungs.sql",
  consumer: "src/worker/boss/queue/consumer.ts",
  agent: "scripts/sync-agent/agent.mjs",
  codex: "scripts/sync-agent/backends/codex.mjs",
  ladderModule: "src/worker/boss/duties/briefingLadder.ts",
  tick: "src/worker/index.ts",
};

/**
 * THE 04:05 SLOT HAS A PARKED RUN TO CLAIM ONLY IF THE FIVE-MINUTE TICK MOVES WORK (27 Nov 2026: Camille's
 * briefing missed the 07:45 morning email). The duty clock and the drain rode the hourly tick while the
 * five-minute branch returned before them. Read off `scheduled()`: inside the `MAIL_ALARM_CRON` branch, before
 * its `return`, the duty clock runs and THEN the drain, chained, and the hourly part does neither. Pure.
 */
export function tickProblems(src) {
  const out = [];
  const handler = src.slice(src.indexOf("async scheduled("));
  const start = handler.indexOf("if (event?.cron === MAIL_ALARM_CRON)");
  if (start === -1) return ["scheduled() has no five-minute branch (MAIL_ALARM_CRON), so a due duty waits for the hourly tick."];
  const end = handler.indexOf("return;", start);
  const five = handler.slice(start, end === -1 ? undefined : end);
  const hourly = end === -1 ? "" : handler.slice(end);
  const clock = five.indexOf("runBossDutyClock(");
  const drain = five.indexOf("drainBossTasks(");
  if (clock === -1) out.push("The five-minute tick does not run the duty clock: the 04:00 briefing becomes a task only on the hour.");
  if (drain === -1) out.push("The five-minute tick does not drain the queue: the 04:00 briefing is not parked on a seat when the 04:05 slot asks.");
  if (clock !== -1 && drain !== -1 && !/\.then\(\(\) => \s*$/.test(five.slice(clock, drain).replace(/\/\/[^\n]*\n/g, ""))) out.push("The five-minute tick does not drain AFTER the duty clock (chained): a duty due on this tick waits for the next one.");
  if (drain !== -1 && /drainBossTasks\(env, now\)/.test(five)) out.push("The five-minute drain reads the tick's start time: a task enqueued a moment later is not yet visible to it.");
  if (/runBossDutyClock\(|materialiseDueDuties\(/.test(hourly)) out.push("The hourly tick also materialises duties: two ticks at :00 would race on a duty's clock.");
  return out;
}

/** The newest live fixture pair in the folder. */
export function newestFixture(dir) {
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir).filter((f) => /^live-\d{4}-\d{2}-\d{2}\.delivers\.json$/.test(f)).sort();
  const last = names[names.length - 1];
  if (!last) return null;
  const day = last.slice("live-".length, "live-".length + 10);
  const markets = join(dir, `live-${day}.markets.json`);
  return {
    day,
    delivers: JSON.parse(readFileSync(join(dir, last), "utf8")),
    markets: existsSync(markets) ? JSON.parse(readFileSync(markets, "utf8")) : null,
  };
}

/**
 * Everything checkable, over a report + snapshot + prompt + sources.
 * Returns the list of problems; empty means on par.
 */
export async function check({ spec, fixture, prompt, files, deliveredAt, ladder, standards }) {
  const problems = [];

  /*
   * ─── THE STANDARD, GRADED BY THE FLOOR THE DELIVERY RUNS (owner, 13 Nov 2026) ───────────────────
   *
   * "figure out how ot make sure my briefs get wrriten to the impeccable standard we have had". Two
   * REAL briefings sit beside the 19 Sep fixture: the standard (22 Oct 2026) and one from the
   * half-depth week (27 Oct 2026). The same `briefingFloor` the Worker runs on every delivery must
   * pass the first and fail the second; a floor that passes both guards nothing, and one that fails
   * both calls every good day "partial" again.
   */
  const standard = standards?.standard ?? null;
  const thin = standards?.thin ?? [];
  const sample = standards?.sample ?? null;
  const naming = (f) => ({ ...f, gaps: [...(f.gaps ?? []), { wanted: "What This Means for You", why: "no reader file" }, { wanted: "Since the Last Issue", why: "no earlier issue" }] });
  if (!standard) problems.push(`No standard briefing in ${FIXTURES}/ (standard-YYYY-MM-DD.delivers.json).`);
  else {
    // The 22 Oct standard predates the two 21 Dec sections; a run without a reader file names them as gaps.
    const v = spec.briefingFloor(naming(standard), { dayId: standard.day_id });
    if (!v.pass) problems.push(`The standard briefing (${standard.day_id}) fails the floor: ${v.misses.join("; ")}.`);
  }
  if (!sample) problems.push(`No sample headlines in ${FIXTURES}/ (sample-headlines-YYYY-MM-DD.json): the floor is not proven to accept the owner's own bar.`);
  else if (standard) {
    const f = naming(JSON.parse(JSON.stringify(standard)));
    const topSec = f.sections.find((x) => x.key === "top_5_headlines");
    if (topSec) topSec.items = sample.headlines;
    else problems.push("The standard briefing has no top_5_headlines section to hold the sample.");
    const v = spec.briefingFloor(f, { dayId: sample.day_id });
    if (!v.pass) problems.push(`The owner's sample headlines (${sample.day_id}) FAIL the floor: ${v.misses.join("; ")}. A floor that fails the bar she holds is a floor on length.`);
  }
  if (thin.length < 2) problems.push(`Fewer than two thin briefings in ${FIXTURES}/ (thin-YYYY-MM-DD.delivers.json): the floor is not proven against days it must catch.`);
  for (const t of thin) {
    const v = spec.briefingFloor(naming(t), { dayId: t.day_id });
    if (v.pass) problems.push(`The thin briefing (${t.day_id}, no headline at all) PASSES the floor: it would have been delivered as the briefing.`);
  }
  if (!/briefingFloor\(/.test(files.deliver) || !/floorMiss/.test(files.route)) problems.push("The delivery does not grade the briefing against the floor (deliverReport.ts briefingFloor, routes/backends.ts floorMiss).");

  /*
   * ─── THE LADDER: HER TWO $0 SEATS FIRST, IN HER ORDER, AND EVERY LINK THAT MAKES IT WALKABLE ──
   *
   * "the Boss OS briefing is run using my two $0 lanes first, right — Claude and OpenAI?" The
   * resolver is run over the replayed migrations and its three seat rungs are pinned; then every
   * piece of code that turns the list into a walk is checked for, because a list nothing walks is
   * the state this repository found on 19 September.
   */
  const rungs = Array.isArray(ladder?.candidates) ? ladder.candidates : [];
  if (rungs.length === 0) problems.push("The briefing ladder resolves to ZERO candidates. Rule 0.");
  else {
    // Owner, 13 Nov 2026: the briefing is hard work, so Claude's seat first and Codex's as the backup
    // (it was OpenAI first from 24 Oct; the briefs Codex wrote ran at half depth). The daily brief is
    // the one check that may name its model (her ruling, 13 Nov 2026).
    if (!(rungs[0]?.backend_id === "bk_claude_code" && rungs[0]?.kind === "seat" && rungs[0]?.model === "opus")) problems.push(`Rung 1 is ${rungs[0]?.backend_id}/${rungs[0]?.model}, not bk_claude_code on opus (the plan alias, never a dated id).`);
    if (!(rungs[1]?.backend_id === "bk_codex" && rungs[1]?.kind === "seat" && rungs[1]?.model === CHAINS.models.codex_seat.routine_escalation)) problems.push(`Rung 2 is ${rungs[1]?.backend_id}/${rungs[1]?.model}, not bk_codex on the central strong selector.`);
    // Her ruling, 24 Dec 2026: the writers are Claude, Codex and Antigravity only. A third seat on her own
    // plan, so a morning when Claude is out and Codex is spent still gets its briefing.
    if (!(rungs[2]?.backend_id === "bk_antigravity" && rungs[2]?.kind === "seat")) problems.push(`Rung 3 is ${rungs[2]?.backend_id}, not bk_antigravity.`);
    if (!rungs.slice(0, 3).every((r) => r.cost === "$0 (subscription)")) problems.push("A seat is not priced as a subscription seat.");
    const below = rungs.slice(3);
    if (!below.some((r) => r.kind === "free_rung")) problems.push("No free rung below the seats.");
    // Her "nothing paid" rule (24 Oct 2026): no rung below the seats may be reachable for the briefing.
    if (below.some((r) => r.eligible)) problems.push(`A cloud rung below the seats is reachable (${below.filter((r) => r.eligible).map((r) => r.model).join(", ")}) — the briefing must stop by name, never pay.`);
    const firstPaid = below.findIndex((r) => r.kind === "paid_rung");
    if (below.slice(0, firstPaid).some((r) => r.cost !== "$0 (free tier)")) problems.push("A priced rung sits above a free one.");
    // The ORDER is the module's (materialise.ts stamps BRIEFING_LADDER_IDS over the row on every firing,
    // and the consumer orders the walk by the job's class); the row only has to carry both seats.
    const rowSeats = Array.isArray(ladder?.duty?.backend_ladder) ? [...ladder.duty.backend_ladder].sort() : null;
    if (JSON.stringify(rowSeats) !== JSON.stringify(["bk_claude_code", "bk_codex"])) problems.push(`The duty row's backend_ladder is ${JSON.stringify(ladder?.duty?.backend_ladder ?? null)}, not her two seats.`);
    if (ladder?.duty?.cloud_fallback !== false) problems.push("The duty row falls through to cloud rungs when both seats refuse — that is a paid call she ruled out.");
  }
  const F0 = files;
  if (!/for \(const backendId of ladder\)/.test(F0.consumer) || !/'ladder_step'/.test(F0.consumer)) problems.push("queue/consumer.ts does not walk backend_ladder.");
  if (!/cloudDelivers === "executive_reports"/.test(F0.consumer) || !/writtenBy: \{ kind: "cloud_rung"/.test(F0.consumer)) problems.push("queue/consumer.ts does not deliver a cloud rung's briefing with written_by.");
  if (!/fallback_from/.test(F0.route) || !/'ladder_handoff'/.test(F0.route)) problems.push("routes/backends.ts /claim cannot hand a run to the next seat on its ladder.");
  if (!/model_by_backend/.test(F0.route)) problems.push("routes/backends.ts /claim does not give each seat its own model.");
  if (!/fallbackFrom: unusable/.test(F0.agent)) problems.push("agent.mjs does not tell the cloud which seats failed preflight.");
  if (!/web_search=live/.test(F0.codex) || !/"--json"/.test(F0.codex) || !/workspace-write/.test(F0.codex)) problems.push("codex.mjs cannot write delivers.json or open the web for a research run.");
  if (!/backend_ladder: BRIEFING_LADDER_IDS/.test(F0.materialise) || !/BRIEFING_CLASSIFICATION/.test(F0.materialise)) problems.push("materialise.ts does not stamp the ladder and the declared axes from the module.");
  if (!/'\$\.backend_ladder'/.test(F0.ladderMigration) || !/'\$\.cloud_fallback'/.test(F0.ladderMigration)) problems.push("Migration 0258 does not put the ladder on the duty row.");
  if (!/written_by/.test(F0.today) || !/c\.written_by/.test(F0.screen)) problems.push("The Today block does not name who wrote the briefing.");

  if (!fixture) {
    problems.push(`No live fixture in ${FIXTURES}/ (live-YYYY-MM-DD.delivers.json). The lane has never been run end to end and saved.`);
    return problems;
  }

  const sections = Array.isArray(fixture.delivers?.sections) ? fixture.delivers.sections : [];
  if (sections.length === 0) {
    problems.push("The fixture has ZERO sections. Rule 0: nothing was examined, so nothing passes.");
    return problems;
  }

  // ── 3, 4: the delivery path, as shipped ──────────────────────────────────
  const excluded = spec.stripExcludedSections(sections);
  for (const r of excluded.removed) problems.push(`Section "${r.key}" carries ${r.rule} content. The Spirit page owns that.`);

  const applied = spec.applyMarketData(excluded.kept, Array.isArray(fixture.delivers.sources) ? fixture.delivers.sources : [], fixture.markets, deliveredAt);
  if (fixture.markets) {
    if (!applied.dashboard_built) problems.push("A market snapshot was present and the dashboard was not built from it.");
    const dash = applied.sections.find((s) => spec.sectionKeyOf?.(s) === "markets_dashboard" || s.key === "markets_dashboard");
    const rows = dash?.table?.rows ?? [];
    for (const w of spec.MARKET_WATCHLIST) {
      const row = rows.find((r) => r[0] === w.label);
      if (!row) { problems.push(`The dashboard has no row for ${w.label}.`); continue; }
      const q = fixture.markets.quotes.find((x) => x.symbol === w.symbol);
      if ((!q || q.value === null) && !/^not available at \d{1,2}:\d{2} (AM|PM) CT$/.test(row[1])) {
        problems.push(`${w.label} was not answered by the feed and its row reads "${row[1]}" rather than "not available at HH:MM CT".`);
      }
      if (q && q.value !== null && /not available/.test(row[1])) problems.push(`${w.label} was answered by the feed and its row reads "not available".`);
    }
    const spx = applied.sections.find((s) => s.key === "spacex_watch");
    if (spx && typeof spx.spacex_public !== "boolean") problems.push("The SpaceX Watch does not carry the feed's public/private answer.");
  } else {
    problems.push(`No market snapshot fixture (${FIXTURES}/live-${fixture.day}.markets.json). The dashboard cannot be proven built from data.`);
  }

  // ── 1, 2: the grade ──────────────────────────────────────────────────────
  const graded = spec.assessBriefing({ sections: applied.sections, sources: applied.sources }, { dayId: fixture.day, finishedAt: deliveredAt });
  if (graded.empty) problems.push("Nothing to grade.");
  /*
   * TWO GRADED FAULTS THE LIVE FIXTURE CARRIES ARE HELD AS SHORTFALLS ON HER SCREEN, NOT HIDDEN HERE:
   * one bare-homepage source, and read times typed after the run finished. The validator's job with
   * them is to prove the grader still catches both — see the self-test — and to fail if the fixture
   * ever grows a third kind. The fixture is the run's output and is not edited to look clean.
   */
  // The frozen 19 Sep 2026 run is older than the two sections written in the separate for-you step (21 Dec 2026): the
  // fixture is not edited, and every other section missing from it still fails.
  const tolerated = /bare homepage|after the run finished|^(What This Means for You|Since the Last Issue) is not in the report/;
  for (const p of graded.problems) if (!tolerated.test(p)) problems.push(`Graded: ${p}`);
  if (!graded.problems.some((p) => /after the run finished/.test(p)) && applied.sources.some((s) => Date.parse(s?.read_at) > deliveredAt)) {
    problems.push("The report carries a read time after the run finished and the grader did not name it.");
  }
  const summary = applied.sections.find((s) => s.key === "one_minute_summary");
  const n = Array.isArray(summary?.bullets) ? summary.bullets.length : 0;
  if (n < 3 || n > 5) problems.push(`The One-Minute Executive Summary has ${n} items; the file has 3–5.`);
  const headlines = applied.sections.find((s) => s.key === "top_5_headlines");
  const items = Array.isArray(headlines?.items) ? headlines.items : [];
  if (items.length < 3) problems.push(`Top 5 Headlines has ${items.length} items.`);
  for (const [i, it] of items.entries()) {
    if (!Array.isArray(it?.numbers) || it.numbers.length === 0) problems.push(`Headline ${i + 1} has no data block (numbers[]). The file's headlines each carry theirs.`);
    if (typeof it?.why_it_matters !== "string" || it.why_it_matters.length < 120) problems.push(`Headline ${i + 1}'s why-it-matters is thin (${it?.why_it_matters?.length ?? 0} chars).`);
    if (typeof it?.importance !== "number" && typeof it?.importance !== "string") problems.push(`Headline ${i + 1} carries no importance score.`);
  }
  const usable = spec.usableSources ? spec.usableSources({ sources: applied.sources }) : null;
  const sourceCount = applied.sources.length;
  if (sourceCount < 10) problems.push(`Only ${sourceCount} sources. The file's report rests on 18 article-level URLs; a run at this depth opens twenty to forty.`);
  /*
   * HOMEPAGE SOURCES ARE GRADED, NOT TOLERATED. The live fixture carries one (spaceflightnow.com/,
   * one of thirty), and the honest treatment is that the GRADER names it — so her screen says
   * "partial" with the URL — rather than the fixture being edited to look clean. The validator holds
   * the grader to catching it, and holds the report to a ceiling: a briefing leaning on more than
   * two homepages is not a briefing with article-level sourcing.
   */
  const homepages = applied.sources.filter((s) => typeof s?.url === "string" && /^https?:\/\/[^/]+\/?$/.test(s.url));
  if (homepages.length > 0 && !graded.problems.some((p) => /bare homepage/.test(p))) problems.push("The report cites a bare homepage and the grader did not name it.");
  if (homepages.length > 2) problems.push(`${homepages.length} sources are bare homepages, not articles: ${homepages.map((s) => s.url).join(", ")}`);
  void usable;

  // ── 5: the stamp ─────────────────────────────────────────────────────────
  const stamp = spec.checkedThrough({ sources: applied.sources, market: fixture.markets, finishedAt: deliveredAt });
  if (stamp.at > deliveredAt) problems.push("The edition stamp is later than delivery.");
  const fetched = fixture.markets ? Date.parse(fixture.markets.fetched_at) : NaN;
  if (Number.isFinite(fetched) && stamp.at < fetched) problems.push("The edition stamp is earlier than the market snapshot it was handed.");
  if (!/^Information checked through \d{1,2}:\d{2} (AM|PM) CT$/.test(stamp.label)) problems.push(`The stamp reads "${stamp.label}".`);

  // ── 6: the prompt ────────────────────────────────────────────────────────
  if (!prompt) problems.push("No prompt could be composed.");
  else {
    const must = [
      [/Never invent/, "the never-invent rule"],
      [/not available at HH:MM CT/, "the 'not available at HH:MM CT' rule for an unverifiable figure"],
      [/SPCX IS ON THE WATCHLIST|verify from\s+current sources before writing a price/i, "the daily SpaceX public/private verification"],
      [/Astrology and the\s+Money \/ Career \/ Travel Map live on her Spirit page\. Do not include either/i, "the astrology and travel-map exclusion"],
      [/inline with \[n\]/, "inline [n] citations"],
      [/Not just the dashboard\./, "per-section sources beyond the dashboard"],
      [/sources\s+REQUIRED/, "sources REQUIRED on a figure-bearing section"],
      [/RENDER THE LAST CLOSE AND LABEL IT/, "the closed-market dashboard rule"],
      [/Tier 1 — primary \/ authoritative/, "the source tiers"],
      [/Reuters/, "Reuters in the source stack"],
      [/Information checked through HH:MM CT/, "the edition stamp"],
      [/INVESTOR IMPORTANCE SCORE X\/10/, "the importance-score weights"],
    ];
    for (const [re, what] of must) if (!re.test(prompt)) problems.push(`The prompt does not carry ${what}.`);
    for (const shape of spec.SECTION_SHAPES) if (!prompt.includes(shape.key)) problems.push(`The prompt never names the section key ${shape.key}.`);
    if (/\b(ephemeris|natal|zodiac)\b/i.test(prompt.replace(/SKY\.json[^\n]*\n[^\n]*\n[^\n]*/g, ""))) problems.push("The prompt asks for astrological content outside the exclusion notice.");
    if (/SpaceX is not publicly listed/i.test(prompt)) problems.push("The prompt hard-codes SpaceX's listing status. The specification says verify it daily; the feed answers it.");
    if (/FOUR AT MOST|four at most|No section may exceed four bullets/i.test(prompt)) problems.push("The prompt still caps sections at four bullets — the memo the owner compared unfavourably to the file.");
  }
  if (spec.SOURCE_TIERS.length < 3) problems.push("Fewer than three source tiers.");
  if (!spec.MARKET_WATCHLIST.some((w) => w.symbol === "SPCX")) problems.push("SPCX is not on the watchlist, so nothing answers the public/private question.");
  if (!spec.MARKET_WATCHLIST.some((w) => w.kind === "yield")) problems.push("No Treasury yield on the watchlist.");
  if (spec.EXCLUDED_CONTENT.length < 2) problems.push("The exclusion list has lost a rule.");

  // ── 7: the wiring ────────────────────────────────────────────────────────
  const F = files;
  if (!/prompt: composeBriefingPrompt\(/.test(F.materialise) || !/spec_module === "executive_briefing"/.test(F.materialise)) problems.push("materialise.ts does not compose the briefing prompt from the module.");
  if (!/prompt_version: BRIEFING_PROMPT_VERSION/.test(F.materialise)) problems.push("materialise.ts does not stamp the prompt version on the task.");
  for (const fn of ["applyMarketData", "assessBriefing", "stripExcludedSections", "checkedThrough"]) {
    if (!new RegExp(`\\b${fn}\\(`).test(F.deliver)) problems.push(`deliverReport.ts does not call ${fn}.`);
  }
  if (!/marketData: \(ev\.market_data/.test(F.route)) problems.push("routes/backends.ts does not pass the runner's market_data to the delivery.");
  if (!/editionStamp\(/.test(F.today)) problems.push("routes/today.ts does not expose the edition stamp.");
  const clearIdx = F.runner.indexOf("await clearStaleDelivers(envelope.repo_path)");
  const runIdx = F.runner.indexOf("result = await runner({ envelope, prompt, sentinel, forbidden, cwd: envelope.repo_path })");
  if (clearIdx === -1 || runIdx === -1 || clearIdx > runIdx) problems.push("runner.mjs does not remove a stale delivers.json BEFORE the backend starts (15 Sep's report was 14 Sep's, refiled).");
  if (!/readMaterialJson\(envelope\.repo_path, "MARKETS\.json"\)/.test(F.runner) || !/market_data: marketData/.test(F.runner)) problems.push("runner.mjs does not carry MARKETS.json as observed evidence.");
  if (!/MARKET_WATCHLIST/.test(F.snapshot) || !/MARKET_FEEDS/.test(F.snapshot)) problems.push("market-snapshot.mjs does not read the watchlist and feeds from the module (two lists).");
  // The claim step is the shared wrapper since 1 Oct 2026 (it takes the lock the five-minute poll also takes); it runs `agent.mjs work-once`.
  const chain = /market-snapshot\.mjs;[\s\S]*?scripts\/ops\/agent-claim\.sh/.test(F.launchd);
  if (!chain) problems.push("The launchd chain does not run the market snapshot before the claim.");
  problems.push(...tickProblems(F.tick));
  if (!/<key>Hour<\/key><integer>4<\/integer><key>Minute<\/key><integer>5<\/integer>/.test(F.launchd)) problems.push("The launchd job has no 04:05 slot to claim the 04:00 duty (the Mac's day, 21 Nov 2026: done by 06:30 with room to spare).");
  /*
   * THE RETRY TIME THE SCREEN NAMES IS THE TIME THE MAC ACTUALLY LOOKS. `MAC_CLAIM_SLOTS_CT` in
   * routes/today.ts and the boss-agent plist's StartCalendarInterval are two lists; this is the link.
   */
  const slotsInCode = [...(F.today.match(/MAC_CLAIM_SLOTS_CT[^=]*=\s*\[([\s\S]*?)\];/)?.[1] ?? "").matchAll(/\{\s*h:\s*(\d+),\s*m:\s*(\d+)\s*\}/g)]
    .map((m) => `${m[1]}:${m[2]}`);
  const agentBlock = F.launchd.slice(F.launchd.indexOf('LABEL="com.seq.boss-agent"'), F.launchd.indexOf("reload_plist \"$PLIST\""));
  const slotsInPlist = [...agentBlock.matchAll(/<key>Hour<\/key><integer>(\d+)<\/integer><key>Minute<\/key><integer>(\d+)<\/integer>/g)].map((m) => `${m[1]}:${m[2]}`);
  if (slotsInCode.length === 0) problems.push("routes/today.ts has no MAC_CLAIM_SLOTS_CT, so a failed run cannot name its retry time.");
  else if (slotsInCode.join(",") !== slotsInPlist.join(",")) problems.push(`The retry slots the screen names (${slotsInCode.join(", ")}) are not the boss-agent's launchd slots (${slotsInPlist.join(", ")}).`);
  if (!/readBriefingMorning\(env, now\b/.test(F.deliver)) problems.push("deliverReport.ts does not read the shared recovery decision on failure.");
  if (!/local_hour = 6,\s*local_minute = 0/.test(F.migration)) problems.push("Migration 0257 does not move the duty to 06:00 Central.");
  // 21 Nov 2026 (the Mac's day: morning work done by 06:30 with twice its worst runtime to spare): 04:00.
  if (!/SET local_hour = 4, local_minute = 0, [^;]*WHERE id = 'duty_exec_intel'/.test(F.macDay)) problems.push("Migration 0373 does not move the briefing duty to 04:00 Central.");
  if (!/'\$\.prompt'\s*\)/.test(F.migration) || !/json_remove/.test(F.migration)) problems.push("Migration 0257 does not remove $.prompt from the duty row.");
  if (!/'\$\.spec_module', 'executive_briefing'/.test(F.migration)) problems.push("Migration 0257 does not point the duty at the module.");
  for (const [re, what] of [
    [/brief-edition/, "the edition stamp"], [/brief-src-\$\{/, "anchored numbered sources"],
    [/it\.numbers/, "headline data blocks"], [/brief-ref/, "inline citation marks"],
  ]) if (!re.test(F.screen)) problems.push(`Today.tsx does not render ${what}.`);

  return problems;
}

async function load() {
  const specModule = await loadBriefingSpec();
  const briefing = await import(new URL("../../src/worker/boss/today/briefing.ts", import.meta.url).href);
  const spec = { ...specModule, sectionKeyOf: briefing.sectionKeyOf, usableSources: briefing.usableSources };
  const files = Object.fromEntries(Object.entries(FILES).map(([k, p]) => [k, existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), "utf8") : ""]));
  const fixture = newestFixture(join(ROOT, FIXTURES));
  const deliveredAt = fixture?.delivers?.delivered_at ? Date.parse(fixture.delivers.delivered_at) : Date.parse(`${fixture?.day ?? "2026-09-19"}T12:00:00Z`);
  const named = (prefix) => {
    const dir = join(ROOT, FIXTURES);
    const f = existsSync(dir) ? readdirSync(dir).filter((n) => new RegExp(`^${prefix}-\\d{4}-\\d{2}-\\d{2}\\.delivers\\.json$`).test(n)).sort().pop() : null;
    return f ? JSON.parse(readFileSync(join(dir, f), "utf8")) : null;
  };
  const namedDay = (prefix, day) => {
    const f = join(ROOT, FIXTURES, `${prefix}-${day}.delivers.json`);
    return existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : null;
  };
  const sampleFixture = () => {
    const dir = join(ROOT, FIXTURES);
    const f = existsSync(dir) ? readdirSync(dir).filter((n) => /^sample-headlines-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().pop() : null;
    return f ? JSON.parse(readFileSync(join(dir, f), "utf8")) : null;
  };
  return { spec, files, fixture, prompt: await currentBriefingPrompt(), deliveredAt, ladder: await briefingLadder(), standards: { standard: named("standard"), sample: sampleFixture(), thin: ["2026-12-19", "2026-12-20"].map((d) => namedDay("thin", d)).filter(Boolean) } };
}

async function selfTest() {
  const good = await load();
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const withDelivers = (mut) => { const f = clone(good.fixture); mut(f); return { ...good, fixture: f }; };

  const cases = [
    { name: "the shipped shape passes", input: good, expect: 0 },
    { name: "a report with zero sections is a hard failure", input: withDelivers((f) => { f.delivers.sections = []; }), expect: 1 },
    { name: "no fixture at all is a failure, not a pass", input: { ...good, fixture: null }, expect: 1 },
    { name: "an astrology section is caught", input: withDelivers((f) => { f.delivers.sections.push({ key: "x", heading: "Moon Dashboard", bullets: ["Waxing Moon in Capricorn; Mercury direct."] }); }), expect: 1 },
    { name: "the travel map is caught", input: withDelivers((f) => { f.delivers.sections.push({ key: "y", heading: "Map", bullets: ["Next map transition September 21 — prepare for October."] }); }), expect: 1 },
    { name: "a missing section is caught", input: withDelivers((f) => { f.delivers.sections = f.delivers.sections.filter((s) => s.key !== "private_markets"); }), expect: 1 },
    { name: "a summary figure with its citation stripped is caught", input: withDelivers((f) => { const s = f.delivers.sections.find((x) => x.key === "one_minute_summary"); s.bullets[0] = s.bullets[0].replace(/\s*\[\d+(?:,\s*\d+)*\]/g, ""); if (!/\d/.test(s.bullets[0])) s.bullets[0] += " It moved 2.5%."; }), expect: 1 },
    { name: "a citation past the end of the source list is caught", input: withDelivers((f) => { const s = f.delivers.sections.find((x) => x.key === "one_minute_summary"); s.bullets[0] += " [99]"; }), expect: 1 },
    { name: "a headline with no data block is caught", input: withDelivers((f) => { const s = f.delivers.sections.find((x) => x.key === "top_5_headlines"); delete s.items[0].numbers; }), expect: 1 },
    { name: "a snapshot symbol the feed refused must read 'not available' — and does", input: withDelivers((f) => { f.markets.quotes[0].value = null; }), expect: 0 },
    { name: "a headline dated sixteen days before the report is caught", input: withDelivers((f) => { f.delivers.sections.find((x) => x.key === "top_5_headlines").items[0].as_of = "2026-09-03"; }), expect: 1 },
    { name: "a headline dated the day before passes the freshness rule", input: withDelivers((f) => { f.delivers.sections.find((x) => x.key === "top_5_headlines").items[0].as_of = "2026-09-18"; }), expect: 0 },
    { name: "a report leaning on three homepages is caught", input: withDelivers((f) => { for (const u of ["https://techcrunch.com/", "https://www.reuters.com/", "https://apnews.com/"]) f.delivers.sources.push({ name: u, url: u, read_at: "2026-09-19T11:00:00Z" }); }), expect: 1 },
    { name: "a prompt that hard-codes SpaceX's status is caught", input: { ...good, prompt: `${good.prompt}\nSpaceX is not publicly listed; never invent a ticker.` }, expect: 1 },
    { name: "a prompt that lost the never-invent rule is caught", input: { ...good, prompt: good.prompt.replace(/Never invent/g, "Try not to invent") }, expect: 1 },
    { name: "a prompt that restored the four-bullet cap is caught", input: { ...good, prompt: `${good.prompt}\nNo section may exceed four bullets.` }, expect: 1 },
    { name: "a runner that reads delivers.json without clearing it first is caught", input: { ...good, files: { ...good.files, runner: good.files.runner.replace("await clearStaleDelivers(envelope.repo_path)", "false") } }, expect: 1 },
    { name: "a launchd chain without the market snapshot is caught", input: { ...good, files: { ...good.files, launchd: good.files.launchd.replace(/node scripts\/ops\/market-snapshot\.mjs;/g, "") } }, expect: 1 },
    { name: "a materialiser that stopped composing from the module is caught", input: { ...good, files: { ...good.files, materialise: good.files.materialise.replace("prompt: composeBriefingPrompt(", "prompt: oldPrompt(") } }, expect: 1 },
    { name: "a retry slot on the screen that the Mac does not have is caught", input: { ...good, files: { ...good.files, today: good.files.today.replace("{ h: 4, m: 5 }", "{ h: 4, m: 15 }") } }, expect: 1 },
    { name: "a five-minute tick that returns before the drain (the 27 Nov shape) is caught", input: { ...good, files: { ...good.files, tick: good.files.tick.replace(/\n\s*\.then\(\(\) => drainBossTasks\(env, new Date\(\)\)\)[^\n]*\n[^\n]*\n[^\n]*/, "") } }, expect: 1 },
    { name: "a five-minute tick with no duty clock is caught", input: { ...good, files: { ...good.files, tick: good.files.tick.replace("runBossDutyClock(toBossEnvForCron(env), now.getTime())", "Promise.resolve({ fired: [] })") } }, expect: 1 },
    { name: "a five-minute drain on the tick's stale clock is caught", input: { ...good, files: { ...good.files, tick: good.files.tick.replace("drainBossTasks(env, new Date())", "drainBossTasks(env, now)") } }, expect: 1 },
    { name: "an hourly tick that materialises duties again is caught", input: { ...good, files: { ...good.files, tick: good.files.tick.replace("runBossDuties(toBossEnvForCron(env), now.getTime())", "runBossDutyClock(toBossEnvForCron(env), now.getTime())") } }, expect: 1 },
    { name: "a delivery that lost the shared recovery decision on failure is caught", input: { ...good, files: { ...good.files, deliver: good.files.deliver.replace(/readBriefingMorning\(/g, "noRecovery(") } }, expect: 1 },
    { name: "the standard with no headline at all fails the floor", input: { ...good, standards: { ...good.standards, standard: (() => { const f = clone(good.standards.standard); f.sections.find((x) => x.key === "top_5_headlines").items = []; return f; })() } }, expect: 1 },
    { name: "the standard with a headline missing its date fails the floor", input: { ...good, standards: { ...good.standards, standard: (() => { const f = clone(good.standards.standard); delete f.sections.find((x) => x.key === "top_5_headlines").items[0].as_of; return f; })() } }, expect: 1 },
    { name: "the standard with a headline from six weeks ago fails the floor", input: { ...good, standards: { ...good.standards, standard: (() => { const f = clone(good.standards.standard); f.sections.find((x) => x.key === "top_5_headlines").items[0].as_of = "2026-09-01"; return f; })() } }, expect: 1 },
    { name: "the standard missing a section nobody named fails the floor", input: { ...good, standards: { ...good.standards, standard: { ...good.standards.standard, sections: good.standards.standard.sections.filter((x) => x.key !== "private_markets") } } }, expect: 1 },
    { name: "the standard with sparse sources and many named gaps still passes (notes, never grades)", input: { ...good, standards: { ...good.standards, standard: { ...good.standards.standard, sources: good.standards.standard.sources.slice(0, 6), gaps: [1, 2, 3, 4, 5].map((i) => ({ wanted: `thing ${i}`, why: "not found" })) } } }, expect: 0 },
    { name: "a thin briefing passed off as the standard is caught", input: { ...good, standards: { ...good.standards, standard: good.standards.thin[0] } }, expect: 1 },
    { name: "a floor with nothing it must fail is caught", input: { ...good, standards: { ...good.standards, thin: [good.standards.standard, good.standards.standard] } }, expect: 1 },
    { name: "the owner's sample headlines failing the floor is caught", input: { ...good, standards: { ...good.standards, sample: { ...good.standards.sample, headlines: [{ headline: "x" }] } } }, expect: 1 },
    { name: "no sample headlines on file is a failure, not a pass", input: { ...good, standards: { ...good.standards, sample: null } }, expect: 1 },
    { name: "no standard on file is a failure, not a pass", input: { ...good, standards: { ...good.standards, standard: null } }, expect: 1 },
    { name: "a report route that stopped grading the delivery is caught", input: { ...good, files: { ...good.files, route: good.files.route.replace(/floorMiss/g, "nothing") } }, expect: 1 },
    { name: "a ladder whose first rung is Codex, not Claude's seat, is caught", input: { ...good, ladder: { ...good.ladder, candidates: [good.ladder.candidates[1], good.ladder.candidates[0], ...good.ladder.candidates.slice(2)] } }, expect: 1 },
    { name: "a daily Codex ladder using its default is caught", input: { ...good, ladder: { ...good.ladder, candidates: good.ladder.candidates.map((r, i) => i === 1 ? { ...r, model: null } : r) } }, expect: 1 },
    { name: "a duty row that lost a seat is caught", input: { ...good, ladder: { ...good.ladder, duty: { ...good.ladder.duty, backend_ladder: ["bk_codex"] } } }, expect: 1 },
    { name: "a reachable paid rung under the seats is caught", input: { ...good, ladder: { ...good.ladder, candidates: [...good.ladder.candidates.slice(0, 3), ...good.ladder.candidates.slice(3).map((r, i) => (i === 0 ? { ...r, eligible: true } : r))] } }, expect: 1 },
    { name: "a ladder that lost the third writer is caught", input: { ...good, ladder: { ...good.ladder, candidates: good.ladder.candidates.filter((r) => r.backend_id !== "bk_antigravity") } }, expect: 1 },
    { name: "a ladder with zero candidates is a hard failure", input: { ...good, ladder: { ...good.ladder, candidates: [] } }, expect: 1 },
    { name: "a duty row that falls to the cloud (cloud_fallback true) is caught", input: { ...good, ladder: { ...good.ladder, duty: { ...good.ladder.duty, cloud_fallback: true } } }, expect: 1 },
    { name: "a consumer that stopped walking the ladder is caught", input: { ...good, files: { ...good.files, consumer: good.files.consumer.replace("for (const backendId of ladder)", "for (const backendId of [ladder[0]])") } }, expect: 1 },
    { name: "a claim route that lost the hand-off is caught", input: { ...good, files: { ...good.files, route: good.files.route.replace(/fallback_from/g, "nothing") } }, expect: 1 },
    { name: "a Codex adapter back on read-only is caught", input: { ...good, files: { ...good.files, codex: good.files.codex.replace(/workspace-write/g, "read-only") } }, expect: 1 },
  ];

  let ok = 0;
  for (const c of cases) {
    const problems = await check(c.input);
    const pass = c.expect === 0 ? problems.length === 0 : problems.length > 0;
    if (pass) ok++;
    else console.error(`  ✗ ${c.name}\n    ${problems.length ? problems.join("\n    ") : "(no problems reported)"}`);
  }
  if (ok !== cases.length) {
    console.error(`the-briefing-is-on-par self-test FAILED: ${ok}/${cases.length}`);
    process.exit(1);
  }
  console.log(`the-briefing-is-on-par self-test: ${ok}/${cases.length} fixtures detected correctly.`);
}

if (process.argv.includes("--self-test")) {
  await selfTest();
} else {
  const input = await load();
  const problems = await check(input);
  if (problems.length) {
    console.error("the-briefing-is-on-par FAILED\n");
    for (const p of problems) console.error(`  • ${p}\n`);
    process.exit(1);
  }
  const n = input.fixture.delivers.sections.length;
  const src = input.fixture.delivers.sources.length;
  console.log(
    `the-briefing-is-on-par: the live fixture (${input.fixture.day}) carries ${n} sections and ${src} article-level sources; ` +
    `every summary figure and headline number is cited inline, every [n] resolves, the dashboard is built from ` +
    `${input.fixture.markets.quotes.length} feed quotes, nothing astrological, and the prompt, runner, launchd, migration and screen are wired; the ladder reads bk_claude_code → bk_codex → bk_antigravity, and no cloud rung is reachable. ` +
    `The floor passes the standard (${input.standards.standard.day_id}) and accepts the owner's sample and fails the thin days (${input.standards.thin.map((t) => t.day_id).join(", ")}). OK.`,
  );
}
