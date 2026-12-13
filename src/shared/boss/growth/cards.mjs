/**
 * THE GROWTH CARDS AND HER 2 CENTS (Noelle plan phase 4, "What you see", her yes 4 Dec 2026).
 *
 * One card per business the business map gives Noelle (an entry marked `playbook`, or one she leads),
 * showing its playbook: the `### <Name>` entry in the `## Growth` section of its brain (a unit with no
 * brain of its own lives in its business's brain). The 10 fields are read by the names in the plan;
 * a field not written yet is named, never invented. A business brain's entries that no map line claims
 * (the friends' client sites) are cards of that business.
 *
 * Her note ("add a note" on a card, or "note for Noelle: <business>: …" to Simone) is written by
 * addNote: her words verbatim, dated, as the FIRST line under that entry's `- sequoia's notes:` field
 * (newest first). Only that field changes; every other byte of the brain stays as it was. An entry the
 * brain does not have is refused (NO_PLAYBOOK), never created half-written: phase 1 writes the entries.
 *
 * The bet log (phase 3, bets.mjs and growth/bets.ts) fills the Bets tab in BET_COLUMNS' shape.
 *
 * THE PLAYS (5 Dec 2026): each card carries its entry's `- plays:` lines, read by roster.mjs parsePlays (the one
 * parser), and Noelle's plays edit is applyPlays: it rewrites only that field, with her reason, through the
 * brains' one save path (growth/playbookNotes.ts saveStrategy, the one route that edits plays). Every other byte of the brain stays as it was.
 */
import { sectionBody, stripConfidential } from "../brains/brain.mjs";
import { BUSINESS_MAP, findEntry, reasonOf } from "../businessMap.mjs";
import { parsePlays, PLAY_PARTS, PLAY_STATUSES } from "./roster.mjs";

export const NOTES_FIELD = "sequoia's notes";
/** The 10 playbook fields (plan section 2), in the plan's order: [field name in the brain, label on the card]. */
export const PLAYBOOK_FIELDS = Object.freeze([
  ["strategy", "Strategy"], ["customer", "Customer"], ["channels", "Channels"], ["current bet", "Current bet"],
  ["good looks like", "Good looks like"], ["kill rule", "Kill rule"], ["limits", "Limits"], ["season", "Season"],
  ["learned", "Learned"], [NOTES_FIELD, "Sequoia's notes"],
]);
/** The bet log's agreed shape (plan, "Memory of results"): [column, label]. */
export const BET_COLUMNS = Object.freeze([
  ["business", "Business"], ["channel", "Channel"], ["number", "Number"], ["floor", "Floor"],
  ["start", "Start"], ["judge", "Judge date"], ["verdict", "Verdict"], ["lesson", "Lesson"],
]);
/** The line phase 1 writes after the field name; "none yet" or an empty field becomes it on the first note. */
export const NOTES_HEADER = "her words, verbatim and dated, newest first; inputs to judgement, never per-post rules";
export const NOTE_MAX = 4000;

const plain = (label) => String(label ?? "").replace(/\s*\(.*$/, "").trim();
const FIELD_RE = /^-\s*([a-z][a-z' -]*?)\s*:\s*(.*)$/i;
const PLACEHOLDER_RE = /^(none( yet)?|\[MISSING\]|-|—)?\.?$/i;

/** The map entries Noelle has a card for, in map order: { key, label, brain, status, held, unit, hasUnits }. */
export function noelleHomes(map = BUSINESS_MAP) {
  const out = [];
  const hers = (e) => e.playbook === true || e.lead === "Noelle";
  const held = (e) => (e.status === "live" ? null : `${e.status} ${reasonOf(e)}`);
  for (const b of map?.businesses ?? []) {
    const units = b.units ?? [];
    if (hers(b)) out.push({ key: b.key, label: plain(b.label), brain: b.brain, status: b.status, held: held(b), unit: false, hasUnits: units.length > 0 });
    for (const u of units) {
      if (!hers(u)) continue;
      const over = b.status !== "live" ? b : u;
      out.push({ key: u.key, label: plain(u.label), brain: u.brain ?? b.brain, status: over.status, held: held(over), unit: true, hasUnits: false });
    }
  }
  return out;
}

/** Every `### ` entry of a Growth section: { label, key, start, end (line indexes in `lines`), fields: { name: { first, more } } }. */
export function parseEntries(lines, from = 0, to = lines.length) {
  const out = [];
  let cur = null; let last = null;
  for (let i = from; i < to; i++) {
    const line = lines[i];
    const h = /^###\s+(.+?)\s*$/.exec(line);
    if (h) { if (cur) cur.end = i; cur = { label: h[1], key: null, start: i, end: to, fields: {} }; out.push(cur); last = null; continue; }
    if (!cur) continue;
    const f = FIELD_RE.exec(line);
    if (f) { last = f[1].toLowerCase().trim(); cur.fields[last] = { first: f[2].trim(), more: [], at: i, end: i + 1 }; if (last === "key") cur.key = f[2].trim().toLowerCase(); continue; }
    if (/^\s+\S/.test(line) && last) { cur.fields[last].more.push(line); cur.fields[last].end = i + 1; }
    else if (line.trim()) last = null;
  }
  return out;
}

/** [start, end) of the `## Growth` section's body in `lines`, or null. */
function growthRange(lines) {
  const s = lines.findIndex((l) => /^##\s+Growth\s*$/i.test(l));
  if (s < 0) return null;
  let e = lines.findIndex((l, i) => i > s && /^##\s/.test(l) && !l.startsWith("###"));
  if (e < 0) e = lines.length;
  return [s + 1, e];
}

/** The map key an entry stands for (its `key:` line or heading, through the map's keys, labels and aliases), or null. */
const mapKeyOf = (e, map) => findEntry(e.key ?? "", map)?.key ?? findEntry(e.label, map)?.key ?? null;
const slugOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The card key an entry makes for `home`, or null when it is not this home's: a unit's entry is the one the
 * map gives that unit's key; a business's are those the map gives the business (its aliases can name several,
 * the friends' client sites) and those the map does not know, each keyed by its own `key:` line.
 */
function cardKeyOf(e, home, map) {
  const k = mapKeyOf(e, map);
  if (home.unit) return k === home.key ? home.key : null;
  // An entry the map gives another business is that one's, unless only an alias names it there and its own
  // `key:` line says otherwise (WPP-llm lives in the community brain; the map lists it among the friends).
  if (k && k !== home.key && !(e.key && e.key !== k)) return null;
  const own = e.key ?? slugOf(e.label);
  return own === home.key ? home.key : own;
}

/** The entries of one brain that make cards for `home`: the first per card key, flagged when doubled. */
function entriesFor(home, entries, map) {
  const by = new Map();
  for (const e of entries) {
    const key = cardKeyOf(e, home, map);
    if (!key) continue;
    if (by.has(key)) by.get(key).doubled = true; else by.set(key, { ...e, cardKey: key, doubled: false });
  }
  return [...by.values()];
}

/** Her notes in a notes field: each `  - ` line under it is one note (deeper lines continue it), newest first. */
export function notesOf(field) {
  if (!field) return [];
  const out = [];
  for (const l of field.more) {
    const item = /^ {1,3}[-*]\s+(.*)$/.exec(l);
    if (item) out.push(item[1]);
    else if (out.length) out[out.length - 1] += `\n${l.trim()}`;
  }
  if (!out.length && field.first && !PLACEHOLDER_RE.test(field.first) && field.first !== NOTES_HEADER) out.push(field.first);
  return out;
}

const fieldText = (f) => (f ? [f.first, ...f.more.map((l) => l.trim())].filter(Boolean).join("\n") : null);

/**
 * The cards, in map order. `reads` is { [brain slug]: { md } | { error } }: a brain that was not read
 * makes its cards "not read: why", never "no playbook".
 */
export function growthCards(reads, map = BUSINESS_MAP) {
  const cards = [];
  for (const home of noelleHomes(map)) {
    const base = { home: home.key, brain: home.brain, status: home.status, held: home.held };
    const read = reads?.[home.brain];
    if (!read || read.error != null || typeof read.md !== "string") {
      if (!home.hasUnits) cards.push({ ...base, key: home.key, label: home.label, unread: `not read: ${read?.error ?? "the brain was not read"}`, playbook: false, fields: [], missing: [], notes: [] });
      continue;
    }
    const lines = stripConfidential(read.md).replace(/\r\n/g, "\n").split("\n");
    const range = growthRange(lines);
    const entries = range ? parseEntries(lines, range[0], range[1]) : [];
    const found = entriesFor(home, entries, map);
    if (!found.length && !home.hasUnits) {
      cards.push({ ...base, key: home.key, label: home.label, unread: null, playbook: false, fields: [], missing: PLAYBOOK_FIELDS.map(([, l]) => l), notes: [], plays: [], playProblems: [] });
    }
    for (const e of found) {
      const fields = PLAYBOOK_FIELDS.filter(([n]) => n !== NOTES_FIELD && e.fields[n] && !PLACEHOLDER_RE.test(fieldText(e.fields[n]))).map(([n, label]) => ({ name: n, label, text: fieldText(e.fields[n]) }));
      const missing = PLAYBOOK_FIELDS.filter(([n]) => n !== NOTES_FIELD && !fields.some((f) => f.name === n)).map(([, l]) => l);
      const plays = e.fields.plays ? parsePlays(e.fields.plays.first, e.fields.plays.more) : { plays: [], problems: [] };
      cards.push({
        ...base, key: e.cardKey, label: e.cardKey === home.key ? home.label : e.label, unread: null, playbook: true,
        fields, missing, notes: notesOf(e.fields[NOTES_FIELD]), plays: plays.plays, playProblems: plays.problems, ...(e.doubled ? { problem: `${e.label} has two playbook entries in the ${home.brain} brain; the first is shown` } : {}),
      });
    }
  }
  return cards;
}

/** The card a key or a name stands for ("KeepMyProof", "KMP", "keepmyproof"), or null. */
export function cardFor(cards, name, map = BUSINESS_MAP) {
  const n = String(name ?? "").trim().toLowerCase();
  if (!n) return null;
  const viaMap = findEntry(n, map)?.key ?? null;
  return cards.find((c) => c.key === n || c.label.toLowerCase() === n || (viaMap && c.key === viaMap && c.home === viaMap)) ?? null;
}

class NoteError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

/** Her words as brain lines: the first `  - <day>: …`, the rest indented under it, so no line can start a field or a heading. */
export function noteLines(text, day) {
  const words = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!words) throw new NoteError("EMPTY_NOTE", "The note is empty; nothing was saved.");
  if (words.length > NOTE_MAX) throw new NoteError("NOTE_TOO_LONG", `The note is ${words.length} characters; keep it under ${NOTE_MAX}. Nothing was saved.`);
  const [first, ...rest] = words.split("\n");
  return [`  - ${day}: ${first}`, ...rest.map((l) => `    ${l}`.trimEnd() || "    ")];
}

/**
 * Write her note into `card`'s entry in the brain markdown `md` (the raw document, private spans kept).
 * → { md, already }: `already` when the same dated words are there (a double tap, a retried email), md unchanged.
 * Throws NoteError NO_PLAYBOOK when the brain has no entry for the card, EMPTY_NOTE, NOTE_TOO_LONG.
 */
export function addNote(md, card, text, day, map = BUSINESS_MAP) {
  const add = noteLines(text, day);
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const range = growthRange(lines);
  const entries = range ? parseEntries(lines, range[0], range[1]) : [];
  const home = noelleHomes(map).find((h) => h.key === card.home);
  const entry = home ? entries.find((e) => cardKeyOf(e, home, map) === card.key) : null;
  if (!entry) throw new NoteError("NO_PLAYBOOK", `${card.label} has no playbook in the ${card.brain} brain yet, so the note was not saved.`);
  const field = entry.fields[NOTES_FIELD];
  if (field) {
    if (field.more.map((l) => l.trimEnd()).join("\n").includes(add.map((l) => l.trimEnd()).join("\n"))) return { md, already: true };
    const head = PLACEHOLDER_RE.test(field.first) ? NOTES_HEADER : field.first;
    lines.splice(field.at, 1, `- ${NOTES_FIELD}: ${head}`, ...add);
  } else {
    let at = entry.end;
    while (at > entry.start + 1 && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, `- ${NOTES_FIELD}: ${NOTES_HEADER}`, ...add);
  }
  return { md: lines.join("\n"), already: false };
}

/**
 * NOELLE'S OWN STRATEGY EDIT (her weekly run, her ruling 5 Dec 2026: she applies her own strategy changes, logged).
 * Only three fields: Learned (her dated lines added newest first), the current bet and the channels (replaced).
 * Sequoia's notes and every other field are never touched. → { md, changed: [field names] }.
 * Throws NoteError NO_PLAYBOOK when the brain has no entry for the card.
 */
export const STRATEGY_FIELDS = Object.freeze(["learned", "current bet", "channels"]);
export function applyStrategy(md, card, edit, day, map = BUSINESS_MAP) {
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const range = growthRange(lines);
  const entries = range ? parseEntries(lines, range[0], range[1]) : [];
  const home = noelleHomes(map).find((h) => h.key === card.home);
  const entry = home ? entries.find((e) => cardKeyOf(e, home, map) === card.key) : null;
  if (!entry) throw new NoteError("NO_PLAYBOOK", `${card.label} has no playbook in the ${card.brain} brain yet, so the strategy edit was not saved.`);
  const one = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
  // Bottom-up, so earlier line numbers stay right.
  const jobs = [];
  if (Array.isArray(edit?.learned) && edit.learned.length) jobs.push(["learned", (f) => {
    const add = edit.learned.map((l) => `  - ${day}: ${one(l)}`).filter((l) => !f?.more.some((m) => m.trimEnd() === l));
    return add.length ? { first: f && !PLACEHOLDER_RE.test(f.first) ? f.first : "what worked and what did not, newest first", more: [...add, ...(f?.more ?? [])] } : null;
  }]);
  if (typeof edit?.current_bet === "string" && one(edit.current_bet)) jobs.push(["current bet", (f) => (f && f.first === one(edit.current_bet) && !f.more.length ? null : { first: one(edit.current_bet), more: [] })]);
  if (typeof edit?.channels === "string" && one(edit.channels)) jobs.push(["channels", (f) => (f && f.first === one(edit.channels) && !f.more.length ? null : { first: one(edit.channels), more: [] })]);
  const changed = [];
  const at = (f) => (f ? f.at : entry.end);
  for (const [name, make] of jobs.sort((a, b) => at(entry.fields[b[0]]) - at(entry.fields[a[0]]))) {
    const f = entry.fields[name];
    const next = make(f);
    if (!next) continue;
    const block = [`- ${name}: ${next.first}`, ...next.more];
    if (f) lines.splice(f.at, 1 + f.more.length, ...block);
    else { let i = entry.end; while (i > entry.start + 1 && !lines[i - 1].trim()) i--; lines.splice(i, 0, ...block); }
    changed.push(name);
  }
  return { md: lines.join("\n"), changed };
}

/**
 * NOELLE'S OWN FIELD (brain-write, 5 Dec 2026): set one field of `card`'s entry that is hers to keep, never one of the 10
 * playbook fields (a playbook change is a proposal to Sequoia, or her logged strategy edit), its key or its plays.
 * `field` is the lower-case name; `lines` is [first, ...more] already shaped (more indented). Replaces the field when
 * present, else adds it at the entry's end. → { md, before } (`before` the field's old lines, [] when new).
 * Throws NoteError NO_PLAYBOOK when the brain has no entry for the card.
 */
export function setOwnField(md, card, field, lines, map = BUSINESS_MAP) {
  const all = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const range = growthRange(all);
  const entries = range ? parseEntries(all, range[0], range[1]) : [];
  const home = noelleHomes(map).find((h) => h.key === card.home);
  const entry = home ? entries.find((e) => cardKeyOf(e, home, map) === card.key) : null;
  if (!entry) throw new NoteError("NO_PLAYBOOK", `${card.label} has no playbook in the ${card.brain} brain yet, so nothing was saved.`);
  const f = entry.fields[field];
  const block = [`- ${field}: ${lines[0]}`, ...lines.slice(1)];
  let before = [];
  if (f) { before = all.slice(f.at, f.end); all.splice(f.at, f.end - f.at, ...block); }
  else { let i = entry.end; while (i > entry.start + 1 && !all[i - 1].trim()) i--; all.splice(i, 0, ...block); }
  return { md: all.join("\n"), before };
}

/** The most plays one entry holds, and the longest part: a play line is read on a phone. */
export const PLAYS_MAX = 20;
export const PLAY_PART_MAX = 300;
export const PLAYS_FIELD = "plays";
const PLAY_KEYS = Object.freeze(["channel", "series", "cadence", "madeBy", "judgedOn", "status"]);

/** One play as its brain line. Refuses (BAD_PLAY) a part that is empty, too long or carries a "|"; never trims it into sense. */
export function playLine(p, i = 0) {
  const parts = PLAY_KEYS.map((k) => String(p?.[k] ?? "").replace(/\s+/g, " ").trim());
  const name = (k) => PLAY_PARTS[PLAY_KEYS.indexOf(k)];
  PLAY_KEYS.forEach((k, j) => {
    if (!parts[j]) throw new NoteError("BAD_PLAY", `Play ${i + 1} has no ${name(k)}; nothing was saved.`);
    if (parts[j].length > PLAY_PART_MAX) throw new NoteError("BAD_PLAY", `Play ${i + 1}'s ${name(k)} is ${parts[j].length} characters; keep each part under ${PLAY_PART_MAX}. Nothing was saved.`);
    if (parts[j].includes("|")) throw new NoteError("BAD_PLAY", `Play ${i + 1}'s ${name(k)} has a "|", which splits a play line; nothing was saved.`);
  });
  const status = parts[5].split(" ")[0].toLowerCase();
  if (!PLAY_STATUSES.includes(status)) throw new NoteError("BAD_PLAY", `Play ${i + 1}'s status is "${parts[5]}"; it is one of ${PLAY_STATUSES.join(", ")}. Nothing was saved.`);
  return `  - ${parts.join(" | ")}`;
}

/**
 * Noelle's plays edit (5 Dec 2026): the WHOLE plays list of `card`'s entry becomes `plays`, in order. Only the
 * `- plays:` field and its lines change; a new field goes right under `- channels:` (else at the entry's end).
 * → { md, changed: false } when the lines are already those. `why` is required: the edit is logged with it.
 * Throws NoteError NO_PLAYBOOK, NO_REASON, NO_PLAYS (an empty list would delete every play: pause them instead),
 * TOO_MANY_PLAYS, BAD_PLAY. A refused edit changes nothing.
 */
export function applyPlays(md, card, plays, why, map = BUSINESS_MAP) {
  if (!String(why ?? "").trim()) throw new NoteError("NO_REASON", "A plays edit needs its reason (why); nothing was saved.");
  if (!Array.isArray(plays) || !plays.length) throw new NoteError("NO_PLAYS", "An empty plays list would delete every play; set a play's status to paused instead. Nothing was saved.");
  if (plays.length > PLAYS_MAX) throw new NoteError("TOO_MANY_PLAYS", `${plays.length} plays; keep it to ${PLAYS_MAX}. Nothing was saved.`);
  const add = plays.map((p, i) => playLine(p, i));
  const lines = String(md ?? "").replace(/\r\n/g, "\n").split("\n");
  const range = growthRange(lines);
  const entries = range ? parseEntries(lines, range[0], range[1]) : [];
  const home = noelleHomes(map).find((h) => h.key === card.home);
  const entry = home ? entries.find((e) => cardKeyOf(e, home, map) === card.key) : null;
  if (!entry) throw new NoteError("NO_PLAYBOOK", `${card.label} has no playbook in the ${card.brain} brain yet, so the plays were not saved.`);
  const block = [`- ${PLAYS_FIELD}:`, ...add];
  const field = entry.fields[PLAYS_FIELD];
  if (field) {
    // field.end: one past its last line, so a blank line between two plays is replaced with them, never left behind.
    const old = lines.slice(field.at, field.end);
    if (old.map((l) => l.trimEnd()).join("\n") === block.join("\n")) return { md, changed: false };
    lines.splice(field.at, field.end - field.at, ...block);
  } else {
    const ch = entry.fields.channels;
    let at = ch ? ch.end : entry.end;
    if (!ch) while (at > entry.start + 1 && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, ...block);
  }
  return { md: lines.join("\n"), changed: true };
}
