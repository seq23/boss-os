/**
 * THE GROWTH PLAYBOOKS (Growth Director 21 Nov 2026; the 10-field playbook, Noelle phase 1, 4 Dec 2026).
 * One `### <Name>` entry per business, kept in the "## Growth" section of the brain the business map
 * names for it (WHICH brains: growthHomes below, from src/shared/boss/business-map.json `playbook`).
 * Adding or removing a business is one entry there plus its map line; nothing in this public repo holds
 * the content.
 *
 * Each entry is column-0 `- field: value` lines; an indented line under a field continues that field
 * (her notes, a niche read), so a dash inside it is never read as a field of its own.
 *   the 10 playbook fields: strategy, customer, channels, current bet, good looks like, kill rule,
 *     limits, season, learned, sequoia's notes;
 *   the lines code reads: key, offer, languages, voice, design skill, linked to-dos, paused, plays.
 * `plays` (5 Dec 2026, her ask "where is the workflow ... what she will adj once data is in") is the one live
 * home for the workflow: what runs on which channel, as which series, how often, made by what, judged on what.
 * One indented `  - ` line per play, six parts split by "|" (parsePlays below); Noelle edits it from data.
 * `channels` is the APPROVED list: `instagram [reel, photo-set] · tiktok [reel] · ...`. A channel or
 * format not written there is NOT approved: the Director may only propose it to her (mayAct). A channel
 * whose note starts "waits:" or says "by hand" is listed for her to see, never posted by an agent.
 *
 * WHAT THE DIRECTOR MAY DO (mayAct), in code, never by judgment:
 *   - spend anything (ads, boosts, paid tools, paid models, purchases): NAMED STOP [NEVER_SPEND];
 *   - create an account (R-AI-02): NAMED STOP [NO_NEW_ACCOUNTS];
 *   - retire or delete an account, pipeline or post: never (it proposes, with evidence);
 *   - anything for a paused business (the brain's `paused:` line, or the map saying it is not live), or
 *     for a half-written, misspelled or doubled entry: refused;
 *   - post on a channel not in the playbook, even on an account that exists: her call (4 Dec 2026).
 *
 * PRIVATE DATA: the Director reads this section (growthSection) and her rulings (rulingsFor, below),
 * nothing else of any brain. A Growth section carrying a confidential mark, or lying inside a span
 * from another section, is refused whole (fail closed); her rulings are read from the brain with
 * every confidential span cut first (stripConfidential over the whole document, then split), and the
 * router cuts again and refuses a message that still carries a mark. Noelle's context then checks each
 * business's rulings before they leave the Worker (leaksIn, privacy.mjs, in noelle.ts noelleContext):
 * no word her brains keep only inside a private span, and no personal mail address.
 *
 * HER RULINGS (her words, 22 Nov 2026: "yea let it read the settled decisions"). Each entry's model
 * input carries its own brain's "## Settled decisions": for a Spry Labs business, the "### " groups
 * whose heading starts with its label plus the SHARED_RULINGS groups (All apps, Pinterest and KDP only
 * for a business whose roster has that channel), and the whole Settled section of its own brain when it
 * has one (`home`); for Porch & Party and Time-2-Read, the whole section. Matching is on headings only; the
 * model reads what a ruling means. A missing group is a named problem; a missing section, or a brain
 * that could not be read, is "rulings not read" and the business is held, never decided without them.
 */
import { sectionBody, hasConfidential, stripConfidential } from "../brains/brain.mjs";
import { BUSINESS_MAP, findEntry, reasonOf } from "../businessMap.mjs";

const plainName = (label) => String(label ?? "").replace(/\s*\(.*$/, "").trim();
/**
 * WHERE THE PLAYBOOKS LIVE, from the business map (4 Dec 2026): every business or unit marked `playbook`
 * has its entry in its own brain (`brain`, a unit without one lives in its business's brain). `rulings` is
 * the brain whose Settled groups it reads by heading: a unit's business brain (spry), so an app or WKYS
 * with a brain of its own reads spry's shared rulings plus its own brain's.
 * → Map<slug, { slug, rulings, name }>, in map order.
 */
export function growthHomes(map = BUSINESS_MAP) {
  const out = new Map();
  const add = (slug, rulings, name) => { if (slug && !out.has(slug)) out.set(slug, { slug, rulings, name }); };
  for (const b of map?.businesses ?? []) {
    if (b.playbook) add(b.brain, b.brain, plainName(b.label));
    for (const u of b.units ?? []) if (u.playbook) add(u.brain ?? b.brain, b.brain, plainName(u.brain ? u.label : b.label));
  }
  return out;
}
const HOMES = growthHomes();
export const GROWTH_BRAINS = Object.freeze([...HOMES.keys()]);
/**
 * PRIVATE-CUT BRAINS (G8, 23 Nov 2026; Time-2-Read and WKYS 4 Dec 2026). These brains carry owners', members'
 * or clients' names in other sections, so their Growth section is read with every confidential span cut
 * (never refused whole).
 */
export const PRIVATE_CUT_BRAINS = Object.freeze(["friends", "west-peek", "time-2-read", "wkys"]);
/**
 * GROWTH-ONLY BRAINS (plan conflict 8, 4 Dec 2026: "WKYS only its Growth section (client material stays out)").
 * Noelle reads their Growth entry and nothing else: their rulings come from the business brain (spry) only.
 */
export const GROWTH_ONLY_BRAINS = Object.freeze(["wkys"]);
/**
 * THE TIER IS SET HERE, NEVER BY A BRAIN LINE (her rulings, 23 and 25 Nov 2026; the site rules in
 * scripts/ops/noelle/sites.md). Hicks and Horse are client sites grown through search only, no social
 * posts: "search". Every other business is "full". A `tier:` line left in a brain is "not a roster field".
 */
export const TIERS = Object.freeze(["full", "search"]);
/** The 10 playbook fields (plan section 2, 4 Dec 2026), every entry states each one. */
export const PLAYBOOK_FIELDS = Object.freeze(["strategy", "customer", "channels", "current bet", "good looks like", "kill rule", "limits", "season", "learned", "sequoia's notes"]);
export const FIELDS = Object.freeze(["key", "strategy", "customer", "offer", "channels", "current bet", "good looks like", "kill rule", "limits", "season", "learned", "sequoia's notes", "languages", "voice", "design skill", "linked to-dos", "paused", "plays"]);
export const REQUIRED = Object.freeze(["key", ...PLAYBOOK_FIELDS, "offer", "languages"]);
/** What each tier must state. A client (search) entry is judged on its search levers, still with a full playbook. */
export const REQUIRED_BY_TIER = Object.freeze({ full: REQUIRED, search: Object.freeze(["key", ...PLAYBOOK_FIELDS]) });
export const SPEND_ACTIONS = Object.freeze(["ad", "boost", "paid-tool", "paid-model", "purchase", "subscription", "promotion"]);
export const NEVER_ACTIONS = Object.freeze({ "create-account": "NO_NEW_ACCOUNTS", "retire-account": "PROPOSE_ONLY", "delete-post": "PROPOSE_ONLY", "retire-pipeline": "PROPOSE_ONLY" });

/** The Growth section of one brain, or a named refusal. Only the growth brains are ever read. */
export function growthSection(slug, md) {
  if (!GROWTH_BRAINS.includes(slug)) throw Object.assign(new Error(`NAMED STOP [NOT_A_GROWTH_BRAIN] the Director never reads the ${slug} brain.`), { code: "NOT_A_GROWTH_BRAIN" });
  if (PRIVATE_CUT_BRAINS.includes(slug)) {
    // Cut first, then read: no owner or member name in a private span ever reaches a prompt.
    const cut = sectionBody(stripConfidential(md), "Growth");
    return cut == null || !cut.trim() || cut.trim() === "[MISSING]" ? null : cut;
  }
  const body = sectionBody(md, "Growth");
  if (body == null || !body.trim() || body.trim() === "[MISSING]") return null;
  // A mark inside the section, or a span from another section that runs over it (its own text then
  // carries no mark), both stop it: the section must read the same with the brain's private parts cut.
  if (hasConfidential(body) || sectionBody(stripConfidential(md), "Growth") !== body) throw Object.assign(new Error(`NAMED STOP [PRIVATE_IN_GROWTH] the ${slug} brain's Growth section carries a confidential mark; it is not read at all.`), { code: "PRIVATE_IN_GROWTH" });
  return body;
}

const list = (v) => String(v ?? "").split(/\s*[,;]\s*/).map((x) => x.trim()).filter(Boolean);

const CHANNEL_PART = /^([a-z0-9][a-z0-9-]*)\s*(?:\[([^\]]*)\])?\s*(?:\(([^)]*)\))?$/i;
const channelParts = (v) => String(v ?? "").split(/\s*·\s*|\s*\|\s*/).map((p) => p.trim()).filter(Boolean);
/** `instagram [reel, photo-set] · tiktok [reel]` → [{ channel, formats }]. */
export function parseChannels(v) {
  return channelParts(v).map((part) => {
    const m = CHANNEL_PART.exec(part);
    return m ? { channel: m[1].toLowerCase(), formats: list(m[2]).map((f) => f.toLowerCase()), note: m[3] ?? null } : null;
  }).filter(Boolean);
}
/** The parts of a channels line that parseChannels drops (growth:check names each, so a channel never vanishes unread). */
export const unreadChannelParts = (v) => (/^none\b/i.test(String(v ?? "").trim()) ? [] : channelParts(v).filter((p) => !CHANNEL_PART.test(p)));

/** The 3 focus bets (her ruling 4 Dec 2026, spry brain: WKYS, KMP, PBS), first everywhere plays are listed; Noelle's plan reads them here too. */
export const FOCUS = Object.freeze(["we-keep-you-spry", "keepmyproof", "peace-be-still"]);
/** A play's status: running now, the next to start, a small test, or stopped for now. */
export const PLAY_STATUSES = Object.freeze(["live", "next", "testing", "paused"]);
/** The six parts of a play line, in order. */
export const PLAY_PARTS = Object.freeze(["channel", "series", "cadence", "madeBy", "judgedOn", "status"]);
const PLAY_PLACEHOLDER_RE = /^(none( yet)?|\[MISSING\]|-|—)?\.?$/i;

/**
 * THE PLAYS of one entry (5 Dec 2026): the `- plays:` field line's text and the indented lines under it.
 *   - plays:
 *     - <channel> | <series or format> | <cadence> | <made by> | <judged on> | <status: live, next, testing or paused>
 * Each `  - ` line (1-3 spaces) is one play; a deeper-indented line continues the play above it. The status is
 * its first word, any words after it a note ("paused until Jan"). A line that does not read is named in
 * `problems`, never guessed into a play. → { plays: Play[], problems: string[] }.
 */
export function parsePlays(first, more = []) {
  const items = [];
  const head = String(first ?? "").trim();
  if (head && !PLAY_PLACEHOLDER_RE.test(head)) items.push(head);
  for (const l of more ?? []) {
    const item = /^ {1,3}[-*]\s+(.*)$/.exec(l);
    if (item) items.push(item[1].trim());
    else if (items.length && String(l).trim()) items[items.length - 1] += ` ${String(l).trim()}`;
  }
  const plays = []; const problems = [];
  for (const raw of items) {
    const cells = raw.split("|").map((c) => c.trim());
    const short = raw.length > 80 ? `${raw.slice(0, 77)}...` : raw;
    if (cells.length !== PLAY_PARTS.length) { problems.push(`the play "${short}" has ${cells.length} parts; a play has 6, split by "|": channel | series | cadence | made by | judged on | status`); continue; }
    const empty = PLAY_PARTS.filter((_, i) => !cells[i]);
    if (empty.length) { problems.push(`the play "${short}" has no ${empty.join(", ")}`); continue; }
    const [word, ...note] = cells[5].split(/\s+/);
    const status = word.toLowerCase().replace(/[.,;:]$/, "");
    if (!PLAY_STATUSES.includes(status)) { problems.push(`the play "${short}" has status "${cells[5]}"; it is one of ${PLAY_STATUSES.join(", ")}`); continue; }
    plays.push({ channel: cells[0], series: cells[1], cadence: cells[2], madeBy: cells[3], judgedOn: cells[4], status, statusNote: note.join(" ") || null });
  }
  return { plays, problems };
}

/**
 * Every `### Name` entry of a Growth section. `home` is the brain the section came from; `brain` is the
 * brain whose Settled groups it reads (growthHomes). `map` says whether the business is live.
 */
export function parseRoster(body, home, map = BUSINESS_MAP) {
  const rulingsBrain = growthHomes(map).get(home)?.rulings ?? home;
  const out = [];
  let cur = null; let last = null;
  for (const line of String(body ?? "").split("\n")) {
    const h = /^###\s+(.+?)\s*$/.exec(line);
    if (h) { cur = { label: h[1], fields: {}, more: {}, unknown: [] }; out.push(cur); last = null; continue; }
    if (!cur) continue;
    // Fields start at column 0 only; an indented line continues the field above it.
    const f = /^-\s*([a-z][a-z' -]*?)\s*:\s*(.*)$/i.exec(line);
    if (f) { const k = f[1].toLowerCase().trim(); if (FIELDS.includes(k)) { cur.fields[k] = f[2].trim(); cur.more[k] = []; last = k; } else { cur.unknown.push(k); last = null; } continue; }
    if (/^\s+\S/.test(line) && last) cur.more[last].push(line);
  }
  const seen = new Map();
  for (const e of out) if (e.fields.key) seen.set(e.fields.key, (seen.get(e.fields.key) ?? 0) + 1);
  return out.map(({ label, fields, more, unknown }) => {
    const pausedText = fields.paused ?? "no";
    // The map wins over a brain line that says "no": a key the map holds as paused, parked or off is held.
    const onMap = fields.key ? findEntry(fields.key, map) : null;
    const mapHeld = onMap && onMap.status !== "live" ? `${onMap.status} on the business map ${reasonOf(onMap)}` : null;
    const paused = (/^(no|false|-)?$/i.test(pausedText.trim()) ? null : pausedText) ?? mapHeld;
    // Every friends entry is a client site, and a client key is one wherever it is listed.
    const tier = home === "friends" || CLIENT_KEYS.includes(fields.key) ? "search" : "full";
    const full = (k) => (fields[k] == null ? null : [fields[k], ...(more[k] ?? [])].join("\n"));
    // A missing plays field is allowed for now (growth:check warns); a play line that does not read is named apart
    // from `problems`, so one bad play line never stops every act for the business (mayAct reads `problems`).
    const plays = fields.plays == null ? { plays: [], problems: [] } : parsePlays(fields.plays, more.plays);
    return {
      label, brain: rulingsBrain, home, key: fields.key ?? null, tier,
      strategy: full("strategy"), customer: full("customer"), offer: fields.offer ?? null, bet: full("current bet"),
      good: full("good looks like"), kill: full("kill rule"), learned: full("learned"), notes: full("sequoia's notes"),
      channels: parseChannels(fields.channels), channelsNone: /^none\b/i.test(fields.channels ?? ""), channelsUnread: unreadChannelParts(fields.channels),
      languages: list(fields.languages).map((l) => l.toLowerCase()), voice: fields.voice ?? null,
      design: fields["design skill"] ?? null, limits: (fields.limits ?? "").match(/R-[A-Z]+-\d+/g) ?? [], limitsText: full("limits"), season: full("season"),
      linked: (fields["linked to-dos"] ?? "").match(/olp_[a-z0-9]+/g) ?? [],
      // "olp_x (what it is)": the words the Director reads about older work come from the roster, never
      // from the Open Loops row itself (that table is LOCAL_ONLY: no row text goes to a model).
      linkedNotes: Object.fromEntries([...(fields["linked to-dos"] ?? "").matchAll(/(olp_[a-z0-9]+)\s*\(([^)]+)\)/g)].map((m) => [m[1], m[2].trim()])),
      paused,
      plays: plays.plays, playsWritten: fields.plays != null, playProblems: plays.problems.map((p) => `${label}: ${p}`),
      problems: [
        ...REQUIRED_BY_TIER[tier].filter((k) => !fields[k]).map((k) => `${label}: no ${k}`),
        ...unknown.map((k) => `${label}: "${k}" is not a roster field (one of ${FIELDS.join(", ")})`),
        ...(fields.key && seen.get(fields.key) > 1 ? [`${label}: key ${fields.key} is listed twice`] : []),
      ],
    };
  });
}

/** What is wrong with the whole roster, by name. Zero entries is a problem (the Director would serve no one). */
export function rosterProblems(entries) {
  const out = [];
  if (!entries.length) out.push("NAMED STOP [ROSTER_EMPTY] no Growth section lists a business");
  for (const e of entries) {
    out.push(...e.problems);
    if (!e.paused && !e.channels.length && !e.channelsNone) out.push(`${e.label}: no approved channel`);
  }
  return out;
}

/**
 * May the Director do this? `{ ok: true, newFormat? }` or `{ ok: false, stop, why }`.
 * The ONLY gate between a decision and any act; anything refused here can only become a proposal.
 *   action: "post", "propose", "page-edit", "wire", or a spend/never action.
 * G7 (23 Nov 2026): a new FORMAT on a playbook channel is allowed: the caller then writes its playbook
 * line, scorecard row (G10) and Notices line in the same run. A channel not in the playbook is her call,
 * even on an account that already exists (4 Dec 2026, phase-1 conflict 2); a new account, product or
 * price is refused. G9: a client site's live page is never edited. G17: KeepMyProof is never wired (no
 * tags, analytics or email capture).
 */
export const CLIENT_KEYS = Object.freeze(["hicks", "horse"]);
export function mayAct(roster, { business, channel, format, action = "post" }) {
  if (SPEND_ACTIONS.includes(action)) return { ok: false, stop: "NEVER_SPEND", why: "agents never spend money; she pays, from a prepared checkout" };
  if (NEVER_ACTIONS[action]) return { ok: false, stop: NEVER_ACTIONS[action], why: action === "create-account" ? "agents never create accounts (R-AI-02)" : "the Director never retires or deletes; it proposes with evidence" };
  const mine = roster.filter((x) => x.key === business);
  const e = mine[0];
  if (!e) return { ok: false, stop: "NOT_ON_ROSTER", why: `${business} has no Growth roster entry` };
  // A broken entry acts on nothing: a missing limits line would leave its drafts unchecked.
  if (mine.length > 1 || e.problems.length) return { ok: false, stop: "ROSTER_BROKEN", why: mine.length > 1 ? `${business} is listed twice in the roster` : e.problems.join("; ") };
  if (e.paused) return { ok: false, stop: "PAUSED", why: `${e.label} is paused: ${e.paused}` };
  if (action === "propose") return { ok: true };
  if (action === "page-edit") return { ok: false, stop: "NO_LEVER", why: "live pages change through a reviewed PR (client sites under scripts/ops/noelle/sites.md), sr-fix or the search loop, never a run-time edit" };
  if (action === "wire") return e.key === "keepmyproof" ? { ok: false, stop: "KMP_PRIVACY", why: "KeepMyProof conversions are RevenueCat, Search Console and the in-app answer only: no tags, analytics or email capture" } : { ok: false, stop: "NO_LEVER", why: "wiring is a builder PR, never a run-time act: she names the source" };
  if (action !== "post") return { ok: false, stop: "UNKNOWN_ACTION", why: `no action called ${action}` };
  if (e.tier === "search") return { ok: false, stop: "SEARCH_ONLY", why: `${e.label} is a client site grown through search only: no social posts` };
  const ch = String(channel ?? "").toLowerCase();
  const c = e.channels.find((x) => x.channel === ch);
  if (!c) return { ok: false, stop: "NOT_APPROVED", why: `${ch} is not in ${e.label}'s locked channels: add it with a channel change backed by data or her override first (channelLock.mjs)` };
  if (/by hand/i.test(c.note ?? "")) return { ok: false, stop: "NOT_APPROVED", why: `${e.label}'s ${ch} is done by hand; no agent posts there` };
  if (/^\s*waits\b/i.test(c.note ?? "")) return { ok: false, stop: "NOT_APPROVED", why: `${e.label}'s ${ch} ${c.note.trim()}` };
  if (!format) return { ok: false, stop: "NOT_APPROVED", why: `no format given for ${e.label}'s ${ch}` };
  return c.formats.includes(String(format).toLowerCase()) ? { ok: true } : { ok: true, newFormat: true };
}

/**
 * The spry Settled groups a Spry Labs business reads, matched by the START of the "### " heading
 * ("Growth" is "### Growth (Shoestring Growth Plan, 21 Nov 2026)"). Listed most needed first: when the
 * prompt is over its budget, the Director leaves them out from the END of this list, never its own group.
 * The channel groups come last and are read only by a business whose roster lists that channel
 * (CHANNEL_RULINGS): "All apps" with app-store, "Pinterest" with pinterest, "KDP" with kdp.
 */
export const SHARED_RULINGS = Object.freeze(["Growth", "Umbrella, scope and money", "Brand and social", "Search, sites and freshness", "All apps", "Pinterest", "KDP"]);
export const CHANNEL_RULINGS = Object.freeze({ "All apps": "app-store", Pinterest: "pinterest", KDP: "kdp" });
const SINGLE_BUSINESS_BRAINS = Object.freeze(["porch-and-party", "time-2-read"]);
/** Her words for each growth brain (the map's labels), so a problem reads as a business, never a slug. */
export const BRAIN_NAMES = Object.freeze(Object.fromEntries([...HOMES.values()].map((h) => [h.slug, h.name])));

/** "### heading" groups of a section body, in order: [{ heading, body }]. */
export function headingGroups(body) {
  const out = []; let cur = null;
  for (const line of String(body ?? "").split("\n")) {
    const m = /^###\s+(.+?)\s*$/.exec(line);
    if (m) { cur = { heading: m[1], lines: [] }; out.push(cur); } else if (cur) cur.lines.push(line);
  }
  return out.map((g) => ({ heading: g.heading, body: g.lines.join("\n").trim() }));
}

/**
 * One roster entry's rulings from its brain's markdown (null = the brain was not read):
 * { notRead, own: [{ heading, body }], shared: [{ heading, body }], problems }.
 * The brain's private spans are cut from the WHOLE document before it is split, so a span that wraps
 * a "### " or "## " heading takes the text under it too (cut per group, the text below the heading
 * would keep no mark and reach the model).
 */
export function rulingsFor(entry, md, appMd) {
  const name = BRAIN_NAMES[entry?.brain] ?? entry?.brain;
  const none = (why) => ({ notRead: why, own: [], shared: [], problems: [`${entry.label}: rulings not read (${why})`] });
  if (md == null) return none(`the ${name} brain could not be read`);
  const written = (b) => Boolean(b) && b !== "[MISSING]";
  const body = sectionBody(stripConfidential(md), "Settled decisions")?.trim();
  if (!written(body)) {
    return none(written(sectionBody(md, "Settled decisions")?.trim())
      ? `the ${name} brain's Settled decisions sit inside a confidential mark`
      : `the ${name} brain has no Settled decisions section`);
  }
  if (SINGLE_BUSINESS_BRAINS.includes(entry.brain)) return { notRead: null, own: [{ heading: "Settled decisions", body }], shared: [], problems: [] };
  const groups = headingGroups(body);
  const starts = (h, w) => h.toLowerCase().startsWith(String(w).toLowerCase());
  const problems = [];
  const own = groups.filter((g) => starts(g.heading, entry.label));
  // A unit with its own brain (the apps and WKYS, 4 Dec 2026): its rulings are that brain's whole Settled decisions,
  // private spans cut first; spry still gives the shared groups. Its brain unread holds the business.
  if (entry.home && entry.home !== entry.brain && !GROWTH_ONLY_BRAINS.includes(entry.home)) {
    if (appMd == null) return none(`the ${BRAIN_NAMES[entry.home] ?? entry.home} brain could not be read`);
    const appBody = sectionBody(stripConfidential(appMd), "Settled decisions")?.trim();
    if (written(appBody)) own.push({ heading: entry.label, body: appBody });
  }
  if (!own.length) problems.push(`${entry.label} has no "### ${entry.label}" group in the ${name} brain's Settled decisions; it reads the shared rulings only`);
  const has = new Set((entry.channels ?? []).map((c) => c.channel));
  const shared = [];
  for (const w of SHARED_RULINGS) {
    if (CHANNEL_RULINGS[w] && !has.has(CHANNEL_RULINGS[w])) continue;
    const g = groups.find((x) => starts(x.heading, w));
    if (g) shared.push(g); else problems.push(`the ${name} brain's Settled decisions has no "### ${w}" group`);
  }
  return { notRead: null, own, shared, problems };
}
