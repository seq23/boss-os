#!/usr/bin/env node
/**
 * NOELLE'S WEEK, ONE BUSINESS AT A TIME (her ruling 5 Dec 2026; rules in src/shared/boss/growth/weekly.mjs).
 *
 *   run <business> [--dry-run] [--date YYYY-MM-DD] [--send-test] [--draft <plan.json>] [--out <dir>] [--skip-pass <id>]
 *   week [--date YYYY-MM-DD] [--dry-run]  the Sunday run: the focus check (focus.mjs), then every focus business and
 *                                    every autopilot business a trigger stepped in (noelle.sh, weekly mode)
 *   reply --subject <s> --body-file <f> [--date D] --out <dir>   her reply to a card, filed into a draft copy
 *   launch [--date YYYY-MM-DD] [--dry-run] [--out <dir>]   her first run after she is switched on (task 47): the spry
 *                                    brain's launch-day list becomes plan items she brings to Sequoia, and one card
 *
 * --dry-run writes nothing live: the scorecard, the draft, every panel pass, the decided plan, the playbook edit (on a
 * copy of the brain) and the card go to --out. --send-test (dry run only) sends the card to her, marked TEST.
 * Models (model plan): Noelle's draft, every panel pass and her decision are kind 1; the market and rival reads kind 3.
 * Rule 0: the last line is `OUTPUT …` or `NAMED STOP [CODE]`; a run with a stop exits non-zero (a stop is on the card).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FOCUS, MARKET_SOURCES, RIVALS_MAX, PANEL_SCHEMA, PLAN_SCHEMA, buildScorecard, scorecardText, panelFor, panelMissing,
  readVerdict, readPlan, finalize, renderCard, cardText, replyNote, NO_GROWTH_WORK, RECAP_ONLY, scooterAddress, SCOOTER_SUBJECT,
  plainTargets, plainPrompt, readPlain, applyPlain, PLAIN_SCHEMA, dayName, sentence, WEEK_DAY,
  EXPERT_POV_CARDS, EXPERT_POV_DIR, EXPERT_POV_ADDON, addonPart, expertCardText,
} from "../../src/shared/boss/growth/weekly.mjs";
import { growthHomes, growthSection, parseRoster, parseChannels } from "../../src/shared/boss/growth/roster.mjs";
import { aiLineFor } from "../../src/shared/boss/mail/aiLine.mjs";
import { mergeTopicMd, readWithTopics, topicBrainsOf } from "../../src/shared/boss/brains/brain.mjs";
import { growthCards, cardFor, addNote, applyStrategy } from "../../src/shared/boss/growth/cards.mjs";
import { launchDayLines, launchPlanItems, launchCard, LAUNCH_MARK } from "../../src/shared/boss/growth/launchDay.mjs";
import { weeklyFocusCheck, focusConfigProblems, focusLine, readJudge, JUDGE_SCHEMA } from "../../src/shared/boss/growth/focus.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PANEL_DIR = join(HERE, "noelle", "panel");
const REPO_ROOT = join(HERE, "..", "..");
const BRAINS = () => process.env.NOELLE_BRAINS_DIR ?? join(homedir(), "Brains");
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// ─── Models ─────────────────────────────────────────────────────────────────────────────────────────────────
/** One model call on a kind of the model plan → text, or null with why. Injected in tests (deps.ask). */
export async function askModel({ kind, instruction, source, schema, priv = true }, env = process.env) {
  const { readAnyModel } = await import("./lib/any-model.mjs");
  const r = await readAnyModel({ worker: "noelle", kind: String(kind), instruction, source, maxOutputTokens: 4000, ...(schema ? { json: { schema } } : {}), ...(priv ? { private: true } : {}) }, env);
  return r?.status === "ok" && typeof r.text === "string" ? { text: r.text, provider: r.provider } : { text: null, why: `${r?.status ?? "no result"}${r?.why ? `: ${r.why}` : ""}` };
}

// ─── The market read (free sources only) ────────────────────────────────────────────────────────────────────
const UA = { "user-agent": "Mozilla/5.0 (compatible; growth-research/1.0)" };
async function getText(fetchImpl, url, max = 400_000) {
  const res = await fetchImpl(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return (await res.text()).slice(0, max);
}
export async function readAutocomplete(seeds, fetchImpl) {
  const items = [];
  for (const q of seeds) {
    const j = JSON.parse(await getText(fetchImpl, `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(q)}`));
    for (const s of j?.[1] ?? []) if (typeof s === "string" && s !== q) items.push(s);
  }
  return { items: [...new Set(items)] };
}
/** The page's title and description, or throws. */
function pageSummary(html) {
  const t = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1];
  const d = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,300})/i.exec(html)?.[1];
  return [t && `title: ${clip(t, 160)}`, d && `says: ${clip(d, 240)}`].filter(Boolean);
}
/** One rival: its site, AI files and App Store 1-3 star reviews; the login-walled ad libraries are named not read. */
export async function readRival(rival, fetchImpl) {
  const parts = {};
  const tryPart = async (id, fn) => { try { parts[id] = await fn(); } catch (e) { parts[id] = { error: clip(e?.message ?? e, 160) }; } };
  const site = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(rival.site ?? "")) ? rival.site : null;
  await tryPart("site", async () => { if (!site) throw new Error("no site named"); return { items: pageSummary(await getText(fetchImpl, `https://${site}/`)) }; });
  await tryPart("price", async () => {
    if (!site) throw new Error("no site named");
    const html = await getText(fetchImpl, `https://${site}/pricing`);
    const prices = [...new Set((html.match(/[$€£]\s?\d{1,4}(?:[.,]\d{2})?(?:\s?\/\s?(?:mo|month|yr|year))?/g) ?? []))].slice(0, 8);
    return { items: prices.map((p) => `price seen: ${p}`) };
  });
  await tryPart("ai-files", async () => { if (!site) throw new Error("no site named"); const t = await getText(fetchImpl, `https://${site}/llms.txt`, 4000); return { items: t.split("\n").filter((l) => l.trim()).slice(0, 6).map((l) => clip(l, 160)) }; });
  await tryPart("reviews", async () => {
    if (!rival.app) throw new Error("no app named");
    const s = JSON.parse(await getText(fetchImpl, `https://itunes.apple.com/search?entity=software&limit=1&term=${encodeURIComponent(rival.app)}`));
    const id = s?.results?.[0]?.trackId;
    if (!id) throw new Error("the App Store found no such app");
    const j = JSON.parse(await getText(fetchImpl, `https://itunes.apple.com/us/rss/customerreviews/id=${id}/sortby=mostrecent/json`));
    const low = (j?.feed?.entry ?? []).filter((e) => Number(e?.["im:rating"]?.label) <= 3 && e?.content?.label);
    return { items: low.slice(0, 8).map((e) => `${e["im:rating"].label} stars: ${clip(e.content.label, 200)}`) };
  });
  parts["meta-ads"] = { error: "the Meta Ad Library refuses automated fetches; the read through her Chrome is Not built" };
  parts["tiktok-cc"] = { error: "TikTok Creative Center refuses automated fetches; the read through her Chrome is Not built" };
  parts.content = { error: "no free reader for a rival's new posts yet (Not built)" };
  return { name: rival.name, site, parts };
}

const NOT_BUILT = "no free reader built yet (Not built)";
/** Every market source: read, or "not read: why". */
/**
 * What people said in the last 30 days (the charter's "last30days in your scout", her yes 16 Dec 2026): the same
 * pinned, keyless, sandboxed tool Simone uses (scripts/ops/lib/simone-research.mjs), on the Mac where this run lives.
 * Only a buyer search phrase goes out, never the business's name or her notes. Every row keeps its link and date.
 */
const TALK_ROW_MAX = 240; // scorecardText keeps this much of each market row
export function recentTalk(result) {
  if (!result?.ok) return { error: clip(result?.why ?? "the research tool gave no answer", 200) };
  // The scorecard keeps 240 characters of a row (scorecardText), so the summary is cut to fit around the link, and the
  // link itself is never cut (Codex on #977). A link too long to leave the summary 40 characters makes the row longer
  // than 240; the scorecard's clipRow then cuts the words before the link, never the link.
  const items = (result.results ?? []).slice(0, 15).map((r) => {
    const head = `${clip(r.source, 40)}${r.published ? ` ${String(r.published).slice(0, 10)}` : ""}: `, url = String(r.url ?? "").replace(/\s+/g, "");
    return `${head}${clip(r.summary, Math.max(40, TALK_ROW_MAX - head.length - url.length - 3))} (${url})`;
  });
  return items.length ? { items } : { error: "nothing was said about it in the last 30 days" };
}
async function defaultResearch(topic) {
  const { runLast30Days } = await import("./lib/simone-research.mjs");
  return runLast30Days(topic);
}

export async function marketRead({ business, playbookText, context, seeds, gsc, fetchImpl, research = defaultResearch }) {
  const m = Object.fromEntries(MARKET_SOURCES.map(([id]) => [id, { error: NOT_BUILT }]));
  // These refuse automated fetches (5 Dec 2026): read through her Chrome, read-only, or named not read. Never zero.
  for (const id of ["reddit", "trends"]) m[id] = { error: "it refuses automated fetches; the read through her Chrome is Not built" };
  if (!seeds?.length) for (const id of ["autocomplete"]) m[id] = { error: "no search phrases (the reading lane did not answer)" };
  else {
    try { m.autocomplete = await readAutocomplete(seeds, fetchImpl); } catch (e) { m.autocomplete = { error: clip(e?.message ?? e, 160) }; }
  }
  try { m.gsc = gsc ? await gsc() : { error: "this business has no site on the grid" }; } catch (e) { m.gsc = { error: clip(e?.message ?? e, 160) }; }
  if (!seeds?.length) m.last30days = { error: "no search phrase to research (the reading lane did not answer)" };
  else { try { m.last30days = recentTalk(await research(seeds[0])); } catch (e) { m.last30days = { error: clip(e?.message ?? e, 160) }; } }
  const field = (name) => new RegExp(`^- ${name}: (.+)$`, "im").exec(playbookText ?? "")?.[1];
  m.season = field("Season") ? { items: [clip(field("Season"), 300)] } : { error: "the playbook has no season line" };
  const mine = (l) => String(l).toLowerCase().includes(business);
  const results = Array.isArray(context?.results) ? context.results.filter(mine) : null;
  m["early-signals"] = results ? { items: results.map((l) => clip(l, 200)) } : { error: "the ledger was not in her context" };
  m.bets = Array.isArray(context?.bets) ? { items: context.bets.filter((b) => b?.business === business).map((b) => `${b.id}: ${clip(b.number, 120)} (floor ${clip(b.floor, 80)}, judged ${b.judge_day})${b.verdict ? ` → ${b.verdict}` : ""}`) } : { error: "the bet log was not read" };
  const notes = /Sequoia's notes[^\n]*\n((?:\s+- .+\n?)+)/i.exec(playbookText ?? "")?.[1];
  m.notes = notes ? { items: notes.split("\n").map((l) => l.replace(/^\s+-\s*/, "").trim()).filter((l) => l && l !== "none yet") } : { error: "the playbook carried no notes field" };
  return m;
}

// ─── Prompts ────────────────────────────────────────────────────────────────────────────────────────────────
// An expert card comes from the one shared copy (EXPERT_POV_CARDS), with this repo's own lines after it; every
// other card is Noelle's own, in panel/. A missing shared copy is a named stop, never a pass with no card.
const card = (f) => {
  if (!EXPERT_POV_CARDS.includes(f)) return readFileSync(join(PANEL_DIR, f), "utf8");
  const path = join(REPO_ROOT, EXPERT_POV_DIR, f);
  if (!existsSync(path)) throw new Error(`NAMED STOP [EXPERT_CARD_MISSING] ${EXPERT_POV_DIR}/${f} is not here: the shared expert-pov method has not been copied in (node scripts/skills/methods-sync.mjs --update, on the Mac).`);
  const addon = existsSync(join(REPO_ROOT, EXPERT_POV_ADDON)) ? readFileSync(join(REPO_ROOT, EXPERT_POV_ADDON), "utf8") : "";
  return expertCardText(readFileSync(path, "utf8"), addonPart(addon, f));
};
const NOELLE = "You are Noelle, Growth Director for a portfolio of small bootstrapped brands: a 20-year veteran Chief Growth Officer. You plan one business's next week from the scorecard below. There is no traction or money yet, so lean on the market read and above all the rival watch: piggyback on what rivals do when it fits, target their audiences and blue-ocean neighbours of them, and never copy their words, art or trademarks or make a false comparison. Work only through approved channels on existing accounts (the playbook's Channels line) and the existing engines (pin-queue, buffer, search-loop, replies, backlinks, studio, email). A new channel or account is your call (set new_account true on its order when the account does not exist yet). Only money, the first email of a new type (a new campaign or kind of audience) and the Hicks, Horse and Shirley Brown / WHA sites are needs_her lines (kind money | new-email-type | client-site), never orders; every other friends business is your call. Never plan anything for Shirley Brown / WHA. Top Barz's public-facing work waits on Scooter's yes (code holds it): write each such idea with every fact it depends on (a date, a time, a price), so he can answer from the email alone. Every order cites the scorecard inputs it came from (e.g. \"14 Reddit threads\"). Give 1-2 small tests: what, what counts as a win, the read date; at least one copies a rival tactic, targets a rival's audience or a blue-ocean neighbour (kind copy-rival | rival-audience | blue-ocean), with the rival evidence named. Sequoia's notes override your own view. Answer with JSON only.";
export function draftPrompt({ playbookText, scorecard }) {
  return { instruction: `${NOELLE}\nShape: {"summary","orders":[{"id":"o1","channel","format","engine","what","count","inputs":[]}],"tests":[{"id":"t1","what","win","read_on":"YYYY-MM-DD","kind","rival_evidence"}],"strategy":{"learned":[],"current_bet","channels","why"},"needs_her":[{"ask","kind"}]}`, source: `${playbookText}\n\n${scorecardText(scorecard)}` };
}
export function passPrompt(seat, { business, label, draft, playbookText, scorecard, risk }) {
  const cards = seat.cards.map(card).join("\n\n");
  const extra = seat.id === "risk" ? `\n\nTHE RISK BRAIN (rules; block anything that breaks one):\n${risk ?? "not read"}` : "";
  const ask = seat.id === "risk"
    ? "Put in `block` every order or test (by id, or \"strategy\") that copies a rival's words, art or trademarks, makes a false or unprovable comparison, a health, money or legal claim, or breaks a rule above. Blocks stop the item."
    : seat.id === "data" ? "Hold back (in `block`, item \"learned\" for a Learned line, \"strategy\" for the whole strategy change) anything built on a small sample; name the sample. Never block a test or an order: a test is how the sample grows; use `changes` for those." : "`block` is ignored for your seat; use `changes`.";
  return {
    instruction: `You are on ${label}'s growth panel as: ${seat.role}. Judge Noelle's draft plan for next week by your card below, from your seat only${seat.channel ? ` (the ${seat.channel} channel)` : ""}. Answer PASS, or CHANGE with the exact changes (item id and what to change). ${ask} JSON only: {"verdict":"PASS|CHANGE","changes":[{"item","change"}],"block":[{"item","why"}]}\n\nYOUR CARD:\n${cards}${extra}`,
    source: `DRAFT PLAN:\n${JSON.stringify(draft, null, 1)}\n\nPLAYBOOK:\n${playbookText}\n\n${scorecardText(scorecard)}`,
  };
}
export function decidePrompt({ draft, verdicts, playbookText, scorecard }) {
  return { instruction: `${NOELLE}\nYour expert panel answered below. You decide: take or reject each change. For every CHANGE you answer, add a "sided" line {"item","with":"<pass id or own>","against":"<pass id>","why"}. A Risk block cannot be overruled. Return the final plan in the same shape plus "sided".`, source: `YOUR DRAFT:\n${JSON.stringify(draft, null, 1)}\n\nTHE PANEL:\n${JSON.stringify(verdicts, null, 1)}\n\nPLAYBOOK:\n${playbookText}\n\n${scorecardText(scorecard)}` };
}

// ─── The run ────────────────────────────────────────────────────────────────────────────────────────────────
export const weekOf = (today) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + ((8 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10); };

/** The Growth roster from her local brains (mayAct's input); a brain that cannot be read gives no entries. */
export function rosterFromBrains(dir = BRAINS()) {
  const out = [];
  for (const slug of growthHomes().keys()) { try { const body = growthSection(slug, readWithTopics(slug, (x) => readFileSync(join(dir, `${x}.md`), "utf8")) ?? (() => { throw new Error("not read"); })()); if (body) out.push(...parseRoster(body, slug)); } catch { /* not read: mayAct then refuses its orders */ } }
  return out;
}

/**
 * One business's week. deps: { ask, fetchImpl, context, roster, brains, gsc, send, sendScooter, post, today, dry, skipPass, draft }.
 * → { stops, final, card, files } and every file written to deps.out.
 */
export async function runWeek(business, deps) {
  const { ask, fetchImpl, context, roster, today, dry = true, out } = deps;
  const save = (name, v) => { if (out) { mkdirSync(out, { recursive: true }); writeFileSync(join(out, name), typeof v === "string" ? v : JSON.stringify(v, null, 1)); } };
  if (RECAP_ONLY.includes(business)) {
    // Recap only: no model, no plan, no card. Only a broken read is said (on the run's log, as a stop).
    let recap = null; try { recap = deps.recap ? await deps.recap(business) : null; } catch { recap = null; }
    if (!recap) return { recapOnly: true, stops: [`NAMED STOP [RECAP_UNREAD] ${business}: its weekly recap was not read (${deps.recap ? "the read failed" : "no recap reader is built yet"})`] };
    save("recap.txt", String(recap));
    return { recapOnly: true, stops: [], live: ["recap read"] };
  }
  if (NO_GROWTH_WORK.includes(business)) return { stops: [`NAMED STOP [NO_GROWTH_WORK] ${business}: no growth work is planned or ordered for it (her ruling 5 Dec 2026)`] };
  const pb = context?.playbooks?.[business];
  if (!pb?.text) return { stops: [`NAMED STOP [PLAYBOOK_UNREAD] ${business}: her context carried no playbook for it`] };
  if (pb.held) return { stops: [`NAMED STOP [PLAYBOOK_HELD] ${business} is held on the business map`] };
  const label = pb.label ?? business;
  const priv = business === "we-keep-you-spry" || business === "wkys";
  // Seeds and rivals: a reading model (kind 3) reads the playbook's meaning.
  const sr = await ask({ kind: 3, priv, instruction: `From this growth playbook, give 3 short phrases a buyer would type into Google, and ${RIVALS_MAX} real rival businesses (name, their site's bare domain, their App Store app name or null). JSON only: {"seeds":[],"rivals":[{"name","site","app"}]}`, source: pb.text });
  let seeds = [], rivals = null;
  try { const j = JSON.parse(String(sr.text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? ""); seeds = (j.seeds ?? []).filter((s) => typeof s === "string").slice(0, 3); rivals = (j.rivals ?? []).filter((r) => r?.name).slice(0, RIVALS_MAX); } catch { rivals = { error: sr.why ?? "the reading lane's answer could not be read" }; }
  const market = await marketRead({ business, playbookText: pb.text, context, seeds, gsc: deps.gsc, fetchImpl, ...(deps.research ? { research: deps.research } : {}) });
  const rivalReads = Array.isArray(rivals) ? await Promise.all(rivals.map((r) => readRival(r, fetchImpl))) : rivals;
  const scorecard = buildScorecard({ business, label, today, market, rivals: rivalReads });
  save("scorecard.md", scorecardText(scorecard));
  save("scorecard.json", scorecard);
  const stops = [...scorecard.stops];
  // Noelle's draft (kind 1), or a given draft (the fixtures).
  let draft = deps.draft ?? null;
  if (!draft) { const d = await ask({ kind: 1, ...draftPrompt({ playbookText: pb.text, scorecard }), schema: PLAN_SCHEMA }); draft = readPlan(d.text); if (!draft) return { stops: [...stops, `NAMED STOP [NO_DRAFT] ${business}: Noelle's draft did not come back (${clip(d.why ?? "unreadable", 160)})`], scorecard }; }
  save("draft.json", draft);
  // The panel: one kind-1 pass per seat.
  const verdicts = {}, raw = {};
  for (const seat of panelFor(draft, business)) {
    if (deps.skipPass === seat.id) continue;
    const r = await ask({ kind: 1, ...passPrompt(seat, { business, label, draft, playbookText: pb.text, scorecard, risk: deps.risk }), schema: PANEL_SCHEMA });
    verdicts[seat.id] = readVerdict(r.text);
    raw[seat.id] = verdicts[seat.id] ?? { verdict: "NOT READ", why: r.why ?? "the answer could not be read" };
  }
  save("panel.json", raw);
  const missing = panelMissing(draft, business, verdicts);
  if (missing.length) return { stops: [...stops, `NAMED STOP [PANEL_INCOMPLETE] ${business}: no pass from ${missing.join(", ")}; nothing is decided without every seat`], scorecard, verdicts };
  const dd = await ask({ kind: 1, ...decidePrompt({ draft, verdicts, playbookText: pb.text, scorecard }), schema: PLAN_SCHEMA });
  const decided = readPlan(dd.text);
  if (!decided) return { stops: [...stops, `NAMED STOP [NO_DECISION] ${business}: Noelle's decision did not come back (${clip(dd.why ?? "unreadable", 160)})`], scorecard, verdicts };
  const approved = parseChannels(/^- Channels: (.+)$/im.exec(pb.text)?.[1] ?? "");
  const final = finalize({ plan: decided, verdicts, business, roster, approved, today, focus: deps.focus ?? FOCUS.includes(business) });
  stops.push(...final.stops);
  save("final.json", final);
  const week = weekOf(today);
  const isFocus = Boolean(deps.focus ?? FOCUS.includes(business));
  const shipped = deps.lastWeek?.(business) ?? [];
  // The plain-words pass (kind 1): the card, Scooter's email and Boss OS plan items read the rewrite; final.json keeps what was decided.
  const currentBet = /^\s*-\s*current bet:\s*(.+)$/im.exec(pb?.text ?? "")?.[1]?.trim() ?? null;
  const withBet = currentBet ? { ...final, bet: currentBet } : final;
  const targets = plainTargets(withBet);
  let shown = final;
  if (targets.length) {
    // One retry: a lane that fails once often answers the second time (5 Dec 2026 render: "not read (unreadable)").
    let r, p;
    for (let tries = 0; tries < 2 && !p?.read; tries += 1) { r = await ask({ kind: 1, ...plainPrompt(targets, withBet), schema: PLAIN_SCHEMA }); p = readPlain(r?.text, targets); }
    save("plain.json", { read: p.read, kept: p.kept, why: r?.text ? null : (r?.why ?? "no answer"), lines: targets.map((x, i) => ({ from: x.text, to: p.lines[i] })) });
    shown = applyPlain(withBet, targets, p.lines);
    // Still not read: the card says its lines are Noelle's unedited words, and the run is a stop (never a quiet pass).
    if (!p.read) { const stop = `NAMED STOP [PLAIN_NOT_READ] ${business}: the plain-words rewrite did not answer twice, so the card shows Noelle's own words, unedited`; stops.push(stop); shown.stops = [...(shown.stops ?? []), stop]; }
  }
  // Writes: a dry run writes drafts only.
  const live = [];
  const planItems = buildPlanItems({ week, business, label, isFocus, final: shown });
  if (!dry) {
    if (planItems.length && deps.post) {
      const pr = await deps.post("/plan", { week, items: planItems });
      live.push(`plan: ${pr?.saved ?? planItems.length} item(s) published${pr?.pruned ? `, ${pr.pruned} old pruned` : ""}`);
    }
    // A 409 is her stop on one item, except the one that says Noelle herself is off: that ends the run.
    const isStoppedErr = (e) => { const m = String(e?.message ?? e); return /ITEM_STOPPED|→ 409\b/.test(m) && !m.includes("NOELLE_NOT_RUNNING"); };
    const setState = async (itemId, status, status_why) => {
      if (!deps.patch) return true;
      try { await deps.patch(`/plan/${encodeURIComponent(itemId)}/state`, { status, ...(status_why ? { status_why } : {}) }); return true; }
      catch (e) { if (isStoppedErr(e)) return false; throw e; }
    };
    for (const o of final.orders) {
      const itemId = `plan:${week}:${business}:${o.id}`;
      if (o.engine === "backlinks") {
        const okToRun = await setState(itemId, "running");
        if (!okToRun) { live.push(`${o.id}: skipped (stopped by owner)`); continue; }
        const r = await deps.post("/backlinks", { business, requests: [{ topic: o.what, draft: o.what, why: o.inputs.join("; ") }] });
        live.push(`${o.id}: backlinks ${r?.written ? "written" : r?.duplicate ? "already there" : `not written (${clip(r?.why, 80)})`}`);
        await setState(itemId, r?.written || r?.duplicate ? "done" : "refused", r?.why ? clip(r.why, 200) : undefined);
      } else {
        live.push(`${o.id}: queued for Noelle agent (${o.engine})`);
      }
    }
    if (Object.keys(final.strategy).length) {
      const stratId = `plan:${week}:${business}:strategy`;
      const okToRun = await setState(stratId, "running");
      if (!okToRun) {
        live.push("strategy: skipped (stopped by owner)");
      } else {
        const r = await deps.post("/strategy", { business, edit: final.strategy, seed: `${business}:${week}` });
        live.push(`strategy: ${r?.changed?.length ? r.changed.join(", ") : "unchanged"}`);
        await setState(stratId, "done");
      }
    }
  } else if (Object.keys(final.strategy).length && deps.brains) {
    const reads = deps.brains();
    const c = cardFor(growthCards(reads), business);
    if (c && reads[c.brain]?.md) { const e = applyStrategy(reads[c.brain].md, c, final.strategy, today); save(`playbook-edit-${c.brain}.md`, e.md); live.push(`draft playbook edit: ${e.changed.join(", ") || "no change"}`); }
    else live.push("draft playbook edit: not made (its brain was not read)");
  }
  const cardOut = renderCard({ label, business, week, final: shown, scorecard, shipped, verdicts, test: dry, focus: deps.focusLine ?? null, currentBet, draft, channels: (roster ?? []).find((e) => e.key === business) ?? null });
  save("card.txt", cardText(cardOut));
  // Top Barz's public-facing work waits on Scooter's yes: he gets the held items; nothing of it ships until he says yes.
  if (shown.waitingOnScooter?.length) {
    if (dry) live.push(`Scooter: not emailed in a dry run (${shown.waitingOnScooter.length} item(s) held)`);
    else if (deps.sendScooter) live.push(`Scooter: ${await deps.sendScooter({ label, week, items: shown.waitingOnScooter, address: scooterAddress(await deps.friendsMd?.()) })}`);
    else live.push("Scooter: not emailed (no sender wired); the items stay held");
  }
  if (deps.send) { const r = await deps.send(cardOut); live.push(`card: ${r}`); }
  save("writes.json", live);
  return { stops, final, card: cardOut, scorecard, verdicts, live };
}

/** The card as Simone's mail (the owner layout's Note: an FYI; her yes items sit in its decide list). */
/** Scooter's held-items email (the noelle-weekly-held row): his reply keeps the subject, so his yes is filed. */
const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const countWord = (k) => NUMBER_WORDS[k] ?? String(k);
const channelName = (c) => String(c ?? "").split("-").map((w) => w.replace(/^./, (x) => x.toUpperCase())).join(" ");
/** One held plan as Scooter reads it: where it goes, how many, what it is (the model's words, through the plain pass). */
export const heldLine = (x) => {
  const where = x.channel === "test" ? "A test" : `${x.channel ? `${channelName(x.channel)} ` : ""}${x.format ?? "post"}${Number(x.count) > 1 ? `, ${x.count} of them` : ""}`;
  return `${where}: ${sentence(x.what)}`;
};
const plusDays = (ymd, k) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };

/** Converts a finalized business week into deterministic `noelle_plan_items` rows for POST /noelle/plan. */
export function buildPlanItems({ week, business, label, isFocus, final }) {
  const items = [];
  const orders = Array.isArray(final?.orders) ? final.orders : [];
  const tests = Array.isArray(final?.tests) ? final.tests : [];
  const weekEnd = plusDays(week, 6);
  orders.forEach((o, idx) => {
    const sched = /^\d{4}-\d{2}-\d{2}$/.test(String(o.scheduled_day ?? "")) ? o.scheduled_day : plusDays(week, idx % 7);
    items.push({
      id: `plan:${week}:${business}:${o.id ?? `o${idx + 1}`}`,
      business,
      label: label ?? business,
      is_focus: Boolean(isFocus),
      kind: "order",
      channel: o.channel ?? null,
      engine: o.engine ?? null,
      what: String(o.what ?? "").trim(),
      count: Number.isInteger(o.count) && o.count >= 1 ? o.count : 1,
      scheduled_day: sched,
      meta: { format: o.format ?? null, inputs: Array.isArray(o.inputs) ? o.inputs : [] },
    });
  });
  tests.forEach((t, idx) => {
    const readOn = /^\d{4}-\d{2}-\d{2}$/.test(String(t.read_on ?? "")) ? t.read_on : null;
    const sched = readOn && readOn >= week && readOn <= weekEnd ? readOn : plusDays(week, (orders.length + idx) % 7);
    items.push({
      id: `plan:${week}:${business}:${t.id ?? `t${idx + 1}`}`,
      business,
      label: label ?? business,
      is_focus: Boolean(isFocus),
      kind: "test",
      channel: t.channel ?? null,
      engine: null,
      what: String(t.what ?? "").trim(),
      count: 1,
      scheduled_day: sched,
      meta: { win: t.win ?? null, read_on: readOn, kind: t.kind ?? null, rival_evidence: t.rival_evidence ?? null },
    });
  });
  if (final?.strategy && typeof final.strategy === "object" && Object.keys(final.strategy).length > 0) {
    items.push({
      id: `plan:${week}:${business}:strategy`,
      business,
      label: label ?? business,
      is_focus: Boolean(isFocus),
      kind: "strategy",
      channel: null,
      engine: null,
      what: String(final.strategy.why ?? final.strategy.current_bet ?? "Playbook strategy update").trim(),
      count: 1,
      scheduled_day: week,
      meta: final.strategy,
    });
  }
  return items.filter((x) => x.what);
}
/** The next weekly run (WEEK_DAY, a Sunday) after a plan's week starts → { day, said: "Sunday 13 Dec" }, or { day: null } with no week. */
const nextRun = (week) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(week ?? ""))) return { day: null, said: "next Sunday" };
  const dow = new Date(`${week}T12:00:00Z`).getUTCDay();
  const day = plusDays(week, (7 + WEEK_DAY - dow) % 7 || 7);
  return { day, said: `Sunday ${dayName(day)}` };
};
export const heldMailArgs = ({ label, week, items, address }) => {
  // His answer is read by the next Sunday run, which plans the week after this one: the ideas are named for that week, so
  // the dates agree (5 Dec 2026 review sr_mxajzhiv0zyo: "for the week of 7 Dec" beside "on Sunday 13 Dec I plan from it").
  const run = nextRun(week), after = run.day ? plusDays(run.day, 1) : null;
  const k = items.length, when = after ? ` for the week of ${dayName(after)}` : " for this week";
  // Line 1 says what they are and that they are not written; it promises nothing a yes does not do (a yes posts
  // nothing: it steers Noelle's next plan; 5 Dec 2026 review).
  const happened = `${k === 1 ? "One" : countWord(k).replace(/^./, (c) => c.toUpperCase())} ${label} post ${k === 1 ? "idea" : "ideas"}${when}, not written yet.`;
  return {
    to: address, subject: `${label}: ${k} post ${k === 1 ? "idea" : "ideas"}${when}. ${SCOOTER_SUBJECT}`,
    owner: { layout: "note", why: happened },
    layout: {
      happened,
      // The ideas he is answering about sit above the ask, under their own name (this email only: the shared layout
      // keeps Details after Decide for every other email).
      detailsFirst: true, detailsTitle: k === 1 ? "The idea" : `The ${countWord(k)} ideas`,
      details: items.map(heldLine),
      // One ask: its own heading, no count or number (5 Dec 2026 review sr_mxajdnemyh1e). What his answer sets off, with
      // the day: it is filed as a note and the next Sunday run plans from it; a yes publishes nothing by itself.
      decideTitle: "Your answer",
      // The action is the card's bold line; what a yes sets off, and when, is the plain line under it (review sr_mxak7cakbenn).
      // True by code: SCOOTER_YES holds every Top Barz post for his yes, so a planned post comes back to him first.
      decide: [{
        title: `Reply yes, no, or what to change${k > 1 ? ` (like “skip the ${items[0].channel && items[0].channel !== "test" ? channelName(items[0].channel) : "first"} one”)` : ""}.`,
        body: `${run.day ? `Say yes and on ${run.said} I plan ${k === 1 ? "it" : "them"} into the week of ${dayName(after)}` : `Say yes and I plan ${k === 1 ? "it" : "them"} into next week`}; every post still comes back to you for a yes before it goes live. With no reply, nothing posts.`,
      }],
      // Who is writing: Noelle is an AI assistant, said plainly (review sr_mxak7cakbenn), on the last line (1 Jan 2027).
      footer: "A reply to this email reaches Noelle.",
      aiLine: aiLineFor("Sequoia Taylor", "Noelle"),
    },
  };
};
export const cardMailArgs = (c, to) => ({ to, subject: c.subject, layout: { happened: c.happened, details: c.details, decide: c.decide, ...(c.footer ? { footer: c.footer } : {}), ...(c.aiLine ? { aiLine: c.aiLine } : {}) }, owner: { layout: "note", why: c.happened } });

// ─── The focus slots (rules: src/shared/boss/growth/focus.mjs) ─────────────────────────────────────────────
const WEEKLY_ROOT = () => process.env.NOELLE_WEEKLY_DIR ?? join(homedir(), ".boss-os", "noelle", "weekly");
const seasonLine = (text) => /^- Season: (.+)$/im.exec(String(text ?? ""))?.[1] ?? null;

/** The next season date of each autopilot business, read by a reading model (kind 3). → { key: day|null } or { error }. */
export async function readSeasons(ask, playbooks, keys, today) {
  const lines = keys.map((k) => [k, seasonLine(playbooks[k]?.text)]);
  const known = Object.fromEntries(lines.filter(([, l]) => !l).map(([k]) => [k, null]));
  const asked = lines.filter(([, l]) => l);
  if (!asked.length) return known;
  const r = await ask({ kind: 3, priv: true, instruction: `Today is ${today}. For each business below, give the next date on or after today that its Season line names (a season's start or a key date in it), as YYYY-MM-DD, or null when it names no date. JSON only: {"<key>": "YYYY-MM-DD" | null}.`, source: asked.map(([k, l]) => `${k}: ${l}`).join("\n") });
  try {
    const j = JSON.parse(String(r.text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? "");
    return { ...known, ...Object.fromEntries(asked.filter(([k]) => k in j).map(([k]) => [k, j[k]])) };
  } catch { return { error: `the season reader did not answer (${clip(r.why ?? "unreadable", 120)})` }; }
}

/** The weekly records of one business since a day: each week's decided plan, briefly. */
export function evidenceSince(key, since, root = WEEKLY_ROOT()) {
  const out = [];
  let weeks = [];
  try { weeks = readdirSync(root).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d >= since).sort(); } catch { return out; }
  for (const w of weeks) {
    try {
      const f = JSON.parse(readFileSync(join(root, w, key, "final.json"), "utf8"));
      out.push(`week of ${w}: ${clip(f.summary, 200)}; orders ${(f.orders ?? []).map((o) => `${o.channel} x${o.count}`).join(", ") || "none"}; tests ${(f.tests ?? []).map((t) => `${clip(t.what, 80)} (win: ${clip(t.win, 60)})`).join("; ") || "none"}`);
      let sc = ""; try { sc = readFileSync(join(root, w, key, "scorecard.md"), "utf8"); } catch { /* the plan alone */ }
      if (sc) out.push(`  numbers that week: ${clip(sc, 500)}`);
    } catch { /* no record that week */ }
  }
  return out;
}

/** One focus business judged by a kind-1 model against its playbook; no record → unclear, never asked. */
export async function judgeSlot(ask, slot, playbookText, evidence) {
  if (!evidence.length) return { verdict: "unclear", why: `no weekly record since ${slot.since} was read` };
  const field = (n) => new RegExp(`^- ${n}: (.+)$`, "im").exec(String(playbookText ?? ""))?.[1] ?? "not written";
  const r = await ask({ kind: 1, priv: true, schema: JUDGE_SCHEMA, instruction: `You are a 20-year Chief Growth Officer judging one business after ${slot.versions > 1 ? `version ${slot.versions} of its plan` : "its first round"} as a focus business. Judge only from the records below against its own bar. "working": it meets or is clearly on track for "good looks like"; it moves to autopilot. "dead": the kill rule is met, or the numbers did not move while the plan ran as written. "unclear": too little data, or the plan did not run. JSON only: {"verdict":"working"|"dead"|"unclear","why":"<one plain sentence naming the numbers>"}.`, source: `GOOD LOOKS LIKE: ${field("good looks like")}\nKILL RULE: ${field("kill rule")}\nCURRENT BET: ${field("current bet")}\n\nWEEKLY RECORDS:\n${evidence.join("\n")}` });
  return readJudge(r.text);
}

/** The Sunday focus check, live: reads, decides, saves the state (a dry run saves it to --out). */
async function focusCheckLive(a, api, today, dry) {
  const problems = focusConfigProblems();
  if (problems.length) return { stops: [`NAMED STOP [FOCUS_MAP] growthFocus on the business map: ${problems.join("; ")}`], run: [] };
  const context = await api("GET", "/context");
  const statePath = join(WEEKLY_ROOT(), "focus-state.json");
  let saved = null; try { saved = JSON.parse(readFileSync(statePath, "utf8")); } catch { /* first run: the map's start */ }
  const playbooks = context?.playbooks ?? {};
  const focusNow = new Set((saved?.focus ?? []).map((f) => f.key));
  const autopilot = Object.keys(playbooks).filter((k) => !focusNow.has(k) && !FOCUS.includes(k));
  const ask = (x) => askModel(x);
  let seasons; try { seasons = await readSeasons(ask, playbooks, autopilot, today); } catch (e) { seasons = { error: clip(e?.message ?? e, 120) }; }
  let queues;
  try {
    const { collectReads } = await import("./lib/noelle-reads.mjs");
    const { d1Query, macContext, readMetric } = await import("./lib/scorecard-readers.mjs");
    const { fetchLoopWeeks } = await import("./lib/search-loop-week.mjs");
    const mctx = macContext({ now: Date.now() });
    const { reads } = await collectReads({ context, env: process.env, fetchImpl: fetch, gh: mctx.gh, now: Date.now(), readMetric, metricCtx: mctx, fetchLoopWeeks, d1: (sql) => d1Query(mctx, "creator-studios-sample1-db", sql) });
    queues = {};
    for (const [k, v] of Object.entries(reads?.queues ?? {})) { const [b, ch] = k.split(":"); (queues[b] ??= []).push({ channel: ch, value: Number(v), unread: reads.unread?.[k] ?? null }); }
    for (const [k, v] of Object.entries(reads?.unread ?? {})) { const [b, ch] = k.split(":"); if (!(reads.queues ?? {})[k]) (queues[b] ??= []).push({ channel: ch, value: null, unread: String(v) }); }
  } catch (e) { queues = { error: `the queue reads failed (${clip(e?.message ?? e, 120)})` }; }
  const r = await weeklyFocusCheck({ state: saved, today, playbooks, summaries: context?.summaries ?? [], queues, seasons,
    judge: (slot) => judgeSlot(ask, slot, playbooks[slot.key]?.text, evidenceSince(slot.key, slot.since)) });
  const out = dry ? (arg(a, "--out") ?? join(WEEKLY_ROOT(), "dry")) : WEEKLY_ROOT();
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "focus-state.json"), JSON.stringify(r.state, null, 1));
  writeFileSync(join(out, "focus-check.json"), JSON.stringify({ today, run: r.run, lines: r.lines, notRead: r.notRead, stops: r.stops }, null, 1));
  return r;
}

// ─── CLI ────────────────────────────────────────────────────────────────────────────────────────────────────
function arg(a, name) { const i = a.indexOf(name); return i >= 0 ? a[i + 1] : undefined; }
function centralToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date()); }
function brainsReader() {
  return () => Object.fromEntries([...growthHomes().keys()].map((slug) => { try { return [slug, { md: readWithTopics(slug, (x) => readFileSync(join(BRAINS(), `${x}.md`), "utf8")) ?? (() => { throw new Error("not read"); })() }]; } catch { return [slug, { error: "not in ~/Brains" }]; } }));
}

/** One brain read live from Boss OS (her ~/Brains copy is pulled hourly and may be stale) → its text, or null. */
export async function liveBrainMd(slug, env = process.env, fetchImpl = fetch) {
  const O = "https://boss.sequoiataylor.com";
  try {
    if (!env.BOSS_PASSCODE) return null;
    const u = await fetchImpl(`${O}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE, jobKey: env.BOSS_JOB_KEY }) });
    const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
    if (!u.ok || !cookie) return null;
    const one = async (s) => {
      const r = await fetchImpl(`${O}/api/boss/brains/${s}`, { headers: { cookie } });
      const md = r.ok ? (await r.json())?.data?.body_md : null;
      return typeof md === "string" && md.trim() ? md : null;
    };
    // The brain AND its topic brains (brain.mjs TOPIC_BRAINS): any one unread makes the whole read null, never a brain without its rulings.
    const md = await one(slug);
    const kids = topicBrainsOf(slug);
    if (md == null || !kids.length) return md;
    const mds = await Promise.all(kids.map(one));
    return mds.some((m) => m == null) ? null : mergeTopicMd(md, mds);
  } catch { return null; }
}

/** The send's idempotency key: one live card a business a day; a TEST card again only when its content changed. */
export const cardSendKey = (business, today, dry, c) => `noelle-week:${business}:${today}:${dry ? `test:${createHash("sha256").update(JSON.stringify(c)).digest("hex").slice(0, 12)}` : "live"}`;

export async function liveDeps(a, business, machine) {
  const api = machine ?? (await import("./noelle.mjs")).bossMachine();
  const dry = a.includes("--dry-run");
  const today = arg(a, "--date") ?? centralToday();
  const context = await api("GET", "/context");
  let risk = null; try { risk = readFileSync(join(BRAINS(), "risk.md"), "utf8").slice(0, 30_000); } catch { /* the Risk pass names it not read */ }
  const sendCard = async (c) => {
    const { sendersFor, employeeMail, postEmployeeMail } = await import("./notify.mjs");
    const { OWNER_TO } = await import("./lib/duty-kit.mjs");
    const [simone] = sendersFor("Simone");
    const res = await postEmployeeMail(simone, employeeMail(simone, cardMailArgs(c, OWNER_TO)), fetch, { idempotencyKey: cardSendKey(business, today, dry, c), alert: "growth-card" });
    return `${res.status} ${res.ok ? "sent" : "not sent"}`;
  };
  const gsc = async () => {
    const { readSearchConsole, REPOS } = await import("./lib/noelle-reads.mjs");
    const sites = JSON.parse(readFileSync(new URL("../../src/shared/boss/searchReadiness/sites.json", import.meta.url), "utf8")).grid_repos;
    const site = sites.find((s) => (REPOS[business] ?? []).includes(s.repo));
    if (!site) return { error: "this business has no site on the grid" };
    const r = await readSearchConsole(business, site.domain);
    return { items: r.rows.slice(0, 20).map((x) => `"${x.query}": ${x.impressions} impressions, ${x.clicks} clicks, position ${Number(x.position).toFixed(1)}`) };
  };
  return {
    sendScooter: mailIfRunning(api, async ({ label, week, items, address }) => {
      if (!address) return "not emailed: his address was not read from the live friends brain's Settled decisions; the items stay held";
      const { sendersFor, employeeMail, postEmployeeMail } = await import("./notify.mjs");
      const [noelle] = sendersFor("Noelle");
      const res = await postEmployeeMail(noelle, employeeMail(noelle, heldMailArgs({ label, week, items, address })), fetch, { idempotencyKey: `noelle-week-scooter:${business}:${today}`, alert: "growth-card", approval: "none" });
      return `${res.status} ${res.ok ? "emailed, items held until he says yes" : "not emailed; the items stay held"}`;
    }),
    friendsMd: () => liveBrainMd("friends"),
    ask: (x) => askModel(x), fetchImpl: fetch, context, roster: rosterFromBrains(), today, dry, risk, gsc, brains: brainsReader(),
    out: arg(a, "--out") ?? join(homedir(), ".boss-os", "noelle", "weekly", weekOf(today), business),
    draft: arg(a, "--draft") ? JSON.parse(readFileSync(arg(a, "--draft"), "utf8")) : null,
    skipPass: arg(a, "--skip-pass"),
    send: !dry ? mailIfRunning(api, sendCard) : a.includes("--send-test") ? sendCard : null,
    post: (path, body) => api("POST", path, body),
    patch: (path, body) => api("PATCH", path, body),
    recap: async (biz) => {
      const folded = context?.folded?.[biz]?.line;
      if (folded) return folded;
      const summary = (context?.summaries ?? []).find((s) => s?.business === biz || String(s?.line ?? "").toLowerCase().includes(biz));
      if (summary?.line) return summary.line;
      return `${biz}: no weekly recap items due`;
    },
  };
}

/**
 * LAUNCH DAY (task 47): once, on her first run after she is switched on. Reads the spry brain (live from Boss OS; the
 * ~/Brains copy only when Boss OS cannot be read, and says so), turns every launch-day line into a plan item for Sequoia,
 * publishes them (POST /noelle/plan) and sends her ONE card, then writes the mark so it never runs twice. A dry run
 * publishes, sends and marks nothing: it writes the items and the card to `out`. Rule 0: no list, no items or a failed
 * publish is a NAMED STOP and no mark, so the next run tries again.
 * deps: { spryMd, source, day, dry, post, send, markPath, out }
 */
export async function runLaunch(deps) {
  const { spryMd, day, dry = true, markPath } = deps;
  if (!dry && markPath && existsSync(markPath)) return { line: `WAIT launch-day list already read (${markPath})`, done: 0 };
  if (!spryMd) return { stop: "NAMED STOP [LAUNCH_BRAIN_UNREAD] the spry brain could not be read, so the launch-day list was not read" };
  const r = launchDayLines(spryMd);
  if (r.error) return { stop: r.error };
  const week = weekOf(day);
  const items = launchPlanItems({ lines: r.lines, day, week });
  const card = launchCard({ items, day, test: dry });
  const lines = [`launch-day list read from ${deps.source ?? "the spry brain"}: ${items.length} line(s) -> ${items.length} plan item(s) for Sequoia`];
  if (dry) {
    if (deps.out) { mkdirSync(deps.out, { recursive: true }); writeFileSync(join(deps.out, "launch-items.json"), JSON.stringify({ week, items }, null, 2)); writeFileSync(join(deps.out, "launch-card.json"), JSON.stringify(card, null, 2)); lines.push(`dry run: items and card written to ${deps.out}; nothing published, sent or marked`); }
    return { lines, items, card, done: items.length };
  }
  let saved;
  try { saved = await deps.post("/plan", { week, items }); }
  catch (e) { return { stop: `NAMED STOP [LAUNCH_PLAN_UNSAVED] the launch-day plan items were not published (${clip(e?.message ?? e, 160)}); she tries again next run`, lines }; }
  lines.push(`plan: ${saved?.saved ?? items.length} item(s) published for week ${week}`);
  lines.push(`card: ${deps.send ? await deps.send(card) : "no sender"}`);
  mkdirSync(dirname(markPath), { recursive: true }); writeFileSync(markPath, JSON.stringify({ day, items: items.length, at: Date.now() }));
  return { lines, items, card, done: items.length };
}

/** Her switch, asked of Boss OS before anything is planned, published or sent. Anything but a plain run stops. */
export async function switchGate(api, undone = "nothing was planned or sent") {
  let c;
  try { c = await api("GET", "/control"); } catch (e) {
    throw new Error(`NAMED STOP [NOELLE_CONTROL_UNREAD] her switch could not be read, so ${undone}: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  if (c?.state !== "run") throw new Error(`NAMED STOP [NOELLE_OFF] her switch does not say run (${c?.reason || c?.state || "no state"}), so ${undone}`);
}

/** Her switch is read again right before an email: a stop that lands mid-run sends nothing more. */
export const mailIfRunning = (api, send) => async (x) => { await switchGate(api, "this email was not sent"); return send(x); };

export async function main(argv = process.argv.slice(2), { machine } = {}) {
  const [cmd, ...a] = argv;
  // A dry run writes only on this Mac; `reply` only writes a draft copy.
  if (["launch", "run", "week"].includes(cmd) && !a.includes("--dry-run")) await switchGate(machine ?? (await import("./noelle.mjs")).bossMachine());
  if (cmd === "launch") {
    const dry = a.includes("--dry-run");
    const day = arg(a, "--date") ?? centralToday();
    let spryMd = await liveBrainMd("spry"), source = "the spry brain (live, Boss OS)";
    if (!spryMd) { try { spryMd = readWithTopics("spry", (x) => readFileSync(join(BRAINS(), `${x}.md`), "utf8")); source = "the spry brain (~/Brains copy: Boss OS could not be read)"; } catch { spryMd = null; } }
    const markPath = join(homedir(), ".boss-os", "noelle", LAUNCH_MARK);
    const { bossMachine } = dry ? {} : await import("./noelle.mjs");
    const api = dry ? null : machine ?? bossMachine();
    const send = dry ? null : mailIfRunning(api, async (c) => {
      const { sendersFor, employeeMail, postEmployeeMail } = await import("./notify.mjs");
      const { OWNER_TO } = await import("./lib/duty-kit.mjs");
      const [noelle] = sendersFor("Noelle");
      const res = await postEmployeeMail(noelle, employeeMail(noelle, cardMailArgs(c, OWNER_TO)), fetch, { idempotencyKey: `noelle-launch:${day}`, alert: "growth-card" });
      return `${res.status} ${res.ok ? "sent" : "not sent"}`;
    });
    const r = await runLaunch({ spryMd, source, day, dry, markPath, out: arg(a, "--out") ?? (dry ? join(homedir(), ".boss-os", "noelle", "launch-dry") : null), post: (p, b) => api("POST", p, b), send });
    for (const l of r.lines ?? []) console.log(l);
    if (r.stop) { console.log(r.stop); process.exitCode = 3; return; }
    console.log(r.line ?? `OUTPUT: ${r.done} done - launch-day plan item(s) ${dry ? "built (dry run)" : "published for Sequoia"}`);
    return;
  }
  if (cmd === "run" || cmd === "week") {
    if (cmd === "run" && (!a[0] || a[0].startsWith("--"))) throw new Error("NAMED STOP [USAGE] run <business> [--dry-run] …");
    let plan = [{ key: a[0], focus: FOCUS.includes(a[0]), line: FOCUS.includes(a[0]) ? "one of your focus businesses; this run was started by hand" : "on autopilot; this run was started by hand, not by a trigger" }];
    if (cmd === "week") {
      const { bossMachine } = await import("./noelle.mjs");
      const fc = await focusCheckLive(a, bossMachine(), arg(a, "--date") ?? centralToday(), a.includes("--dry-run"));
      for (const l of [...(fc.lines ?? []), ...(fc.stops ?? [])]) console.log(l);
      plan = [...fc.run.filter((p) => !RECAP_ONLY.includes(p.key)), ...RECAP_ONLY.map((key) => ({ key, focus: false, recapOnly: true }))];
      if (!plan.length) { process.exitCode = 3; return; }
      fc.notRead = fc.notRead ?? {};
      for (const p of plan) p.line = focusLine(p, fc.notRead[p.key]);
    }
    let stopped = 0, done = 0;
    for (const p of plan) {
      const b = p.key;
      const r = await runWeek(b, { ...(await liveDeps(a, b, machine)), focus: p.focus, focusLine: p.line ?? null });
      for (const l of r.stops ?? []) console.log(l);
      if (r.recapOnly && !r.stops?.length) { console.log(`${b}: recap read (no plan, no card)`); continue; }
      if (r.final) { done++; console.log(`${b}: ${r.final.orders.length} order(s), ${r.final.tests.length} test(s), ${r.final.needsHer.length} for her, ${r.final.blocked.length} blocked; ${(r.live ?? []).join("; ")}`); }
      if (r.stops?.length) stopped++;
    }
    if (!done) { console.log("NAMED STOP [NO_WEEK] no business's week was decided"); process.exitCode = 3; return; }
    const line = `OUTPUT: ${done} done - ${done} weekly plan(s) published${stopped ? ` (${stopped} with a stop)` : ""}`;
    if (cmd === "week" && !a.includes("--dry-run")) {
      const { bossMachine } = await import("./noelle.mjs");
      const today = arg(a, "--date") ?? centralToday();
      try {
        await bossMachine()("POST", "/done", {
          id: `noelle-week-${today}`,
          day: today,
          slot: "weekly",
          kind: "weekly",
          state: "done",
          stops: [],
          turns: 0,
          line,
        });
      } catch (e) {
        console.log(`warning: /noelle/done not recorded (${clip(e?.message ?? e, 160)})`);
      }
    }
    console.log(`OUTPUT ${done} week(s) decided${stopped ? `, ${stopped} with a stop` : ""}`);
    if (stopped) process.exitCode = 4;
    return;
  }
  if (cmd === "reply") {
    const subject = arg(a, "--subject"), body = readFileSync(arg(a, "--body-file"), "utf8"), out = arg(a, "--out");
    const reads = brainsReader()();
    const n = replyNote({ subject, body }, growthCards(reads));
    if (!n) { console.log("NAMED STOP [NOT_A_CARD_REPLY] the subject names no weekly card of a known business, or no words above the quote"); process.exitCode = 3; return; }
    const c = cardFor(growthCards(reads), n.business);
    if (!c || !reads[c.brain]?.md) { console.log(`NAMED STOP [NO_PLAYBOOK] ${n.business}`); process.exitCode = 3; return; }
    const e = addNote(reads[c.brain].md, c, n.words, arg(a, "--date") ?? centralToday());
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, `notes-${c.brain}.md`), e.md);
    console.log(`OUTPUT her reply filed as ${c.label}'s newest note (draft copy of the ${c.brain} brain${e.already ? ", already there" : ""})`);
    return;
  }
  throw new Error("NAMED STOP [USAGE] run <business> | week | reply | launch");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.log(String(e?.message ?? e).startsWith("NAMED STOP") ? String(e.message) : `NAMED STOP [WEEK_FAILED] ${clip(e?.message ?? e, 300)}`); process.exitCode = 3; });
}
export { existsSync, scooterAddress };
