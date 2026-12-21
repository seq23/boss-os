/**
 * BRAINS (owner, 31 Oct 2026: "time to work"). One markdown document per business — the single
 * source of truth every employee reads first. This module is the ONE definition of what a brain is:
 * the brains (seven businesses, personal and the team doc), the eight sections in order, the skeleton, how gaps and private spans are
 * written, and who reads which brain. The Worker (routes, prompts, mail edits, the Monday check),
 * the screen and the Mac scripts (the morning email, the local copy) all import it, so there is no
 * second list to drift.
 *
 * The repo is public: nothing here, and nothing seeded, carries real brain content. Real content
 * lives only in D1 (and in her private local copy, ~/Brains).
 */

/** The brains, in the order the screen and the scoreboard list them. */
export const BRAINS = Object.freeze([
  // Restructure (owner, 1 Nov 2026): the brokerage is Spry Ventures (spry.vc), priority 1. West Peek
  // Ventures is the FUND only; West Peek the community (Rooms, TLC, westpeek.live, the join site) is
  // its own brain, `west-peek`; neither repeats the other's facts. Spry Labs is the umbrella for every
  // side business and holds what was the `industry-guides` brain (retired: see RETIRED_BRAINS).
  { slug: "brokerage", title: "Spry Ventures (spry.vc) — the brokerage" },
  { slug: "west-peek-ventures", title: "West Peek Ventures — the fund" },
  { slug: "west-peek", title: "West Peek — the community" },
  { slug: "porch-and-party", title: "Porch & Party 901" },
  { slug: "time-2-read", title: "Time-2-Read — a Spry Labs company" },
  { slug: "spry", title: "Spry Labs — the umbrella for every side business" },
  // The five apps (her ask 4 Dec 2026: "do the brains cleanup now dont wait"): each app's own voice,
  // rulings and defense record moved word for word out of `spry`, which keeps what every app shares.
  { slug: "a-player-mode", title: "A Player Mode — a Spry Labs app" },
  { slug: "dream-wedding", title: "Dream Wedding — a Spry Labs app" },
  { slug: "keepmyproof", title: "KeepMyProof — a Spry Labs app" },
  { slug: "approvalprep", title: "ApprovalPrep — a Spry Labs app" },
  { slug: "peace-be-still", title: "Peace Be Still — a Spry Labs app" },
  // We Keep You Spry (owner, 27 Nov 2026): her private AI enablement business, the one where clients
  // pay her. Its commercial plan, backlog and security notes live here, not in the public seq23/WKYS repo.
  // Public name "We Keep You Spry" (WKYS), never "SPRY" alone (Spry Labs and Spry Ventures are others).
  { slug: "wkys", title: "We Keep You Spry (WKYS)" },
  { slug: "friends", title: "Friends' businesses" },
  // Not a business (coordinator, 31 Oct 2026): Boss OS itself, Spirit, gates, coaching, her schedule.
  { slug: "personal", title: "Personal" },
  // Not a business (owner, 1 Nov 2026, "don't get sued"): numbered rules R-AREA-NN that keep every
  // site and project out of legal trouble, each saying where it is enforced or that it is judgment.
  // A plain document with NO confidential data, so any model may read it; client specifics stay in
  // their own repos under the same numbering. ~/.claude/CLAUDE.md and ~/.codex/AGENTS.md point here.
  { slug: "risk", title: "Risk — don't get sued" },
  // A plain document, not a business (coordinator, 31 Oct 2026): the roster of West Peek OS and Boss
  // OS employees. No sections, no skeleton; every employee reads a short excerpt to route work.
  { slug: "team", title: "Who's who — your AI teams" },
  // A plain document, not a business (owner, 16 Dec 2026: one operating map for Boss OS and West Peek
  // OS). She pastes the map here on the Brains page; the repo is public, so git holds only the
  // placeholder. Simone reads it whole with her summaries, so she keeps the whole system together.
  { slug: "operating-map", title: "Operating map — how your whole system runs" },
  // Dated archives (hostile review 18 Dec 2026: spry, wkys and personal had grown past what an agent can read
  // first). Each is a plain document holding, word for word, sections moved out of its brain on a named date:
  // history, superseded plans, reference copies. Settled decisions never move here: a ruling that binds stays in
  // its brain. Not a business, not read by default; an agent opens one when its brain's pointer line sends it.
  { slug: "spry-archive", title: "Spry Labs — dated archive" },
  { slug: "wkys-archive", title: "We Keep You Spry (WKYS) — dated archive" },
  { slug: "personal-archive", title: "Personal — dated archive" },
  // Topic brains (18 Dec 2026): room under the 10,000-word cap for the three oversized brains. Each is a REAL brain
  // (eight sections, counted for size on its own), the child of one parent in TOPIC_BRAINS. Rulings that move into a
  // child keep binding: every reader that loads the parent loads its children too (withTopicBrains, mergeTopicMd).
  { slug: "spry-growth", title: "Spry Labs — growth" },
  { slug: "spry-products", title: "Spry Labs — product lines without their own brain" },
  { slug: "wkys-growth", title: "WKYS — growth" },
  { slug: "boss-system", title: "Boss OS — the system's own rulings" },
]);
/**
 * Retired brains and the brain that took them over (owner, 1 Nov 2026). The old row and its revisions
 * stay in D1 (history is never deleted), but the screen, the scoreboard and every reader see only the
 * live brain: GET/PUT on a retired slug resolve to its successor, so old links and pointers keep working.
 */
export const RETIRED_BRAINS = Object.freeze({ "industry-guides": "spry" });
/** A slug as asked for → the live brain that answers it (a retired slug → its successor). */
export function resolveBrainSlug(slug) {
  const s = String(slug ?? "");
  return Object.prototype.hasOwnProperty.call(RETIRED_BRAINS, s) ? RETIRED_BRAINS[s] : s;
}
/** Every slug whose revisions belong to a live brain's history: itself and anything retired into it. */
export function historySlugsFor(slug) {
  return [slug, ...Object.keys(RETIRED_BRAINS).filter((old) => RETIRED_BRAINS[old] === slug)];
}
export const BRAIN_SLUGS = Object.freeze(BRAINS.map((b) => b.slug));
/** The Spry Labs apps with their own brain; each still reads `spry` for what every app shares. Each slug is also the app's Growth roster key. */
export const SPRY_APP_BRAINS = Object.freeze(["a-player-mode", "dream-wedding", "keepmyproof", "approvalprep", "peace-be-still"]);
/** Brains that are businesses. The scoreboard and "all" (every business) read only these. */
export const ARCHIVE_BRAINS = Object.freeze(["spry-archive", "wkys-archive", "personal-archive"]);
/**
 * TOPIC BRAINS: parent -> its children, in reading order. The ONE map every reader uses (the Worker's brain reads, the
 * first read, Noelle's roster, the ~/Brains export and the Mac readers). A child is a real brain, but it is never read
 * on its own: it is read wherever its parent is, so no ruling moved into it goes invisible to the agent that needs it.
 */
export const TOPIC_BRAINS = Object.freeze({
  spry: Object.freeze(["spry-growth", "spry-products"]),
  wkys: Object.freeze(["wkys-growth"]),
  personal: Object.freeze(["boss-system"]),
});
export const TOPIC_CHILDREN = Object.freeze(Object.values(TOPIC_BRAINS).flat());
/** A parent's children ([] for any other slug). */
export const topicBrainsOf = (slug) => (Object.hasOwn(TOPIC_BRAINS, slug) ? [...TOPIC_BRAINS[slug]] : []);
/** A child's parent slug, or null. */
export const topicParentOf = (slug) => Object.keys(TOPIC_BRAINS).find((p) => TOPIC_BRAINS[p].includes(slug)) ?? null;
/** A list of slugs with each parent's children right after it (no repeats): what a reader of those brains must load. */
export function withTopicBrains(slugs) {
  const out = [];
  for (const s of slugs) for (const x of [s, ...topicBrainsOf(s)]) if (!out.includes(x)) out.push(x);
  return out;
}
export const NOT_A_BUSINESS = Object.freeze(["personal", "risk", "team", "operating-map", ...ARCHIVE_BRAINS, ...TOPIC_CHILDREN]);
/** Brains that are one plain document rather than the eight sections. */
export const PLAIN_DOCS = Object.freeze(["risk", "team", "operating-map", ...ARCHIVE_BRAINS]);
export const TEAM_SLUG = "team";
export const TEAM_PLACEHOLDER_LINE = "Write the roster here in Boss OS: each West Peek OS and Boss OS employee, what they own, and who to send what to.";
export const RISK_SLUG = "risk";
export const RISK_PLACEHOLDER_LINE = "Write the risk rules here in Boss OS: one numbered rule per line (R-AREA-NN), why, where it applies, and where it is enforced or \"judgment\". No confidential data.";
export const OPERATING_MAP_SLUG = "operating-map";
export const OPERATING_MAP_PLACEHOLDER_LINE = "Paste the operating map here in Boss OS: every agent, job, business and growth lane, where each lives, and the links to her important pages. Private details stay here, never in the repo.";
/** The one placeholder line each plain document is seeded with. */
export const ARCHIVE_PLACEHOLDER_LINE = "Sections moved here word for word from the brain named in the title, each under a heading that says the date it moved. Nothing here binds: a ruling stays in its brain.";
export const PLAIN_PLACEHOLDERS = Object.freeze({ team: TEAM_PLACEHOLDER_LINE, risk: RISK_PLACEHOLDER_LINE, [OPERATING_MAP_SLUG]: OPERATING_MAP_PLACEHOLDER_LINE, ...Object.fromEntries(ARCHIVE_BRAINS.map((s) => [s, ARCHIVE_PLACEHOLDER_LINE])) });
export const BUSINESS_SLUGS = Object.freeze(BRAIN_SLUGS.filter((s) => !NOT_A_BUSINESS.includes(s)));

/** The sections, in order. Every brain has all eight. */
export const SECTIONS = Object.freeze([
  "Company", "Numbers", "Priorities", "People", "Voice", "Settled decisions", "Open questions", "Who does what",
]);

export const MISSING = "[MISSING]";
export const NUMBERS_HEADER = "| Metric | Definition | Source | Value | Last updated |";
export const NUMBERS_RULE = "|---|---|---|---|---|";
/** A brain not touched in this many days is "stale": said calmly, never red. */
export const STALE_DAYS = 90;
const DAY_MS = 86_400_000;

/** The seed for any brain: the skeleton, or for a plain doc its title and one placeholder line. */
export function seedFor(slug, title) {
  return PLAIN_DOCS.includes(slug) ? `# ${title}\n\n${PLAIN_PLACEHOLDERS[slug] ?? TEAM_PLACEHOLDER_LINE}\n` : skeleton(title);
}

/** A new brain: every section present, every gap written [MISSING]. The migration seeds exactly this. */
export function skeleton(title) {
  const parts = [`# ${title}`, ""];
  for (const s of SECTIONS) {
    parts.push(`## ${s}`);
    if (s === "Numbers") parts.push(NUMBERS_HEADER, NUMBERS_RULE, `| ${MISSING} | | | ${MISSING} | |`);
    else parts.push(MISSING);
    parts.push("");
  }
  return parts.join("\n");
}

/**
 * A gap is a LINE that still says [MISSING] (a Numbers row with two is one gap: one metric to fill).
 * So a fresh brain has eight gaps, one per section, and "N gaps to fill" means N things to write.
 */
export function missingCount(md) {
  return String(md ?? "").split("\n").filter((l) => l.includes(MISSING)).length;
}

export function isStale(updatedAt, now = Date.now()) {
  return Number.isFinite(Number(updatedAt)) && now - Number(updatedAt) > STALE_DAYS * DAY_MS;
}
export function daysSince(updatedAt, now = Date.now()) {
  return Math.max(0, Math.floor((now - Number(updatedAt)) / DAY_MS));
}
/** "today", "yesterday", "3 days ago", "94 days ago". */
export function updatedWords(updatedAt, now = Date.now()) {
  if (!Number.isFinite(Number(updatedAt)) || !updatedAt) return "never";
  const d = daysSince(updatedAt, now);
  return d === 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`;
}

/** The brain cut into its sections: [{ name, body }], in document order. Text before the first ## is `head`. */
export function parseSections(md) {
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const head = [];
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (m && !line.startsWith("###")) {
      cur = { name: canonicalSection(m[1]) ?? m[1].trim(), lines: [] };
      sections.push(cur);
    } else if (cur) cur.lines.push(line);
    else head.push(line);
  }
  return {
    head: head.join("\n").trim(),
    sections: sections.map((s) => ({ name: s.name, body: s.lines.join("\n").trim() })),
  };
}

/** Put the brain back together, the eight sections in their order, any extra ones after. */
export function joinSections(head, sections) {
  const out = [head.trim(), ""];
  const byName = new Map(sections.map((s) => [s.name, s.body]));
  const names = [...SECTIONS.filter((n) => byName.has(n)), ...sections.map((s) => s.name).filter((n) => !SECTIONS.includes(n))];
  for (const n of names) out.push(`## ${n}`, (byName.get(n) ?? "").trim() || MISSING, "");
  return out.join("\n");
}

export function sectionBody(md, name) {
  const want = canonicalSection(name) ?? name;
  return parseSections(md).sections.find((s) => s.name === want)?.body ?? null;
}

/** Replace one section's body (adding the section in its place if it was missing). */
export function replaceSection(md, name, body) {
  const want = canonicalSection(name);
  if (!want) throw new Error(`There is no section called "${name}"`);
  const { head, sections } = parseSections(md);
  const at = sections.findIndex((s) => s.name === want);
  const next = { name: want, body: String(body ?? "").trim() || MISSING };
  if (at >= 0) sections[at] = next; else sections.push(next);
  return joinSections(head, sections);
}

/**
 * Add lines to a section. A section that was only [MISSING] loses the placeholder.
 *
 * `lines` is ONE string (added as one line, or as its own lines if it holds newlines) or an array of
 * strings (each added as given). Anything else is a TypeError. Spreading a bare string used to write
 * every character on its own line (4 Nov 2026, twice in production), so a string is never spread.
 *
 *   appendToSection(md, "Settled decisions", "- 2026-11-04 — one decision — why")
 *   appendToSection(md, "Open questions", ["- first", "- second"])
 *
 * @param {string} md
 * @param {string} name
 * @param {string | string[]} lines
 * @returns {string}
 */
export function appendToSection(md, name, lines) {
  let add;
  if (typeof lines === "string") add = [lines];
  else if (Array.isArray(lines) && lines.every((l) => typeof l === "string")) add = lines;
  else throw new TypeError("appendToSection takes a string or an array of strings");
  const want = canonicalSection(name);
  if (!want) throw new Error(`There is no section called "${name}"`);
  const current = sectionBody(md, want) ?? "";
  const kept = current.split("\n").filter((l) => l.trim() && l.trim() !== MISSING && l.trim() !== `- ${MISSING}`);
  return replaceSection(md, want, [...kept, ...add].join("\n"));
}

/**
 * A parent brain read together with its topic children, for a reader that works on SECTIONS (Noelle's Growth roster
 * and rulings, the Mac checks). Each child's written sections are added to the parent's section of the same name, so
 * a ruling or a Growth entry moved into a child reads exactly as if it still sat in the parent. A [MISSING] line, an
 * empty section and a Numbers header never carry over. Private spans stay inside their own text, so one strip cuts them.
 */
export function mergeTopicMd(parentMd, childMds) {
  const { head, sections } = parseSections(parentMd);
  const byName = new Map(sections.map((s) => [s.name, s]));
  const keep = (name, body) => String(body ?? "").split("\n").filter((l) => {
    const t = l.trim();
    if (!t || t === MISSING || t === `- ${MISSING}`) return false;
    if (name === "Numbers" && (t === NUMBERS_HEADER || t === NUMBERS_RULE || cells(t)[0] === MISSING)) return false;
    return true;
  });
  let changed = false;
  for (const child of childMds ?? []) {
    for (const cs of parseSections(child).sections) {
      const add = keep(cs.name, cs.body);
      if (!add.length) continue;
      changed = true;
      const mine = byName.get(cs.name);
      if (mine) mine.body = [...(keep(cs.name, mine.body).length ? [mine.body.trim()] : []), ...add].join("\n");
      else { const n = { name: cs.name, body: add.join("\n") }; sections.push(n); byName.set(cs.name, n); }
    }
  }
  // Nothing written in any child: the parent exactly as it is (no re-ordering of its sections).
  return changed ? joinSections(head, sections) : parentMd;
}

/**
 * Read a brain and its topic children through `read(slug)` (text, or null/throw when unread) → the merged text.
 * FAIL CLOSED: a parent or any child that cannot be read is an unread brain (null), never a parent that quietly lacks
 * the rulings its child holds. A brain with no children is returned exactly as read.
 */
export function readWithTopics(slug, read) {
  const get = (s) => { try { const t = read(s); return typeof t === "string" ? t : null; } catch { return null; } };
  const parent = get(slug);
  const kids = topicBrainsOf(slug);
  if (parent == null || !kids.length) return parent;
  const mds = kids.map(get);
  return mds.some((m) => m == null) ? null : mergeTopicMd(parent, mds);
}

/** A run this long of 1–2 character lines is text split into characters, never real writing. */
export const SPLIT_RUN_LIMIT = 20;

/** The longest run of consecutive non-blank lines of 1–2 characters in a body. */
function longestShortRun(body) {
  let best = 0, run = 0;
  for (const line of String(body ?? "").split("\n")) {
    const t = line.trim();
    if (t.length >= 1 && t.length <= 2) { run += 1; if (run > best) best = run; } else run = 0;
  }
  return best;
}

/**
 * The sections a save would fill with text one character per line: any section whose longest run of
 * 1–2 character lines reaches SPLIT_RUN_LIMIT and grew against the stored version. [] when the save is
 * fine. The PUT route refuses a save with any.
 */
export function charSplitSections(beforeMd, afterMd) {
  const before = new Map(parseSections(beforeMd ?? "").sections.map((s) => [s.name, s.body]));
  const out = [];
  for (const s of parseSections(afterMd ?? "").sections) {
    const now = longestShortRun(s.body);
    if (now >= SPLIT_RUN_LIMIT && now > longestShortRun(before.get(s.name) ?? "")) out.push(s.name);
  }
  return out;
}

const SECTION_ALIASES = [
  [/^company$|^about$|^the company$/, "Company"],
  [/^numbers?$|^metrics?$|^scoreboard$/, "Numbers"],
  [/^priorit(y|ies)$/, "Priorities"],
  [/^people$|^team$/, "People"],
  [/^voice$|^tone$/, "Voice"],
  [/^settled decisions?$|^decisions?$/, "Settled decisions"],
  [/^open questions?$|^questions?$/, "Open questions"],
  [/^who does what$|^roles?$/, "Who does what"],
  // Optional ninth section (Growth Director, 21 Nov 2026): the growth roster, read by code
  // (src/shared/boss/growth/roster.mjs). Only the businesses the Director serves carry it.
  [/^growth$|^growth roster$/, "Growth"],
];
export function canonicalSection(name) {
  const n = String(name ?? "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  for (const [re, canon] of SECTION_ALIASES) if (re.test(n)) return canon;
  return null;
}

// ─── The Numbers table ───────────────────────────────────────────────────────

const cells = (line) => line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

/** The Numbers table as rows. Never invents a value: an empty or [MISSING] Value is `null`. */
export function numbersRows(md) {
  const body = sectionBody(md, "Numbers") ?? "";
  const rows = [];
  for (const line of body.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const c = cells(line);
    if (/^metric$/i.test(c[0] ?? "") || /^-+$/.test((c[0] ?? "").replace(/:/g, ""))) continue;
    const metric = c[0] ?? "";
    if (!metric || metric === MISSING) continue;
    const value = (c[3] ?? "").trim();
    rows.push({
      metric,
      definition: c[1] ?? "",
      source: c[2] ?? "",
      value: !value || value === MISSING ? null : value,
      last_updated: (c[4] ?? "").trim() && c[4].trim() !== MISSING ? c[4].trim() : null,
    });
  }
  return rows;
}

/**
 * Set one metric's value (adding the row when it is new), stamped with the day. A producer that feeds
 * the metric may name its own definition and source (`with`), so the row says where the number came from.
 */
export function setNumber(md, metric, value, day, { definition = null, source = null } = {}) {
  const body = sectionBody(md, "Numbers") ?? "";
  const lines = body.split("\n").filter((l) => l.trim());
  const table = lines.filter((l) => l.trim().startsWith("|"));
  const rest = lines.filter((l) => !l.trim().startsWith("|"));
  const header = [NUMBERS_HEADER, NUMBERS_RULE];
  const data = table.filter((l) => { const c = cells(l); return !/^metric$/i.test(c[0] ?? "") && !/^-+$/.test((c[0] ?? "").replace(/:/g, "")); })
    .filter((l) => cells(l)[0] !== MISSING);
  const want = metric.trim().toLowerCase();
  let found = false;
  const next = data.map((l) => {
    const c = cells(l);
    if ((c[0] ?? "").toLowerCase() !== want) return l;
    found = true;
    return `| ${c[0]} | ${definition ?? c[1] ?? ""} | ${source ?? c[2] ?? ""} | ${value} | ${day} |`;
  });
  if (!found) next.push(`| ${metric.trim()} | ${definition ?? MISSING} | ${source ?? MISSING} | ${value} | ${day} |`);
  return replaceSection(md, "Numbers", [...header, ...next, ...rest.filter((l) => l.trim() !== MISSING)].join("\n"));
}

/** Scoreboard rows for one brain: every tracked metric, or one "not tracked yet" line. Never a guess. Personal has none. */
export function scoreboardRows(brain) {
  if (NOT_A_BUSINESS.includes(brain.slug)) return [];
  const rows = numbersRows(brain.body_md);
  if (!rows.length) return [{ slug: brain.slug, business: brain.title, metric: null, value: null, words: "not tracked yet", last_updated: null }];
  return rows.map((r) => ({
    slug: brain.slug, business: brain.title, metric: r.metric, value: r.value,
    words: r.value ?? "not tracked yet", last_updated: r.last_updated,
  }));
}

// ─── Private spans ───────────────────────────────────────────────────────────

/**
 * LP names, fund terms, deal terms and investor names are wrapped
 * `<!-- confidential -->…<!-- /confidential -->`. Only the Claude seat may read them. Everywhere
 * else they are cut out by `stripConfidential` — FAIL CLOSED: an opening mark with no close cuts
 * everything after it, and a stray close mark is removed.
 */
export const CONFIDENTIAL_OPEN = "<!-- confidential -->";
export const CONFIDENTIAL_CLOSE = "<!-- /confidential -->";
const OPEN_RE = /<!--\s*confidential\s*-->/i;
const CLOSE_RE = /<!--\s*\/\s*confidential\s*-->/i;
const ANY_MARK_RE = /<!--\s*\/?\s*confidential\s*-->/i;
export const PRIVATE_PLACEHOLDER = "(private part removed)";

export function hasConfidential(text) {
  return ANY_MARK_RE.test(String(text ?? ""));
}

/** The text inside each confidential span, in order (an unclosed mark runs to the end), the same reading stripConfidential cuts. */
export function confidentialSpans(text) {
  let rest = String(text ?? "");
  const out = [];
  for (;;) {
    const open = OPEN_RE.exec(rest);
    if (!open) break;
    const after = rest.slice(open.index + open[0].length);
    const close = CLOSE_RE.exec(after);
    if (!close) { out.push(after); break; }
    out.push(after.slice(0, close.index));
    rest = after.slice(close.index + close[0].length);
  }
  return out;
}
export function stripConfidential(text) {
  let rest = String(text ?? "");
  let out = "";
  for (;;) {
    const open = OPEN_RE.exec(rest);
    if (!open) { out += rest.replace(new RegExp(CLOSE_RE.source, "gi"), ""); break; }
    out += rest.slice(0, open.index).replace(new RegExp(CLOSE_RE.source, "gi"), "") + PRIVATE_PLACEHOLDER;
    const after = rest.slice(open.index + open[0].length);
    const close = CLOSE_RE.exec(after);
    if (!close) break; // unclosed: everything after the mark is private
    rest = after.slice(close.index + close[0].length);
  }
  return out;
}

// ─── Who reads which brain ───────────────────────────────────────────────────

/**
 * Each employee reads the brain(s) of the business(es) they serve, at the top of every job prompt.
 * "all" means every BUSINESS brain, summarised (Company, Priorities, Settled decisions); Simone
 * also reads "personal" (her own life and Boss OS itself), so hers is "all+personal". From the roster
 * (STATUS.md, migration 0384): Simone runs her day and is in charge of everything Boss OS runs. Camille runs the
 * Porch & Party briefing and Marketplace; Monique runs the brokerage and the fund's LP replies, the
 * outreach for time-2-read (its groups and institutions, owner 31 Oct 2026) and for Spry Labs (the
 * Industry Guides and the side businesses), and her TLC/Rooms-related jobs read the community brain
 * (`west-peek`, restructure 1 Nov 2026), so she reads all five; Danielle fixes every grid repo; Zora keeps the archive.
 * Kendra (systems), Toni (the isolated trading lane) and Imani (her own practice) serve no business.
 * Wynn and Parker are West Peek OS employees and read no Boss OS brain.
 * Toni (emp_risk) keeps the `risk` brain (owner, 1 Nov 2026: one Boss OS person owns it, Claude reviews).
 */
export const EMPLOYEE_BRAINS = Object.freeze({
  emp_chief: "all+personal",
  emp_research: ["porch-and-party"],
  emp_relationship: ["brokerage", "west-peek-ventures", "west-peek", "time-2-read", "spry", ...SPRY_APP_BRAINS],
  emp_repo: "all",
  emp_knowledge: "all",
  emp_continuity: [],
  emp_risk: ["risk"],
  emp_practice: [],
  // Noelle (Growth, 21 Nov 2026) reads ONLY the Growth sections of porch-and-party and spry (roster.mjs
  // growthSection) and each business's own groups of their Settled decisions (rulingsFor, her yes 22 Nov
  // 2026), never a whole brain: P&P's request names and private spans stay out.
  emp_growth: [],
});

export function brainsFor(employeeId) {
  const v = EMPLOYEE_BRAINS[String(employeeId ?? "")];
  if (v === "all") return { slugs: withTopicBrains(BUSINESS_SLUGS), summarised: true };
  // Simone also reads the operating map (owner, 16 Dec 2026: her goal is to keep the whole system together).
  if (v === "all+personal") return { slugs: withTopicBrains([...BUSINESS_SLUGS, "personal", OPERATING_MAP_SLUG]), summarised: true };
  return { slugs: Array.isArray(v) ? withTopicBrains(v) : [], summarised: false };
}

const PER_BRAIN_CHARS = 8000;
const SUMMARY_SECTION_CHARS = 500;
/** A plain document in a summarised read has no sections: its opening is read instead, this long. */
const SUMMARY_PLAIN_CHARS = 3000;
const cap = (s, n) => (s.length > n ? `${s.slice(0, n)}\n(… cut for length; the full brain is in Boss OS)` : s);

/**
 * The block an employee reads first. Private spans are kept here ONLY when `keepConfidential` is
 * set (the Claude seat); the router and the dispatch strip them again regardless.
 */
export function brainBlock(brains, { summarised = false, keepConfidential = false } = {}) {
  if (!brains.length) return "";
  const clean = (s) => (keepConfidential ? s : stripConfidential(s));
  const parts = [
    "==================================================",
    summarised ? "THE BUSINESSES YOU SERVE (their brains, summarised — read this first)"
      : brains.every((b) => b.slug === RISK_SLUG) ? "THE RISK RULES YOU KEEP (the risk brain — read this first)"
      : "THE BUSINESS YOU SERVE (its brain — read this first)",
    "==================================================",
    "This is the single source of truth about the business. Where it says [MISSING], nobody has written it yet: never invent it, say it is missing.",
    "",
  ];
  for (const b of brains) {
    const md = clean(String(b.body_md ?? ""));
    if (summarised && PLAIN_DOCS.includes(b.slug)) {
      const text = md.replace(/^#\s+.*\n?/, "").trim();
      // Still only its placeholder: nobody has written it yet, so it is missing, never a rule to follow.
      parts.push(`### ${b.title}`, text === PLAIN_PLACEHOLDERS[b.slug] ? MISSING : cap(text, SUMMARY_PLAIN_CHARS), "");
    } else if (summarised) {
      parts.push(`### ${b.title}`);
      for (const s of ["Company", "Priorities", "Settled decisions"]) {
        parts.push(`${s}: ${cap((sectionBody(md, s) ?? MISSING).replace(/\n+/g, " "), SUMMARY_SECTION_CHARS)}`);
      }
      parts.push(`Gaps still to fill: ${missingCount(md)}`, "");
    } else {
      parts.push(cap(md.trim(), PER_BRAIN_CHARS), "");
    }
  }
  return parts.join("\n").trim();
}

const WHOS_WHO_CHARS = 1500;
/**
 * The short "who's who" every employee reads so they route work to the right colleague: the team
 * doc's opening, private spans cut unless `keepConfidential`. Empty while it is still the placeholder.
 */
export function whosWhoBlock(teamDoc, { keepConfidential = false } = {}) {
  if (!teamDoc || typeof teamDoc.body_md !== "string") return "";
  const md = (keepConfidential ? teamDoc.body_md : stripConfidential(teamDoc.body_md))
    .replace(/^#\s+.*\n?/, "").trim();
  if (!md || md === TEAM_PLACEHOLDER_LINE) return "";
  return [
    "==================================================",
    "WHO'S WHO (send each piece of work to the colleague who owns it)",
    "==================================================",
    cap(md, WHOS_WHO_CHARS),
  ].join("\n");
}

// ─── Edits by email ──────────────────────────────────────────────────────────

const BRAIN_ALIASES = [
  [/^(p ?& ?p|p ?and ?p|pnp|porch( ?(&|and) ?party)?( ?901)?)$/, "porch-and-party"],
  [/^(time ?-? ?2 ?-? ?read|time ?to ?read|t2r)$/, "time-2-read"],
  // The fund (owner, 1 Nov 2026): West Peek Ventures is the fund only.
  [/^(wpv|west ?peek ?ventures|the fund|fund ?i|fund)$/, "west-peek-ventures"],
  // The community: West Peek itself, Rooms, TLC, westpeek.live, the join site.
  [/^(west ?peek|the ?community|community|west ?peek ?community|west ?peek ?events|events|tlc|rooms|tlc ?(&|and) ?rooms|westpeek\.?live|wpl|west ?peek ?live)$/, "west-peek"],
  // Spry Labs took in the Industry Guides (retired brain, 1 Nov 2026).
  [/^(spry|spry ?labs|industry ?guides|guides|the ?industry ?guides|industry-guides)$/, "spry"],
  [/^(spry ?ventures|spry\.?vc|brokerage|the ?brokerage|secondaries|the ?desk)$/, "brokerage"],
  [/^(a ?player ?mode|apm|aplayermode(\.com)?|bhpc)$/, "a-player-mode"],
  [/^(dream ?wedding|dw|dream ?wedding ?builder|weddingchecklistpdf(\.com)?)$/, "dream-wedding"],
  [/^(keep ?my ?proof|kmp|keepmyproof(\.com)?)$/, "keepmyproof"],
  [/^(approval ?prep|ap|approvalprep(\.com)?)$/, "approvalprep"],
  [/^(peace ?be ?still|pbs|every ?tongue|peacebestillapp(\.com)?)$/, "peace-be-still"],
  [/^(wkys|we ?keep ?you ?spry|wekeepyouspry(\.com)?)$/, "wkys"],
  [/^(friends|friends'? ?businesses)$/, "friends"],
  [/^(personal|boss ?os)$/, "personal"],
  [/^(who'?s ?who)$/, "team"],
  [/^(operating ?map|ops ?map)$/, "operating-map"],
];
export function brainSlugFor(words) {
  const n = String(words ?? "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9&.' -]/g, " ").replace(/\s+/g, " ").trim();
  if (BRAIN_SLUGS.includes(n)) return n;
  if (RETIRED_BRAINS[n]) return RETIRED_BRAINS[n];
  for (const [re, slug] of BRAIN_ALIASES) if (re.test(n)) return slug;
  return null;
}

const SECTION_WORDS = "company|numbers?|metrics?|priorit(?:y|ies)|people|voice|settled decisions?|decisions?|open questions?|questions?|who does what";
// "<brain> brain: <rest>"  or  "<brain> <section>: <rest>"
const HEADER_RE = new RegExp(
  `^\\s*(?<brain>[a-z0-9&.'’ -]{2,40}?)\\s+(?:brain\\s*[:\\-—–]\\s*(?<rest>.*)|(?<section>${SECTION_WORDS})\\s*[:\\-—–]\\s*(?<rest2>.*))$`, "i");
const SIGN_OFF = /^(thanks|thank you|thx|ty|best|cheers|sequoia|s|-+|--|sent from my .*)[,.!]?$/i;

/** "1 grow sales 2 hire" → ["1. grow sales", "2. hire"], only when the numbers run 1, 2, 3 in order. */
function numberedItems(text) {
  const t = String(text).trim();
  if (!/^1[.)]?\s/.test(t)) return null;
  const parts = t.split(/(?:^|\s)(\d{1,2})[.)]?\s+/).filter((x) => x !== "");
  const items = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    if (Number(parts[i]) !== items.length + 1) return null;
    items.push(`${items.length + 1}. ${parts[i + 1].trim()}`);
  }
  return items.length >= 2 ? items : null;
}

/**
 * Brain edits in her own words. Each edit: { slug, section, op: "add" | "replace" | "set_number", lines, metric?, value? }.
 * Only edits that name a real brain AND a real section count; anything else is not an edit.
 */
export function parseBrainEdits(text, today = new Date().toISOString().slice(0, 10)) {
  const lines = String(text ?? "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    const m = HEADER_RE.exec(line);
    const named = m ? brainSlugFor(m.groups.brain) : null;
    // A plain document (the team's who's who) has no sections: it is edited on its screen, not by a section line.
    const slug = named && !PLAIN_DOCS.includes(named) ? named : null;
    if (m && slug) {
      cur = { slug, section: m.groups.section ?? null, first: (m.groups.rest ?? m.groups.rest2 ?? "").trim(), more: [] };
      blocks.push(cur);
    } else if (cur && line && !SIGN_OFF.test(line)) {
      cur.more.push(line);
    }
  }
  const edits = [];
  for (const b of blocks) {
    let sectionWords = b.section;
    let rest = b.first;
    let op = "replace";
    if (!sectionWords) {
      // "<brain> brain: add settled decision …" / "… brain: priorities: …" / "… brain: set revenue to 9"
      const add = new RegExp(`^(?:add|new)\\s+(?:an?\\s+)?(?<s>${SECTION_WORDS})\\s*[:\\-—–]?\\s*(?<r>.*)$`, "i").exec(rest);
      const sec = new RegExp(`^(?<s>${SECTION_WORDS})\\s*[:\\-—–]\\s*(?<r>.*)$`, "i").exec(rest);
      const set = /^set\s+(?<metric>.+?)\s+(?:to|=|:)\s+(?<value>.+)$/i.exec(rest);
      if (set) { edits.push({ slug: b.slug, section: "Numbers", op: "set_number", metric: set.groups.metric.trim(), value: set.groups.value.trim(), lines: [] }); continue; }
      if (add) { sectionWords = add.groups.s; rest = add.groups.r; op = "add"; }
      else if (sec) { sectionWords = sec.groups.s; rest = sec.groups.r; }
      else continue;
    } else {
      const add = /^(?:add|new)\s*[:\-—–]?\s+(?<r>.*)$/i.exec(rest);
      const set = /^set\s+(?<metric>.+?)\s+(?:to|=|:)\s+(?<value>.+)$/i.exec(rest);
      if (set && canonicalSection(sectionWords) === "Numbers") { edits.push({ slug: b.slug, section: "Numbers", op: "set_number", metric: set.groups.metric.trim(), value: set.groups.value.trim(), lines: [] }); continue; }
      if (add) { rest = add.groups.r; op = "add"; }
    }
    const section = canonicalSection(sectionWords);
    if (!section) continue;
    const textLines = [rest, ...b.more].map((l) => l.trim()).filter(Boolean);
    if (!textLines.length) continue;
    let out;
    if (section === "Settled decisions") {
      out = textLines.map((l) => decisionLine(l, today));
      op = "add";
    } else if (section === "Priorities" && textLines.length === 1 && numberedItems(textLines[0])) {
      out = numberedItems(textLines[0]);
    } else {
      out = textLines;
    }
    edits.push({ slug: b.slug, section, op, lines: out });
  }
  return edits;
}

/** "- YYYY-MM-DD — decision — why". Her "because …" / "— …" becomes the why; no why is [MISSING]. */
export function decisionLine(text, today) {
  const t = String(text).replace(/^[-*•]\s*/, "").trim();
  if (/^\d{4}-\d{2}-\d{2}\s+—/.test(t)) return `- ${t}`;
  const m = /^(?<what>.+?)\s*(?:\s—\s|\s–\s|\s-\s|,?\s+because\s+|;\s*why:?\s*)(?<why>.+)$/i.exec(t);
  const what = (m?.groups.what ?? t).replace(/[.\s]+$/, "");
  const why = (m?.groups.why ?? MISSING).replace(/[.\s]+$/, "");
  return `- ${today} — ${what} — ${why}`;
}

/** Apply one parsed edit to a brain's markdown. */
export function applyEdit(md, edit, today) {
  if (edit.op === "set_number") return setNumber(md, edit.metric, edit.value, today);
  if (edit.op === "add") return appendToSection(md, edit.section, edit.lines);
  return replaceSection(md, edit.section, edit.lines.join("\n"));
}

// ─── The Monday check ────────────────────────────────────────────────────────

const SHORT = {
  "porch-and-party": "P&P", "west-peek-ventures": "West Peek Ventures", "west-peek": "West Peek", brokerage: "Spry Ventures",
  spry: "Spry Labs", "time-2-read": "Time-2-Read", "a-player-mode": "A Player Mode", "dream-wedding": "Dream Wedding",
  keepmyproof: "KeepMyProof", approvalprep: "ApprovalPrep", "peace-be-still": "Peace Be Still",
};

/**
 * BRAIN SIZE AND SHAPE (her ask 4 Dec 2026, "is the brain system messy?"). A brain an agent reads first
 * aims at BRAIN_WORDS_TARGET words; past BRAIN_WORDS_MAX (the target + 25%) it is too big to read and is
 * named on the Monday line until it is split. Two "## Settled decisions" headings anywhere in a brain,
 * even glued mid-line, is a broken save (4 Dec 2026: a script's replace() turned "$149.99" into
 * "## Settled decisions\n49.99" inside spry); the PUT refuses a save that adds one.
 */
export const BRAIN_WORDS_TARGET = 8000;
export const BRAIN_WORDS_MAX = 10000;
export function brainShape(md) {
  const text = String(md ?? "");
  const words = text.split(/\s+/).filter(Boolean).length;
  const settled = (text.match(/## Settled decisions/g) ?? []).length;
  return { words, settled, tooBig: words > BRAIN_WORDS_MAX, overTarget: words > BRAIN_WORDS_TARGET, twoSettled: settled > 1 };
}
/** The Monday line's size-and-shape phrase, or null when every brain is in shape. */
export function shapeBit(brains) {
  // An archive is meant to be long and never edited: it is not counted for size or age (18 Dec 2026).
  const big = brains.filter((b) => !ARCHIVE_BRAINS.includes(b.slug)).map((b) => ({ b, s: brainShape(b.body_md) })).filter((x) => x.s.tooBig).sort((a, b) => b.s.words - a.s.words);
  const two = brains.filter((b) => brainShape(b.body_md).twoSettled);
  const bits = [];
  if (big.length) bits.push(`${big.map((x) => `${shortName(x.b)} ${x.s.words.toLocaleString("en-US")} words`).join(", ")} (over ${BRAIN_WORDS_MAX.toLocaleString("en-US")}: split ${big.length === 1 ? "it" : "them"})`);
  if (two.length) bits.push(`${two.map(shortName).join(", ")}: two Settled decisions sections`);
  return bits.length ? bits.join(" · ") : null;
}
export const shortName = (b) => SHORT[b.slug] ?? b.title;

/** The stale-brain phrase both lines share, or null: "P&P brain not updated in 94 days". */
export function staleBit(brains, now = Date.now()) {
  const stale = brains.filter((b) => !ARCHIVE_BRAINS.includes(b.slug) && isStale(b.updated_at, now)).sort((a, b) => a.updated_at - b.updated_at);
  if (stale.length === 1) return `${shortName(stale[0])} brain not updated in ${daysSince(stale[0].updated_at, now)} days`;
  if (stale.length > 1) return `${stale.length} brains not updated in 90+ days (oldest: ${shortName(stale[0])}, ${daysSince(stale[0].updated_at, now)} days)`;
  return null;
}

/**
 * One plain line about the brains alone. Never red: "Brains: all fresh", or what is stale and how
 * many gaps are left, e.g. "P&P brain not updated in 94 days · 6 gaps across 3 brains".
 */
export function cohesionLine(brains, now = Date.now()) {
  // Rule 0: no brain read is never "all fresh".
  if (!brains?.length) return "Brains: none read, so freshness, gaps, size and shape are unchecked";
  // A topic brain holds only what moved into it: its unwritten sections are not gaps to fill (18 Dec 2026).
  const gaps = brains.filter((b) => !TOPIC_CHILDREN.includes(b.slug)).map((b) => ({ b, n: missingCount(b.body_md) })).filter((x) => x.n > 0);
  const total = gaps.reduce((s, x) => s + x.n, 0);
  const bits = [];
  const stale = staleBit(brains, now);
  if (stale) bits.push(stale);
  const shape = shapeBit(brains);
  if (shape) bits.push(shape);
  if (total > 0) bits.push(`${total} ${total === 1 ? "gap" : "gaps"} across ${gaps.length} ${gaps.length === 1 ? "brain" : "brains"}`);
  return bits.length ? `Brains: ${bits.join(" · ")}` : "Brains: all fresh";
}

// ─── The whole-setup check (the Mac half, owner's Company Brains plan step 10) ──────────────────

/**
 * What the Mac's Monday check sends (`scripts/ops/cohesion-check.mjs` → POST /brains/cohesion/mac).
 * Every field is a plain list or number; names only, never contents.
 */
export const MAC_CHECK_FIELDS = Object.freeze([
  "strays_moved", "memory_index_lines", "memory_index_too_big", "repos_checked", "repos_missing_pointer",
  "skills_checked", "skills_flagged", "copy_age_hours", "copy_restarted", "copy_fresh_after", "unchecked",
]);

const names = (list, max = 3) => {
  const l = list.slice(0, max);
  const more = list.length - l.length;
  if (more > 0) return `${l.join(", ")} and ${more} more`;
  return l.length > 1 ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}` : (l[0] ?? "");
};
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * ONE plain line for Simone's Monday email covering the whole setup: the brains (stale ones) and,
 * from the Mac, memory, repo pointers, skills and the local brain copy. `mac` is this week's record
 * or null. RULE 0: with no Mac record this week the line says so; it never says "all clear".
 * Examples: "Cohesion: all clear", "Cohesion: moved 2 stray memory notes to the archive; the
 * dream-wedding-builder repo is missing its brain pointer".
 */
function cohesionParts(brains, mac, now) {
  const fixed = [];
  const problems = [];
  if (!mac) {
    problems.push("the Mac's weekly check did not run this week, so memory, repo notes, skills and the brain copy went unchecked");
  } else {
    const strays = Array.isArray(mac.strays_moved) ? mac.strays_moved.length : 0;
    if (strays) fixed.push(`moved ${plural(strays, "stray memory note")} to the archive`);
    if (mac.copy_restarted && mac.copy_fresh_after) fixed.push("restarted the hourly brain copy");
    if (mac.copy_restarted && !mac.copy_fresh_after) problems.push(`the brain copy on the Mac is ${Math.round(mac.copy_age_hours ?? 0)} hours old and a restart did not bring it back`);
    if (mac.memory_index_too_big) problems.push(`the memory index has grown to ${mac.memory_index_lines} lines; it should stay a short index`);
    const repos = Array.isArray(mac.repos_missing_pointer) ? mac.repos_missing_pointer : [];
    if (repos.length === 1) problems.push(`the ${repos[0]} repo is missing its brain pointer`);
    else if (repos.length > 1 && repos.length <= 3) problems.push(`the ${names(repos)} repos are missing their brain pointer`);
    else if (repos.length > 3) problems.push(`${repos.length} repos are missing their brain pointer (${names(repos)})`);
    const skills = [...new Set((Array.isArray(mac.skills_flagged) ? mac.skills_flagged : []).map((s) => s.skill ?? s))];
    if (skills.length === 1) problems.push(`the ${skills[0]} skill has a rule that contradicts the house rules`);
    else if (skills.length > 1) problems.push(`${skills.length} skills have rules that contradict the house rules (${names(skills)})`);
    // A skill copying a rule instead of pointing to it (1 Nov 2026): said, never blocking.
    const restating = Array.isArray(mac.skills_restating) ? mac.skills_restating : [];
    const restSkills = [...new Set(restating.map((s) => s.skill ?? s))];
    if (restating.length) problems.push(`${plural(restating.length, "skill line")} ${restating.length === 1 ? "copies a rule" : "copy rules"} instead of pointing to ${restating.length === 1 ? "it" : "them"} (${names(restSkills)})`);
    // The validator matrix (1 Nov 2026): a validator missing from its repo's list or from the matrix is
    // said here, never blocking (`matrixFlagWords`, src/shared/boss/validators/matrix.mjs).
    if (typeof mac.validators_flag === "string" && mac.validators_flag) problems.push(mac.validators_flag);
    // The Social Map (8 Nov 2026): an account, sameAs or posting job missing from the map, a dead URL or a
    // stale live_auto job is one clause here, never an email (scripts/ops/lib/social-map.mjs).
    if (typeof mac.social_map_flag === "string" && mac.social_map_flag) problems.push(mac.social_map_flag);
    // The Email Map and the Schedule against what really sends and runs (8 Nov 2026), never blocking.
    if (typeof mac.maps_flag === "string" && mac.maps_flag) problems.push(mac.maps_flag);
    const unchecked = Array.isArray(mac.unchecked) ? mac.unchecked : [];
    if (unchecked.length) problems.push(`${names(unchecked, 5)} could not be checked`);
  }
  const stale = staleBit(brains, now); // the brain staleness, reused from cohesionLine
  if (stale) problems.push(stale);
  return { fixed, problems, ran: Boolean(mac) };
}

export function cohesionCheckLine(brains, mac, now = Date.now()) {
  const { fixed, problems } = cohesionParts(brains, mac, now);
  if (!problems.length) return fixed.length ? `Cohesion: all clear (${fixed.join(" and ")})` : "Cohesion: all clear";
  return `Cohesion: ${[...(fixed.length ? [fixed.join(" and ")] : []), ...problems].join("; ")}`;
}

/**
 * THE MONDAY EMAIL'S LINE (23 Nov 2026 live read: the whole check line, with repo slugs, validator
 * kinds and a quote cut mid-word, reached her inbox "like a server log"). The tidying is the team's,
 * so the email says how many things and where the list is; the Brains page keeps every detail
 * (`cohesionCheckLine`). A Mac check that did not run is still said plainly (Rule 0).
 */
export function cohesionEmailLine(brains, mac, now = Date.now(), { macPaused = false } = {}) {
  // The Mac half is paused on the Schedule (14 Dec 2026, her go): not run is what she asked for. The brains half still speaks.
  if (!mac && macPaused && brains?.length) {
    const stale = staleBit(brains, now);
    return `Weekly check of the brains: ${stale ? `${stale}. The team is updating them.` : "all fresh."}`;
  }
  const { fixed, problems, ran } = cohesionParts(brains, mac, now);
  if (!ran) return `Weekly check of the setup: ${problems[0]}. The team is looking.`;
  const did = fixed.length ? `${fixed.join(" and ")}. ` : "";
  if (!problems.length) return `Weekly check of the setup: all clear. ${did}`.trim();
  return `Weekly check of the setup: ${did}${problems.length} ${problems.length === 1 ? "thing" : "things"} for the team to tidy, nothing for you. The list is on the Brains page.`;
}
