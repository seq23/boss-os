/**
 * NOELLE'S RECORD (rebuilt 24 Nov 2026, brief noelle-builds: "what wakes is full Claude Code with a persona").
 *
 * Noelle is Claude Code with a persona on her Mac (scripts/ops/noelle.sh → ~/bin/ai-run --role brain,
 * scripts/ops/noelle/charter.md), held by Claude Code's OS sandbox (scripts/ops/lib/noelle-sandbox.sh) and her guard (scripts/ops/noelle-guard.mjs).
 * She decides and builds herself; Boss OS only records. Every route takes the machine token.
 *
 *   GET  /noelle/context   what she reads first: the roster's public fields, her rulings per business with
 *                          the privacy check already run, the scoreboard, recent runs, the ledger's results.
 *   POST /noelle/done      { id, day, slot, kind, state, stops, turns, line, reads, final, tries, skipped } → her
 *                          run's row (one per id: a replay writes nothing). A done run's skipped pieces → one
 *                          Notices line; a run that did nothing with no retry left today → a needs-her line.
 *   POST /noelle/notice    { business, what, where, link, key } → "Noelle published: …" on Notices, once per key.
 *   POST /noelle/ledger    one row, or { rows: [...] } from a posting job (H5): one row per thing acted on,
 *                          a post only with the platform's receipt id. A replay writes nothing twice.
 *
 * `duty_growth_director` (migration 0378) is her heartbeat on the Worker: 22:05 Central daily it runs
 * noelleWatch — no run row today → "Noelle did not run" in tomorrow's morning email (only while the business map has
 *   her live; off → "Noelle is off", unread map → NOELLE_STATE_UNREAD); the same stop three
 * days running → one line to Sequoia; Sundays, the week ahead, results against floors and the posts
 * reconciliation (a post with no ledger row is red, POST_NOT_LEDGERED).
 *
 * Never here: a post, a spend, an account, a delete of anyone's data.
 */
import { parse as parseYaml } from "yaml";
import type { Env } from "../env";
import { newId } from "../lib/id";
import { dayIdInZone } from "../../../shared/boss/timezone";
import manifest from "../../../shared/boss/scorecard/manifest.json";
import { summarize, asCounted, countsPeople } from "../../../shared/boss/growth/scoreboard.mjs";
import { rulingsFor } from "../../../shared/boss/growth/roster.mjs";
import { privateOnlyTerms, leaksIn, termCount } from "../../../shared/boss/growth/privacy.mjs";
import { playbookBody } from "../../../shared/boss/growth/playbook.mjs";
import { AI_SITES, aiCard } from "../../../shared/boss/growth/aiAnswers.mjs";
import { readGrid, season, slotFor, missedRunLine, escalations, noticeLine, scheduleLines, zeroQueued, CHANNEL_NAMES, CHANNEL_OWNERS, LEDGER_STEP } from "../../../shared/boss/growth/noelle.mjs";
import { appendToSection } from "../../../shared/boss/mail/morningSections.mjs";
import { BUSINESS_MAP, findEntry } from "../../../shared/boss/businessMap.mjs";
import { receiptFor } from "../../../shared/boss/growth/bets.mjs";
import { foldedSignals, homeBrains, sessionPlaybooks } from "../../../shared/boss/growth/sessionPlaybooks.mjs";
import { listBets } from "./bets";
import { MAX_ACTED, cleanActed, floorsFor, measureFor, resultLines, postsWithoutRows, reportDue, fortnightReport, REPORT_KEY, REPORT_EVERY_DAYS } from "../../../shared/boss/growth/ledger.mjs";
import { getSetting, setSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { GITHUB_RETRY_MS } from "../agents/agentTurn";
import type { Handoff } from "../agents/wakeTimes";
import { NOT_HELD_SQL, notHeld } from "../agents/cloud/held";
import { latestReadings } from "../routes/growth";
import { putMorningSection } from "../mail/morningSection";
import { BOSS_ORIGIN } from "../../../shared/boss/research/page.mjs";
import { DIRECTOR, brainMd, loadRoster } from "./run";
import { recordAgentDecision } from "../routes/decisions";
import { noelleDecision } from "../../../shared/boss/decisions/decisions.mjs";
import { BRAIN_SLUGS } from "../../../shared/boss/brains/brain.mjs";
import { BACKLINKS, topicOf, namingProblems } from "../../../shared/boss/growth/director.mjs";
import { SITTING } from "../../../shared/boss/growth/replies.mjs";

const DAY_MS = 86_400_000;
const parse = <T>(t: unknown, d: T): T => { try { return typeof t === "string" ? JSON.parse(t) : d; } catch { return d; } };
const isDay = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d);

/**
 * What the Growth page says Noelle last saw queued, per business and channel: a number, or "not read: …"
 * when that read failed (never "nothing scheduled" on a failed read). No run in 2 days → every queue not read.
 */

export async function queueView(db: D1Database, now = Date.now()) {
  const r = await db.prepare(`SELECT day, state, stops, line, reads, created_at FROM noelle_runs WHERE created_at >= ? ORDER BY created_at DESC LIMIT 1`).bind(now - 2 * DAY_MS).first<any>();
  if (!r) return { last: null, queues: {} as Record<string, Array<{ channel: string; value: number | null; unread: string | null; items: Array<{ at: string; text: string }> }>>, unread: "not read: Noelle has not run in two days" };
  const reads = parse<any>(r.reads, {});
  const out: Record<string, Array<{ channel: string; value: number | null; unread: string | null; items: Array<{ at: string; text: string }> }>> = {};
  const add = (k: string, value: number | null, unread: string | null) => { const [biz, ch] = k.split(":"); if (!biz || !ch) return; (out[biz] ??= []).push({ channel: ch, value, unread, items: unread ? [] : ((reads.items ?? {})[k] ?? []) }); };
  for (const [k, v] of Object.entries(reads.queues ?? {})) if (!(reads.unread ?? {})[k]) add(k, Number(v), null);
  for (const [k, v] of Object.entries(reads.unread ?? {})) add(k, null, `not read: ${v}`);
  return { last: { day: r.day, state: r.state, stops: parse<string[]>(r.stops, []), line: r.line }, queues: out, unread: null };
}

/** The runs of the last `days` days, newest first, each with its stops as a list. */
export async function recentRuns(db: D1Database, today: string, days = 10) {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);
  const rows = (await db.prepare(`SELECT * FROM noelle_runs WHERE day >= ? ORDER BY created_at DESC`).bind(from).all<any>()).results ?? [];
  return rows.map((r) => ({ ...r, stops: parse<string[]>(r.stops, []) }));
}

/** The open rows each roster entry links (her older work, G15 keeps three of them open on purpose). */
async function linkedOpen(db: D1Database, roster: any[]) {
  const ids = [...new Set(roster.flatMap((e) => e.linked ?? []))];
  if (!ids.length) return [] as string[];
  const rows = (await db.prepare(`SELECT id FROM owner_open_loops WHERE status = 'open' AND owner <> 'sequoia' AND id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{ id: string }>()).results ?? [];
  return rows.map((r) => r.id);
}

/** The weekly Porch & Party inbox test's line (scripts/ops/pnp-inbox-test.mjs, 30 Dec 2026). A week it did not run is never read as last week's result. */
async function pnpInboxLine(db: D1Database, today: string) {
  try {
    const row = await db.prepare(`SELECT day, body FROM morning_sections WHERE section = 'pnp_inbox'`).first<{ day: string; body: string }>();
    if (!row) return "NOT READ: the weekly inbox test has recorded no result yet";
    const line = parse<{ lines?: unknown[] }>(row.body, {}).lines?.[0];
    if (typeof line !== "string" || !line) return "NOT READ: the stored inbox test result holds no line";
    if (!isDay(row.day) || Date.parse(`${today}T12:00:00Z`) - Date.parse(`${row.day}T12:00:00Z`) > 8 * DAY_MS) return `NOT READ this week: the weekly inbox test last wrote on ${row.day}. It said: ${line}`;
    return line;
  } catch (e) {
    return `NOT READ: the weekly inbox test's result could not be read (${String((e as Error)?.message ?? e).slice(0, 120)})`;
  }
}

/**
 * What the session may read, built and checked HERE. Each business's rulings pass the privacy check
 * (privateOnlyTerms over every growth brain): a private word or a personal address holds that business
 * (NAMED STOP [PRIVATE_IN_PROMPT]); no private word known at all is [PRIVACY_UNREAD] for every business.
 * Only the counts and the headings are said, never the word.
 */
export async function noelleContext(env: Env, now = Date.now()) {
  const db = env.DB;
  const today = dayIdInZone(now);
  const { roster, problems, mds } = await loadRoster(db);
  const { latest, before } = await latestReadings(db);
  const summaries = summarize(manifest, latest, before, today);
  const playbook = playbookBody();
  let terms: ReturnType<typeof privateOnlyTerms> | null = null;
  try { terms = privateOnlyTerms(mds, playbook); } catch { terms = null; }
  const businesses = roster.map((e: any) => {
    const pub = { key: e.key, label: e.label, brain: e.brain, home: e.home, tier: e.tier, strategy: e.strategy, customer: e.customer, offer: e.offer, bet: e.bet, good: e.good, kill: e.kill, learned: e.learned, notes: e.notes, limitsText: e.limitsText, channels: e.channels, languages: e.languages, limits: e.limits, season: e.season, paused: e.paused, plays: e.plays, problems: e.problems, linked: e.linked, linkedNotes: e.linkedNotes };
    const r = rulingsFor(e, mds[e.brain] ?? null, mds[e.home] ?? null);
    const text = [...r.own, ...r.shared].map((g: any) => `### ${g.heading}\n${g.body}`).join("\n\n");
    if (r.notRead) return { ...pub, rulings: "", held: `her rulings were not read (${r.notRead})` };
    if (!terms || !termCount(terms)) return { ...pub, rulings: "", held: "NAMED STOP [PRIVACY_UNREAD] no confidential word could be read from her growth brains, so a client name cannot be told from any other word" };
    const hit = leaksIn(`${JSON.stringify(pub)}\n${text}`, terms);
    if (hit.private || hit.mail) return { ...pub, rulings: "", held: `NAMED STOP [PRIVATE_IN_PROMPT] ${hit.private} private word(s) and ${hit.mail} personal address(es) in this business's rulings or roster; mark them confidential in the brain` };
    return { ...pub, rulings: text, held: null };
  });
  // Her sessions' playbooks (phase 3): each Growth entry of a business the map gives her, screened like her rulings.
  const pbReads: Record<string, { md?: string; error?: string }> = {};
  for (const slug of homeBrains(BUSINESS_MAP)) {
    try { const md = await brainMd(db, slug); pbReads[slug] = md === null ? { error: "the brain is not in Boss OS" } : { md }; } catch (e) { pbReads[slug] = { error: String((e as Error)?.message ?? e).slice(0, 120) }; }
  }
  const screen = (text: string) => {
    if (!terms || !termCount(terms)) return "PRIVACY_UNREAD no confidential word could be read from her growth brains";
    const hit = leaksIn(text, terms);
    return hit.private || hit.mail ? `PRIVATE_IN_PROMPT ${hit.private} private word(s) and ${hit.mail} personal address(es) in this playbook; mark them confidential in the brain` : null;
  };
  const sessions = sessionPlaybooks(pbReads, BUSINESS_MAP, screen);
  // The 4-week judging reads the open bets; a log that cannot be read is null with why, never "nothing due".
  let bets: unknown[] | null = null; let betsUnread: string | null = null;
  try { bets = (await listBets(db)).filter((b) => !b.verdict || b.verdict === "held"); } catch (e) { betsUnread = `NAMED STOP [BETS_UNREAD] the bet log could not be read (${String((e as Error)?.message ?? e).slice(0, 120)})`; }
  // The five folded seats' daily signal lines (step 6), screened like her playbooks.
  let statusRow: { day?: string; body?: string; error?: string } | null = null;
  try { statusRow = await db.prepare(`SELECT day, body FROM morning_sections WHERE section = 'business_status'`).first<{ day: string; body: string }>(); } catch (e) { statusRow = { error: String((e as Error)?.message ?? e) }; }
  const folded = foldedSignals(statusRow, today, screen);
  const pnpInbox = await pnpInboxLine(db, today);
  const measures = summaries.flatMap((s: any) => (s.channels ?? []).map((c: any) => ({ business: s.key, channel: c.channel, language: c.language, value: c.value, unread: c.unread })));
  const runs = await recentRuns(db, today);
  const month = today.slice(0, 7);
  // Her finish step writes this line after checking the review, on whichever day's turn did it (daily or weekly).
  const monthly = await db.prepare(`SELECT 1 FROM noelle_runs WHERE day BETWEEN ? AND ?
    AND state = 'done' AND line LIKE ? LIMIT 1`).bind(`${month}-01`, today, `OUTPUT monthly review ${month}:%`).first();
  const { results: misses } = await db.prepare(`SELECT id, site, prompt, lane, fix_attempts, todo_key, last_missed_week, rivals, cited_sources
    FROM ai_misses WHERE fixed_week IS NULL AND site IN (SELECT value FROM json_each(?))
    ORDER BY site, last_missed_week DESC, first_missed_week LIMIT 120`).bind(JSON.stringify(Object.keys(AI_SITES))).all();
  // The AI answers week per site as the Growth page shows it (5 Dec 2026 gems): recommended beside named and cited,
  // per capability, the buyer-word rewrites to apply, and the open wrong-fact fixes. Unread stays "not read".
  const { results: aiReads } = await db.prepare(`SELECT site, week, status, stop, run_at, prompts, answered, cited, mentioned, recommended, engines, extras
    FROM ai_answer_reads WHERE read_at >= ? ORDER BY week DESC`).bind(Date.now() - 5 * 7 * 86_400_000).all<any>();
  const { results: wrongFacts } = await db.prepare(`SELECT site, prompt, engine, claims, lane, source_domain, page_url, why, first_week, last_week
    FROM ai_wrong_facts WHERE fixed_week IS NULL ORDER BY site, last_week DESC LIMIT 60`).all<any>();
  return {
    today, season: season(today), slot: slotFor(today), monthlyReviewDone: monthly ? month : null,
    playbooks: sessions.playbooks, playbookStops: sessions.stops,
    bets, betsUnread, folded, pnpInbox,
    businesses, problems, summaries, grid: readGrid(roster, measures), linkedOpen: await linkedOpen(db, roster),
    runs: runs.slice(0, 10).map((r) => ({ day: r.day, kind: r.kind, state: r.state, stops: r.stops, line: r.line })),
    aiMisses: misses.map((miss) => ({ ...miss, rivals: parse<string[]>(miss.rivals, []), cited_sources: parse<string[]>(miss.cited_sources, []) })),
    aiWeek: Object.keys(AI_SITES).map((host) => ({ host, ...aiCard((aiReads ?? []).filter((r: any) => r.site === host)) })),
    aiWrongFacts: (wrongFacts ?? []).map((w: any) => ({ ...w, claims: parse<unknown[]>(w.claims, []) })),
    results: await ledgerResults(db, today, Object.fromEntries(roster.map((e: any) => [e.key, e.label]))),
  };
}

/** A Notices line from Noelle, once per key (her run's tools, the skipped and no-retry lines). */
async function noticeOnce(db: D1Database, key: string, line: string, needsHer: 0 | 1, now: number) {
  if (await db.prepare(`SELECT 1 FROM boss_task_notices WHERE task_id = ? LIMIT 1`).bind(key).first()) return false;
  await db.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Noelle','update',?,?,?,?)`)
    .bind(newId("ntc"), key, line.slice(0, 200), line, now, needsHer).run();
  return true;
}

/**
 * Her Monday memo (the #707 recheck): text she wrote, stored on her run row and read by Simone, so it passes the same
 * privacy screen as her playbooks before it is kept: a private word or a personal address, or no screen to run
 * (PRIVACY_UNREAD), keeps the memo's text out of the row and says why. Only the counts are said, never the word.
 */
export async function screenMemo(db: D1Database, memo: any) {
  const text = typeof memo?.text === "string" ? memo.text.slice(0, 6000) : "";
  const base = { draftFor: "Simone", sent: false };
  if (!text.trim()) return { ...base, text: null, held: "the memo was empty" };
  let terms: ReturnType<typeof privateOnlyTerms> | null = null;
  try { terms = privateOnlyTerms((await loadRoster(db)).mds, playbookBody()); } catch { terms = null; }
  if (!terms || !termCount(terms)) return { ...base, text: null, held: "PRIVACY_UNREAD no confidential word could be read from her growth brains, so the memo was not kept" };
  const hit = leaksIn(text, terms);
  if (hit.private || hit.mail) return { ...base, text: null, held: `PRIVATE_IN_MEMO ${hit.private} private word(s) and ${hit.mail} personal address(es); the memo was not kept` };
  return { ...base, text };
}

const RUN_ID = /^noelle-[\w.-]{1,80}$/;
const SLOT = /^(\d\d:\d\d|call:[\w-]{1,60}|weekly)$/;

/**
 * Her run's end (scripts/ops/noelle.mjs finish). One row per run id: a replayed done writes nothing.
 * Rule 0 is the Mac's verdict on her real output; this records it (her words 28 Nov 2026: "we need to make sure
 * noelles runs dont stop"). A done run that skipped pieces names each with its reason on one Notices line, so one
 * business failing is seen without zeroing the rest. A stopped run with no retry left today (`final`: its one
 * retry also did nothing, or none fits before 21:00) is ONE needs-her Notices line saying why in plain words.
 */
export async function recordDone(env: Env, body: any, now = Date.now()) {
  const db = env.DB;
  const id = typeof body?.id === "string" && RUN_ID.test(body.id) ? body.id : null;
  if (!id) throw new Error("send the run's id (noelle-<dir>-<try>)");
  const day = isDay(body.day) ? body.day : dayIdInZone(now);
  const slot = typeof body.slot === "string" && SLOT.test(body.slot) ? body.slot : null;
  const state = body.state === "done" ? "done" : "stopped";
  const stops = (Array.isArray(body.stops) ? body.stops : []).map(String).filter((s: string) => /^[A-Z0-9_]{2,40}$/.test(s)).slice(0, 8);
  if (state === "stopped" && !stops.length) throw new Error("A stopped run must name its stop code");
  const reported = String(body.line ?? "");
  if (state === "done" && zeroQueued(reported)) throw new Error("[NOTHING_DONE] a zero-queue run cannot be recorded as done");
  const line = reported.slice(0, 600);
  const turns = Number.isInteger(body.turns) && body.turns >= 0 ? Math.min(body.turns, 10_000) : 0;
  let readsBody = body.reads && typeof body.reads === "object" ? body.reads : null;
  if (readsBody && "weeklyMemo" in readsBody) readsBody = { ...readsBody, weeklyMemo: await screenMemo(db, readsBody.weeklyMemo) };
  const reads = readsBody ? JSON.stringify(readsBody).slice(0, 60_000) : "{}";
  const r = await db.prepare(`INSERT OR IGNORE INTO noelle_runs (id, day, slot, kind, state, stops, calls, line, reads, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .bind(id, day, slot, body.kind === "weekly" ? "weekly" : "daily", state, JSON.stringify(stops), turns, line, reads, now, now).run();
  const written = Boolean(r.meta?.changes);
  let notices = 0;
  const plain = (t: string) => t.replace(/NAMED STOP \[[A-Z0-9_]+\]\s*/g, "").replace(/\s+/g, " ").trim();
  if (written && state === "stopped" && body.final === true) {
    const code = stops[0] ?? "UNKNOWN";
    const how = Number(body.tries) >= 2 ? "and so did its one retry" : "and no retry fits before 21:00";
    if (await noticeOnce(db, `noelle:final:${day}`, `Noelle's run today ended with nothing done, ${how}. Why: ${plain(line).slice(0, 220)} (${code}). Tomorrow's slot runs as usual.`, 1, now)) notices++;
  }
  const skipped = (Array.isArray(body.skipped) ? body.skipped : [])
    .filter((x: any) => x && /^[A-Z0-9_]{2,40}$/.test(String(x.code)))
    .slice(0, 8).map((x: any) => `${String(x.code)}: ${plain(String(x.why ?? "")).slice(0, 120) || "no reason given"}`);
  if (written && state === "done" && skipped.length) {
    if (await noticeOnce(db, `noelle:skipped:${id}`, `Noelle finished her run but skipped ${skipped.length === 1 ? "one piece" : `${skipped.length} pieces`}: ${skipped.join("; ")}`, 0, now)) notices++;
  }
  // Her 14-day report (kept 24 Nov 2026): the first finished run on its day writes it; a stopped run never does.
  const report = state === "done" && reportDue(await getSetting(db, REPORT_KEY), day) ? await writeReport(env, day, now) : false;
  return { run: id, written, state, notices, report };
}

/**
 * Her 14-day report into the morning email's 📈 Growth section, from the record (ledgerResults, the backlink
 * requests, her runs, the scoreboard readings). A fresh section already there (a heartbeat line) is kept under
 * it. A refused section is a NAMED STOP and the setting is not moved, so the next finished run tries again.
 */
export async function writeReport(env: Env, day: string, now: number) {
  const db = env.DB;
  const from = new Date(Date.parse(`${day}T12:00:00Z`) - (REPORT_EVERY_DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  let labels: Record<string, string> = {};
  try { labels = Object.fromEntries((await loadRoster(db)).roster.map((e: any) => [e.key, e.label])); } catch { /* keys stand in for names */ }
  const actions = (await db.prepare(`SELECT day, kind, business, channel FROM noelle_actions WHERE day >= ? AND day <= ? LIMIT 2000`).bind(from, day).all<any>()).results ?? [];
  const orders: Record<string, number> = {};
  for (const r of (await db.prepare(`SELECT business, actions FROM growth_decisions WHERE created_at >= ?`).bind(now - REPORT_EVERY_DAYS * DAY_MS).all<any>()).results ?? [])
    orders[r.business] = (orders[r.business] ?? 0) + parse<any[]>(r.actions, []).filter((a) => a?.kind === "ordered").length;
  const runs = ((await db.prepare(`SELECT day, state, stops FROM noelle_runs WHERE day >= ? AND day <= ?`).bind(from, day).all<any>()).results ?? []).map((r) => ({ ...r, stops: parse<string[]>(r.stops, []) }));
  const waiting = Number((await db.prepare(`SELECT COUNT(*) AS n FROM boss_task_notices WHERE from_name = 'Noelle' AND needs_her = 1 AND created_at >= ?`).bind(now - REPORT_EVERY_DAYS * DAY_MS).first<{ n: number }>())?.n ?? 0);
  const { latest, before } = await latestReadings(db);
  const summaries = summarize(manifest, latest, before, day);
  const scorecard = (manifest as any).rows.find((r: any) => r.id === "growth-director") ?? null;
  const results = await ledgerResults(db, day, labels);
  const obj = fortnightReport({ today: day, actions, orders, runs, waiting, summaries, scorecard, labels, results, origin: BOSS_ORIGIN, at: now });
  const prev = parse<any>((await db.prepare(`SELECT body FROM morning_sections WHERE section = 'growth' AND status = 'fresh'`).first<{ body: string }>())?.body, null);
  const merged = prev ? { ...obj, ...appendToSection({ ...obj, at: obj.at }, "growth", { lines: prev.lines ?? [] }, now), title: obj.title, link: obj.link } : obj;
  const bad = await putMorningSection(db, { section: "growth", job: "duty_growth_director", day, obj: merged, now });
  if (bad.length) throw new Error(`NAMED STOP [GROWTH_REPORT_REFUSED] ${bad.join("; ")}`);
  await setSetting(db, REPORT_KEY, day);
  return true;
}

/** "Noelle published: …" (she MAY publish new things and tells Sequoia each time): one line per key. */
export async function recordNotice(env: Env, body: any, now = Date.now()) {
  const { roster } = await loadRoster(env.DB);
  const e = roster.find((x: any) => x.key === body?.business);
  if (!e) return { written: false, duplicate: false, why: "not a business on her roster" };
  if (typeof body.what !== "string" || !body.what.trim() || typeof body.where !== "string" || !body.where.trim()) return { written: false, duplicate: false, why: "send what and where" };
  const key = typeof body.key === "string" && body.key.startsWith(`noelle:${e.key}:`) ? body.key.slice(0, 200) : null;
  if (!key) return { written: false, duplicate: false, why: `the key starts noelle:${e.key}:` };
  const link = typeof body.link === "string" && /^https:\/\/\S+$/.test(body.link) ? body.link : null;
  const line = noticeLine({ label: e.label, what: body.what.slice(0, 160), where: body.where.slice(0, 80), link });
  const written = await noticeOnce(env.DB, key, line, 0, now);
  // Decided for you (28 Nov 2026): something went public, so it is one row on her page too, keyed on the
  // same notice key (a replay is one row). Never fails the notice.
  const brain = BRAIN_SLUGS.includes(e.brain) ? e.brain : "spry";
  // The playbook version her broker checked (phase 3 receipts) rides in the decision's why: what it came from.
  const playbook = receiptFor(body.playbook, String(e.key ?? ""));
  const why = [typeof body.why === "string" ? body.why : "", playbook ? `from playbook ${playbook}` : ""].filter(Boolean).join(" · ") || undefined;
  await recordAgentDecision(env.DB, noelleDecision({ label: e.label, what: body.what.slice(0, 160), where: body.where.slice(0, 80), link, key, why, business: brain }), now);
  return { written, duplicate: !written, why: null };
}

/**
 * Her backlink requests to the backlink network (an outside publisher; her ruling is in the spry brain's
 * Growth rulings). One `growth_decisions` row per business per call, in the shape the network's read
 * (GET /backlink-orders, `backlinkOrders`) has always taken: { kind: "ordered", item: { channel: "backlinks",
 * topic, draft, why } }. A topic over TOPIC_MAX, an empty draft or a draft the naming guard stops is refused
 * by name; a business off her roster writes nothing; the same requests again write nothing twice.
 */
export const MAX_BACKLINKS = 12;
export async function recordBacklinks(env: Env, body: any, now = Date.now()) {
  const { roster } = await loadRoster(env.DB);
  const e = roster.find((x: any) => x.key === body?.business);
  if (!e) return { written: 0, duplicate: false, refused: [], why: "not a business on her roster" };
  // A held business (its brain's paused line, or the map not live: Time-2-Read parked 5 Dec 2026) orders nothing.
  if (e.paused) return { written: 0, duplicate: false, refused: [], why: `${e.label} is held: ${e.paused}` };
  const input = (Array.isArray(body?.requests) ? body.requests : []).slice(0, MAX_BACKLINKS);
  if (!input.length) return { written: 0, duplicate: false, refused: [], why: "send requests: [{ topic, draft, why }]" };
  const items: any[] = []; const refused: string[] = [];
  for (const r of input) {
    const topic = topicOf(r?.topic);
    const draft = typeof r?.draft === "string" ? r.draft.trim().slice(0, 4000) : "";
    const naming = draft ? namingProblems(draft) : [];
    if (!topic || !draft || naming.length) { refused.push(`${String(r?.topic ?? "?").slice(0, 60)}: ${!topic ? "topic is 1-120 characters on one line" : !draft ? "no draft" : naming[0]}`); continue; }
    items.push({ kind: "ordered", item: { channel: BACKLINKS, topic, draft, why: typeof r?.why === "string" ? r.why.slice(0, 300) : "" } });
  }
  if (!items.length) return { written: 0, duplicate: false, refused, why: "every request was refused" };
  const day = dayIdInZone(now);
  const actions = JSON.stringify(items);
  const id = `gdn-${day}-${e.key}-${(await sha256hex(actions)).slice(0, 12)}`;
  const r = await env.DB.prepare(`INSERT OR IGNORE INTO growth_decisions (id, cycle, business, label, state, decision, actions, created_at) VALUES (?,?,?,?,'decided',?,?,?)`)
    .bind(id, day, e.key, e.label, `Noelle's backlink requests (${items.length})`, actions, now).run();
  const written = r.meta?.changes ? items.length : 0;
  return { written, duplicate: !written, refused, why: null };
}
async function sha256hex(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * The results ledger: one row per thing acted on, with its measure and floors. Her own call (run = her run
 * id) or a posting job's rows on the platform's confirmation (H5, .github/actions/ledger-rows: run_id
 * `job:<business>-<channel>`). A post needs its receipt id; a row the roster or the kinds do not know is
 * refused by name; a replay writes nothing twice (the unique index).
 */
export async function writeLedger(env: Env, body: any, now = Date.now()) {
  const db = env.DB;
  const many = Array.isArray(body?.rows);
  const input = (many ? body.rows : [body]).slice(0, MAX_ACTED);
  const { roster } = await loadRoster(db);
  const keys = new Set<string>(roster.map((e: any) => e.key));
  let written = 0, duplicate = 0;
  const refused: string[] = [];
  for (const raw of input) {
    const a = cleanActed(raw, keys);
    if (!a) { refused.push(`${String(raw?.business ?? "?")}:${String(raw?.channel ?? "?")}:${String(raw?.item ?? "?").slice(0, 40)}`); continue; }
    const run = typeof raw.run === "string" && RUN_ID.test(raw.run) ? raw.run : `job:${a.business}-${a.channel}`;
    const day = a.at ? dayIdInZone(Date.parse(a.at.length === 10 ? `${a.at}T18:00:00Z` : a.at)) : dayIdInZone(now);
    const m = measureFor(manifest, a.business, a.channel);
    const base = m ? asCounted(m, await db.prepare(`SELECT day, value, unread FROM growth_readings WHERE measure = ? AND day <= ? ORDER BY day DESC LIMIT 1`).bind(m.id, day).first<{ value: number | null; unread: string | null }>()) : null;
    const f = floorsFor(a.scorecard, base && !base.unread && base.value !== null ? Number(base.value) : null);
    // Her own act carries the playbook version her broker checked; a posting job's row has none (null).
    const playbook = receiptFor(raw.playbook, a.business);
    const r = await db.prepare(`INSERT OR IGNORE INTO noelle_actions (id, run_id, day, kind, business, channel, item, post_at, measure, floor30, floor60, floor_source, playbook_version, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .bind(newId("nac"), run, day, a.kind, a.business, a.channel, a.item, a.at, m?.id ?? null, f.floor30, f.floor60, f.source, playbook, now).run();
    if (r.meta?.changes) written++; else duplicate++;
  }
  return many ? { written, duplicate, refused } : { written: written > 0, duplicate: duplicate > 0, why: refused.length ? `refused: ${refused[0]} (kind, business, channel, item; a post needs its receipt id)` : null };
}

/** Results against floors for the last 90 days of the ledger (item 11): her weekly context and Monday's email. */
export async function ledgerResults(db: D1Database, today: string, labels: Record<string, string> = {}) {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 90 * DAY_MS).toISOString().slice(0, 10);
  const rows = (await db.prepare(`SELECT day, kind, business, channel, measure, floor30, floor60 FROM noelle_actions WHERE day >= ? ORDER BY day LIMIT 2000`).bind(from).all<any>()).results ?? [];
  const ids = [...new Set(rows.map((r) => r.measure).filter(Boolean))] as string[];
  const by: Record<string, any[]> = {};
  for (const id of ids) {
    const m = (manifest as any).scoreboard.measures.find((x: any) => x.id === id);
    by[id] = ((await db.prepare(`SELECT day, value, unread FROM growth_readings WHERE measure = ? AND day >= ? ORDER BY day`).bind(id, from).all<any>()).results ?? []).map((r) => asCounted(m, r));
    if (!countsPeople(m) && !m?.counts_from) continue;
    // An action from before the first corrected count has a floor built on the old, higher numbers.
    const since = by[id]!.find((r) => r.value !== null)?.day;
    for (const row of rows) if (row.measure === id && !(since && row.day >= since)) row.floor30 = row.floor60 = null;
  }
  return resultLines(rows, by, { today, labels, names: CHANNEL_NAMES });
}

/**
 * The heartbeat (duty_growth_director, 22:05 Central). No run row today → the morning line (G16a) and a
 * NAMED STOP, so the duty is red, never a quiet green. The same stop three days running → one line to
 * Sequoia (G16b), once per stop per day.
 */
export async function noelleWatch(env: Env, now = Date.now(), fetchImpl: typeof fetch = fetch, map: unknown = BUSINESS_MAP) {
  const db = env.DB;
  const today = dayIdInZone(now);
  const runs = await recentRuns(db, today, 4);
  const lines: string[] = [];
  // The one business map says whether she is meant to run (redo plan, 4 Dec 2026): off → "off until her word", never
  // "did not run"; an unreadable entry → unread and a named stop, never "did not run" and never green.
  let entry: any = null;
  try { entry = findEntry("Noelle", map as any); } catch { entry = null; }
  const missed = missedRunLine(runs, today, entry);
  if (missed) lines.push(missed.line);
  // Item 9: Sunday's heartbeat writes the week ahead, so it is in Monday's morning email. While she is off there
  // is no week to read: the off line says why, never "NOT READ. Noelle has not run".
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  if (dow === 0 && !missed?.off) lines.push(...(await weekSchedule(env, today, now, fetchImpl)));
  // Her replies (29 Nov 2026, growth/replies.ts): drafts the model could not read are checked again; Wednesday books
  // Sunday's 10:00 sitting (her calendar + this line, in Thursday's email); Sunday night closes it (carry once, drop).
  const replies = await import("./replies");
  await replies.recheckDrafted(env, now);
  if (dow === SITTING.bookOn) lines.push(await replies.bookSitting(env, now));
  if (dow === SITTING.weekday) await replies.closeSitting(env, now);
  for (const x of escalations(runs.filter((r) => r.day <= today))) {
    const key = `noelle:escalate:${x.stop}:${today}`;
    const have = await db.prepare(`SELECT 1 FROM boss_task_notices WHERE task_id = ? LIMIT 1`).bind(key).first();
    if (have) continue;
    await db.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Noelle','update',?,?,?,1)`)
      .bind(newId("ntc"), key, x.line.slice(0, 200), x.line, now).run();
    lines.push(x.line);
  }
  if (lines.length) {
    const prevRow = await db.prepare(`SELECT body FROM morning_sections WHERE section = 'growth' AND status = 'fresh'`).first<{ body: string }>();
    const base = parse<any>(prevRow?.body, null);
    const merged = appendToSection(base ? { ...base, at: base.at } : null, "growth", { lines }, now);
    const obj = { title: base?.title ?? "📈 Growth, from Noelle", link: base?.link ?? { label: "See every business on the Growth page", url: `${BOSS_ORIGIN}/?tab=growth` }, ...merged, at: new Date(now).toISOString() };
    const bad = await putMorningSection(db, { section: "growth", job: "duty_growth_director", day: today, obj, now });
    if (bad.length) throw new Error(`NAMED STOP [GROWTH_REPORT_REFUSED] ${bad.join("; ")}`);
  }
  if (missed?.stop) throw new Error(`NAMED STOP [${missed.stop}] ${missed.line}`);
  const ran = runs.filter((r) => r.day === today).length;
  return { written: ran, line: missed?.off ? `OUTPUT Noelle off on the business map; the morning line says so` : `OUTPUT ${ran} runs today`, escalated: lines.length - (missed ? 1 : 0) };
}

/** The week ahead from the latest run (two days at most) that read queues; labels from the roster when it reads. */
export async function weekSchedule(env: Env, today: string, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  const r = await env.DB.prepare(`SELECT day, reads FROM noelle_runs WHERE created_at >= ? AND reads IS NOT NULL AND reads <> '{}' ORDER BY created_at DESC LIMIT 1`).bind(now - 2 * DAY_MS).first<any>();
  let labels: Record<string, string> = {};
  try { labels = Object.fromEntries((await loadRoster(env.DB)).roster.map((e: any) => [e.key, e.label])); } catch { /* keys stand in for names */ }
  return [...scheduleLines(r ? { day: r.day, reads: parse<any>(r.reads, {}) } : null, { today, labels }), ...(await ledgerResults(env.DB, today, labels)), ...(await postsReconciled(env.DB, today, now, fetchImpl))];
}

const RAW = "https://raw.githubusercontent.com/seq23";

/**
 * H5, Monday's line, for every posting path she owns (CHANNEL_OWNERS): each post its job recorded in the last 7
 * days (the posted file on the repo's main, or the Pinterest profile feed) has its ledger row. A path is judged
 * only when its workflow on main carries the ledger step; otherwise it is named "not wired yet", never passed.
 * A post with no row → NAMED STOP [POST_NOT_LEDGERED]; a file, feed or workflow that could not be read → "not
 * read", never "every one has its row"; a path whose platform gives no receipt is named with its reason. Rows
 * are judged from the day of the path's first row (a job's first ledger run sends its last 8 days).
 */
export async function postsReconciled(db: D1Database, today: string, now = Date.now(), fetchImpl: typeof fetch = fetch) {
  const lines: string[] = [];
  const notWired: string[] = [];
  const cache = new Map<string, Promise<{ ok: true; body: string } | { ok: false; why: string }>>();
  const read = (url: string) => {
    if (!cache.has(url)) cache.set(url, (async () => {
      try {
        const res = await fetchImpl(url);
        return res.ok ? { ok: true as const, body: await res.text() } : { ok: false as const, why: `answered ${res.status}` };
      } catch (e) { return { ok: false as const, why: String((e as Error)?.message ?? e).slice(0, 80) }; }
    })());
    return cache.get(url)!;
  };
  const entries = Object.entries(CHANNEL_OWNERS) as Array<[string, any]>;
  let judged = 0, named = 0, unread = 0;
  for (const [path, o] of entries) {
    const [business = "", channel = ""] = path.split(":");
    const who = `Posts ledger, ${business} ${channel}`;
    if (o.noReceipt) { lines.push(`${who}: no receipt to read (${o.noReceipt})`); named++; continue; }
    const wfPath = `${o.repo}/.github/workflows/${o.workflow}`;
    const wf = await read(`${RAW}/${o.repo}/main/.github/workflows/${o.workflow}`);
    if (!wf.ok) { lines.push(`${who}: not read (${wfPath}: ${wf.why})`); unread++; continue; }
    let wired = false;
    try {
      const doc = parseYaml(wf.body) as { jobs?: Record<string, { environment?: unknown; steps?: Array<{ uses?: unknown; with?: Record<string, unknown> }> }> };
      wired = Object.values(doc?.jobs ?? {}).some((job) => job.environment === "reviewed-main" && Array.isArray(job.steps)
        && job.steps.some((step) => typeof step?.uses === "string" && step.uses.startsWith(LEDGER_STEP)
          && step.with?.business === business && (o.feed ? step.with?.feed === o.feed : step.with?.file === o.posted)
          && (!o.channel || step.with?.channel === o.channel)));
    } catch {
      lines.push(`${who}: not read (${wfPath}: invalid workflow YAML)`);
      unread++;
      continue;
    }
    if (!wired) { notWired.push(`${path} (${wfPath} has no ledger step)`); continue; }
    const src = o.feed ?? `${RAW}/${o.repo}/main/${o.posted}`;
    const srcName = o.feed ?? `${o.repo}/${o.posted}`;
    const got = await read(src);
    if (!got.ok) { lines.push(`${who}: not read (${srcName}: ${got.why})`); unread++; continue; }
    let doc: any = got.body;
    if (o.feed && (!/<rss\b/i.test(got.body) || !/<channel\b/i.test(got.body))) {
      lines.push(`${who}: not read (${srcName}: not a profile RSS feed)`); unread++; continue;
    }
    if (!o.feed) { try { doc = JSON.parse(got.body); } catch { lines.push(`${who}: not read (${srcName}: not JSON)`); unread++; continue; } }
    if (doc && typeof doc === "object" && !Array.isArray(doc) && doc.access === "none") {
      lines.push(`${who}: no receipt yet (${srcName} says access: none; the platform has not granted the page posting API)`); named++; continue;
    }
    const rows = (await db.prepare(`SELECT item, COALESCE(post_at, day) AS first_at FROM noelle_actions WHERE kind = 'post' AND business = ? AND channel = ?`).bind(business, channel).all<{ item: string; first_at: string }>()).results ?? [];
    const since = rows.map((x) => x.first_at).sort()[0] ?? null;
    const miss = postsWithoutRows(doc, rows.map((x) => x.item), { business, channel, since, now, days: 7 });
    judged++;
    lines.push(miss.missing.length
      ? `NAMED STOP [POST_NOT_LEDGERED] ${business} ${channel}: ${miss.missing.length} of ${miss.posted} posts this week have no ledger row (${miss.missing.slice(0, 3).join(", ")})${since ? "" : "; the path has no row at all yet"}`
      : miss.posted ? `${who}: ${miss.posted} posts this week, every one has its row` : `${who}: no post with a receipt this week`);
  }
  lines.push(notWired.length
    ? `Posts ledger: ${entries.length} paths, ${judged} reconciled, ${named} named without a receipt, ${unread} not read, ${notWired.length} not wired yet, so not reconciled: ${notWired.join(", ")}`
    : `Posts ledger: ${entries.length} paths, ${judged} reconciled, ${named} named without a receipt, ${unread} not read, 0 not wired yet`);
  return lines;
}

/*
 * ─── SEQUOIA CALLS NOELLE: ONE RUN OF HER AND ONE REPLY (24 Nov 2026, brief noelle-builds H3) ──────────
 *
 * Her words: "she has a schedule yes but she should be able to work when called too". Two doors, one path:
 * her own email to boss@ that names Noelle (a #noelle tag, "Noelle" in the subject, or a first line that
 * opens with her name; intake/inboundMail.ts, admitted only when isOwner && DMARC passed, H4) and her
 * message on Noelle's Boss OS page (POST /growth/noelle/message, her session). Both are a task on Noelle's
 * seat; the queue parks it for her Mac (queue/consumer.ts). Her Mac's tick (scripts/ops/noelle.sh, every
 * 30 minutes, 10:00-22:59 Central) claims it here and runs her full Claude Code session with the call in
 * her system prompt, then replies once: the card's output, and for an email the reply on its thread
 * (afterResult, signed Noelle). A stopped call goes back to waiting; a usage stop costs no try and waits
 * 2 hours; a Claude usage limit hands it to the Boss OS ladder; the third real stop replies with
 * what stopped it, so a call never waits forever unseen.
 */
export const CALL_TRIES = 3;
export const CALL_LIMIT_WAIT_MS = 2 * 3_600_000;
/** Her calls: her own email to boss@ (the owner check admitted it) or her message on Noelle's page (H3b). */
export const CALL_SOURCES = ["boss_inbound_mail", "boss_page"] as const;
const CALL_SOURCE_SQL = `json_extract(t.input, '$.source') IN ('boss_inbound_mail','boss_page') AND COALESCE(json_extract(t.input, '$.noelle_cloud'), 0) = 0`;
const CALL_WHERE = `t.employee_id = '${DIRECTOR}' AND t.status = 'queued' AND ${CALL_SOURCE_SQL}`;

/** An owner call is waiting: her bridge runs start and take a new task only when none is. */
export async function ownerCallWaits(db: D1Database): Promise<boolean> {
  return Boolean(await db.prepare(`SELECT t.id FROM tasks t WHERE ${CALL_WHERE} LIMIT 1`).first());
}

/** A claimed call whose run died (Mac asleep, reboot) and never replied or released: no other reaper sees it. */
export const CALL_STALE_MS = 3 * 3_600_000;

/*
 * The second lane (agents/noelleFallback.ts). A claim made for a GitHub run is marked `agent_dispatch`: while one is
 * held her Mac claims nothing, GitHub claims nothing while any call is running, and a reply or release must name the
 * same turn, so she is never run twice on one call.
 */
const GITHUB_HOLD_SQL = `SELECT 1 FROM tasks g WHERE g.employee_id = '${DIRECTOR}' AND g.status = 'running'
  AND json_valid(g.input) AND json_extract(g.input, '$.agent_dispatch') IS NOT NULL AND json_extract(g.input, '$.agent_github_at') > ?`;
/** A call of hers is running and was claimed inside the stale window. Bind `now - CALL_STALE_MS`. The container's lease reads it. */
export const CALL_RUNNING_SQL = `SELECT 1 FROM tasks t WHERE t.employee_id = '${DIRECTOR}' AND t.status = 'running' AND ${CALL_SOURCE_SQL}
  AND COALESCE((SELECT MAX(e.ts) FROM task_events e WHERE e.task_id = t.id AND e.event = 'noelle_call_claimed'), 0) >= ?`;
const SAME_TURN_SQL = `(CASE WHEN json_valid(input) THEN json_extract(input, '$.agent_dispatch') END) IS ?`;
const ANOTHER_RUNNER = "another runner holds this call";

/** A GitHub run of hers is still inside its lease. */
export async function noelleOnGithub(env: Env, now = Date.now()): Promise<boolean> {
  return Boolean(await env.DB.prepare(`${GITHUB_HOLD_SQL} LIMIT 1`).bind(now - CALL_STALE_MS).first());
}

/**
 * Only her own written switch turns Noelle on for a wake, a GitHub dispatch or a container turn: no row, an unreadable
 * one or a failed read is OFF (she alone switches Noelle on). noelleMayRun below says the same.
 */
export async function noelleSwitchedOn(env: Env) {
  try {
    return Boolean(await getSetting(env.DB, NOELLE_CONTROL_KEY)) && await noelleMayRun(env);
  } catch {
    return false;
  }
}

/** Her switch and Boss OS's stop both say run. An unreadable switch reads as stopped. */
export async function noelleMayRun(env: Env): Promise<boolean> {
  return !(await operatingStopped(env.DB)) && readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)).state === "run";
}

async function returnStaleCalls(env: Env, now: number) {
  const stale = (await env.DB.prepare(
    `SELECT t.id, t.attempts, json_extract(t.input, '$.agent_dispatch') AS turn FROM tasks t WHERE t.employee_id = '${DIRECTOR}' AND t.status = 'running'
       AND ${CALL_SOURCE_SQL}
       AND COALESCE((SELECT MAX(e.ts) FROM task_events e WHERE e.task_id = t.id AND e.event = 'noelle_call_claimed'), 0) < ?
     LIMIT 20`).bind(now - CALL_STALE_MS).all<any>()).results ?? [];
  for (const r of stale) {
    await releaseCall(env, { task_id: String(r.id), turn: r.turn ?? null, stop: `NAMED STOP [CALL_RUN_LOST] her run on ${r.turn ? "GitHub" : "the Mac"} ended without a reply or a stop (asleep or restarted)` }, now);
  }
}

function callPayload(r: { id: unknown; title: unknown; input: unknown }, tries: number) {
  let input: any = {}; try { input = JSON.parse(String(r.input ?? "{}")); } catch { input = {}; }
  return { task_id: String(r.id), slot: `call:${r.id}`, source: String(input.source ?? ""), title: String(r.title ?? ""), subject: String(input.subject ?? r.title ?? ""), body: String(input.body ?? "").slice(0, 20_000),
    ...(typeof input.untrusted_context === "string" ? { context: input.untrusted_context.slice(0, 20_000) } : {}), try: tries };
}

/** Claims the next waiting call. `turn` marks the claim as a GitHub run's; her Mac's claim passes none and clears the mark. */
export async function claimCall(env: Env, deviceId: string, now = Date.now(), turn: string | null = null, filedBy: number | null = null, box: Handoff | null = null) {
  const db = env.DB;
  await returnStaleCalls(env, now);
  // GitHub only: never a call that needs her Mac, at most one run an hour per call, and it gives up after CALL_TRIES.
  // The container: a call GitHub could not start, or one that is due while GitHub is refusing.
  const githubOnly = box
    ? ` AND json_extract(t.input, '$.noelle_mac_only') IS NOT 1 AND COALESCE(json_extract(t.input, '$.agent_github_fails'), 0) < ${CALL_TRIES}
       AND (json_extract(t.input, '$.agent_handoff') IS NOT NULL OR (? = 1 AND COALESCE(json_extract(t.input, '$.agent_github_at'), 0) <= ? AND t.created_at <= ?))`
    : turn
    // `filedBy`: her Mac gets a new call for a moment first (noelleFallback.ts).
    ? ` AND json_extract(t.input, '$.noelle_mac_only') IS NOT 1 AND COALESCE(json_extract(t.input, '$.agent_github_at'), 0) <= ? AND COALESCE(json_extract(t.input, '$.agent_github_fails'), 0) < ${CALL_TRIES} AND t.created_at <= ?`
    : "";
  const rows = (await db.prepare(
    `SELECT t.id, t.title, t.input, t.attempts FROM tasks t WHERE ${CALL_WHERE}
       AND NOT EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.event = 'noelle_call_waits' AND e.ts > ?)${githubOnly}
     ORDER BY t.created_at LIMIT 5`).bind(now - CALL_LIMIT_WAIT_MS,
      ...(box ? [Number(box.refusing), now - GITHUB_RETRY_MS, box.urgentBefore] : turn ? [now - GITHUB_RETRY_MS, filedBy ?? now] : [])).all<any>()).results ?? [];
  const take = `UPDATE tasks SET status = 'running', started_at = COALESCE(started_at, ?), attempts = attempts + 1`;
  for (const r of rows) {
    const won = turn
      ? await db.prepare(`${take}, input = ${box ? "json_set(json_remove(input, '$.agent_unstarted'), '$.agent_dispatch', ?)"
          : "json_set(json_remove(input, '$.agent_handoff'), '$.agent_dispatch', ?, '$.agent_github_at', ?, '$.agent_unstarted', 1)"} WHERE id = ? AND status = 'queued'
          AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.employee_id = '${DIRECTOR}' AND t.status = 'running' AND ${CALL_SOURCE_SQL}) AND ${NOT_HELD_SQL}`)
        .bind(now, turn, ...(box ? [] : [now]), r.id, ...notHeld("noelle", now, turn)).run()
      : await db.prepare(`${take}, input = json_remove(input, '$.agent_dispatch', '$.agent_unstarted', '$.agent_handoff') WHERE id = ? AND status = 'queued' AND NOT EXISTS (${GITHUB_HOLD_SQL}) AND ${NOT_HELD_SQL}`)
        .bind(now, r.id, now - CALL_STALE_MS, ...notHeld("noelle", now, null)).run();
    if (!won.meta?.changes) continue; // another tick took it, or the other lane holds her
    await db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'noelle_call_claimed',?)`)
      .bind(newId("tev"), r.id, now, JSON.stringify({ device_id: deviceId.slice(0, 80), try: Number(r.attempts ?? 0) + 1 })).run();
    return callPayload(r, Number(r.attempts ?? 0) + 1);
  }
  return null;
}

/** The call a GitHub run was started for: still running, on that lease, and marked with that run's turn. Else null. */
export async function claimedNoelle(env: Env, id: string, lease: number, turn: string) {
  if (!turn) return null;
  // One statement: marked started (the tick no longer takes it back, agents/wake.ts) only if the run still holds it.
  const row = (await env.DB.prepare(
    `UPDATE tasks AS t SET input = json_remove(input, '$.agent_unstarted') WHERE t.id = ? AND t.employee_id = '${DIRECTOR}' AND t.status = 'running'
       AND ${CALL_SOURCE_SQL} AND t.attempts = ? AND json_extract(t.input, '$.agent_dispatch') = ? RETURNING id, title, input, attempts`,
  ).bind(id, lease, turn).run<any>()).results?.[0];
  if (!row) return null;
  return callPayload(row, lease);
}

/**
 * Puts a call back when its GitHub run never started: no try counted; `agent_github_at` stays, so the next run is an
 * hour off. `handoff`: GitHub refused the start, so the call is marked for the container (turned on only by her switch).
 */
export async function undoGithubClaim(env: Env, id: string, lease: number, handoff: number | null = null) {
  await env.DB.prepare(
    `UPDATE tasks SET status = 'queued', input = json_set(json_remove(input, '$.agent_dispatch', '$.agent_unstarted'), '$.agent_unrun', COALESCE(json_extract(input, '$.agent_unrun'), 0) + 1${handoff === null ? "" : ", '$.agent_handoff', ?"})
       WHERE id = ? AND employee_id = '${DIRECTOR}' AND status = 'running' AND attempts = ?`,
  ).bind(...(handoff === null ? [] : [handoff]), id, lease).run();
}

async function callTask(db: D1Database, id: string) {
  return db.prepare(`SELECT id, lane, title, input, attempts, employee_id, status FROM tasks WHERE id = ? AND employee_id = ?`).bind(id, DIRECTOR).first<any>();
}

/**
 * The words of the call Noelle is answering, read from her own task row (never from the run): only hers to read while
 * the call is running on her seat and came by a source only the owner can write. Anything else is null.
 */
export async function callWords(db: D1Database, id: unknown) {
  const row = typeof id === "string" && id
    ? await db.prepare(`SELECT t.input FROM tasks t WHERE t.id = ? AND t.employee_id = ? AND t.status = 'running' AND ${CALL_SOURCE_SQL}`)
      .bind(id, DIRECTOR).first<{ input: string }>()
    : null;
  let body: unknown = null;
  try { body = JSON.parse(row?.input ?? "")?.body; } catch { /* unreadable input is no words */ }
  return { words: typeof body === "string" && body.trim() ? body : null };
}

/** Her answer: the card's output and, once, the email back signed Noelle. A second reply changes nothing. */
export async function replyCall(env: Env, body: any, now = Date.now()) {
  const id = typeof body?.task_id === "string" ? body.task_id : "";
  const text = typeof body?.text === "string" ? body.text.trim().slice(0, 30_000) : "";
  if (!id || !text) return { replied: false, why: "send { task_id, text }" };
  const t = await callTask(env.DB, id);
  if (!t) return { replied: false, why: "not a call on Noelle's seat" };
  const turn = typeof body?.turn === "string" ? body.turn : null;
  const won = await env.DB.prepare(`UPDATE tasks SET status = 'done', output = ?, finished_at = ? WHERE id = ? AND status = 'running' AND ${SAME_TURN_SQL}`)
    .bind(JSON.stringify({ text, model: "Noelle (Claude, her own session)" }), now, id, turn).run();
  if (!won.meta?.changes) return { replied: false, why: t.status === "running" ? ANOTHER_RUNNER : `already ${t.status}: nothing is answered twice` };
  await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'completed',?)`)
    .bind(newId("tev"), id, now, JSON.stringify({ by: "noelle_call", run: typeof body.run === "string" ? body.run.slice(0, 40) : null })).run();
  let input: Record<string, unknown> = {}; try { input = JSON.parse(t.input ?? "{}"); } catch { input = {}; }
  const { afterResult } = await import("../service/afterResult");
  const after = await afterResult(env, { id, lane: t.lane, title: String(t.title), employee_id: DIRECTOR, input, attempts: Number(t.attempts ?? 0) }, text, { done: true, fromName: "Noelle" });
  return { replied: true, emailed: after.told };
}

/** A call that stopped goes back to waiting; a usage stop costs no try; the last try replies with the stop. */
export async function releaseCall(env: Env, body: any, now = Date.now()) {
  const id = typeof body?.task_id === "string" ? body.task_id : "";
  const stop = typeof body?.stop === "string" ? body.stop.slice(0, 400) : "NAMED STOP [CALL_STOPPED]";
  const t = id ? await callTask(env.DB, id) : null;
  if (!t || t.status !== "running") return { released: false, why: "not a running call" };
  let held: Record<string, unknown> = {}; try { held = JSON.parse(t.input ?? "{}"); } catch { held = {}; }
  if ((held.agent_dispatch ?? null) !== (typeof body?.turn === "string" ? body.turn : null)) return { released: false, why: ANOTHER_RUNNER };
  // A GitHub run that stopped (usage limit aside) never costs one of her tries and never sends the give-up email: her Mac
  // still gets the call. MAC_ONLY keeps it off GitHub for good.
  if (held.agent_dispatch && !/\[CLAUDE_LIMIT\]|\[HELD_UNTIL\]/.test(stop)) {
    const macOnly = /\[MAC_ONLY\]/.test(stop);
    const { agent_dispatch: _turn, ...rest } = held;
    await env.DB.batch([
      env.DB.prepare(`UPDATE tasks SET status = 'queued', input = ? WHERE id = ? AND status = 'running' AND ${SAME_TURN_SQL}`)
        .bind(JSON.stringify({ ...rest, agent_unrun: Number(held.agent_unrun ?? 0) + 1, agent_github_fails: Number(held.agent_github_fails ?? 0) + 1, ...(macOnly ? { noelle_mac_only: true } : {}) }), id, held.agent_dispatch),
      env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
        .bind(newId("tev"), id, now, macOnly ? "noelle_call_mac_only" : "noelle_call_stopped", JSON.stringify({ stop })),
    ]);
    return { released: true, waits: false };
  }
  // Claude usage limit: the Boss OS ladder (Workers AI, then Gemini) answers this call
  // (coordinator ruling 24 Nov 2026, the full chain, unmasked). Marked so the Mac never claims it again.
  if (/\[CLOUD_ANSWER\]/.test(stop)) {
    let input: Record<string, unknown> = {}; try { input = JSON.parse(t.input ?? "{}"); } catch { input = {}; }
    await env.DB.batch([
      env.DB.prepare(`UPDATE tasks SET status = 'queued', input = ? WHERE id = ? AND status = 'running'`).bind(JSON.stringify({ ...input, noelle_cloud: true }), id),
      env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'noelle_call_cloud',?)`).bind(newId("tev"), id, now, JSON.stringify({ stop })),
    ]);
    await env.TASKS.send({ taskId: id, lane: t.lane });
    return { released: true, cloud: true, waits: false };
  }
  const limit = /\[CLAUDE_LIMIT\]|\[HELD_UNTIL\]/.test(stop);
  if (!limit && Number(t.attempts ?? 0) - Number(held.agent_unrun ?? 0) >= CALL_TRIES) {
    const r = await replyCall(env, { task_id: id, text: `I could not do this after ${CALL_TRIES} tries. What stopped me: ${stop.replace(/\s+/g, " ")}\n\nSend it again once that is fixed.\n\nNoelle` }, now);
    return { released: false, gave_up: true, replied: r.replied };
  }
  await env.DB.batch([
    // A GitHub run out of usage gives the call back whole: no try spent, and no GitHub turn left on it.
    env.DB.prepare(`UPDATE tasks SET status = 'queued', input = ${limit ? `json_set(json_remove(input, '$.agent_dispatch'), '$.agent_unrun', COALESCE(json_extract(input, '$.agent_unrun'), 0) + 1)` : "json_remove(input, '$.agent_dispatch')"} WHERE id = ? AND status = 'running'`).bind(id),
    env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
      .bind(newId("tev"), id, now, limit ? "noelle_call_waits" : "noelle_call_stopped", JSON.stringify({ stop })),
  ]);
  return { released: true, waits: limit };
}
