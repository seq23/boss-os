/**
 * THE AI ANSWERS LOOP, PURE RULES (her ask, 22 Nov 2026: "build the ai visibility loop"; weekly by her yes).
 *
 * Once a week the Mac duty `ai-visibility` (scripts/ops/ai-visibility.sh) has a locked Claude session
 * read OpenSEO's weekly run for each selling site through the openseo plugin (10 read-only tools:
 * scripts/ops/ai-visibility-permissions.json). The session prints one JSON block per site, over many
 * turns; those blocks are read from the run's own event stream (`sessionTranscript`: every assistant
 * text block, in order), never from the run's final message alone, which carries only its last turn
 * (24 Nov 2026: two runs in a row read 0 sites because the blocks were printed in earlier turns).
 * This file is the ONE reading of that block, used twice so the two sides cannot disagree:
 *   - on the Mac (scripts/ops/ai-visibility-report.mjs), with the site's fetched sitemap, so an OWN page
 *     is one of that site's engine question pages (A3);
 *   - in the Worker (src/worker/boss/growth/aiAnswers.ts), which stores it and never trusts the Mac's
 *     arithmetic: every count is recomputed here from the observations.
 *
 * RULE 0 SHAPES. A site that cannot be read is `not_read` with a NAMED STOP (never 0, never "no
 * misses"): OpenSEO down, out of credits, the plugin missing, no answers, a run older than 8 days,
 * a short read (fewer observations than prompts × engines), or counts that do not add up to
 * OpenSEO's own summary. A model reply that is not this shape is that site's `OPENSEO_BAD_REPLY`.
 *
 * PRIVACY. Rows keep prompts (ours, neutral, no names) and DOMAINS only: never the AI answer's text.
 */

export const ENGINES = Object.freeze(["chatgpt", "gemini", "google_ai_overview"]);
export const LANES = Object.freeze(["own", "claim", "earn", "contest"]);
/** After MAX_FIX_ATTEMPTS fixes that did not get us cited, a miss moves on (contest is the last lane). */
export const NEXT_LANE = Object.freeze({ own: "claim", claim: "earn", earn: "contest", contest: null });
export const MAX_FIX_ATTEMPTS = 2;
/** A week older than this is not this week's: the scoreboard says "not read", never last week's number. */
export const WEEK_MAX_AGE_DAYS = 8;
/** Under this share of the expected answers collected, the run is too thin to count (OPENSEO_NO_ANSWERS). */
export const MIN_COMPLETED_SHARE = 0.75;
/** At most this many prompts a site (her plan: 10-15). */
export const MAX_PROMPTS = 15;
/** Her plan was ~432 credits a week (6 sites × 12 prompts × 3 engines × 2); 500 was the hard stop (A8). 600 since 5 Dec 2026:
 * eight sites (We Keep You Spry, then billionairehighperformancecoach.com as aplayermode.com's sister, her ruling "whatever
 * we do for apm we should do fir it") come to ~564 a week, inside her 10,000-credit monthly OpenSEO plan (spry brain, 18 Nov). */
export const OVER_PLAN_CREDITS = 600;

/** The named stops a site's week can end on. Every one is "not read". */
export const STOPS = Object.freeze({
  OPENSEO_UNREACHABLE: "OpenSEO could not be reached",
  OPENSEO_CREDITS: "OpenSEO is out of credits",
  PLUGIN_NOT_LOADED: "the OpenSEO tools did not load in the reading session",
  OPENSEO_NOT_REACHED: "the reading session never made a successful OpenSEO call, so anything it printed would be a guess",
  OPENSEO_NO_TRACKER: "OpenSEO has no answer tracker for this site",
  OPENSEO_NO_ANSWERS: "OpenSEO collected too few answers this week",
  OPENSEO_NOT_YET: "OpenSEO's newest weekly run is not in yet",
  OPENSEO_SHORT_READ: "the reading session did not read every answer",
  OPENSEO_BAD_REPLY: "the reading session's reply for this site was not usable",
  SITE_MISSING: "the reading session did not report this site",
  OPENSEO_STASH_UNREAD: "the run's own copy of OpenSEO's results could not be read, so code could not build the week",
  LOOP_CONFIG_UNREAD: "the site's search-loop settings could not be read, so its own pages cannot be checked",
  SITEMAP_UNREAD: "the site's sitemap could not be read, so its own pages cannot be checked",
});

/**
 * The eight selling sites (We Keep You Spry added 5 Dec 2026, a focus bet with no AI answer tracking until then;
 * billionairehighperformancecoach.com the same day, aplayermode.com's sister site and its own Search Loop): host → business (the scoreboard and roster key) and whether the site runs
 * the search loop (it then reads its OWN misses through GET ai-misses). A Player Mode now has its own
 * config and ledger in the shared marketing repo; never use the BHPC config for A Player Mode.
 */
export const AI_SITES = Object.freeze({
  "porchandparty901.com": Object.freeze({ business: "porch-and-party", repo: "p-n-p", loop: true, names: Object.freeze(["Porch & Party", "Porch and Party"]) }),
  "approvalprep.com": Object.freeze({ business: "approvalprep", repo: "approvalprep", loop: true, names: Object.freeze(["ApprovalPrep", "Approval Prep"]) }),
  "weddingplannerfree.com": Object.freeze({ business: "dream-wedding", repo: "dream-wedding-builder", loop: true, names: Object.freeze(["Wedding Planner Free", "Dream Wedding Builder"]) }),
  "keepmyproof.com": Object.freeze({ business: "keepmyproof", repo: "keepmyproof", loop: true, names: Object.freeze(["KeepMyProof", "Keep My Proof"]) }),
  "peacebestillapp.com": Object.freeze({ business: "peace-be-still", repo: "peace-be-still", loop: true, names: Object.freeze(["Peace Be Still"]) }),
  "aplayermode.com": Object.freeze({ business: "a-player-mode", repo: "sprylabs-hpc-site", loop: true, configFile: "search-loop.aplayermode.config.json", names: Object.freeze(["A Player Mode"]) }),
  "billionairehighperformancecoach.com": Object.freeze({ business: "a-player-mode", repo: "sprylabs-hpc-site", loop: true, names: Object.freeze(["Billionaire High Performance Coach"]) }),
  "wekeepyouspry.com": Object.freeze({ business: "we-keep-you-spry", repo: "WKYS", loop: true, names: Object.freeze(["We Keep You Spry"]) }),
});

/**
 * WHAT EACH SITE DOES, ONE ROW PER CAPABILITY (her Saved Links gem 4, 5 Dec 2026: "visibility per capability, not only
 * per brand"). The reading session tags every tracked question with one of these ids; code counts named, recommended
 * and cited per capability. A capability no question is tagged with is "no question tracked", never 0% or 100%: it
 * says which thing the site does has no buyer question watched at all. Written from each site's search-loop topics
 * (5 Dec 2026); a new capability is a line here, never a model's guess.
 */
const cap = (id, label) => Object.freeze({ id, label });
export const AI_CAPABILITIES = Object.freeze({
  "porchandparty901.com": Object.freeze([cap("porch-decor", "Seasonal porch decorating"), cap("party-decor", "Party, birthday and shower decor setup"),
    cap("hotel-room-decor", "Hotel room decor"), cap("grazing-tables", "Grazing tables"), cap("game-rentals", "Party game rentals"), cap("office-party", "Office and holiday party decor")]),
  "approvalprep.com": Object.freeze([cap("dispute-letters", "Credit dispute letters you send yourself"), cap("credit-repair-alternative", "An alternative to credit repair companies"),
    cap("application-letters", "Letters for loans and rentals (explanation, employment, landlord)")]),
  "weddingplannerfree.com": Object.freeze([cap("free-planner", "A free wedding planner instead of hiring one"), cap("checklists-timelines", "Wedding checklists and day-of timelines"),
    cap("guests-seating", "Guest list and seating chart"), cap("small-diy-weddings", "Micro, backyard and DIY weddings")]),
  "keepmyproof.com": Object.freeze([cap("divorce-custody", "Divorce and co-parenting records"), cap("work-records", "Workplace and unpaid-wage proof"),
    cap("va-claims", "VA disability claim evidence"), cap("estate-records", "Estate and executor records"), cap("move-in-out", "Move-in and move-out proof"),
    cap("private-vault", "A private vault for papers and photos")]),
  "peacebestillapp.com": Object.freeze([cap("sleep-scripture", "Bedtime scripture, prayers and stories"), cap("bible-chat", "Bible chat and an AI Bible"),
    cap("anxiety-calm", "Verses and calm for anxiety"), cap("black-bible-history", "Black history and people in the Bible"), cap("mindset", "Mindset and daily declarations")]),
  "aplayermode.com": Object.freeze([cap("ai-coach", "The AI chat you use, set up as a coach"), cap("focus", "Beating procrastination and task paralysis"),
    cap("founder-load", "Founder burnout and mental load"), cap("accountability", "An accountability partner")]),
  // aplayermode.com's sister site (her ruling: BHPC mirrors A Player Mode), framed for high performers.
  "billionairehighperformancecoach.com": Object.freeze([cap("high-performance-coach", "An AI high-performance coach"), cap("focus", "Focus and deep work for high performers"),
    cap("founder-load", "Founder burnout and mental load"), cap("accountability", "An accountability partner")]),
  "wekeepyouspry.com": Object.freeze([cap("ai-blueprint", "A personal AI plan (the Blueprint)"), cap("ai-business-case", "AI business case and ROI"),
    cap("team-workflows", "AI for a department's workflows"), cap("solo-ai", "AI for solopreneurs and personal admin")]),
});
export const NO_LOOP_NOTE = "no search loop on this host";

const DAY_MS = 86_400_000;

/** An OpenSEO tool, by its plugin name (mcp__plugin_openseo_openseo__whoami and the like). */
export const OPENSEO_TOOL_RE = /^mcp__plugin_openseo_openseo__/;

/** Each line of a stream-json run, parsed; a line that is not JSON is `{ raw }` (ai-run's own NAMED STOP lines). */
function streamEvents(stream) {
  const out = [];
  for (const line of String(stream ?? "").split("\n")) {
    if (!line.trim()) continue;
    let e;
    try { e = JSON.parse(line); } catch { out.push({ raw: line }); continue; }
    out.push(e && typeof e === "object" ? e : { raw: line });
  }
  return out;
}
const contentOf = (e) => (Array.isArray(e?.message?.content) ? e.message.content : []);

/**
 * Did the run's OWN events show a successful OpenSEO call? A tool_use on an OpenSEO tool whose
 * tool_result is not an error. A model without the tool answers anyway (CONFIRMED 22 Oct 2026, the
 * rule duty-kit.mjs `readClaudeStream` keeps), so a run that never reached OpenSEO reads nothing.
 */
export function openseoReached(stream) {
  const calls = new Map();
  for (const e of streamEvents(stream)) {
    if (e.type === "assistant") for (const c of contentOf(e)) if (c?.type === "tool_use" && OPENSEO_TOOL_RE.test(String(c.name ?? ""))) calls.set(c.id, false);
    if (e.type === "user") for (const c of contentOf(e)) if (c?.type === "tool_result" && calls.has(c.tool_use_id) && c.is_error !== true) calls.set(c.tool_use_id, true);
  }
  return [...calls.values()].some(Boolean);
}

/**
 * The session's own printed words from its stream-json run: every ASSISTANT text block, in order,
 * verbatim (a tool's result is never included, so a SITE-BEGIN block inside OpenSEO's data can never
 * become a week). With no assistant text at all, the result event's text (a usage-limit notice still
 * reaches the log). Lines that are not JSON pass through. `openseo` says whether OpenSEO was reached.
 */
export function sessionTranscript(stream) {
  const events = streamEvents(stream);
  const said = [];
  const raw = [];
  let result = null;
  for (const e of events) {
    if (e.raw !== undefined) { raw.push(e.raw); continue; }
    if (e.type === "assistant") for (const c of contentOf(e)) if (c?.type === "text" && typeof c.text === "string") said.push(c.text);
    if (e.type === "result" && typeof e.result === "string") result = e.result;
  }
  const text = said.length ? said : result ? [result] : [];
  return { lines: [...text, ...raw].join("\n"), final: result ?? "", raw: raw.join("\n"), openseo: openseoReached(stream) };
}

/** ISO 8601 week of a moment, in UTC: "2026-W48". */
export function isoWeek(ms) {
  const d = new Date(ms);
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const y = t.getUTCFullYear();
  const wk = Math.ceil(((t.getTime() - Date.UTC(y, 0, 1)) / DAY_MS + 1) / 7);
  return `${y}-W${String(wk).padStart(2, "0")}`;
}

/** OpenSEO's weekly checks all run Tuesday 04:00 UTC (A9). */
export const RUN_DAY_UTC = 2;
export const RUN_HOUR_UTC = 4;
/**
 * The week a read with no run of its own belongs to: the week of the newest scheduled run at or before
 * `now`. A by-hand rerun on a Monday that cannot reach OpenSEO is stamped with LAST Tuesday's week (so
 * it never hides that week's read behind a newer "not read" one), never the calendar week it ran in.
 */
export function expectedWeek(now) {
  const d = new Date(now);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), RUN_HOUR_UTC);
  while (new Date(t).getUTCDay() !== RUN_DAY_UTC || t > now) t -= DAY_MS;
  return isoWeek(t);
}

/** A bare domain ("example.com") from a domain or URL, or null when it is not one. */
export function domainOf(s) {
  const d = String(s ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/[/?#:].*$/, "");
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(d) ? d : null;
}

/** A URL on exactly this host (https, no port, no credentials), under `prefix` when one is given. */
export function pageOnHost(url, host, prefix = null) {
  let u;
  try { u = new URL(String(url ?? "")); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase();
  if (h !== host && h !== `www.${host}`) return false;
  if (prefix && !u.pathname.startsWith(prefix)) return false;
  return true;
}

/** A search-loop `output.url_prefix` we accept: "/questions/" and the like. */
export const prefixOk = (p) => typeof p === "string" && /^\/[a-z0-9][a-z0-9-]{0,40}\/$/.test(p);

/** Stable miss id: sha1(host + prompt text), hex (CONTRACT). WebCrypto, so the Mac and the Worker agree. */
export async function missId(host, prompt) {
  const buf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(`${host}${prompt}`));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const str = (v, n) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "");
const domains = (xs, own) => [...new Set((Array.isArray(xs) ? xs : []).map(domainOf).filter((d) => d && d !== own))].slice(0, 20);
const notRead = (stop, why, extra = {}) => ({ status: "not_read", stop, why: why ?? STOPS[stop], ...extra });
const hasAddress = (s) => /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(s);

/**
 * One site's week from the reading session's block. `pages` (Mac only) = { engine: Set, all: Set } from
 * the fetched sitemap; `prefix` = the site's search-loop url_prefix, or null when it runs no loop.
 * Returns { status: "read", week, run_id, run_at, prompts, answered, cited, mentioned, engines, obs,
 * misses, notes } or { status: "not_read", stop, why, week? }.
 */
export function readSite(block, { host, now = Date.now(), prefix = null, pages = null, facts = null } = {}) {
  if (!block || typeof block !== "object" || Array.isArray(block)) return notRead("OPENSEO_BAD_REPLY", "the reply for this site was not a JSON object");
  if (domainOf(block.site) !== host) return notRead("OPENSEO_BAD_REPLY", "the reply named a different site");
  if (block.stop != null) {
    const stop = String(block.stop);
    return STOPS[stop] ? notRead(stop) : notRead("OPENSEO_BAD_REPLY", "the reply's stop is not one this loop knows");
  }
  const prompts = Array.isArray(block.tracker?.prompts) ? block.tracker.prompts : null;
  if (!prompts || !prompts.length) return notRead("OPENSEO_NO_TRACKER");
  if (prompts.length > MAX_PROMPTS) return notRead("OPENSEO_BAD_REPLY", `the tracker has ${prompts.length} prompts, over the ${MAX_PROMPTS} planned`);
  const text = new Map();
  for (const p of prompts) {
    const id = str(p?.id, 80), t = str(p?.text, 300);
    if (!id || !t || text.has(id) || hasAddress(t)) return notRead("OPENSEO_BAD_REPLY", "a prompt had no id, no text, a repeat id or an address");
    text.set(id, t);
  }
  const engines = Array.isArray(block.tracker?.engines) ? block.tracker.engines.map(String) : [];
  if (engines.length !== ENGINES.length || !ENGINES.every((e) => engines.includes(e))) return notRead("OPENSEO_BAD_REPLY", `the tracker's engines are not ${ENGINES.join(", ")}`);

  const run = block.run ?? {};
  const runAt = Date.parse(String(run.createdAt ?? ""));
  if (!str(run.id, 80) || Number.isNaN(runAt)) return notRead("OPENSEO_BAD_REPLY", "the run had no id or no date");
  if (runAt > now + 3_600_000) return notRead("OPENSEO_BAD_REPLY", "the run is dated in the future");
  const week = isoWeek(runAt);
  if (now - runAt > WEEK_MAX_AGE_DAYS * DAY_MS) return notRead("OPENSEO_NOT_YET", `the newest run is ${Math.floor((now - runAt) / DAY_MS)} days old`, { week: expectedWeek(now) });
  const expected = prompts.length * ENGINES.length;
  if (Number(run.expected) !== expected) return notRead("OPENSEO_SHORT_READ", `the run expected ${run.expected} answers, not ${expected} (prompts × engines)`, { week });

  // Every prompt × engine exactly once, each with its own observation id.
  const obsIn = Array.isArray(block.observations) ? block.observations : [];
  const seen = new Set(), ids = new Set(), obs = [];
  for (const o of obsIn) {
    const pid = str(o?.prompt_id, 80), engine = String(o?.engine ?? ""), oid = str(o?.id, 80);
    const status = String(o?.status ?? "");
    if (!text.has(pid) || !ENGINES.includes(engine) || !oid || ids.has(oid) || seen.has(`${pid}|${engine}`)) return notRead("OPENSEO_SHORT_READ", "an observation was unknown, repeated or had no id", { week });
    if (!["answered", "no_answer", "failed"].includes(status)) return notRead("OPENSEO_SHORT_READ", "an observation had no status", { week });
    const answered = status === "answered";
    if (answered && (typeof o.mentioned !== "boolean" || typeof o.cited !== "boolean")) return notRead("OPENSEO_SHORT_READ", "an answered observation did not say whether we were named and cited", { week });
    seen.add(`${pid}|${engine}`); ids.add(oid);
    obs.push({ prompt_id: pid, engine, obs_id: oid, status, mentioned: answered ? o.mentioned : null, cited: answered ? o.cited : null,
      rivals: answered ? domains(o.rivals, host) : [], sources: answered ? domains(o.sources, host) : [],
      answer_read: answered && o.mentioned === true && o.answer_read === true });
  }
  if (obs.length !== expected) return notRead("OPENSEO_SHORT_READ", `read ${obs.length} of ${expected} answers`, { week });

  const got = obs.filter((o) => o.status !== "failed").length;
  if (Number(run.completed) !== got) return notRead("OPENSEO_SHORT_READ", `OpenSEO says ${run.completed} answers came back; the reply has ${got}`, { week });
  const answeredObs = obs.filter((o) => o.status === "answered");
  if (!answeredObs.length || got < expected * MIN_COMPLETED_SHARE) return notRead("OPENSEO_NO_ANSWERS", `${got} of ${expected} answers came back`, { week });
  // Cross-check against OpenSEO's own summary for our brand: counts the session made up are refused.
  const sum = block.summary_own ?? {};
  const mentionObs = answeredObs.filter((o) => o.mentioned).length, citeObs = answeredObs.filter((o) => o.cited).length;
  if (Number(sum.mentions) !== mentionObs || Number(sum.citations) !== citeObs) return notRead("OPENSEO_SHORT_READ", `the answers add up to ${mentionObs} mentions and ${citeObs} citations; OpenSEO's summary says ${sum.mentions} and ${sum.citations}`, { week });

  const per = Object.fromEntries(ENGINES.map((e) => [e, { answered: 0, mentioned: 0, cited: 0, recommended: 0, rec_unread: 0 }]));
  for (const o of answeredObs) { per[o.engine].answered++; if (o.mentioned) per[o.engine].mentioned++; if (o.cited) per[o.engine].cited++; }
  const byPrompt = new Map([...text.keys()].map((k) => [k, answeredObs.filter((o) => o.prompt_id === k)]));
  const answeredPrompts = [...byPrompt.values()].filter((a) => a.length).length;
  const cited = [...byPrompt.values()].filter((a) => a.some((o) => o.cited)).length;
  const mentioned = [...byPrompt.values()].filter((a) => a.some((o) => o.mentioned)).length;

  // The misses: answered on some engine, cited on none. A prompt no engine answered is unknown, not a miss.
  const lanes = new Map((Array.isArray(block.lanes) ? block.lanes : []).map((l) => [str(l?.prompt_id, 80), l]));
  const notes = [];
  const misses = [];
  for (const [pid, a] of byPrompt) {
    if (!a.length || a.some((o) => o.cited)) continue;
    const l = lanes.get(pid) ?? {};
    const lane = LANES.includes(l.lane) ? l.lane : null;
    const sources = [...new Set(a.flatMap((o) => o.sources))];
    const rivals = [...new Set(a.flatMap((o) => o.rivals))];
    // OWN: an engine question page of this site, else the best fit becomes a "strengthen" to-do (A3).
    let page_url = null, fit_url = null;
    const want = typeof l.page_url === "string" ? l.page_url : null;
    const fit = typeof l.fit_url === "string" ? l.fit_url : null;
    const engineOk = (u) => prefix && pageOnHost(u, host, prefix) && (!pages || pages.engine.has(u));
    const anyOk = (u) => pageOnHost(u, host) && (!pages || pages.all.has(u) || pages.engine.has(u));
    if (want && engineOk(want)) page_url = want;
    else if (want && anyOk(want)) fit_url = want;
    else if (want) notes.push(`${pid}: page ${want} is not one of this site's pages, dropped`);
    if (!fit_url && fit && !engineOk(fit) && anyOk(fit)) fit_url = fit;
    if (page_url) fit_url = null;
    // CLAIM / EARN / CONTEST: the source must be one this prompt's answers actually cited.
    const sd = domainOf(l.source_domain);
    const source_domain = sd && sources.includes(sd) ? sd : null;
    if (sd && !source_domain) notes.push(`${pid}: source ${sd} was not cited for this question, dropped`);
    const draft = str(l.draft, 600);
    misses.push({
      prompt_id: pid, prompt: text.get(pid), lane, why: str(l.why, 300) || null,
      page_url, fit_url, source_domain, channel: /^[a-z0-9-]{2,30}$/.test(String(l.channel ?? "")) ? l.channel : null,
      draft: draft && !hasAddress(draft) ? draft : null,
      engines_missed: ENGINES.filter((e) => a.some((o) => o.engine === e)),
      rivals, cited_sources: sources,
    });
  }
  const more = readAnswers(block, { host, text, obs, pages, facts, notes });
  for (const o of answeredObs) { if (o.recommended === true) per[o.engine].recommended++; if (o.mentioned && o.recommended === null) per[o.engine].rec_unread++; }
  const recommended = [...byPrompt.values()].filter((a) => a.some((o) => o.recommended === true)).length;
  return { status: "read", week, run_id: str(run.id, 80), run_at: runAt, prompts: text.size, answered: answeredPrompts, cited, mentioned, recommended, engines: per,
    obs: obs.map((o) => ({ ...o, prompt: text.get(o.prompt_id) })), misses, notes, ...more };
}

const MAX_CLAIMS = 5;

/**
 * GEMS 2, 3 AND 1 (her Saved Links box, 5 Dec 2026), read from the session's block beside the lanes. Code decides
 * WHICH answers count and what they add up to; the model only reads an answer's meaning.
 *   · recommended (gem 2): true only on an answer that NAMED us and whose text the session actually read
 *     (`answer_read`, set on the Mac from the run's own stash of get_ai_visibility_answer results). Named but not
 *     read is null ("not read"), never false; not named is false (an answer cannot pick what it never names).
 *   · wrong_facts (gem 3): each claim cites the site FACT it contradicts; on the Mac (`facts` given) a claim whose
 *     fact is not one of the site's facts is dropped. With no facts on file the check is null ("not checked").
 *     Every answer with a wrong fact is a fix: `contest` (a domain that answer cited) or `own` (a page of ours).
 *   · capability (gem 4): one id per question from AI_CAPABILITIES; counts per capability, and a capability no
 *     question carries is `prompts: 0` (the page says "no question tracked", never a percentage).
 *   · rewrites (gem 1): null when Search Console was not read for the site; else each proposal grounded in at least
 *     one real query (the Mac drops any query Search Console did not return). Proposals only: nothing here changes
 *     an OpenSEO tracker.
 */
function readAnswers(block, { host, text, obs, pages, facts, notes }) {
  const factsOn = block.facts_on_file === true;
  const factSet = Array.isArray(facts) ? new Set(facts.map((f) => str(f, 400))) : null;
  const verdicts = new Map();
  for (const a of Array.isArray(block.answers) ? block.answers : []) {
    const k = `${str(a?.prompt_id, 80)}|${String(a?.engine ?? "")}`;
    if (!verdicts.has(k)) verdicts.set(k, a);
  }
  const wrong = [];
  for (const o of obs) {
    o.recommended = o.status === "answered" && o.mentioned === false ? false : null;
    o.wrong_facts = null;
    if (!o.answer_read) continue;
    const v = verdicts.get(`${o.prompt_id}|${o.engine}`);
    if (!v || typeof v.recommended !== "boolean") continue;
    o.recommended = v.recommended;
    if (!factsOn) continue;
    if (!Array.isArray(v.wrong_facts)) { o.recommended = null; continue; } // a verdict with no facts check is not a whole read
    const claims = [];
    for (const w of v.wrong_facts.slice(0, MAX_CLAIMS)) {
      const claim = str(w?.claim, 300), fact = str(w?.fact, 400);
      if (!claim || !fact || hasAddress(claim)) continue;
      if (factSet && !factSet.has(fact)) { notes.push(`${o.prompt_id}/${o.engine}: a wrong fact named a fact that is not on file, dropped`); continue; }
      claims.push({ claim, fact });
    }
    o.wrong_facts = claims;
    if (!claims.length) continue;
    // CONTEST needs a domain that answer cited; with none, the fix is OWN (state the right fact on our page).
    const f = v.fix ?? {};
    const sd = domainOf(f.source_domain);
    const source_domain = f.lane === "contest" && sd && o.sources.includes(sd) ? sd : null;
    if (f.lane === "contest" && sd && !source_domain) notes.push(`${o.prompt_id}/${o.engine}: source ${sd} was not cited by that answer, dropped`);
    const lane = source_domain ? "contest" : "own";
    const want = typeof f.page_url === "string" ? f.page_url : null;
    const page_url = lane === "own" && want && pageOnHost(want, host) && (!pages || pages.all.has(want) || pages.engine.has(want)) ? want : null;
    if (lane === "own" && want && !page_url) notes.push(`${o.prompt_id}/${o.engine}: page ${want} is not one of this site's pages, dropped`);
    wrong.push({ prompt_id: o.prompt_id, engine: o.engine, prompt: text.get(o.prompt_id), claims, lane, source_domain, page_url, why: str(f.why, 300) || null });
  }

  const caps = AI_CAPABILITIES[host] ?? [];
  const tags = block.capabilities && typeof block.capabilities === "object" && !Array.isArray(block.capabilities) ? block.capabilities : {};
  const capOf = new Map();
  for (const pid of text.keys()) { const c = String(tags[pid] ?? ""); if (caps.some((x) => x.id === c)) capOf.set(pid, c); }
  for (const o of obs) o.capability = capOf.get(o.prompt_id) ?? null;
  const capRow = (pids) => {
    const a = obs.filter((o) => pids.includes(o.prompt_id) && o.status === "answered");
    const some = (f) => pids.filter((p) => a.some((o) => o.prompt_id === p && f(o))).length;
    return { prompts: pids.length, answered: some(() => true), mentioned: some((o) => o.mentioned), recommended: some((o) => o.recommended === true), cited: some((o) => o.cited),
      rec_unread: a.filter((o) => o.mentioned && o.recommended === null).length };
  };
  const capabilities = caps.map((c) => ({ id: c.id, label: c.label, ...capRow([...capOf].filter(([, v]) => v === c.id).map(([k]) => k)) }));
  const untagged = [...text.keys()].filter((k) => !capOf.has(k)).length;

  let rewrites = null;
  if (Array.isArray(block.rewrites)) {
    const seenP = new Set();
    rewrites = [];
    for (const r of block.rewrites) {
      const pid = str(r?.prompt_id, 80), rewrite = str(r?.rewrite, 200);
      const queries = [...new Set((Array.isArray(r?.queries) ? r.queries : []).map((q) => str(q, 120).toLowerCase()).filter(Boolean))].slice(0, 5);
      if (!text.has(pid) || seenP.has(pid) || !rewrite || hasAddress(rewrite) || !queries.length || rewrite.toLowerCase() === text.get(pid).toLowerCase()) continue;
      seenP.add(pid);
      rewrites.push({ prompt_id: pid, prompt: text.get(pid), rewrite, queries });
    }
  }
  return { rec_unread: obs.filter((o) => o.mentioned && o.recommended === null).length, facts_checked: factsOn, wrong, capabilities, untagged, rewrites };
}

/** The credit lines the session prints before and after: both numbers, and equal (A8: the duty only reads). */
export function creditsProblem(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return "NAMED STOP [OPENSEO_CREDITS_UNREAD] the session did not report OpenSEO's credits before and after, so a read-only run is not proven";
  if (before !== after) return `NAMED STOP [OPENSEO_CREDITS_MOVED] OpenSEO's credits went from ${before} to ${after} during a read-only run`;
  return null;
}

/**
 * The weekly estimate across the sites that HAVE a weekly check to price, or a named stop: unknown is never
 * "within plan". `perSite` is host → credits (null when unread); `priceable` the hosts with a tracker. A site with
 * no OpenSEO project or tracker costs nothing and is listed in `unpriced`, never counted as unread (2 Dec 2026:
 * weddingplannerfree.com has no project, and an honest 5-of-6 week exited 10 two Tuesdays running). A priceable
 * site with no estimate is still the stop, and names the site; nothing priceable at all is a stop too.
 */
export function planProblem(perSite, priceable = Object.keys(AI_SITES)) {
  const hosts = [...new Set(priceable ?? [])];
  const unpriced = Object.keys(AI_SITES).filter((h) => !hosts.includes(h));
  const ok = (v) => Number.isFinite(v) && v >= 0;
  if (!hosts.length) return { total: null, priced: [], unpriced, stop: "NAMED STOP [OPENSEO_ESTIMATE_UNREAD] no site had a weekly check OpenSEO's estimate could be read for, so the plan cannot be checked" };
  const missing = hosts.filter((h) => !ok(perSite?.[h]));
  const priced = hosts.filter((h) => ok(perSite?.[h]));
  if (missing.length) return { total: null, priced, unpriced, stop: `NAMED STOP [OPENSEO_ESTIMATE_UNREAD] OpenSEO's weekly estimate was not read for ${missing.join(", ")}, so the plan cannot be checked` };
  const total = priced.reduce((a, h) => a + perSite[h], 0);
  return { total, priced, unpriced, stop: total > OVER_PLAN_CREDITS ? `NAMED STOP [OPENSEO_OVER_PLAN] OpenSEO's weekly checks would cost ${total} credits, over the ${OVER_PLAN_CREDITS} plan` : null };
}

/**
 * The page's "AI answers" card for one site from its stored weeks: the newest week, when it was read and
 * is no older than WEEK_MAX_AGE_DAYS, beside the read week before it. Otherwise "not read" with why.
 */
export function aiCard(reads, now = Date.now()) {
  const rows = [...(reads ?? [])].sort((a, b) => String(b.week).localeCompare(String(a.week)));
  const read = rows.filter((r) => r.status === "read" && Number.isFinite(r.run_at));
  // The NEWEST week decides: a week that was not read is "not read", never last week's number again.
  const cur = rows[0] === read[0] && read[0] && now - read[0].run_at <= WEEK_MAX_AGE_DAYS * DAY_MS ? read[0] : null;
  if (!cur) {
    const last = rows[0];
    const why = last?.status === "not_read" ? (STOPS[last.stop] ?? "not read") : read[0] ? `the newest read week (${read[0].week}) is over ${WEEK_MAX_AGE_DAYS} days old` : "no week read yet";
    return { state: "not read", why, stop: last?.status === "not_read" ? last.stop : null, week: last?.week ?? null };
  }
  const prev = read[1] ?? null;
  const parse = (t) => { try { return typeof t === "string" ? JSON.parse(t) : t ?? {}; } catch { return {}; } };
  const e = parse(cur.engines), pe = prev ? parse(prev.engines) : null;
  // A week stored before 5 Dec 2026 has no `extras`: its recommended, capabilities, facts and buyer words are
  // "not read" (null), never 0 or "none".
  const x = cur.extras ? parse(cur.extras) : null;
  const num = (v) => (Number.isFinite(v) ? v : null);
  const rec = (n, unread) => (n === null ? null : { n, unread: unread ?? 0 });
  return {
    state: "read", week: cur.week, day: new Date(cur.run_at).toISOString().slice(0, 10), prompts: cur.prompts, cited: cur.cited, mentioned: cur.mentioned, answered: cur.answered,
    recommended: x ? rec(num(cur.recommended), x.rec_unread) : null,
    before: prev ? { week: prev.week, cited: prev.cited, mentioned: prev.mentioned, recommended: prev.extras ? num(prev.recommended) : null } : null,
    engines: ENGINES.map((k) => ({ engine: k, answered: e[k]?.answered ?? 0, mentioned: e[k]?.mentioned ?? 0, cited: e[k]?.cited ?? 0,
      recommended: x ? rec(num(e[k]?.recommended), e[k]?.rec_unread) : null,
      before: pe ? { mentioned: pe[k]?.mentioned ?? 0, cited: pe[k]?.cited ?? 0 } : null })),
    capabilities: x && Array.isArray(x.capabilities) ? x.capabilities : null,
    untagged: x ? num(x.untagged) : null,
    facts_checked: x ? x.facts_checked === true : null,
    wrong: x && Array.isArray(x.wrong) ? x.wrong : null,
    rewrites: x && Array.isArray(x.rewrites) ? x.rewrites : null,
  };
}

/** The extras a read week stores beside its counts (ai_answer_reads.extras): what aiCard shows for gems 1 to 4. */
export function extrasOf(r) {
  return { rec_unread: r.rec_unread, facts_checked: r.facts_checked, wrong: r.wrong, capabilities: r.capabilities, untagged: r.untagged, rewrites: r.rewrites };
}

/** The engines in her words. */
export const ENGINE_LABEL = Object.freeze({ chatgpt: "ChatGPT", gemini: "Gemini", google_ai_overview: "Google AI Overviews" });
