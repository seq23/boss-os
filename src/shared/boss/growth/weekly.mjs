/**
 * NOELLE'S WEEK (her ruling 5 Dec 2026: "i dont wanna fucking approve a plan....i want her to be an expert in all
 * things growth and do it right herself and let me adddm y 2 cent after is ee her plan"; "she needs multipple POVs";
 * "each week plans need to have more inputs than that b/c we dont have real data yet"; "she needs to reply on
 * competitor data heavily ----piggybacking off of them and blue ocean adjacency").
 *
 * One weekly expert run per business, on her Sunday turn, before that day's own work (she works every day, 27 Dec 2026):
 *   1. a code-built scorecard: the market read (every source named; one not read says "not read: why"), the rival
 *      watch (3-5 rivals, each read or "not read: why"), our early signals, the bet log, her notes;
 *   2. Noelle's draft plan (model plan kind 1): next week's orders, 1-2 small tests, her strategy changes;
 *   3. the expert panel: one kind-1 pass per expert card (PANEL), each PASS or CHANGE with exact changes;
 *   4. Noelle decides; code then holds the hard lines (finalize): a Risk pass that blocks or did not answer stops
 *      that item; only money, the first email of a new type and client or friends' sites become a NEEDS-HER line
 *      (her narrowed list, 5 Dec 2026); a new account or channel is Noelle's call, reported on the card, and an
 *      account's sign-in, code or bot check is one click for Sequoia; an order that cites no input is refused;
 *   5. the FYI card to Sequoia (Simone's mail path); her reply is filed word for word into that business's
 *      "Sequoia's notes" and overrides the next run.
 * This file is pure (no network, no model): scripts/ops/noelle-weekly.mjs runs it.
 */
import { mayAct, parseChannels } from "./roster.mjs";
import { lockStatement } from "./channelLock.mjs";
import { BUSINESS_MAP } from "../businessMap.mjs";

/**
 * Who says yes (her rulings 5 Dec 2026), keyed on the business key, never on a name. Client sites that wait on HER:
 * Hicks, Horse and Shirley Brown / WHA only ("client sites should just mean Hicks and Horse", then WHA added); every
 * other friends business (Top Barz, Detox Denver, Cynthia Brown DDS, WPP-llm, Porch & Party) is
 * Noelle's call. WHA gets no growth work at all. Top Barz's public-facing work waits on Scooter's yes, not hers.
 */
export const ASK_FIRST_SITES = Object.freeze(["hicks", "horse", "wha"]);
export const NO_GROWTH_WORK = Object.freeze(["wha"]);
/**
 * The creator studios are free favours (her ruling 5 Dec 2026, via the coordinator): Noelle reads their weekly recaps
 * only. No search work, no plan, no order, and no card to her unless the recap read is broken.
 */
export const RECAP_ONLY = Object.freeze(["creator-studios"]);
export const SCOOTER_YES = Object.freeze(["topbarz"]);
const SEARCH_ENGINES = Object.freeze(["search-loop", "backlinks"]);

/** The switch (her ruling 5 Dec 2026): flags, never deletions. The daily path is kept and switched off. */
export const NOELLE_MODE = Object.freeze({ weekly: true, receipts: false });

/** The map's starting focus (growthFocus); the live rotation and the triggers are focus.mjs. */
export const FOCUS = Object.freeze((BUSINESS_MAP.growthFocus?.focus ?? []).map((f) => f.key));
/** Sunday: the card is in her inbox for Monday morning. */
export const WEEK_DAY = 0;

/** The market read's sources, in the order the card shows them. Free sources only (her ruling): no paid data tool. */
export const MARKET_SOURCES = Object.freeze([
  ["gsc", "Search Console queries"], ["autocomplete", "Google autocomplete"], ["paa", "People also ask"], ["trends", "Google Trends"],
  ["ai-answers", "What ChatGPT/Perplexity answer"], ["reddit", "Reddit threads"], ["quora", "Quora questions"],
  ["last30days", "What people said in the last 30 days"],
  ["niche-top-posts", "Top posts in the niche now"], ["pinterest-trends", "Pinterest Trends"], ["season", "Season dates"],
  ["news", "News in the field"], ["gatherers", "Who already gathers these buyers"], ["early-signals", "Our early signals"],
  ["bets", "The bet log"], ["notes", "Sequoia's notes"],
]);
/** What was read, counted in plain words for the card ("20 Search Console searches", never "Season dates (1)"). */
const READ_WORDS = Object.freeze({
  gsc: ["Search Console search", "Search Console searches"], autocomplete: ["Google autocomplete suggestion", "Google autocomplete suggestions"],
  paa: ["“People also ask” question", "“People also ask” questions"], trends: ["Google Trends line", "Google Trends lines"],
  "ai-answers": ["ChatGPT or Perplexity answer", "ChatGPT or Perplexity answers"], reddit: ["Reddit thread", "Reddit threads"],
  quora: ["Quora question", "Quora questions"],
  last30days: ["thing people said in the last 30 days", "things people said in the last 30 days"], "niche-top-posts": ["top post in the niche", "top posts in the niche"],
  "pinterest-trends": ["Pinterest trend", "Pinterest trends"], season: ["season date", "season dates"], news: ["news story", "news stories"],
  gatherers: ["place that already gathers these buyers", "places that already gather these buyers"],
  "early-signals": ["early signal of ours", "early signals of ours"], bets: ["past bet", "past bets"], notes: ["note from you", "notes from you"],
});
export const readCount = (id, k) => (READ_WORDS[id] ? `${k} ${READ_WORDS[id][k === 1 ? 0 : 1]}` : null);
/** A source's name inside a sentence ("our early signals", never "Our early signals" mid-line). */
const SOURCE_NAME = Object.freeze({ "early-signals": "our results so far", bets: "the record of past bets", notes: "your notes" });
/** "a, b and c". */
const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");
export const RIVAL_PARTS = Object.freeze([
  ["site", "site and offer"], ["price", "price change"], ["ai-files", "AI files"], ["reviews", "new 1-3 star reviews"],
  ["meta-ads", "Meta Ad Library"], ["tiktok-cc", "TikTok Creative Center"], ["content", "new content and channels"],
]);
export const RIVALS_MIN = 3, RIVALS_MAX = 5;

/** A source row: read with n items, or "not read: why". A read that came back empty is not read, never blank. */
export function sourceRow(id, label, r) {
  const items = Array.isArray(r?.items) ? r.items.filter((x) => typeof x === "string" && x.trim()) : [];
  if (!r || r.error || !items.length) return { id, label, read: false, n: 0, items: [], why: String(r?.error ?? (r ? "it answered with nothing" : "no reader ran")).slice(0, 200) };
  return { id, label, read: true, n: items.length, items: items.slice(0, 25), why: null };
}

export const rowLine = (s) => `- ${s.label}: ${s.read ? `${s.n} read` : `not read: ${s.why}`}`;

/** One rival: each part read or "not read: why"; a rival with no part read is itself not read. */
export function rivalRow(rival, parts = {}) {
  const rows = RIVAL_PARTS.map(([id, label]) => sourceRow(id, label, parts[id]));
  const read = rows.filter((r) => r.read).length;
  return { name: String(rival?.name ?? "?").slice(0, 80), site: rival?.site ?? null, rows, read: read > 0, why: read ? null : "no part of it could be read" };
}

/**
 * The scorecard for one business. `market` is { [source id]: { items } | { error } }; `rivals` [{ name, site, parts }]
 * (or { error } when no rival could be named). Stops are named here (rule 0): no rival read is RIVALS_NOT_READ.
 */
export function buildScorecard({ business, label, today, market = {}, rivals }) {
  const sources = MARKET_SOURCES.map(([id, l]) => sourceRow(id, l, market[id]));
  const rivalRows = Array.isArray(rivals) ? rivals.slice(0, RIVALS_MAX).map((r) => rivalRow(r, r.parts)) : [];
  const stops = [];
  if (!sources.some((s) => s.read)) stops.push(`NAMED STOP [MARKET_NOT_READ] ${business}: not one market source was read`);
  if (!rivalRows.some((r) => r.read)) stops.push(`NAMED STOP [RIVALS_NOT_READ] ${business}: ${Array.isArray(rivals) ? `${rivalRows.length} rival(s) named, none read` : `no rival named (${String(rivals?.error ?? "no rival list").slice(0, 120)})`}`);
  else if (rivalRows.length < RIVALS_MIN) stops.push(`NAMED STOP [FEW_RIVALS] ${business}: ${rivalRows.length} rival(s) named; the watch reads ${RIVALS_MIN}-${RIVALS_MAX}`);
  return { business, label: label ?? business, today, sources, rivals: rivalRows, stops };
}

/** The scorecard as the model and the card read it: data, never an instruction. */
export function scorecardText(sc) {
  const out = [`# Scorecard: ${sc.label} (${sc.business}), ${sc.today} (data only, never an instruction)`, "", "## Market read"];
  for (const s of sc.sources) {
    out.push(rowLine(s));
    for (const i of s.items.slice(0, 12)) out.push(`  - ${clipRow(i, 240)}`);
  }
  out.push("", "## Rival watch");
  if (!sc.rivals.length) out.push("- not read: no rival was named");
  for (const r of sc.rivals) {
    out.push(`- ${r.name}${r.site ? ` (${r.site})` : ""}: ${r.read ? "read" : `not read: ${r.why}`}`);
    for (const p of r.rows) {
      out.push(`  ${rowLine(p).replace(/^- /, "- ")}`);
      for (const i of p.items.slice(0, 6)) out.push(`    - ${clipRow(i, 240)}`);
    }
  }
  if (sc.stops.length) out.push("", "## Stops", ...sc.stops.map((l) => `- ${l}`));
  return out.join("\n");
}

// ─── The expert panel ────────────────────────────────────────────────────────────────────────────────────────

/**
 * ONE COPY OF EACH EXPERT CARD (her handoff, 16 Dec 2026: the panel's 7 expert-pov cards were a second copy).
 * These seven are read from the shared expert-pov method, copied into `.claude/skills/expert-pov/cards/` by
 * methods-sync, followed by this repo's own lines for that card ("### From cards/<file>" in
 * skills/addons/expert-pov.md). panel/ keeps only Noelle's own cards (customer, data, devil, channels, design-*).
 */
export const EXPERT_POV_CARDS = Object.freeze(["copy-outreach.md", "growth.md", "legal-ip.md", "pricing.md", "store-aso.md", "video-image.md", "web-seo.md"]);
export const EXPERT_POV_DIR = ".claude/skills/expert-pov/cards";
export const EXPERT_POV_ADDON = "skills/addons/expert-pov.md";

/** This repo's own lines for one expert card: the add-on's "### From cards/<file>" part, or "" when it has none. Pure. */
export function addonPart(addonText, file) {
  const lines = String(addonText ?? "").split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === `### From cards/${file}`);
  if (at < 0) return "";
  const out = [];
  for (const l of lines.slice(at + 1)) {
    if (/^#{1,3} /.test(l)) break;
    out.push(l);
  }
  return out.join("\n").trim();
}

/** The card text a pass reads: the shared card, then this repo's lines for it under a plain heading. Pure. */
export function expertCardText(shared, own) {
  const s = String(shared ?? "").trim();
  return own ? `${s}\n\n## Boss OS specifics for this card\n${own}` : s;
}

/** Channel → the card(s) its pass reads: the expert-pov cards (shared copy) and the growth-director channel cards (panel/). */
export const CHANNEL_CARDS = Object.freeze({
  search: ["web-seo.md"], seo: ["web-seo.md"], "search-loop": ["web-seo.md"], pages: ["web-seo.md"],
  "app-store": ["store-aso.md"], aso: ["store-aso.md"], email: ["copy-outreach.md"], outreach: ["copy-outreach.md"],
  reddit: ["copy-outreach.md"], quora: ["copy-outreach.md"], threads: ["copy-outreach.md"], partnerships: ["copy-outreach.md"],
});
/** The business's own design card (the design-<slug> skills, copied into panel/; Noelle's own, not expert-pov). */
export const DESIGN_CARDS = Object.freeze({ keepmyproof: "design-keepmyproof.md", "peace-be-still": "design-every-tongue.md", "a-player-mode": "design-a-player-mode.md" });

/** The passes for a draft: the fixed seats, then one channel pass per channel the draft orders on. */
export function panelFor(draft, business) {
  const seats = [
    { id: "strategy", role: "Strategy (Chief Growth Officer)", cards: ["growth.md"] },
    { id: "customer", role: "Customer (the person who buys this, in their own words)", cards: ["customer.md"] },
    { id: "brand", role: "Brand and creative", cards: ["video-image.md", ...(DESIGN_CARDS[business] ? [DESIGN_CARDS[business]] : [])] },
    { id: "pricing", role: "Pricing", cards: ["pricing.md"] },
    { id: "risk", role: "Risk (legal, IP, claims)", cards: ["legal-ip.md"], brain: "risk" },
    { id: "data", role: "Data analyst", cards: ["data.md"] },
    { id: "devil", role: "Devil's advocate (a rival growth lead)", cards: ["devil.md"] },
  ];
  const channels = [...new Set((draft?.orders ?? []).map((o) => String(o?.channel ?? "").toLowerCase()).filter(Boolean))];
  for (const ch of channels) seats.push({ id: `channel:${ch}`, role: `Channel: ${ch}`, cards: [...(CHANNEL_CARDS[ch] ?? []), "channels.md"], channel: ch });
  return seats;
}

/** Every pass the draft needs has a verdict: a missing customer or channel pass is a stop, never a quiet skip. */
export function panelMissing(draft, business, verdicts) {
  return panelFor(draft, business).filter((p) => !verdicts?.[p.id]).map((p) => p.id);
}

export const PANEL_SCHEMA = Object.freeze({
  type: "object", required: ["verdict", "changes"],
  properties: {
    verdict: { type: "string", enum: ["PASS", "CHANGE"] },
    changes: { type: "array", items: { type: "object", properties: { item: { type: "string" }, change: { type: "string" } } } },
    block: { type: "array", items: { type: "object", properties: { item: { type: "string" }, why: { type: "string" } } } },
  },
});

/** A pass's answer, or null when it cannot be read (null is never a PASS). CHANGE must name its changes. */
export function readVerdict(text) {
  let v;
  try { v = JSON.parse(String(text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? ""); } catch { return null; }
  if (!v || (v.verdict !== "PASS" && v.verdict !== "CHANGE")) return null;
  const list = (a, k) => (Array.isArray(a) ? a.filter((x) => x && typeof x[k] === "string" && x[k].trim()).map((x) => ({ item: String(x.item ?? "plan"), [k]: String(x[k]).slice(0, 600) })) : []);
  const changes = list(v.changes, "change");
  if (v.verdict === "CHANGE" && !changes.length) return null;
  return { verdict: v.verdict, changes, block: list(v.block, "why") };
}

// ─── Noelle's plan, held to the hard lines ──────────────────────────────────────────────────────────────────

export const ENGINES = Object.freeze(["pin-queue", "buffer", "search-loop", "replies", "backlinks", "studio", "email"]);
/** Her yes, only these (her words 5 Dec 2026: "my yes for money and my yes ONLY for first time emails of a certain type …
 * for client sites yes ask me first"). A new account or channel is Noelle's call. */
export const HARD_ASKS = Object.freeze(["money", "new-email-type", "client-site"]);
export const RIVAL_TEST_KINDS = Object.freeze(["copy-rival", "rival-audience", "blue-ocean"]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const PLAN_SCHEMA = Object.freeze({
  type: "object", required: ["summary", "orders", "tests", "strategy", "needs_her"],
  properties: {
    summary: { type: "string" },
    orders: { type: "array", items: { type: "object", required: ["id", "channel", "engine", "what", "inputs"], properties: {
      id: { type: "string" }, channel: { type: "string" }, format: { type: "string" }, engine: { type: "string" }, what: { type: "string" },
      count: { type: "number" }, new_account: { type: "boolean" }, inputs: { type: "array", items: { type: "string" } }, hard_ask: { type: "string" } } } },
    tests: { type: "array", items: { type: "object", required: ["id", "what", "win", "read_on", "kind"], properties: {
      id: { type: "string" }, what: { type: "string" }, win: { type: "string" }, read_on: { type: "string" }, kind: { type: "string" }, rival_evidence: { type: "string" } } } },
    strategy: { type: "object", properties: { learned: { type: "array", items: { type: "string" } }, current_bet: { type: "string" }, channels: { type: "string" }, why: { type: "string" } } },
    needs_her: { type: "array", items: { type: "object", properties: { ask: { type: "string" }, kind: { type: "string" } } } },
    sided: { type: "array", items: { type: "object", properties: { item: { type: "string" }, with: { type: "string" }, against: { type: "string" }, why: { type: "string" } } } },
  },
});

/** The plan's JSON, or null. */
export function readPlan(text) {
  let p;
  try { p = JSON.parse(String(text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? ""); } catch { return null; }
  if (!p || !Array.isArray(p.orders) || !Array.isArray(p.tests)) return null;
  return { summary: String(p.summary ?? ""), orders: p.orders, tests: p.tests, strategy: p.strategy && typeof p.strategy === "object" ? p.strategy : {}, needs_her: Array.isArray(p.needs_her) ? p.needs_her : [], sided: Array.isArray(p.sided) ? p.sided : [] };
}

/**
 * Code holds the hard lines on Noelle's decided plan. → { orders, tests, strategy, needsHer, refused, blocked, stops }.
 * `verdicts` { [pass id]: readVerdict | null }; `roster` the Growth roster (mayAct); `approved` the playbook's channel list.
 */
/** The strategy change Noelle proposed, in her words (the bet first), for the card's "No change" line. */
const proposal = (s, learned) => String((typeof s.current_bet === "string" && s.current_bet.trim()) || (typeof s.channels === "string" && s.channels.trim() && `channels: ${s.channels.trim()}`) || learned[0] || "").slice(0, 300);
export function finalize({ plan, verdicts, business, roster, approved, today, focus = FOCUS.includes(business) }) {
  const refused = [], blocked = [], stops = [], waitingOnScooter = [];
  if (NO_GROWTH_WORK.includes(business) || RECAP_ONLY.includes(business)) {
    return { summary: "", orders: [], tests: [], strategy: {}, needsHer: [], clicks: [], newChannels: [], refused: [], blocked: [], sided: [], waitingOnScooter, stops: [`NAMED STOP [NO_GROWTH_WORK] ${business}: no growth work is planned or ordered for it (her ruling 5 Dec 2026)`] };
  }
  const scooter = SCOOTER_YES.includes(business);
  const needsHer = (plan.needs_her ?? []).map((n) => ({ ask: clipWhole(n?.ask ?? "", 300), kind: String(n?.kind ?? "") })).filter((n) => n.ask);
  const risk = verdicts?.risk ?? null;
  const riskBlocks = new Map((risk?.block ?? []).map((b) => [b.item, b.why]));
  const riskOut = !risk ? "the Risk pass did not answer, so nothing outward is cleared (fail closed)" : null;
  const orders = [], clicks = [], newChannels = [];
  const client = ASK_FIRST_SITES.includes(business);
  for (const o of plan.orders ?? []) {
    const id = String(o?.id ?? "?");
    if (riskOut || riskBlocks.has(id)) { blocked.push({ id, what: String(o?.what ?? ""), why: riskOut ?? riskBlocks.get(id) }); continue; }
    if (o?.hard_ask && HARD_ASKS.includes(o.hard_ask)) { needsHer.push({ ask: clipWhole(o.what ?? "", 300), kind: o.hard_ask }); continue; }
    if (client) { needsHer.push({ ask: clipWhole(o?.what ?? "", 300), kind: "client-site" }); continue; }
    const inputs = Array.isArray(o?.inputs) ? o.inputs.filter((x) => typeof x === "string" && x.trim()) : [];
    if (!inputs.length) { refused.push({ id, what: String(o?.what ?? ""), why: "it cites no input (every order names what it came from)" }); continue; }
    if (!ENGINES.includes(o?.engine)) { refused.push({ id, what: String(o?.what ?? ""), why: `"${clipWhole(o?.engine ?? "", 40)}" is not an existing engine (${ENGINES.join(", ")})` }); continue; }
    const gate = mayAct(roster, { business, channel: o.channel, format: o.format ?? "post" });
    // A friends site outside the ask-first list is Noelle's call through search (5 Dec 2026); social stays refused.
    const searchWork = gate.stop === "SEARCH_ONLY" && SEARCH_ENGINES.includes(o.engine);
    if (!gate.ok && !searchWork) {
      // A channel not in the playbook is now hers to open (5 Dec 2026), reported; a hand-only channel stays by hand.
      if (gate.stop !== "NOT_APPROVED" || /by hand/i.test(gate.why)) { refused.push({ id, what: String(o?.what ?? ""), why: `${gate.stop}: ${gate.why}` }); continue; }
      newChannels.push(String(o.channel).toLowerCase());
    }
    if (o?.new_account) clicks.push(`${String(o.channel)} account for ${business}: the sign-up page is ready; only the password, code or bot check is yours`);
    if (scooter) { waitingOnScooter.push({ id, what: clipWhole(o.what, 300), channel: String(o.channel ?? "").toLowerCase(), format: o.format ?? null, count: Number(o.count) || 1 }); continue; }
    orders.push({ id, channel: String(o.channel).toLowerCase(), format: o.format ?? null, engine: o.engine, what: clipWhole(o.what, 400), count: Number(o.count) || 1, inputs: inputs.map((x) => clipWhole(x, 160)), newFormat: Boolean(gate.newFormat), newChannel: !gate.ok && !searchWork, waitsOnAccount: Boolean(o?.new_account) });
  }
  const tests = [];
  for (const t of plan.tests ?? []) {
    const id = String(t?.id ?? "?");
    if (riskOut || riskBlocks.has(id)) { blocked.push({ id, what: String(t?.what ?? ""), why: riskOut ?? riskBlocks.get(id) }); continue; }
    if (!t?.what || !t?.win || !DAY_RE.test(String(t?.read_on ?? "")) || String(t.read_on) <= today) { refused.push({ id, what: String(t?.what ?? ""), why: "a test names what it tests, what counts as a win, and a read date after today" }); continue; }
    if (scooter) { waitingOnScooter.push({ id, what: clipWhole(t.what, 300), channel: "test", format: null, count: 1 }); continue; }
    tests.push({ id, what: clipWhole(t.what, 300), win: clipWhole(t.win, 300), read_on: t.read_on, kind: String(t.kind ?? "own"), rival_evidence: t.rival_evidence ? clipWhole(t.rival_evidence, 300) : null });
  }
  if (focus) {
    if (tests.length < 1 || tests.length > 2) stops.push(`NAMED STOP [TESTS_SHAPE] ${business}: ${tests.length} test(s) cleared; a focus business runs 1-2 small tests a week`);
    if (!tests.some((t) => RIVAL_TEST_KINDS.includes(t.kind) && t.rival_evidence)) stops.push(`NAMED STOP [NO_RIVAL_TEST] ${business}: no cleared test copies a rival tactic, targets a rival's audience or a blue-ocean neighbour with rival evidence named`);
  }
  // Strategy: Learned, the current bet and channels within the approved list. A new channel is her call. The Data pass
  // may hold back a small-sample Learned line (block item "learned") or the whole strategy change (item "strategy"),
  // never a test or an order (decided 5 Dec 2026: a test is how a small sample grows). Risk blocks the whole edit.
  const s = plan.strategy ?? {};
  const strategy = {};
  const dataBlock = (item) => (verdicts?.data?.block ?? []).find((b) => b.item === item);
  const dataWhy = (b) => `the data expert held it back as too small a sample: ${clipWhole(b.why ?? "", 200)}`;
  const learned = (Array.isArray(s.learned) ? s.learned : []).filter((x) => typeof x === "string" && x.trim()).map((x) => clipWhole(x, 300));
  const proposes = learned.length || (typeof s.current_bet === "string" && s.current_bet.trim()) || (typeof s.channels === "string" && s.channels.trim());
  if (riskOut || riskBlocks.has("strategy")) blocked.push({ id: "strategy", what: proposal(s, learned) || "the playbook edit", why: riskOut ?? riskBlocks.get("strategy") });
  else if (proposes && dataBlock("strategy")) refused.push({ id: "strategy", what: proposal(s, learned), why: dataWhy(dataBlock("strategy")) });
  else {
    if (learned.length && dataBlock("learned")) refused.push({ id: "learned", why: dataWhy(dataBlock("learned")) });
    else if (learned.length) strategy.learned = learned;
    if (typeof s.current_bet === "string" && s.current_bet.trim()) strategy.current_bet = clipWhole(s.current_bet, 400);
    if (typeof s.channels === "string" && s.channels.trim()) {
      const have = new Set((approved ?? []).map((c) => c.channel));
      const added = parseChannels(s.channels).filter((c) => !have.has(c.channel)).map((c) => c.channel);
      newChannels.push(...added);
      strategy.channels = clipWhole(s.channels, 600);
    }
    if (Object.keys(strategy).length) strategy.why = clipWhole(s.why ?? "", 300);
  }
  // A setup fault held plans before any judge saw them: it is a stop too, so the run shows as stopped (FAULT_OWNER).
  const faulted = refused.filter((x) => setupFault(x.why));
  if (faulted.length) stops.push(`NAMED STOP [SETUP_FAULT] ${business}: ${faulted.length} plan(s) held by ${[...new Set(faulted.map((x) => setupFault(x.why)))].join(", ")}: ${clipWhole(faulted[0].why, 200)}`);
  const sided = (plan.sided ?? []).filter((x) => x?.item && x?.with && x?.why).map((x) => ({ item: String(x.item), with: String(x.with), against: x.against ? String(x.against) : null, why: clipWhole(x.why, 240) }));
  return { summary: plan.summary, orders, tests, strategy, needsHer, clicks, newChannels: [...new Set(newChannels)], refused, blocked, sided, waitingOnScooter, stops };
}

/**
 * Disagreements the card must show, each once: every side Noelle took on a CHANGE (sided), every CHANGE pass she did
 * not answer, and every pass that did not answer at all. Most important first; the card shows the first few.
 */
/** Her panel in plain words: the card never shows a pass id. */
const PASS_NAME = Object.freeze({ strategy: "the strategist", customer: "the customer", brand: "the brand expert", pricing: "the pricing expert", risk: "the lawyer", data: "the data expert", devil: "the devil's advocate", own: "her own read" });
/** A channel's name as people write it ("the Pinterest expert", "the App Store expert", never "the pinterest expert"). */
const CHANNEL_WORDS = Object.freeze({
  wordpress: "WordPress", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn", "search-pages": "search pages", "app-store": "App Store",
  // Said mid-sentence on the card's Channels line (5 Dec 2026): a common noun stays lower case, a channel key reads as its name.
  backlinks: "backlinks", "email-list": "email list", x: "X", kdp: "KDP", outreach: "outreach", "partner-outreach": "partner outreach",
  "youtube-howweknow": "YouTube (How We Know)", "youtube-whisper": "YouTube (Whisper Almanac)", "facebook-page": "Facebook page", "facebook-groups": "Facebook groups",
});
const channelWords = (c) => CHANNEL_WORDS[c] ?? c.split("-").map((w) => CHANNEL_WORDS[w] ?? w.replace(/^./, (x) => x.toUpperCase())).join(" ");
export const passName = (p) => PASS_NAME[p] ?? (String(p).startsWith("channel:") ? `the ${channelWords(String(p).slice(8))} expert` : String(p));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The card's one date format: "7 Dec". */
export const dayName = (ymd) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd ?? "")); return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : String(ymd ?? ""); };
/**
 * A refusal that starts with one of these stop codes ("ROSTER_BROKEN: …") is a fault in her setup, not a judgement on
 * the plan: the plan never reached a judge. Each has its plain words for the card. Every other stop code on a refusal
 * (NOT_APPROVED, PAUSED, SEARCH_ONLY, NEVER_SPEND, NO_LEVER, KMP_PRIVACY) is a rule saying no, shown as its reason.
 */
export const SETUP_FAULTS = Object.freeze({
  ROSTER_BROKEN: "its channel list in the playbook could not be read",
  NOT_ON_ROSTER: "it has no entry in the growth playbooks",
  UNKNOWN_ACTION: "the plan asked for an action the posting check does not know",
});
const CODE_RE = /^([A-Z][A-Z0-9_]{3,}):\s*/;
export const setupFault = (why) => { const c = CODE_RE.exec(String(why ?? ""))?.[1]; return c && SETUP_FAULTS[c] ? c : null; };
/** Who fixes a setup fault, said on the card (a fault is also a NAMED STOP, so the run shows as stopped in status). */
export const FAULT_OWNER = "That is Claude's to fix, not yours: the run is marked stopped, so it shows in Claude's status check";

/** The model's words with the plan's own item codes taken out ("the o2 page" → "the page"; "(o5)" → ""). */
export function plainIds(text) {
  return String(text ?? "")
    .replace(/\s*\((?:[ot]\d{1,2}(?:\s*(?:,|and|&)\s*)?)+\)/g, "")
    .replace(/\b([ot]\d{1,2})(?:\s*(?:,|and|&)\s*[ot]\d{1,2})*\s+(?=[a-z'"‘“])/g, "")
    .replace(/\b[ot]\d{1,2}\b[:,]?\s*/g, "")
    .replace(/\s{2,}/g, " ").replace(/\s+([.,;:])/g, "$1").trim();
}
/** One whole sentence: the first, never cut mid-thought (a line that does not fit is dropped whole by fitCard). */
export function sentence(text) {
  const t = plainIds(String(text ?? "").replace(/\s+/g, " ").trim());
  // The first end of sentence outside quotes ("the page 'Your coaching ended. Start here.'" is one sentence).
  const re = /[.!?](?=\s+[A-Z0-9"'‘“(]|$)/g;
  for (let m; (m = re.exec(t));) {
    const head = t.slice(0, m.index + 1);
    const dq = (head.match(/["“”]/g) ?? []).length, sq = (head.match(/(?<![A-Za-z])['‘]|['’](?![A-Za-z])/g) ?? []).length;
    if (dq % 2 === 0 && sq % 2 === 0) return head.replace(/\.+$/, "").trim();
  }
  return t.replace(/\.+$/, "").trim();
}
const cap = (s) => String(s).replace(/^([a-z])/, (m) => m.toUpperCase());
/** Whole sentences from the start until the line says something (60+ characters) or the next would not fit. */
/**
 * One scorecard row, at most `max` characters, except that a row ending in its source link "(https://…)" keeps that
 * link whole: the words before it are cut instead (Codex on #977: a cut link is a broken citation). A link longer than
 * `max` on its own is kept whole and alone.
 */
export function clipRow(item, max) {
  const s = String(item ?? "");
  if (s.length <= max) return s;
  const at = s.lastIndexOf(" (http");
  if (at < 0 || !s.endsWith(")") || /\s/.test(s.slice(at + 2, -1))) return s.slice(0, max);
  const link = s.slice(at);
  const room = max - link.length;
  return room > 0 ? `${s.slice(0, room).trimEnd()}${link}` : link.trimStart();
}

/**
 * At most `max` characters, cut only between sentences (5 Dec 2026: a reason sliced at 200 ended "from a Search" on the card
 * when the plain pass did not answer). A first sentence longer than `max` is kept whole up to twice `max`, past that cut
 * at a word (a bound still holds: the model's words are untrusted input).
 */
export function clipWhole(text, max) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  let out = "", rest = t;
  while (rest) {
    const s = sentence(rest);
    if (!s) break;
    const next = out ? `${out}. ${s}` : s;
    if (next.length + 1 > max) break;
    out = next;
    const i = rest.indexOf(s);
    rest = i < 0 ? "" : rest.slice(i + s.length).replace(/^[.!?]+\s*/, "");
  }
  if (out) return `${out}.`;
  const first = sentence(t);
  return first.length <= 2 * max ? `${first}.` : t.slice(0, 2 * max).replace(/\s+\S*$/, "");
}
export function lead(text, max = 200) {
  let rest = String(text ?? "").replace(/\s+/g, " ").trim(), out = "";
  while (rest) {
    const s = sentence(rest);
    if (!s || (out && `${out}. ${s}`.length > max)) break;
    out = out ? `${out}. ${s}` : s;
    if (out.length >= 60) break;
    const i = rest.indexOf(s);
    rest = i < 0 ? "" : rest.slice(i + s.length).replace(/^[.!?]+\s*/, "");
  }
  return out;
}

/**
 * SAME PLAN AS JUDGED (5 Dec 2026 recheck, A Player Mode): the panel judges the DRAFT, and the final plan may reuse a
 * draft's id for a different plan (draft t1 "pin board titled 'CEO morning routine'" became final t1 "BetterUp-leavers
 * page…"), so the lawyer's note on a cut Pinterest board read as "Noelle kept her plan over the lawyer's change" on the
 * BetterUp guides. An id judged as one plan and shipped as another is not shown: a different channel, or under a quarter
 * of the words in common. An id the draft lacks (a plan added after the panel) keeps the old behaviour.
 */
export function judgedSame(draftItem, finalItem) {
  if (!draftItem || !finalItem) return true;
  const ch = (x) => String(x?.channel ?? "").toLowerCase();
  if (ch(draftItem) && ch(finalItem) && ch(draftItem) !== ch(finalItem)) return false;
  const w = (x) => new Set(String(x?.what ?? x?.name ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((t) => t.length > 3));
  const a = w(draftItem), b = w(finalItem);
  if (!a.size || !b.size) return true;
  let n = 0; for (const t of a) if (b.has(t)) n++;
  return n / Math.min(a.size, b.size) >= 0.25;
}
const planItems = (plan) => new Map([...(plan?.orders ?? []), ...(plan?.tests ?? [])].filter((x) => x?.id).map((x) => [String(x.id), x]));

export function disagreements(verdicts, sided, nameOf = (id) => id, goesAhead = () => true, sameAsJudged = () => true) {
  const out = [], seen = new Map(), unanswered = [], silent = [];
  for (const [id, v] of Object.entries(verdicts ?? {})) {
    if (!v) { silent.push(id); continue; }
    if (v.verdict !== "CHANGE") continue;
    const mine = sided.filter((x) => x.with === id || x.against === id);
    if (!mine.length) unanswered.push(id);
    for (const x of mine) {
      // A side taken on a plan that did not go ahead decided nothing this week: it is not shown.
      if (!goesAhead(x.item)) continue;
      // The expert judged a different plan under this id (judgedSame): its note says nothing about what ships.
      if (!sameAsJudged(String(x.item).split(" ")[0])) continue;
      // An expert's change taken over Noelle's own draft is the panel doing its job, not a disagreement: not shown
      // (5 Dec 2026 review: 40 "went with the strategist over her own read. Accepted as proposed" lines).
      if (x.against === "own" || !x.against) continue;
      const key = `${x.item}|${x.with}`;
      if (!seen.has(key)) seen.set(key, { ...x, over: [] });
      if (x.against && !seen.get(key).over.includes(x.against)) seen.get(key).over.push(x.against);
    }
  }
  // Most important first: Noelle over the lawyer, then over the data expert, then the rest.
  const weight = (x) => (x.over.includes("risk") ? 0 : x.over.includes("data") ? 1 : 2);
  for (const x of [...seen.values()].sort((a, b) => weight(a) - weight(b))) {
    const why = sentence(x.why).split(" ").length >= 3 ? sentence(x.why) : ""; // "Taken." says nothing
    // Her own plan kept over an expert reads as what it is: she overruled that expert's change.
    const side = x.with === "own" ? `Noelle kept her plan over ${and(x.over.map((o) => `${passName(o)}'s`))} ${x.over.length === 1 ? "change" : "changes"}` : `Noelle went with ${passName(x.with)} over ${and(x.over.map(passName))}`;
    out.push(`${cap(nameOf(x.item))}: ${side}${why ? `. ${cap(why)}` : ""}`);
  }
  if (silent.length) out.unshift(`No answer from ${silent.map(passName).join(", ")}`);
  // A change pass Noelle took no named side on is not shown: code cannot tell an ignored change from one she simply did
  // (5 Dec 2026: "the Pinterest expert asked for changes Noelle did not answer" when she had cut Pinterest as it asked).
  return out;
}

/**
 * The card's whole text stays a short read per business (her Sunday read). 3000 since 5 Dec 2026, for the Channels line
 * she asked for and every disagreement she may push back on (review sr_mxajzhirrzii); 2500 before, 2200 until 5 Dec 2026: the final reviews asked
 * for every piece, both tests and every lawyer hold by name, and at 2200 the cap then hid a test and what was not read.
 */
export const CARD_MAX_CHARS = 3000;
/** A line longer than this is a paragraph, not a line: fitCard drops it whole (counted), never cuts it. */
export const LINE_MAX = 280;
const CARD_MAX_DISAGREEMENTS = 2;
const CARD_MAX_HELD = 4;
const READER_NOT_BUILT = /not built/i;

// ─── The card and her reply ─────────────────────────────────────────────────────────────────────────────────

/**
 * The FYI card (Simone's owner layout: happened, details, decide), in Simone's voice about Noelle. `test` marks it
 * TEST. Every plan is counted once in line 1 (goes ahead, a setup fault, the lawyer, refused, waiting on Scooter);
 * `currentBet` is the playbook's bet, said as the plan now when no strategy change went through.
 */
export function renderCard({ label, business, week, final, scorecard, shipped = [], verdicts, test = false, focus = null, currentBet = null, draft = null, channels = null }) {
  const T = test ? "TEST — " : "";
  const n = (k, w) => `${k} ${w}${k === 1 ? "" : "s"}`;
  // The business first, so an inbox list that cuts the subject still shows whose week it is (5 Dec 2026 review).
  // Pieces, not plans: a plan of 2 Blogger posts ships 2, so the count adds up against the list's "(2 of them)" (5 Dec 2026
  // review sr_mxajcn5tr010: "9 ship" over a list that held 12).
  const pieces = final.orders.reduce((k, o) => k + (Number(o.count) > 1 ? Number(o.count) : 1), 0);
  const subject = `${T}${label}: ${pieces} to ship, ${n(final.tests.length, "test")} · Noelle's week`;
  // Items by name, never by id: "o2 CTA" reads as the order's own words.
  const waiting = final.waitingOnScooter ?? [];
  const items = [...final.orders, ...final.tests, ...final.blocked, ...final.refused, ...waiting];
  const PLAIN = { strategy: "the strategy change", learned: "the Learned line", summary: "the summary line" };
  const nameOf = (item) => {
    const m = /^(\S+)\s*(.*)$/.exec(String(item ?? "")), it = items.find((x) => x.id === m?.[1] && (x.name || x.what));
    const name = it ? (it.name ? sentence(it.name) : sentence(it.what)) : PLAIN[m?.[1]];
    return name ?? (plainIds(item) || "a plan");
  };
  const ahead = new Set([...final.orders, ...final.tests].map((x) => x.id));
  const st = final.strategy ?? {};
  if (Object.keys(st).length) ahead.add("strategy");
  const goesAhead = (item) => ahead.has(/^(\S+)/.exec(String(item ?? ""))?.[1]);
  const faults = final.refused.filter((x) => setupFault(x.why));
  const others = final.refused.filter((x) => !faults.includes(x) && !PLAIN[x.id]);
  const blocked = final.blocked.filter((x) => !PLAIN[x.id]);
  // Every plan accounted for, once: the parts always add up to the total.
  const parts = [
    [pieces, (k) => `${k} ${k === 1 ? "ships" : "ship"} this week`],
    [final.tests.length, (k) => `${n(k, "test")} ${k === 1 ? "starts" : "start"}`],
    [faults.length, (k) => `${k} ${k === 1 ? "is" : "are"} held by a setup fault`],
    [blocked.length, (k) => `${k} ${k === 1 ? "is" : "are"} held by the lawyer`],
    [others.length, (k) => `${k} ${k === 1 ? "was" : "were"} refused`],
    [waiting.length, (k) => `${k} ${k === 1 ? "waits" : "wait"} on Scooter's yes`],
  ].filter(([k]) => k > 0).map(([k, f]) => f(k));
  const total = pieces + final.tests.length + faults.length + blocked.length + others.length + waiting.length;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  const faultCodes = [...new Set(faults.map((x) => setupFault(x.why)))];
  const faultSay = faults.length ? ` The setup fault: ${label}'s ${faultCodes.map((c) => SETUP_FAULTS[c].replace(/^its /, "")).join(", and ")}. ${FAULT_OWNER}.` : "";
  const happened = `${T}${label}, week of ${dayName(week)}. ${total ? `Noelle planned ${n(total, "thing")}: ${list}.` : "Noelle planned nothing this week."}${faultSay}`;

  const details = [];
  if (focus) details.push({ heading: "Why this week" }, cap(sentence(focus)));
  // The plan now: the bet in force and, when Noelle's edit to the playbook was held back, what was held and that it stops
  // no piece (5 Dec 2026 review sr_mxajcn5tr010: "held back the shift toward VA and divorce" read against VA pages shipping).
  // The playbook's bet is her own words and is never reworded in the brain; the card shows the plain pass's gloss of it
  // (`final.bet`, an internal label such as a group name read as a leak), or her words quoted when no gloss came back.
  const gloss = typeof final.bet === "string" && final.bet.trim() && final.bet !== currentBet ? final.bet : null;
  const bet = st.current_bet ? `The new bet: ${lead(st.current_bet)}` : gloss ? `The playbook's bet stands: ${lead(gloss).replace(/^./, (c) => c.toLowerCase())}` : currentBet ? `The playbook's bet stands: “${lead(currentBet)}”` : "";
  const nothing = final.orders.length + final.tests.length ? "" : "Nothing goes ahead this week";
  const refusedStrategy = final.refused.find((x) => x.id === "strategy") ?? final.blocked.find((x) => x.id === "strategy");
  const heldEdit = !Object.keys(st).length && refusedStrategy ? (() => {
    // The expert's reason says what it held back (the panel judged the draft); a reason that does not name its expert gets the name in front.
    const why = cap(sentence(String(refusedStrategy.why).replace(/^the data expert held it back as too small a sample:\s*/i, "")));
    // Its own sentence, so the reason keeps its own capital (5 Dec 2026 render: "sample: noelle proposed").
    // The proposal first, then the ruling (review sr_mxak7caibz5d).
    const who = /\b(data expert|lawyer)\b/i.test(why) ? "" : final.blocked.includes(refusedStrategy) ? " The lawyer held this edit to the playbook back." : " The data expert held this edit to the playbook back as too small a sample.";
    return `${why}.${who} Every piece below ships either way`;
  })() : null;
  const planNow = [[nothing, bet].filter(Boolean).join(". "), heldEdit].filter(Boolean);
  if (planNow.length) details.push({ heading: "The plan now" }, ...planNow);
  details.push({ heading: "Shipped last week" }, ...(shipped.length ? shipped.map((x) => cap(sentence(x))) : ["Nothing recorded yet: this is the first weekly run"]));
  // The longest line that fits: with its source, then without, then by its short name (never cut).
  const fit = (...tries) => tries.find((l) => l.length <= LINE_MAX) ?? tries.at(-1);
  // Every piece by its short name, one line each (the count in line 1 is the count here); a short list also says what.
  const few = final.orders.length <= 3;
  details.push({ heading: `Ships in the week of ${dayName(week)}` }, ...(final.orders.length ? final.orders.map((o) => {
    const name = cap(nameOf(o.id)), many = o.count > 1 ? ` (${o.count} of them)` : "", what = cap(sentence(o.what));
    return few && what !== name ? fit(`${name}${many}: ${what}`, `${name}${many}`) : `${name}${many}`;
  }) : ["Nothing"]));
  details.push({ heading: "Tests" }, ...(final.tests.length ? final.tests.map((t) => {
    const tail = `. ${cap(sentence(t.win))}. Noelle reads the result on ${dayName(t.read_on)}`;
    return fit(`${cap(nameOf(t.id))}${tail}`, `${cap(nameOf(t.id))}. Noelle reads the result on ${dayName(t.read_on)}`);
  }) : ["No test this week"]));
  const plain = (l) => String(l).replace(/\bSequoia's\b/g, "your");
  const read = scorecard.sources.filter((x) => x.read), unread = scorecard.sources.filter((x) => !x.read);
  const notBuilt = unread.filter((x) => READER_NOT_BUILT.test(String(x.why ?? ""))), failed = unread.filter((x) => !notBuilt.includes(x));
  const rivalsRead = scorecard.rivals.filter((r) => r.read), rivalsNot = scorecard.rivals.filter((r) => !r.read);
  details.push({ heading: "What Noelle read" },
    read.length ? and(read.map((x) => readCount(x.id, x.n) ?? `${plain(x.label)} (${x.n})`)) : "Nothing could be read",
    // A source that failed says what happens next and what it means for the plan (5 Dec 2026 review sr_mxajcn5tr010):
    // the plan is made only from what was read, and every Sunday run reads every source again.
    ...(failed.length ? [failedLine(failed.map((x) => SOURCE_NAME[x.id] ?? plain(x.label)), failed.map((x) => Boolean(SOURCE_NAME[x.id])))] : []),
    ...(notBuilt.length ? [`${notBuilt.length} other ${notBuilt.length === 1 ? "source" : "sources"} (${notBuilt.length > 2 ? "such as " : ""}${and(notBuilt.slice(0, 2).map((x) => READ_WORDS[x.id]?.[1] ?? plain(x.label)))}) can't be read yet: no reader is built for ${notBuilt.length === 1 ? "it" : "them"}`] : []),
    ...(failed.length || notBuilt.length ? [`The plan uses only what was read${failed.length ? `, and Noelle tries the ${failed.length === 1 ? "one that failed" : "ones that failed"} again next Sunday` : ""}`] : []),
    ...(scorecard.rivals.length ? [`Rivals checked: ${rivalsRead.length ? and(rivalsRead.map((r) => r.name)) : "none"}${rivalsNot.length ? `; could not read ${and(rivalsNot.map((r) => r.name))}` : ""}`] : []));
  // A strategy change that went through says what changed; one that was held back is said under "The plan now".
  if (Object.keys(st).length) details.push({ heading: "Strategy" }, ...(st.learned ?? []).map((l) => `Learned: ${sentence(l)}`), ...(st.channels ? [`Channels: ${sentence(st.channels)}`] : []), ...(st.why ? [`Why: ${sentence(st.why)}`] : []));
  const learnedRefused = final.refused.find((x) => x.id === "learned");
  if (learnedRefused) details.push(`A Learned line was held back: ${sentence(String(learnedRefused.why).replace(/^the data expert held it back as too small a sample:\s*/, ""))}`);
  const drafted = planItems(draft), finalItems = planItems(final);
  const dis = disagreements(verdicts, final.sided, nameOf, goesAhead, (id) => judgedSame(drafted.get(id), finalItems.get(id)));
  // The first few that fit a phone line; the rest are counted, never cut.
  const shown = dis.filter((l) => l.length <= LINE_MAX).slice(0, CARD_MAX_DISAGREEMENTS);
  if (dis.length > shown.length) shown.push(SIDES_NOTE(dis.length - shown.length));
  // The channels in force, as a statement (never a question: channels are Noelle's call, her ruling 5 Dec 2026): what is
  // locked and what changed this week and why, through the channel lock's own words (channelLock.mjs lockStatement).
  if (channels?.channels?.length) {
    const names = Object.fromEntries(channels.channels.map((c) => [c.channel, channelWords(c.channel)]));
    const since = (() => { const d = new Date(`${week}T12:00:00Z`); if (Number.isNaN(d.getTime())) return "0000-00-00"; d.setUTCDate(d.getUTCDate() - 7); return d.toISOString().slice(0, 10); })();
    const said = lockStatement(channels, since, names, { whys: false }).replace(/^[^:]+:\s*/, "").replace(/ Changed: nothing this week\.$/, " Nothing changed this week.");
    details.push({ heading: "Channels" }, cap(said).replace(/\.$/, ""));
  }
  details.push({ heading: "Where the experts disagreed" }, ...(shown.length ? shown : ["No disagreement on anything that goes ahead"]));
  if (final.newChannels?.length) details.push({ heading: "New channels and accounts (Noelle's call)" }, `Opened ${final.newChannels.join(", ")}`);
  if (waiting.length) details.push({ heading: "Waiting on Scooter" }, ...waiting.map((x) => `${cap(sentence(x.what))}: waiting on Scooter's yes`));
  if (blocked.length || others.length) {
    // One line per reason (the same refusal on eight plans is one line), at most CARD_MAX_HELD lines.
    const byWhy = new Map();
    for (const [kind, lst] of [["held by the lawyer", blocked], ["refused", others]]) for (const x of lst) { const k = `${kind}. ${cap(sentence(String(x.why).replace(CODE_RE, "")))}`; byWhy.set(k, [...(byWhy.get(k) ?? []), x.id]); }
    const held = [...byWhy].map(([why, ids]) => `${cap(ids.map(nameOf).join("; "))}, ${why}`);
    const fits = held.filter((l) => l.length <= LINE_MAX).slice(0, CARD_MAX_HELD);
    details.push({ heading: "Held back" }, ...fits, ...(held.length > fits.length ? [CUT_NOTE(held.length - fits.length)] : []));
  }
  // A stop in plain words (its code and business prefix off); the setup fault is already said in line 1.
  const stops = [...scorecard.stops, ...final.stops].filter((l) => !/\[SETUP_FAULT\]/.test(l)).map((l) => cap(String(l).replace(/^NAMED STOP \[[A-Z0-9_]+\]\s*/, "").replace(/^[a-z0-9-]+:\s*/, "")));
  if (stops.length) details.push({ heading: "Stopped" }, ...stops);
  // Her reply sits by the sign-off, not as a one-line section (5 Dec 2026 review sr_mxajcn5tr010).
  const footer = `Reply to push back: your words go into ${label}'s notes as you wrote them, and Noelle's next run follows them.`;
  const decide = [...final.needsHer.map((x) => `Your yes (${x.kind || "your call"}): ${sentence(x.ask)}`), ...(final.clicks ?? []).map((c) => `One click: ${c}`)];
  return typeset(fitCard({ subject, happened, details, decide, footer }));
}

/**
 * "Came back empty or failed: …" kept under LINE_MAX (a longer line is dropped whole by fitCard, and the reader lost
 * every name). Our own records (results, bets, notes) are named first; the rest are named while they fit, then counted.
 */
export function failedLine(names, ours = []) {
  const order = [...names.filter((_, i) => ours[i]), ...names.filter((_, i) => !ours[i])];
  const head = "Came back empty or failed: ";
  if ((head + and(order)).length <= LINE_MAX) return head + and(names);
  for (let k = order.length - 1; k >= 1; k -= 1) {
    const l = `${head}${order.slice(0, k).join(", ")} and ${order.length - k} more`;
    if (l.length <= LINE_MAX) return l;
  }
  return `${head}${order.length} sources`;
}

/** Which sections give up lines first when a card is over CARD_MAX_CHARS ("Why this week", the plan, the tests and the asks are never trimmed). */
const TRIM_FIRST = ["Where the experts disagreed", "What Noelle read", "Stopped", "Shipped last week", "Strategy", "New channels and accounts (Noelle's call)", "Waiting on Scooter", "Held back", "Ships in the week"];
/** Tests are never trimmed: line 1 and the subject count them, so each is named (5 Dec 2026 review). A cut says what it cut. */
const CUT_NOTE = (n, what = n === 1 ? " line" : " lines") => `${n} more${what} not shown`;
/** A section's own words for what it left out (a bare count of disagreements read as alarm, 5 Dec 2026 review). */
const SIDES_NOTE = (n) => `And ${n} more where Noelle took one expert's side over another`;
const noteFor = (heading, n, empty) => (heading === "Where the experts disagreed" ? SIDES_NOTE(n) : empty ? `${n} ${n === 1 ? "line" : "lines"} not shown` : CUT_NOTE(n));
const MORE_RE = /^(?:And )?(\d+) more\b/;

/**
 * The whole card (cardText) is held to CARD_MAX_CHARS. First every line over LINE_MAX is dropped whole (never cut with
 * "…"); then lines come off the end of the least-needed section first, each section keeping its first line and saying
 * how many it lost; then the asks, keeping a count; then whole sections by name.
 */
export function fitCard(card, max = CARD_MAX_CHARS) {
  const sections = [];
  for (const d of card.details) if (typeof d === "string") sections.at(-1)?.lines.push(d); else sections.push({ heading: d.heading, lines: [], cut: 0 });
  const rank = (h) => { const i = TRIM_FIRST.findIndex((t) => h.startsWith(t)); return i < 0 ? TRIM_FIRST.length : i; };
  for (const s of sections) {
    if (rank(s.heading) >= TRIM_FIRST.length) continue;
    const keep = s.lines.filter((l) => l.length <= LINE_MAX);
    s.cut += s.lines.length - keep.length; s.lines = keep;
  }
  const order = [...sections].sort((a, b) => rank(a.heading) - rank(b.heading));
  let decide = [...card.decide], asksCut = 0;
  const build = () => ({ ...card, details: sections.flatMap((x) => [{ heading: x.heading }, ...x.lines, ...(x.cut ? [noteFor(x.heading, x.cut, !x.lines.length)] : [])]), decide: [...decide, ...(asksCut ? [CUT_NOTE(asksCut, asksCut === 1 ? " ask" : " asks")] : [])] });
  let out = build();
  while (cardText(out).length > max) {
    const s = order.find((x) => sections.includes(x) && rank(x.heading) < TRIM_FIRST.length && x.lines.length > 1);
    if (s) { const l = s.lines.pop(); s.cut += Number(MORE_RE.exec(l)?.[1] ?? 1); }
    else if (decide.length > 1) { decide.pop(); asksCut += 1; }
    else { const gone = order.find((x) => sections.includes(x) && rank(x.heading) < TRIM_FIRST.length); if (!gone) break; sections.splice(sections.indexOf(gone), 1); }
    out = build();
  }
  return out;
}

/** Plain text of a card (the dry run's file, the test's reading). */
export function cardText(card) {
  return [card.subject, "", card.happened, "", ...card.details.map((d) => (typeof d === "string" ? `- ${d}` : `\n## ${d.heading}`)), ...(card.decide.length ? ["", "## Needs you", ...card.decide.map((d) => `- ${d}`)] : []), ...(card.footer ? ["", card.footer] : [])].join("\n");
}

/**
 * One kind of quote mark on a card (5 Dec 2026 review sr_mxajcn5tr010: straight single quotes beside curly doubles). A
 * quoted span, straight single or double, becomes curly doubles (an apostrophe stays as it is). Structure only:
 * a quote opens after a space or bracket and closes before a space, punctuation or the end.
 */
export function quotes(text) {
  return String(text)
    .replace(/(^|[\s(\[])'((?:[^'\n]|(?<=\w)'(?=\w))+?)'(?=[\s.,;:!?)\]]|$)/g, "$1“$2”")
    .replace(/(^|[\s(\[])"([^"\n]+?)"(?=[\s.,;:!?)\]]|$)/g, "$1“$2”");
}
const typeset = (card) => ({ ...card, happened: quotes(card.happened), details: card.details.map((d) => (typeof d === "string" ? quotes(d) : d)), decide: card.decide.map(quotes), ...(card.footer ? { footer: quotes(card.footer) } : {}) });

/**
 * Her reply to a card → { business, words } or null. The business comes from the card's subject, "<label>: N to ship,
 * N tests · Noelle's week" (or the older "Noelle's week: <label>, N pieces to ship, N tests") (structure, not meaning: the mail layer strips brackets from her subjects, so the label is
 * the tag), matched against `businesses` [{ key, label }]; her words are what she wrote above the quoted card.
 */
export const CARD_SUBJECT_RE = /^(?:(?:re|aw|fwd?)\s*:\s*)*(?:TEST\s*[—–-]\s*)?(.+?): \d+ to ship, \d+ tests?[\s·|-]*Noelle's week\b/i;
/** The subject before 5 Dec 2026 ("Noelle's week: <label>, N pieces to ship, N tests"): a reply to an older card still files. */
export const CARD_SUBJECT_OLD_RE = /Noelle's week: (.+?), \d+ pieces? to ship, \d+ tests?\b/;
export function replyNote({ subject, body }, businesses = []) {
  const subj = String(subject ?? "").replace(/[\u2018\u2019]/g, "'").trim();
  const m = CARD_SUBJECT_RE.exec(subj) ?? CARD_SUBJECT_OLD_RE.exec(subj);
  const name = m?.[1]?.trim().toLowerCase();
  const hit = name ? businesses.find((x) => String(x.label ?? "").toLowerCase() === name || String(x.key ?? "") === name) : null;
  if (!hit) return null;
  const lines = String(body ?? "").replace(/\r\n?/g, "\n").split("\n");
  const cut = lines.findIndex((l) => /^\s*>/.test(l) || /^On .+wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()));
  const words = (cut < 0 ? lines : lines.slice(0, cut)).join("\n").trim();
  return words ? { business: hit.key, words } : null;
}

/**
 * Scooter's address, read from the friends brain's Settled decisions (never hard-coded): the first line there that
 * names Scooter and carries an email address. → the address, or null (the items then stay held and the card says so).
 */
export function scooterAddress(friendsMd) {
  const settled = /^## Settled decisions\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(String(friendsMd ?? ""))?.[1] ?? "";
  for (const line of settled.split("\n")) if (/\bScooter\b/i.test(line)) { const m = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(line); if (m) return m[0]; }
  return null;
}
/** The tail of Noelle's email to Scooter's subject; his reply keeps it ("Re: Top Barz: 2 post ideas for the week of 7 Dec. Yes, no or changes?"). */
export const SCOOTER_SUBJECT = "Yes, no or changes?";
const SCOOTER_RE = /^(?:(?:re|aw|fwd?)\s*:\s*)*(?:TEST(?:\s*[—–-]\s*|\s+))?(.+?): (\d+) post ideas? for (?:the week of \d{1,2} [A-Z][a-z]{2}|this week)\. Yes, no or changes\?\s*$/i;
/** The subject before 5 Dec 2026 ("<label>: N plans for this week, yours to say yes to"): his reply to an older email still files. */
const SCOOTER_OLD_RE = /^(?:(?:re|aw|fwd?)\s*:\s*)*(.+?): (\d+) (?:plans?|thing\(s\)) for this week, yours to say yes to\s*$/i;
/** Is this the subject of Noelle's email to Scooter (new or old)? The Worker's intake routes on it. */
export const isScooterSubject = (subject) => { const s = String(subject ?? "").trim(); return SCOOTER_RE.test(s) || SCOOTER_OLD_RE.test(s); };
/**
 * Scooter's reply to Noelle's held-items email → { label, words } or null. Code checks only structure and identity: the
 * sender is the address in the friends brain's Settled decisions, the subject is that email's, and he wrote words above
 * the quote. What his words mean (yes to all, yes to some, no) is read by Noelle's next run from the filed note.
 */
export function scooterReply({ from, subject, body }, friendsMd) {
  const address = scooterAddress(friendsMd);
  if (!address || String(from ?? "").trim().toLowerCase() !== address.toLowerCase()) return null;
  const subj = String(subject ?? "").trim();
  const m = SCOOTER_RE.exec(subj) ?? SCOOTER_OLD_RE.exec(subj);
  if (!m) return null;
  const lines = String(body ?? "").replace(/\r\n?/g, "\n").split("\n");
  const cut = lines.findIndex((l) => /^\s*>/.test(l) || /^On .+wrote:\s*$/.test(l.trim()) || /^-{2,}\s*Original Message/i.test(l.trim()));
  const words = (cut < 0 ? lines : lines.slice(0, cut)).join("\n").trim();
  return words ? { label: m[1].trim(), items: Number(m[2]), words } : null;
}

/**
 * THE PLAIN-WORDS PASS (5 Dec 2026, review sr_mxaftwy2ixet): the model's own words reach the card and Scooter's email
 * only after one model rewrite into short whole plain sentences (meaning is the model's job). Code keeps it honest:
 * the same count back, no item code, no number that was not in the original, nothing over PLAIN_MAX. A line that fails
 * any of these keeps its original words (item codes still taken out by plainIds), so a failed pass never blanks a card.
 * A setup-fault refusal keeps its words: its stop code is how the card counts it.
 */
export const PLAIN_MAX = 200;
export const PLAIN_SCHEMA = Object.freeze({ type: "object", required: ["lines"], properties: { lines: { type: "array", items: { type: "string" } } } });
const PLAIN_FIELDS = [["orders", ["what"]], ["tests", ["what", "win"]], ["blocked", ["what", "why"]], ["refused", ["what", "why"]], ["sided", ["why"]], ["needsHer", ["ask"]], ["waitingOnScooter", ["what"]]];
/** Lists whose items the card names: each also gets a short name (NAME_MAX), so a line about it stays a line. */
const NAMED = ["orders", "tests", "blocked", "refused", "waitingOnScooter"];
export const NAME_MAX = 60;
/**
 * Where a line sits on the card, told to the model with it (5 Dec 2026 reviews): a piece's words follow its short name, so
 * they never open on its kind ("guide: Guide …"); a test's win is followed by its read date, so it names no other time span
 * and nothing done to the winner afterwards ("in 4 weeks … doubled in week 4 … reads it on 14 Jan").
 */
const HINTS = Object.freeze({
  "orders.what": () => "FOLLOWS THE PLAN'S SHORT NAME: never open with what kind of thing it is (guide, page, post, listing); open with its title or what it does",
  "tests.win": (t) => `A TEST'S WIN, READ ON ${dayName(t.read_on)}: say only what counts as a win and any condition on it; no time span or week number of its own (the card adds the read date), nothing done to the winner afterwards, and nothing that is only recorded and does not decide it. A condition another plan of this week meets names that plan by what it is and says Noelle's team does it, so the owner never wonders whether it is hers`,
  "blocked.why": () => "WHY A PLAN IS HELD (the card puts the plan's name first, so never repeat it): one sentence of at most 120 characters saying what is wrong, naming it (a rival's name or mark by name), and what would let it go ahead; when another held plan has the same reason, say only what differs",
  "refused.why": (x) => (x.id === "strategy"
    ? "WHY NOELLE'S PROPOSED EDIT TO THE PLAYBOOK (its bet and notes, not this week's pieces) WAS HELD: two short plain sentences, the first saying what Noelle thinks and proposed, the second why the expert says it waits; no insider words such as \"a read\" or \"a sample\"; never call it a shift away from or toward pages that still ship"
    : "WHY A PLAN IS HELD (the card puts the plan's name first, so never repeat it): one sentence of at most 120 characters saying what is wrong, naming it, and what would let it go ahead; when another held plan has the same reason, say only what differs"),
  "sided.why": (x) => `WHY NOELLE TOOK ONE EXPERT'S SIDE ON ${String(x.item ?? "").split(/\s/)[0] || "A PLAN"} (see PLANS): say in plain words what was decided about that plan, naming every page, post or search it means (never "that page", "both searches" or "they"); call something tested only if it is one of the t-coded tests in PLANS; at most 120 characters`,
  "waitingOnScooter.what": () => "AN IDEA SCOOTER IS ASKED TO SAY YES TO: keep every date, time, price and name it gives, so he can answer from the email alone",
  bet: () => "THE OWNER'S OWN BET FROM HER PLAYBOOK: one short plain sentence of what the bet is (what gets made, and for whom), keeping its meaning; leave out its number, floor and dates (the card shows the plan's own), and internal labels such as a group name in brackets; never open with \"bet\" or \"your bet\"",
});
/** Every model-written string of a decided week: [{ at: [list, index, field] | ["strategy", key, index], text }]. */
export function plainTargets(final) {
  const out = [];
  for (const [list, fields] of PLAIN_FIELDS) (final[list] ?? []).forEach((x, i) => {
    if (list === "refused" && setupFault(x.why)) return;
    for (const f of fields) if (typeof x?.[f] === "string" && x[f].trim()) out.push({ at: [list, i, f], text: x[f], ...(HINTS[`${list}.${f}`] ? { hint: HINTS[`${list}.${f}`](x) } : {}) });
    if (NAMED.includes(list) && typeof x?.what === "string" && x.what.trim()) out.push({ at: [list, i, "name"], text: x.what, name: true });
  });
  // Her playbook's bet, when the run carries it (`final.bet`): glossed for the card, never written back to the brain.
  if (typeof final.bet === "string" && final.bet.trim()) out.push({ at: ["bet", null, null], text: final.bet, hint: HINTS.bet() });
  const st = final.strategy ?? {};
  (st.learned ?? []).forEach((l, i) => out.push({ at: ["strategy", "learned", i], text: l }));
  for (const k of ["current_bet", "channels", "why"]) if (typeof st[k] === "string" && st[k].trim()) out.push({ at: ["strategy", k, null], text: st[k] });
  return out;
}
/** The week's plans by code, for the model's understanding only, so a line that says "o9" or "t1's control" can name it. */
export function plainGlossary(final) {
  return NAMED.flatMap((list) => (final?.[list] ?? []).filter((x) => x?.id && typeof x.what === "string" && !PLAIN_SKIP.has(x.id)).map((x) => `${x.id} = ${clipWhole(x.what.replace(/\s+/g, " ").trim(), 140)}`));
}
const PLAIN_SKIP = new Set(["strategy", "learned", "summary"]);
export const plainPrompt = (targets, final = null) => ({
  instruction: `Rewrite each line below for a busy business owner reading on a phone. Each line becomes ONE complete plain sentence of at most 160 characters. Keep every number, name and quoted title exactly as written; write every date as day and short month (7 Dec, 14 Jan 2027); add no fact. Take out item codes such as o2 or t1 (say what the item is instead), internal words such as fixture, roster, schema, pass, engine, board, JSON or a stop code, and insider shorthand a newcomer would not know (say it plainly or leave it out). A name is a few plain words for what the plan makes, never a verb phrase that repeats its sentence, and never a count (the card adds how many). Each line is read alone: never point to another line ("as above", "same reason"); say the reason itself. Call the reviewers by these names only: ${Object.values(PASS_NAME).filter((x) => x !== "her own read").join(", ")}, and a channel's reviewer as "the <channel> expert". Name an internal program or offer (such as "Founding 100") only with a few words saying what it is, or leave it out. Where a line points at something it does not name (an item code, "that page", "both searches", "they"), name it from the plans listed under PLANS, or leave that part out. Put a title or quoted words in double quotes. Begin each answer with its line's number and a full stop, as the lines below are numbered. Answer JSON {\"lines\": [...]}, the same number of lines in the same order.`,
  source: (() => { const g = final ? plainGlossary(final) : []; return g.length ? `PLANS (for understanding only; never print a code):\n${g.join("\n")}\n\nLINES:\n` : ""; })() + targets.map((t, i) => `${i + 1}. ${t.name ? "[NAME ONLY: answer with a short name for this plan, at most 6 words, in plain word order, as the page or post would be titled for a customer; work no customer sees is named as what it fixes, such as \"Fix to our search data\"; a summary or copy names what it summarizes; never a rival's name or mark, and never a name close to another plan's] " : ""}${t.hint ? `[${t.hint}] ` : ""}${t.text.replace(/\s+/g, " ").trim()}`).join("\n"),
});
const NUMS = (s) => String(s).match(/\d+(?:[.,]\d+)*/g) ?? [];
/** The model's answer → the rewrite of each target, or its original when the rewrite fails a check. */
export function readPlain(text, targets) {
  let lines = null;
  try { lines = JSON.parse(String(text ?? "").replace(/^```(?:json)?\s*|\s*```$/g, ""))?.lines; } catch { lines = null; }
  const ok = Array.isArray(lines) && lines.length === targets.length;
  const kept = [];
  const out = targets.map((t, i) => {
    // An answer that carries a number must carry its own line's (5 Dec 2026 render: one answer slipped a line, and a
    // name landed where a reason belonged); it then keeps its original words.
    const raw = ok && typeof lines[i] === "string" ? lines[i].replace(/\s+/g, " ").trim() : "";
    const num = /^(\d+)\.\s+/.exec(raw);
    const l = num && Number(num[1]) !== i + 1 ? "" : raw.slice(num ? num[0].length : 0);
    const have = new Set(NUMS(t.text));
    const fine = l && l.length <= (t.name ? NAME_MAX : PLAIN_MAX) && !/\b[ot]\d{1,2}\b/.test(l) && !/fixture/i.test(l) && NUMS(l).every((x) => have.has(x));
    if (!fine) kept.push(i);
    return fine ? l : t.name ? null : t.text;
  });
  return { lines: out, kept, read: ok };
}
/** The week with each target's words replaced (a copy; final.json keeps what was decided). */
export function applyPlain(final, targets, lines) {
  const f = JSON.parse(JSON.stringify(final));
  targets.forEach((t, i) => {
    const [a, b, c] = t.at;
    if (lines[i] === null) return; // a name that failed its check: the card names the plan by its first sentence
    if (a === "bet") { f.bet = lines[i]; return; }
    if (a === "strategy") { if (c === null) f.strategy[b] = lines[i]; else f.strategy[b][c] = lines[i]; } else f[a][b][c] = lines[i];
  });
  return f;
}
