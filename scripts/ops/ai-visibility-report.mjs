#!/usr/bin/env node
/**
 * THE AI ANSWERS DUTY'S TWO CODE STEPS (her ask 22 Nov 2026; the rules: src/shared/boss/growth/aiAnswers.mjs).
 * scripts/ops/ai-visibility.sh runs, in order:
 *
 *   node ai-visibility-report.mjs context <context.txt> <state.json>
 *       Before the reading session. For each selling site: its search-loop `output.url_prefix` (the
 *       repo's search-loop.config.json, through gh), its sitemap (engine pages = under that prefix),
 *       the misses its loop strengthened (the newest `search-loop-week`, src/shared/boss/searchLoop/
 *       week.mjs `strengthenedOf`), and from Boss OS the open lanes and the channels each business
 *       holds. The session has no file or web tools, so this is written into its prompt.
 *
 *   node ai-visibility-report.mjs transcript <session.jsonl>
 *       Between the session and the post. The session runs with `--output-format stream-json`, so its
 *       whole event stream is in the run's work dir; this prints the session's OWN printed words (every
 *       assistant text block, in order) into the kept log. The final message alone holds only its last
 *       turn: on 23 and 24 Nov 2026 the six site blocks were printed earlier and lost, 0 sites read twice.
 *       A run whose events show no successful OpenSEO call prints NAMED STOP [OPENSEO_NOT_REACHED] and
 *       only its final message (so a usage-limit notice still reaches the log): its blocks are never read.
 *       The raw stream (OpenSEO's answer text) dies with the work dir; the log keeps the session's words.
 *
 *   node ai-visibility-report.mjs post <run.log> <state.json> <openseo.jsonl>
 *       After it. Reads the session's SITE-BEGIN/SITE-END blocks (each site's LANES, or its stop) and
 *       the stash of OpenSEO's raw results that the session's PostToolUse hook kept
 *       (scripts/ops/ai-visibility-hook.mjs). The week itself (tracker, run, OpenSEO's own summary,
 *       every observation) is built by CODE from the stash (`weekFromStash`), never copied by the model
 *       (27 Nov 2026: the model's hand copy broke on the sixth site on 24 and 26 Nov). Each site is then
 *       checked against its own pages (readSite with the sitemap: an OWN page is one of the site's
 *       engine pages, A3) and the week posted to POST /api/boss/growth/ai-week, where every count is
 *       recomputed again. No stash → every site NAMED STOP [OPENSEO_STASH_UNREAD], never a guess.
 *
 * MONEY (A8). The session prints OpenSEO's credits before and after: they must be equal (the duty only
 * reads) or it is NAMED STOP [OPENSEO_CREDITS_MOVED]; unread is [OPENSEO_CREDITS_UNREAD], never "fine".
 * The weekly estimate is read by CODE from the stash (`estimatesFromStash`, 2 Dec 2026), never from a line
 * the session printed, and is summed over the sites that have a weekly check to price: a site with no OpenSEO
 * project or tracker is named as not priced. A tracked site with no readable estimate, or nothing priceable at
 * all, is [OPENSEO_ESTIMATE_UNREAD]; over 600 credits (OVER_PLAN_CREDITS) is NAMED STOP [OPENSEO_OVER_PLAN] and an Open Loops row
 * (the intake), cleared again on a week within plan.
 *
 * RULE 0. Prints `OUTPUT <n> sites_read`. No site read at all → exit 9 with the named stops; a money
 * proof missing → exit 10. Run under the vault (BOSS_PASSCODE): `npm run vault:run -- node …`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { AI_CAPABILITIES, AI_SITES, OVER_PLAN_CREDITS, STOPS, creditsProblem, pageOnHost, planProblem, prefixOk, readSite, sessionTranscript } from "../../src/shared/boss/growth/aiAnswers.mjs";
import { strengthenedOf, weekFor } from "../../src/shared/boss/searchLoop/week.mjs";
import { fetchLoopWeeks } from "./lib/search-loop-week.mjs";
import { bossApi } from "./lib/duty-kit.mjs";
import { readPausedList } from "./lib/schedule.mjs";
import { answersReadFromStash, estimatesFromStash, gscQueriesFromStash, stashRows, weekFromStash } from "./lib/ai-visibility-digest.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";

const OWNER = "seq23";
const REPO = "seq23/boss-os";
const MAX_LISTED = 250;

/** The repo's search-loop url_prefix for this host, or a named problem. Exact host match on `site`. */
export function prefixFrom(config, host) {
  if (!config || typeof config !== "object") return { problem: "LOOP_CONFIG_UNREAD" };
  const site = String(config.site ?? config.domain ?? "").toLowerCase().replace(/^www\./, "");
  if (site !== host) return { prefix: null, note: `the repo's search loop is for ${site || "another site"}, not ${host}` };
  const p = config.output?.url_prefix;
  return prefixOk(p) ? { prefix: p } : { problem: "LOOP_CONFIG_UNREAD" };
}

/** At most this many facts a site, each cut to FACT_CHARS: the session copies one back to name what a claim contradicts. */
export const MAX_FACTS = 20;
const FACT_CHARS = 400;
/** The site's checked facts from its search-loop config (`product.facts`), one line each; [] when there are none. */
export function factsFrom(config) {
  const xs = Array.isArray(config?.product?.facts) ? config.product.facts : [];
  return [...new Set(xs.filter((f) => typeof f === "string").map((f) => f.replace(/\s+/g, " ").trim().slice(0, FACT_CHARS)).filter(Boolean))].slice(0, MAX_FACTS);
}

/** Every <loc> in a sitemap or sitemap index. */
export const locsOf = (xml) => [...String(xml ?? "").matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));

/** The site's pages from its sitemap (an index is followed one level, up to 20 children). */
export async function sitePages(host, prefix, fetchImpl = fetch) {
  const get = async (u) => {
    const r = await fetchImpl(u, { signal: AbortSignal.timeout(20_000), headers: { "user-agent": "boss-os-ai-answers/1" } });
    if (!r.ok) throw new Error(`${u} → ${r.status}`);
    return r.text();
  };
  let xml;
  try { xml = await get(`https://${host}/sitemap.xml`); } catch { return { problem: "SITEMAP_UNREAD" }; }
  let locs = locsOf(xml);
  if (/<sitemapindex/i.test(xml)) {
    const kids = locs.filter((u) => pageOnHost(u, host)).slice(0, 20);
    locs = [];
    for (const k of kids) { try { locs.push(...locsOf(await get(k))); } catch { return { problem: "SITEMAP_UNREAD" }; } }
  }
  const all = [...new Set(locs.filter((u) => pageOnHost(u, host)))].slice(0, 5000);
  if (!all.length) return { problem: "SITEMAP_UNREAD" };
  const engine = prefix ? all.filter((u) => pageOnHost(u, host, prefix)) : [];
  return { engine, other: all.filter((u) => !engine.includes(u)) };
}

const ghJson = (path) => JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 << 20 }));
function loopConfig(repo, file = "search-loop.config.json") {
  try { return JSON.parse(Buffer.from(ghJson(`repos/${OWNER}/${repo}/contents/${file}`).content, "base64").toString("utf8")); }
  catch { return null; }
}

/** The context step: one state entry per site, and the prompt's SITES section. */
export async function buildContext({ api, fetchImpl = fetch, config = loopConfig, loopWeeks = fetchLoopWeeks, now = Date.now() } = {}) {
  const lanes = await api.get("/growth/ai-lanes");
  const state = {};
  const parts = [];
  for (const [host, site] of Object.entries(AI_SITES)) {
    const s = { host, prefix: null, stop: null, notes: [], engine: [], other: [], strengthened: [], facts: [] };
    const cfg = config(site.repo, site.configFile ?? "search-loop.config.json");
    // The site's checked facts (search-loop.config.json product.facts) for the wrong-facts read (gem 3). None
    // readable → "FACTS: none" and every answer's facts check is null ("not checked"), never "no wrong facts".
    s.facts = cfg && String(cfg.site ?? cfg.domain ?? "").toLowerCase().replace(/^www\./, "") === host ? factsFrom(cfg) : [];
    if (!s.facts.length) s.notes.push("no product facts on file: wrong facts are not checked");
    if (site.loop) {
      const p = prefixFrom(cfg, host);
      if (p.problem) s.stop = p.problem; else s.prefix = p.prefix;
      if (p.note) s.notes.push(p.note);
      const w = loopWeeks(site.repo, { now });
      const wk = w.problem ? null : weekFor(w.weeks, { domain: host, repo: site.repo, now });
      s.strengthened = wk?.week && !wk.problem ? strengthenedOf(wk.week) : [];
      if (!wk?.week || wk.problem) s.notes.push(`no usable search-loop week (${w.problem ?? wk?.problem ?? "none yet"}): no strengthened pages counted`);
    }
    if (!s.stop) {
      const pg = await sitePages(host, s.prefix, fetchImpl);
      if (pg.problem) s.stop = pg.problem; else { s.engine = pg.engine; s.other = pg.other; }
    }
    state[host] = s;
    const open = (lanes.lanes ?? []).filter((l) => l.site === host);
    parts.push([
      `### ${host}`,
      `CHANNELS: ${(lanes.channels?.[host] ?? []).join(", ") || "none"}`,
      `ENGINE PAGES:${s.engine.length ? "\n" + s.engine.slice(0, MAX_LISTED).join("\n") : " none"}`,
      `OTHER PAGES:${s.other.length ? "\n" + s.other.slice(0, MAX_LISTED).join("\n") : " none"}`,
      `OPEN LANES:${open.length ? "\n" + open.map((l) => `${l.prompt_id}: ${l.lane}`).join("\n") : " none"}`,
      `CAPABILITIES:\n${(AI_CAPABILITIES[host] ?? []).map((c) => `${c.id}: ${c.label}`).join("\n")}`,
      `FACTS:${s.facts.length ? "\n" + s.facts.join("\n") : " none"}`,
    ].join("\n"));
  }
  return { state, text: `## SITES\n\n${parts.join("\n\n")}\n` };
}

export const NOT_REACHED_LINE = `NAMED STOP [OPENSEO_NOT_REACHED] ${STOPS.OPENSEO_NOT_REACHED}`;

/** The `transcript` step, pure: the session's stream-json → the text that goes into the kept log. */
export function transcriptText(stream) {
  const t = sessionTranscript(stream);
  if (t.openseo) return t.lines;
  return [NOT_REACHED_LINE, t.final, t.raw].filter((x) => x && x.trim()).join("\n");
}

/**
 * CLAUDE WAS OUT (4 Dec 2026, her model plan): only a Claude session can do this read (the openseo plugin, its
 * ten-tool read-only lock and the result hook load only there), so a Claude usage limit is a wait, not a red run.
 * Read from the stream, never from the model's words: no OpenSEO call was made, and the session's whole answer is
 * Claude's own short limit notice (the same notice the Mac launcher reads: <= 600 characters). Returns the notice, or null.
 */
export function claudeOutNotice(stream) {
  const t = sessionTranscript(stream);
  if (t.openseo) return null;
  const notice = String(t.final || t.raw || "").replace(/\s+/g, " ").trim();
  if (!notice || notice.length > 600) return null;
  return /(hit|reached) your ([a-z0-9-]+ ){0,2}limit|(5-hour|five-hour|weekly|session|daily|opus) (usage )?limit (reached|hit)|usage limit reached/i.test(notice) ? notice : null;
}

/** The named wait for a Claude-out day: the daily 12:00 tick (--only-if-due) retries; nothing is recorded. */
export function claudeOutLine(notice) {
  const reset = /\bresets ([^·|—]{1,60}?)\s*(?:[·|—]|$)/i.exec(String(notice ?? ""))?.[1]?.trim();
  return `NAMED WAIT [CLAUDE_OUT] the AI-answer check runs only on Claude (the OpenSEO plugin and its read-only lock load only there) and Claude is out of usage${reset ? ` (resets ${reset})` : ""}; the next daily tick retries it, and the week is not recorded as read.`;
}

/**
 * What the session cost, from its own result event: `SESSION-TOKENS input=<n> output=<n> turns=<n>` (input = fresh +
 * cache read + cache write, every turn). The outcome check reads this line; a stream with no result event says
 * `SESSION-TOKENS unread`, never 0.
 */
export function sessionTokens(stream) {
  let u = null, turns = null;
  for (const line of String(stream ?? "").split("\n")) {
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (e?.type === "result" && e.usage) { u = e.usage; turns = e.num_turns ?? null; }
  }
  if (!u) return "SESSION-TOKENS unread (the session's stream has no result event)";
  const input = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
  return `SESSION-TOKENS input=${input} output=${u.output_tokens ?? 0} turns=${turns ?? "unread"}`;
}

/** The session's log, read: each site's block (parsed JSON or a parse failure) and credits. */
export function parseRun(log) {
  const text = String(log ?? "");
  const blocks = {};
  for (const m of text.matchAll(/^SITE-BEGIN (\S+)\s*\n([\s\S]*?)\nSITE-END \1\s*$/gm)) {
    const host = m[1].toLowerCase();
    if (!Object.hasOwn(AI_SITES, host) || Object.hasOwn(blocks, host)) continue;
    const body = m[2].trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
    try { blocks[host] = { block: JSON.parse(body) }; } catch { blocks[host] = { stop: "OPENSEO_BAD_REPLY" }; }
  }
  const last = (re) => { const all = [...text.matchAll(re)]; return all.length ? Number(all.at(-1)[1]) : NaN; };
  return {
    blocks,
    before: last(/^CREDITS-BEFORE: (\d+)\s*$/gm), after: last(/^CREDITS-AFTER: (\d+)\s*$/gm),
    pluginMissing: /^NAMED STOP \[PLUGIN_NOT_LOADED\]/m.test(text),
    notReached: /^NAMED STOP \[OPENSEO_NOT_REACHED\]/m.test(text),
    claimed: last(/AI-VISIBILITY-COMPLETE: sites=(\d+)/g),
  };
}

/**
 * The week's entries for POST ai-week: the Mac's own check of each block, then the block as read.
 * `stash` is the hook's rows (null when the stash could not be read): the block's week comes from it,
 * and only the session's lanes come from the session.
 */
export function entriesFrom(run, state, now = Date.now(), stash = null) {
  const out = [];
  for (const host of Object.keys(AI_SITES)) {
    const s = state[host] ?? { stop: "SITE_MISSING" };
    const b = run.blocks[host];
    if (run.notReached) { out.push({ host, stop: "OPENSEO_NOT_REACHED" }); continue; }
    if (run.pluginMissing) { out.push({ host, stop: "PLUGIN_NOT_LOADED" }); continue; }
    if (!b) { out.push({ host, stop: "SITE_MISSING" }); continue; }
    if (b.stop) { out.push({ host, stop: b.stop }); continue; }
    if (b.block?.stop) { out.push({ host, stop: STOPS[b.block.stop] ? b.block.stop : "OPENSEO_BAD_REPLY" }); continue; }
    if (s.stop) { out.push({ host, stop: s.stop }); continue; }
    if (!Array.isArray(stash)) { out.push({ host, stop: "OPENSEO_STASH_UNREAD" }); continue; }
    const week = weekFromStash(stash, host);
    if (week.stop) { out.push({ host, stop: week.stop, why: week.why }); continue; }
    // Gems 1 to 4 (5 Dec 2026): the session's reading of each named answer counts only where the stash shows it
    // opened that answer; a buyer-words rewrite keeps only the Search Console queries the stash shows it was given.
    const opened = answersReadFromStash(stash, host);
    const gsc = gscQueriesFromStash(stash, host);
    const facts = Array.isArray(s.facts) ? s.facts : [];
    const rewrites = gsc === null || !Array.isArray(b.block.rewrites) ? null
      : b.block.rewrites.map((x) => ({ ...x, queries: (Array.isArray(x?.queries) ? x.queries : []).map((q) => String(q ?? "").replace(/\s+/g, " ").trim().toLowerCase()).filter((q) => gsc.has(q)) }));
    b.block = {
      ...week.block,
      observations: week.block.observations.map((o) => ({ ...o, answer_read: opened.has(String(o.id)) })),
      lanes: Array.isArray(b.block.lanes) ? b.block.lanes : [],
      answers: Array.isArray(b.block.answers) ? b.block.answers : [],
      capabilities: b.block.capabilities && typeof b.block.capabilities === "object" ? b.block.capabilities : {},
      rewrites, facts_on_file: facts.length > 0,
    };
    const pages = { engine: new Set(s.engine), all: new Set([...s.engine, ...s.other]) };
    const r = readSite(b.block, { host, now, prefix: s.prefix, pages, facts });
    if (r.status === "not_read") { out.push({ host, stop: r.stop, why: r.why }); continue; }
    // Only the lanes the sitemap check kept go on: a page that is not the site's own is gone here.
    const kept = new Map(r.misses.map((m) => [m.prompt_id, m]));
    const lanes = (Array.isArray(b.block.lanes) ? b.block.lanes : []).filter((l) => kept.has(String(l?.prompt_id))).map((l) => {
      const m = kept.get(String(l.prompt_id));
      return { prompt_id: m.prompt_id, lane: m.lane, page_url: m.page_url, fit_url: m.fit_url, source_domain: m.source_domain, channel: m.channel, why: m.why };
    });
    // Only what the Mac's checks kept goes on: answers with a dropped fact or page are posted as readSite left them.
    const kept2 = new Map(r.wrong.map((w) => [`${w.prompt_id}|${w.engine}`, w]));
    const answers = r.obs.filter((o) => o.recommended !== null && o.answer_read).map((o) => {
      const w = kept2.get(`${o.prompt_id}|${o.engine}`);
      return { prompt_id: o.prompt_id, engine: o.engine, recommended: o.recommended, wrong_facts: o.wrong_facts,
        ...(w ? { fix: { lane: w.lane, source_domain: w.source_domain, page_url: w.page_url, why: w.why } } : {}) };
    });
    out.push({ host, block: { ...b.block, lanes, answers, rewrites: r.rewrites === null ? null : r.rewrites.map(({ prompt_id, rewrite, queries }) => ({ prompt_id, rewrite, queries })) },
      prefix: s.prefix, strengthened: s.strengthened, notes: r.notes, read: { prompts: r.prompts, cited: r.cited, recommended: r.recommended } });
  }
  return out;
}

/** The stash file's rows, or null (printed as a NAMED STOP) when it is missing, unreadable or empty. */
export function readStash(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { console.log(`NAMED STOP [OPENSEO_STASH_UNREAD] ${STOPS.OPENSEO_STASH_UNREAD} (${file ?? "no path"} could not be read)`); return null; }
  const { rows, bad } = stashRows(text);
  if (bad) console.log(`note: ${bad} line(s) of the OpenSEO stash did not parse and were not read`);
  if (!rows.length) { console.log(`NAMED STOP [OPENSEO_STASH_UNREAD] ${STOPS.OPENSEO_STASH_UNREAD} (the stash is empty)`); return null; }
  return rows;
}

/** The `post` step; returns the exit code (0, 9 nothing read, 10 a money proof missing). `api` is for tests. */
export async function post(logFile, stateFile, { api, stashFile = null } = {}) {
  const run = parseRun(readFileSync(logFile, "utf8"));
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const stash = readStash(stashFile);
  const entries = entriesFrom(run, state, Date.now(), stash);
  const boss = api ?? await bossApi();
  const res = await boss.post("/growth/ai-week", { sites: entries.map(({ host, block, stop, prefix, strengthened }) => ({ host, block, stop, prefix, strengthened })) });
  let rc = 0;
  for (const s of res.sites ?? []) {
    if (s.status === "read") console.log(`READ ${s.host} ${s.week}: cited ${s.cited} of ${s.prompts}, named ${s.mentioned}, recommended ${s.recommended ?? "not read"}${s.rec_unread ? ` (${s.rec_unread} named answers not read)` : ""}; wrong facts ${s.facts_checked ? s.wrong ?? 0 : "not checked"}; buyer-word rewrites ${s.rewrites ?? "not read"}; ${s.misses} not cited${s.unchanged ? " (same run, unchanged)" : ""}; ${(s.actions ?? []).map((a) => a.kind).join(", ") || "no new fixes"}`);
    else console.log(`NAMED STOP [${s.stop ?? "REFUSED"}] ${s.host}: ${s.why ?? STOPS[s.stop] ?? "not read"}`);
  }
  const read = res.read ?? 0;
  // The session said it printed blocks and none reached the log: the hand-over broke, not six sites.
  if (run.claimed > 0 && !Object.keys(run.blocks).length && !run.notReached && !run.pluginMissing) {
    console.log(`NAMED STOP [SESSION_BLOCKS_LOST] the session says it printed ${run.claimed} site blocks and none reached the log; the hand-over from the session to code is broken, not the sites`);
  }
  console.log(outputLine(read, "sites_read"));
  const money = creditsProblem(run.before, run.after);
  if (money) { console.log(money); rc = 10; }
  const est = estimatesFromStash(stash ?? [], Object.keys(AI_SITES));
  const priceable = Object.keys(est).filter((h) => !("unpriced" in est[h]));
  const plan = planProblem(Object.fromEntries(priceable.map((h) => [h, est[h].credits])), priceable);
  const notPriced = plan.unpriced.map((h) => `${h} (${est[h]?.unpriced ?? "not read"})`).join("; ");
  if (plan.stop) {
    console.log(notPriced ? `${plan.stop} (not priced: ${notPriced})` : plan.stop);
    rc = rc || 10;
    if (plan.total !== null) await boss.post("/open-loops/intake", {
      repo: REPO, stop: "OPENSEO_OVER_PLAN", business: "spry", owner: "claude",
      title: `OpenSEO's weekly AI answers checks would cost ${plan.total} credits, over the ${OVER_PLAN_CREDITS} plan`,
      finish_line: `The weekly checks together estimate ${OVER_PLAN_CREDITS} credits or less (fewer prompts, or her yes to more)`,
      next_step: "Trim the largest tracker's prompts in OpenSEO, or ask her whether the plan grows",
    });
  } else {
    console.log(`weekly estimate ${plan.total} credits across ${plan.priced.length} sites, within the ${OVER_PLAN_CREDITS} plan${notPriced ? `; not priced: ${notPriced}` : ""}`);
    // Clearing an old over-plan row is best effort: a failed clear leaves her row open (never a false "fine").
    await boss.post("/open-loops/intake", { repo: REPO, stop: "OPENSEO_OVER_PLAN", cleared: true }).catch((e) => console.log(`note: the over-plan row could not be cleared (${String(e?.message ?? e).slice(0, 120)}); the next run retries`));
  }
  if (read === 0) { console.log("NAMED STOP [AI_ANSWERS_NOTHING_READ] no selling site's week was read; the scoreboard says 'not read' for each."); return 9; }
  return rc;
}

/** Read the same stored weeks as the Growth page. A pause explains a missing result only after the read succeeds. */
export async function proof({ api, pausedList = readPausedList, print = console.log } = {}) {
  const boss = api ?? await bossApi();
  const page = await boss.get("/growth/page");
  const cards = new Map((Array.isArray(page?.businesses) ? page.businesses : [])
    .map((business) => business?.ai).filter((card) => card && Object.hasOwn(AI_SITES, card.host))
    .map((card) => [card.host, card]));
  if (cards.size === 0) {
    print("NAMED STOP [AI_ANSWERS_CARDS_UNREAD] Growth returned no selling site's AI answers card.");
    return 9;
  }

  const hosts = Object.keys(AI_SITES);
  let complete = 0;
  for (const host of hosts) {
    const card = cards.get(host);
    if (card?.state !== "read") {
      print(`PROOF ${host}${card?.week ? ` ${card.week}` : ""}: ${card?.why ?? "no AI answers card returned by Growth"}`);
      continue;
    }
    const recommended = card.recommended?.n;
    const wrong = card.facts_checked === true && Array.isArray(card.wrong) ? card.wrong.length : null;
    const rewrites = Array.isArray(card.rewrites) ? card.rewrites.length : null;
    const capabilities = Array.isArray(card.capabilities) ? card.capabilities.length : null;
    if ([recommended, wrong, rewrites, capabilities].every(Number.isFinite)) complete++;
    print(`PROOF ${host} ${card.week} (${card.day}): recommended ${recommended ?? "not read"}, wrong facts ${wrong ?? "not checked"}, buyer-word rewrites ${rewrites ?? "not read"}, capabilities ${capabilities ?? "not read"}`);
  }
  print(`AI-ANSWERS-PROOF: ${complete} of ${hosts.length} sites carry the four reads`);
  if (complete > 0) return 0;

  const paused = pausedList();
  if (paused === null) {
    print("NAMED STOP [AI_VISIBILITY_PAUSE_UNREAD] ~/.config/paused-jobs.tsv could not be read, so the job's pause status is unknown.");
    return 9;
  }
  const label = "com.seq.boss-ai-visibility";
  const hold = paused.get(label);
  if (hold) {
    print(`NAMED WAIT [AI_VISIBILITY_PAUSED] ${label} is held on the paused list (${hold.until}: ${hold.why || "no reason recorded"}), so no current week shows all four reads.`);
    return 75;
  }
  print(`NAMED STOP [AI_ANSWERS_GEMS_UNREAD] 0 of ${hosts.length} selling sites have all four reads in their newest week and ${label} has no pause recorded.`);
  return 9;
}

async function main(argv) {
  const [cmd, a, b] = argv;
  if (cmd === "proof") return proof();
  if (cmd === "context") {
    const { state, text } = await buildContext({ api: await bossApi() });
    writeFileSync(a, text); writeFileSync(b, JSON.stringify(state));
    for (const s of Object.values(state)) console.log(`CONTEXT ${s.host}: ${s.stop ? `NAMED STOP [${s.stop}]` : `${s.engine.length} engine pages, ${s.other.length} other`}, ${s.strengthened.length} strengthened${s.notes.length ? `; ${s.notes.join("; ")}` : ""}`);
    return 0;
  }
  if (cmd === "post") return post(a, b, { stashFile: argv[3] ?? null });
  if (cmd === "transcript") {
    let stream;
    try { stream = readFileSync(a, "utf8"); } catch { console.log(`NAMED STOP [SESSION_STREAM_UNREAD] the session's event stream ${a} could not be read`); return 9; }
    const text = transcriptText(stream);
    if (text) console.log(text);
    console.log(sessionTokens(stream));
    const out = claudeOutNotice(stream);
    if (out) { console.log(claudeOutLine(out)); return 75; }
    return 0;
  }
  console.error("usage: ai-visibility-report.mjs context <context.txt> <state.json> | transcript <session.jsonl> | post <run.log> <state.json> <openseo.jsonl> | proof");
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2)).then((rc) => { process.exitCode = rc; }, (e) => { console.error(String(e?.message ?? e)); process.exitCode = /NAMED STOP/.test(String(e?.message)) ? 3 : 1; });
}
