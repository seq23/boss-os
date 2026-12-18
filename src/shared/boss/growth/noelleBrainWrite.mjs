/**
 * NOELLE'S BRAIN WRITE (Open Loops 790zyz, 5 Dec 2026): the one narrow path by which Noelle writes a company brain.
 * The rules live here, pure, so her client (scripts/ops/noelle.mjs `brain-write`) refuses early and the Worker
 * (POST /api/growth/noelle/brain, routes/growth.ts) refuses again on the real brain before the one save path
 * (saveBrainBody: a revision, noted "by Noelle").
 *
 * She may write only:
 *   - `Growth/<her business>/<field>`: one field of her own business's `### ` entry that is hers to keep. Never one of
 *     the 10 playbook fields (her charter: a playbook field she thinks is wrong is a proposal to Sequoia; Learned,
 *     current bet and channels are her logged strategy edit, POST /noelle/strategy), never `key` or `plays`.
 *   - `Numbers`: rows `| metric | definition | source | value |`; the day is the server's. A row she adds is stamped
 *     with source "Noelle — …"; a row someone else set is never overwritten by her.
 *   - `Open questions`: lines added at the end, dated and signed; nothing already there is changed.
 * Never `Settled decisions` (her rulings), `History (superseded)` or any other section; never the personal, risk, team
 * or west-peek-ventures brains (nor any brain outside her list); never text with a confidential mark; never a section
 * or field that holds a confidential span (a replace could drop it); never more than WRITE_MAX characters. After the
 * edit, every other section, the head and every confidential span must be byte-identical, or nothing is saved.
 */
import { confidentialSpans, hasConfidential, parseSections, setNumber, topicBrainsOf, MISSING } from "../brains/brain.mjs";
import { BUSINESS_MAP } from "../businessMap.mjs";
import { cardFor, growthCards, PLAYBOOK_FIELDS, setOwnField } from "./cards.mjs";

/** The brains she may write: her read list (NOELLE_BRAINS, scripts/ops/noelle.mjs) without risk. */
const WRITE_PARENTS = ["spry", "a-player-mode", "dream-wedding", "keepmyproof", "approvalprep", "peace-be-still", "porch-and-party", "time-2-read", "wkys"];
/** A topic brain (brain.mjs TOPIC_BRAINS) is written like its parent: hers when the parent is, never hers when it is not (18 Dec 2026). */
export const NOELLE_WRITE_BRAINS = Object.freeze(WRITE_PARENTS.flatMap((s) => [s, ...topicBrainsOf(s)]));
/** Never hers, whatever a list says: the life rulings, the risk rules, the roster and the fund. */
export const NEVER_WRITE_BRAINS = Object.freeze(["personal", ...topicBrainsOf("personal"), "risk", "team", "operating-map", "spry-archive", "wkys-archive", "personal-archive", "west-peek-ventures"]);
/** A brain she may write only one section of (wkys: its playbook is the only part of it that is growth work). */
export const WRITE_SECTION_ONLY = Object.freeze(Object.fromEntries(["wkys", ...topicBrainsOf("wkys")].map((s) => [s, "Growth"])));
/** The sections, as she names them, and what each is. */
export const WRITE_SECTIONS = Object.freeze({ growth: "Growth", numbers: "Numbers", "open questions": "Open questions" });
/** Fields of a Growth entry that are never hers to set: the 10 playbook fields, the entry's key and its plays. */
export const LOCKED_FIELDS = Object.freeze([...PLAYBOOK_FIELDS.map(([n]) => n), "key", "plays"]);
export const WRITE_MAX = 8000;
export const NUMBERS_MAX_ROWS = 20;
export const QUESTIONS_MAX = 10;
export const CELL_MAX = 200;
const FIELD_NAME_RE = /^[a-z][a-z' -]{0,39}$/;

export class BrainWriteStop extends Error {
  constructor(code, why) { super(`NAMED STOP [${code}] ${why}`); this.code = code; }
}
const stop = (code, why) => { throw new BrainWriteStop(code, why); };
const lf = (s) => String(s ?? "").replace(/\r\n?/g, "\n");

/**
 * Check what she asked to write, before any brain is read. → { slug, kind: "growth"|"numbers"|"questions", entry, field, lines }
 * (`lines` the non-blank lines of her text, trimmed at the end). Throws BrainWriteStop on every refusal.
 */
export function checkBrainWrite(slug, section, text) {
  const s = String(slug ?? "").trim().toLowerCase();
  if (NEVER_WRITE_BRAINS.includes(s) || !NOELLE_WRITE_BRAINS.includes(s)) stop("PRIVATE_BRAIN", `"${s.slice(0, 60)}" is not a brain you may write (yours: ${NOELLE_WRITE_BRAINS.join(", ")})`);
  const [head, entry = "", field = "", ...extra] = String(section ?? "").split("/").map((p) => p.trim());
  const name = Object.hasOwn(WRITE_SECTIONS, head.toLowerCase()) ? WRITE_SECTIONS[head.toLowerCase()] : null;
  if (!name) stop("PRIVATE_SECTION", `"${head.slice(0, 60)}" is not yours to write; you may write Growth/<your business>/<field>, Numbers or Open questions (Settled decisions and History are hers)`);
  const only = Object.hasOwn(WRITE_SECTION_ONLY, s) ? WRITE_SECTION_ONLY[s] : null;
  if (only && name !== only) stop("PRIVATE_SECTION", `${s}: only its "${only}" section is yours to write`);
  if (name === "Growth" && (!entry || !field || extra.length)) stop("WRITE_SHAPE", "a Growth write names Growth/<your business>/<field>");
  if (name !== "Growth" && (entry || field)) stop("WRITE_SHAPE", `${name} is written whole, with no "/" part`);
  const f = field.toLowerCase();
  if (name === "Growth" && !FIELD_NAME_RE.test(f)) stop("WRITE_SHAPE", "a field name is lower-case letters, spaces, ' or -, at most 40 characters");
  if (name === "Growth" && LOCKED_FIELDS.includes(f)) stop("HER_FIELD", `"${f}" is a playbook field, the key or the plays: a playbook change is a proposal to Sequoia or your logged strategy edit, never a brain write`);
  const body = lf(text);
  if (body.length > WRITE_MAX) stop("WRITE_TOO_LONG", `the text is ${body.length} characters; the most is ${WRITE_MAX}`);
  if (hasConfidential(body)) stop("CONFIDENTIAL_TEXT", "the text holds a confidential mark; confidential words are never yours to write");
  const lines = body.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
  if (!lines.length) stop("WRITE_EMPTY", "the text is empty; nothing to write");
  if (name === "Numbers" && lines.length > NUMBERS_MAX_ROWS) stop("WRITE_TOO_LONG", `at most ${NUMBERS_MAX_ROWS} rows at a time`);
  if (name === "Open questions" && lines.length > QUESTIONS_MAX) stop("WRITE_TOO_LONG", `at most ${QUESTIONS_MAX} questions at a time`);
  if (name === "Numbers") for (const l of lines) numberRow(l);
  return { slug: s, kind: name === "Growth" ? "growth" : name === "Numbers" ? "numbers" : "questions", section: name, entry, field: f, lines };
}

/** One of her Numbers lines as { metric, definition, source, value }; four cells, none empty, none over CELL_MAX. */
function numberRow(line) {
  const t = line.trim();
  if (!t.startsWith("|") || !t.endsWith("|")) stop("NUMBERS_SHAPE", "each Numbers line is | metric | definition | source | value |");
  const c = t.slice(1, -1).split("|").map((x) => x.trim());
  if (c.length !== 4 || c.some((x) => !x || x === MISSING || x.length > CELL_MAX)) stop("NUMBERS_SHAPE", `each Numbers line is four filled cells of at most ${CELL_MAX} characters: | metric | definition | source | value |`);
  if (/^metric$/i.test(c[0]) || /^-+$/.test(c[0].replace(/:/g, ""))) stop("NUMBERS_SHAPE", "send rows only, no header or rule line");
  return { metric: c[0], definition: c[1], source: c[2], value: c[3] };
}

/** [start, end) of the top `## <name>` section's body in `lines` (end = the next top heading), or null. */
function sectionRange(lines, name) {
  const s = lines.findIndex((l) => /^##\s/.test(l) && !l.startsWith("###") && l.replace(/^##\s+/, "").trim().toLowerCase() === name.toLowerCase());
  if (s < 0) return null;
  let e = lines.findIndex((l, i) => i > s && /^##\s/.test(l) && !l.startsWith("###"));
  if (e < 0) e = lines.length;
  return [s + 1, e];
}

const NOELLE_SOURCE = "Noelle — ";

/**
 * Apply a checked write (checkBrainWrite's result) to the raw brain `md` (confidential spans kept) on `day`.
 * → { md, note }. Throws BrainWriteStop when the write is refused on the real brain.
 */
export function applyBrainWrite(md, w, day, map = BUSINESS_MAP) {
  const raw = lf(md);
  const lines = raw.split("\n");
  let next;
  let note;
  if (w.kind === "growth") {
    const card = cardFor(growthCards({ [w.slug]: { md: raw } }, map).filter((c) => c.brain === w.slug && c.playbook), w.entry, map);
    if (!card) stop("NOT_YOUR_ENTRY", `${w.slug} has no Growth playbook of yours called "${w.entry.slice(0, 60)}"`);
    const shaped = [w.lines[0].trim(), ...w.lines.slice(1).map((l) => (/^\s/.test(l) ? l : `  ${l}`))];
    let out;
    try { out = setOwnField(raw, card, w.field, shaped, map); } catch (e) { if (e?.code) stop(e.code, e.message); throw e; }
    if (hasConfidential(out.before.join("\n"))) stop("CONFIDENTIAL_SECTION", `${card.label}'s "${w.field}" holds a confidential span; it is not yours to replace`);
    next = out.md;
    note = `Noelle wrote Growth / ${card.label} / ${w.field}${out.before.length ? "" : " (new field)"}`;
  } else {
    const range = sectionRange(lines, w.section);
    if (!range) stop("NO_SECTION", `${w.slug} has no "${w.section}" section`);
    const body = lines.slice(range[0], range[1]);
    if (hasConfidential(body.join("\n"))) stop("CONFIDENTIAL_SECTION", `${w.slug}'s ${w.section} holds a confidential span; it is not yours to change`);
    let made;
    if (w.kind === "numbers") {
      let mini = `## Numbers\n${body.join("\n")}`;
      for (const l of w.lines) {
        const r = numberRow(l);
        const was = parseSections(mini).sections[0].body.split("\n").find((x) => x.trim().startsWith("|") && (x.trim().slice(1).split("|")[0] ?? "").trim().toLowerCase() === r.metric.toLowerCase());
        const wasSource = was ? (was.trim().slice(1, -1).split("|")[2] ?? "").trim() : null;
        if (was && !wasSource.startsWith(NOELLE_SOURCE)) stop("NOT_HER_NUMBER", `"${r.metric.slice(0, 60)}" was set by someone else (source: ${wasSource.slice(0, 60) || "none"}); add your own metric instead`);
        mini = setNumber(mini, r.metric, r.value, day, { definition: r.definition, source: `${NOELLE_SOURCE}${r.source.replace(new RegExp(`^${NOELLE_SOURCE}`), "")}` });
      }
      made = parseSections(mini).sections[0].body.split("\n");
      note = `Noelle wrote Numbers (${w.lines.length} row${w.lines.length === 1 ? "" : "s"})`;
    } else {
      const kept = body.filter((l) => l.trim() && l.trim() !== MISSING && l.trim() !== `- ${MISSING}`);
      made = [...kept, ...w.lines.map((l) => `- ${day} (Noelle): ${l.trim().replace(/^[-*]\s+/, "")}`)];
      note = `Noelle added ${w.lines.length} open question${w.lines.length === 1 ? "" : "s"}`;
    }
    next = [...lines.slice(0, range[0]), ...made, "", ...lines.slice(range[1])].join("\n");
  }
  untouchedElsewhere(raw, next, w);
  return { md: next, note };
}

/** The post-check: head, every other section and every confidential span byte-identical; for Growth, only her field moved. */
export function untouchedElsewhere(before, after, w) {
  const a = parseSections(before); const b = parseSections(after);
  const bad = (why) => stop("OTHER_SECTION_CHANGED", `${why}; nothing was saved`);
  if (a.head !== b.head) bad("the brain's head would change");
  if (a.sections.length !== b.sections.length) bad("the brain's sections would change");
  a.sections.forEach((s, i) => {
    if (b.sections[i].name !== s.name) bad("the brain's sections would move");
    if (s.name !== w.section && b.sections[i].body !== s.body) bad(`${s.name} would change`);
  });
  if (JSON.stringify(confidentialSpans(before)) !== JSON.stringify(confidentialSpans(after))) bad("a confidential span would change");
  if (w.kind === "growth" && withoutField(before, w.field) !== withoutField(after, w.field)) bad(`something besides "${w.field}" would change`);
}

/** The brain's non-blank lines with every `- <field>:` block (the line and its indented lines under it) taken out. */
function withoutField(md, field) {
  const out = [];
  let skip = false;
  for (const line of lf(md).split("\n")) {
    if (!line.trim()) continue; // blank lines carry nothing; a new field sits before the entry's trailing blanks
    if (!/^\s/.test(line)) skip = line.toLowerCase().startsWith(`- ${field}:`);
    if (!skip) out.push(line);
  }
  return out.join("\n");
}
