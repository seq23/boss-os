/**
 * PLAN REVIEW: a plan's constraints carry their source, its owner's areas are all covered, its
 * abbreviations are spelled out, and a strategy plan has no empty input.
 *
 * Built from a lesson seen 19 times on 4 and 5 Dec 2026: plans handed to her carried constraints
 * nobody could trace to a written rule of hers, left an agent's owned areas without a daily flow or
 * growth line, used abbreviations she had to ask about, and went out as "strategy" with required
 * inputs blank. Each is one rule below; `reviewPlan` is pure, so the test and the CLI
 * (`npm run plan:review -- <plan.md>`) run the same code.
 *
 * A plan is markdown. The reader looks for:
 *   - `Owner: <agent>` and `Kind: strategy` lines (anywhere before the first `## `), or a title
 *     with "strategy" in it;
 *   - `## Constraints`: one `- ` line per constraint, each citing its source;
 *   - `## Daily flow` and `## Growth`: one `- <area or agent>: <text>` line per owned area and agent;
 *   - `## Inputs` (strategy plans): one `- <name>: <value>` line per input;
 *   - `## Items` (when present): one `- <item>: size <S|M|L|words>; ETA <N>h; due <date>; reason <why>` line
 *     per piece of work. Each states its size and an ETA in hours; an item under one day (24h) due
 *     later than tomorrow needs a `reason` (lesson of 4 Dec 2026, slow delivery and wrong timelines, seen 6 times);
 *   - `## Glossary`: one `- <ABBR>: <meaning>` line per abbreviation not spelled out in the text.
 *
 * Result: `fails` (the plan may not go to her) and `questions` (go to her as questions, never as
 * settled constraints). An unsourced constraint is a question, not a failure: it may be right, and
 * only she can say so.
 */
import { BUSINESS_MAP } from "./businessMap.mjs";
import { PLAYBOOK_FIELDS } from "./growth/roster.mjs";
import RULES from "./rules.json" with { type: "json" };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const dayNumber = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d) / 86400000);
/** A day number for the first date in `s` (2026-12-04 or 4 Dec 2026), or null. */
export function dateIn(s) {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  if (iso) return dayNumber(+iso[1], +iso[2], +iso[3]);
  const w = new RegExp(`\\b(\\d{1,2}) (${MONTH}) (\\d{4})\\b`, "i").exec(s);
  return w ? dayNumber(+w[3], MONTHS.indexOf(w[2].slice(0, 3).toLowerCase()) + 1, +w[1]) : null;
}
/** The ETA in hours stated in `s` ("ETA 3h", "ETA: 2 days" = 48), or null. */
export function etaHours(s) {
  const m = /\beta\b[:\s]*~?\s*(\d+(?:\.\d+)?)\s*(h|hr|hrs|hours?|d|days?)\b/i.exec(s);
  return m ? Number(m[1]) * (/^d/i.test(m[2]) ? 24 : 1) : null;
}
/**
 * Problems with one plan item line: no size, no ETA in hours, or an under-one-day item due after
 * tomorrow with no stated reason. `today` is a Date (default now).
 */
export function itemProblems(line, today = new Date()) {
  const out = [];
  const hours = etaHours(line);
  if (!/\bsize\b[:\s]+\S/i.test(line)) out.push("no size (write `size S`, `M` or `L`, or in words)");
  if (hours === null) out.push("no ETA in hours (write `ETA 3h`)");
  // The due date is the one after the last `due`, never a date named in the item itself ("the 20 Dec 2026 launch").
  const due = dateIn(/.*\bdue\b[:\s]*(.*)$/i.exec(line.replace(/\breason\b.*$/i, ""))?.[1] ?? "");
  const todayN = dayNumber(today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate());
  const reason = /\b(?:reason|because)\b[:\s]+(?!(?:tbd|tbc|todo|none|n\/a)\b)\S{3}/i.test(line);
  if (hours !== null && hours < 24 && due !== null && due > todayN + 1 && !reason) out.push(`under a day (${hours}h) but due after tomorrow with no reason (write \`reason <why>\` or schedule it by tomorrow)`);
  return out;
}

/** The inputs every strategy plan fills: the growth playbook's fields, the repo's one strategy shape. */
export const STRATEGY_INPUTS = Object.freeze([...PLAYBOOK_FIELDS]);
/**
 * Short words in capitals that are emphasis, not abbreviations (plain English, and the gap markers other
 * rules catch). A letters-only word of five or more capitals (NEVER, AWAITING, REJECTED) is read as
 * emphasis too: real abbreviations that long are rare, and an emphasis word flagged on every plan would
 * teach everyone to ignore the check.
 */
export const NOT_ABBREVIATIONS = Object.freeze([
  "OK", "ETA", "TEST", "AM", "PM", "MISSING", "TBD", "TBC", "TODO",
  "A", "NO", "NOT", "ONE", "TWO", "ALL", "AND", "THE", "FOR", "OFF", "ON", "OR", "IS", "IT", "IN", "OF", "TO",
  "BE", "DO", "NOW", "YES", "STOP", "LIVE", "DONE", "HER", "SHE", "HE", "WHY", "WHAT", "HOW", "NEW", "PASS",
  "FAIL", "ONLY", "MUST", "EVER", "EACH", "BAR", "REAL", "GET", "POST", "PUT", "SET", "RUN", "SEND", "SENT",
  "OPEN", "SAID", "WILL", "CAN", "USE", "MAY", "BUT", "ANY", "NEXT", "LAST", "HOLD", "SKIP", "KEEP", "DROP",
  "HELD", "READ", "DOWN", "UP", "OUT", "OWN", "WHO", "OUR", "WE", "YOU", "ITS", "NONE", "LATE", "SOON", "GO",
  "SAY", "ASK", "BUY", "SELL", "PAID", "FREE", "WAS", "ARE", "HAS", "HAD", "NOR", "IF", "AS", "AT", "BY", "SO",
  "THIS", "THAT", "WITH", "FROM", "THEN", "WHEN", "WHERE", "MORE", "LESS", "MOST", "SAME", "ALSO", "JUST",
  "VERY", "BOTH", "EVEN", "HERE", "BACK", "ONCE", "DAY", "WEEK", "TIME", "YEAR", "FULL", "HALF", "MAIN",
  "SAFE", "SURE", "TRUE", "WRONG", "LEFT", "MADE", "MAKE", "TAKE", "TOLD", "TELL", "HAND", "HANDS", "WAIT",
]);
const EMPHASIS = /^[A-Z]{5,}$/;
const EMPTY = /^(?:|\[MISSING\]|TBD|TBC|TODO|\?+|…|\.\.\.|-+)$/i;

const RULE_IDS = new Set((RULES.rules ?? []).map((r) => r.id));
const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*";
const DATE = `(?:\\d{1,2} ${MONTH} \\d{4}|\\d{4}-\\d{2}-\\d{2})`;

/**
 * The written source a constraint line cites, or null. Accepted: a rules-registry id that exists
 * (`rule: agents-never-pay`), her dated words or ruling (`her words, 4 Dec 2026`, `owner, 2026-12-04`,
 * `her yes 6 Dec 2026`), a brain's dated settled decision (`brain spry, 2026-12-04`), or a risk rule
 * id (`R-WEB-03`). An unknown rule id is not a source.
 */
export function constraintSource(line) {
  const s = String(line ?? "");
  const rule = /\brule[:\s]+`?([a-z0-9]+(?:-[a-z0-9]+)+)`?/i.exec(s);
  if (rule && RULE_IDS.has(rule[1].toLowerCase())) return `rule ${rule[1].toLowerCase()}`;
  if (new RegExp(`\\b(?:her words|her ruling|her yes|her ask|owner|she said)\\b[^\\n]{0,40}?${DATE}`, "i").test(s)) return "her dated words";
  if (new RegExp(`\\bbrain[:\\s]+[a-z0-9-]+[^\\n]{0,40}?${DATE}`, "i").test(s)) return "a brain's settled decision";
  if (/\bR-[A-Z]+-\d{2,}\b/.test(s)) return "a risk rule";
  return null;
}

/** `{ head, sections }`: the lines before the first `## `, and each `## ` section's lines by lower-case title. */
export function planSections(md) {
  const sections = {};
  const head = [];
  let cur = null;
  for (const line of String(md ?? "").split("\n")) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) { cur = h[1].toLowerCase(); sections[cur] = sections[cur] ?? []; continue; }
    (cur ? sections[cur] : head).push(line);
  }
  return { head, sections };
}

/** The `- name: value` entries of a section, by lower-case name. A name may be followed by `(required)`. */
function entries(lines = []) {
  const out = new Map();
  for (const line of lines) {
    const m = /^\s*[-*]\s+\**([^:*]+?)\**\s*(\(required\))?\s*[:—–]\s*(.*)$/.exec(line);
    if (m) out.set(m[1].trim().toLowerCase(), { value: m[3].trim(), required: Boolean(m[2]) });
  }
  return out;
}

const bullets = (lines = []) => lines.filter((l) => /^\s*[-*]\s+\S/.test(l)).map((l) => l.replace(/^\s*[-*]\s+/, "").trim());

/** The areas (businesses and units) an agent leads on the business map, and the agent itself. */
export function ownedBy(agent, map = BUSINESS_MAP) {
  const a = String(agent ?? "").trim().toLowerCase();
  const found = (map.agents ?? []).find((x) => x.name.toLowerCase() === a);
  if (!found) return null;
  const areas = [];
  for (const b of map.businesses ?? []) {
    if (String(b.lead ?? "").toLowerCase() === a) areas.push(b);
    for (const u of b.units ?? []) if (String(u.lead ?? "").toLowerCase() === a) areas.push(u);
  }
  return { agent: found.name, areas };
}

const namesOf = (e) => [e.key, e.label, e.name, ...(e.aliases ?? [])].filter(Boolean).map((n) => String(n).toLowerCase());

/** Abbreviations the plan uses and never spells out, in order of first use. */
export function undefinedAbbreviations(md) {
  const text = String(md ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\bR-[A-Z]+-\d+\b/g, " ");
  const glossary = entries(planSections(md).sections.glossary);
  const seen = [];
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9&]{1,7}(?=s?\b)/g)) {
    const ab = m[0];
    if (NOT_ABBREVIATIONS.includes(ab) || EMPHASIS.test(ab) || /^\d/.test(ab) || seen.includes(ab)) continue;
    seen.push(ab);
  }
  return seen.filter((ab) => {
    if (glossary.has(ab.toLowerCase()) && !EMPTY.test(glossary.get(ab.toLowerCase()).value)) return false;
    const esc = ab.replace(/[&]/g, "\\&");
    // "Limited Partners (LPs)" or "LP (limited partner)": spelled out beside it, somewhere in the plan.
    if (new RegExp(`[A-Za-z]{2,}[^()\\n]*\\(${esc}s?\\)`).test(text)) return false;
    if (new RegExp(`\\b${esc}s?\\s+\\((?![A-Z0-9&]+s?\\))[^)]{3,}\\)`).test(text)) return false;
    return true;
  });
}

/**
 * Review one plan. `map` is the business map (the live one by default).
 * Returns `{ fails, questions, owner, kind }`; the plan passes when `fails` is empty.
 */
export function reviewPlan(md, { map = BUSINESS_MAP, today = new Date() } = {}) {
  const fails = [];
  const questions = [];
  const body = String(md ?? "");
  if (!body.trim()) return { fails: ["the plan is empty: nothing was reviewed."], questions, owner: null, kind: null };
  const { head, sections } = planSections(body);
  const headText = head.join("\n");

  // 1. Every constraint cites a written rule of hers, or it is a question for her.
  for (const c of bullets(sections.constraints)) {
    if (!constraintSource(c)) questions.push(`Which written rule of hers sets this constraint? "${c}" (cite a rule id, her dated words, a brain's dated decision or a risk rule, or drop it).`);
  }

  // 2. Every area the owner leads, and the owner, has a daily-flow and a growth entry.
  const ownerLine = /^\s*\**owner\**\s*:\s*(.+?)\s*$/im.exec(headText);
  const owner = ownerLine ? ownerLine[1] : null;
  if (!owner) {
    questions.push("Who owns this plan? Add an `Owner: <agent>` line so its areas can be checked.");
  } else {
    const owned = ownedBy(owner, map);
    if (!owned) {
      fails.push(`the owner "${owner}" is not an agent on the business map, so what they own is undefined.`);
    } else {
      const wanted = [{ name: owned.agent, label: owned.agent }, ...owned.areas];
      for (const title of ["daily flow", "growth"]) {
        const got = entries(sections[title]);
        if (!sections[title]) { fails.push(`no "## ${title === "daily flow" ? "Daily flow" : "Growth"}" section: ${owned.agent}'s areas have no ${title} entry.`); continue; }
        for (const e of wanted) {
          const hit = namesOf(e).map((n) => got.get(n)).find(Boolean);
          if (!hit || EMPTY.test(hit.value)) fails.push(`${e.label ?? e.name} (owned by ${owned.agent}) has no ${title} entry.`);
        }
      }
    }
  }

  // 3. Every abbreviation is spelled out or in the glossary.
  for (const ab of undefinedAbbreviations(body)) fails.push(`"${ab}" is never spelled out: write it in full once, e.g. "words (${ab})", or add it to "## Glossary".`);

  // 4. A strategy plan has every required input filled.
  const title = (/^#\s+(.+)$/m.exec(headText) ?? [])[1] ?? "";
  const kindLine = /^\s*\**kind\**\s*:\s*(.+?)\s*$/im.exec(headText);
  const kind = kindLine ? kindLine[1].toLowerCase() : /strategy/i.test(title) ? "strategy" : null;
  if (kind === "strategy") {
    const inputs = entries(sections.inputs);
    if (!sections.inputs) fails.push(`a strategy plan with no "## Inputs" section: ${STRATEGY_INPUTS.join(", ")} are all empty.`);
    else {
      const required = new Set([...STRATEGY_INPUTS, ...[...inputs].filter(([, v]) => v.required).map(([k]) => k)]);
      for (const name of required) {
        const v = inputs.get(name);
        if (!v || EMPTY.test(v.value)) fails.push(`strategy input "${name}" is empty.`);
      }
    }
  }

  // 5. Every work item states its size and an ETA in hours; an under-one-day item is not parked past tomorrow unexplained.
  for (const item of bullets(sections.items)) for (const p of itemProblems(item, today)) fails.push(`item "${item.slice(0, 60)}": ${p}.`);
  return { fails, questions, owner, kind };
}
