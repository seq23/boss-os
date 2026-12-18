#!/usr/bin/env node
/**
 * THE BUSINESS MAP AGAINST THE BRAINS (her yes to the redo plan, 4 Dec 2026, item 7).
 *
 * src/shared/boss/business-map.json is the one place her screens and emails read a business's status
 * from; the brains are where her rulings are written. This check says when the two have drifted:
 *
 *   - every `ruling.words` in the map must still stand in its brain (a ruling rewritten or removed
 *     there means the map is quoting something she no longer says);
 *   - a brain's dated line (`- YYYY-MM-DD — …`, Settled decisions) newer than the map's `asOf` that
 *     names a business, unit, agent or switch on the map is a ruling the map has not taken in yet.
 *     The newest brain line wins: update the map entry and its `asOf` in the same change.
 *   - a quoted ruling whose dated brain line was amended later (it carries a day after the ruling's own,
 *     up to today, e.g. "(LIFTED 2026-12-05: …)") has been replaced by a newer ruling, even though its words
 *     still stand: the map is still quoting the old one (5 Dec 2026: the growth pause was lifted in the spry
 *     brain the same day the map's asOf moved, so neither rule above saw it and the map kept the pause).
 *
 * It reads ~/Brains/<slug>.md (the hourly pull's copy) or `--dir <folder>`.
 *
 *   npm run map:check                 # PASS exit 0 · DRIFT exit 1 · UNREAD exit 3
 *
 * Rule 0: a brain the map names that cannot be read, or no brain read at all, is UNREAD and exits 3,
 * never PASS. Nothing is written anywhere.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BUSINESS_MAP, mapEntries } from "../../src/shared/boss/businessMap.mjs";
import { readWithTopics } from "../../src/shared/boss/brains/brain.mjs";

const norm = (s) => String(s ?? "").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every brain slug the map names: each entry's own brain and each ruling's. */
export function brainsNamed(map = BUSINESS_MAP) {
  const out = new Set();
  for (const e of mapEntries(map)) {
    if (e.brain) out.add(e.brain);
    if (e.ruling?.brain) out.add(e.ruling.brain);
  }
  return [...out].sort();
}

/** The names a brain line may use for an entry: its key, label and aliases (3+ characters, so "P&P" counts). */
function namesOf(e) {
  return [e.key, e.label, ...(e.aliases ?? [])].filter((n) => typeof n === "string" && n.trim().length >= 3);
}

/**
 * The verdict. `readBrain(slug)` returns the brain's text, or null when it cannot be read.
 * → { verdict: "PASS" | "DRIFT" | "UNREAD", read: number, lines: string[] }
 */
export function checkMap(map, readBrain, { today = centralToday() } = {}) {
  const slugs = brainsNamed(map);
  const text = new Map();
  const unread = [];
  for (const s of slugs) {
    let t = null;
    try { t = readBrain(s); } catch { t = null; }
    if (typeof t !== "string" || !t.trim()) unread.push(s); else text.set(s, t);
  }
  if (!slugs.length || !text.size || unread.length) {
    return { verdict: "UNREAD", read: text.size, lines: [`NAMED STOP [MAP_BRAINS_UNREAD] ${unread.length ? `could not read: ${unread.join(", ")}` : "the map names no brain"} (${text.size} of ${slugs.length} read)`] };
  }
  const lines = [];
  const entries = mapEntries(map);
  for (const e of entries) {
    if (!e.ruling) continue;
    if (!norm(text.get(e.ruling.brain)).includes(norm(e.ruling.words))) {
      lines.push(`DRIFT ${e.label}: the map quotes "${e.ruling.words}" (${e.ruling.brain}, ${e.ruling.date}) and that brain no longer says it`);
      continue;
    }
    for (const raw of text.get(e.ruling.brain).split("\n")) {
      if (!/^\s*-\s*\d{4}-\d{2}-\d{2}\s+[—-]/.test(raw) || !norm(raw).includes(norm(e.ruling.words))) continue;
      const later = [...raw.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1]).filter((d) => d > e.ruling.date && d <= today);
      if (later.length) {
        lines.push(`DRIFT ${e.label}: the ruling the map quotes (${e.ruling.brain}, ${e.ruling.date}) was replaced on ${later.sort().at(-1)}; the newer ruling wins: "${raw.trim().slice(0, 200)}"`);
      }
    }
  }
  const asOf = String(map.asOf ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) lines.push("DRIFT the map has no asOf day, so no brain line can be judged newer");
  const patterns = entries.map((e) => ({ e, re: new RegExp(`(^|[^\\w])(${namesOf(e).map(escape).join("|")})(?=$|[^\\w])`, "i") })).filter((p) => namesOf(p.e).length);
  for (const [slug, t] of text) {
    for (const raw of t.split("\n")) {
      const m = /^\s*-\s*(\d{4}-\d{2}-\d{2})\s+[—-]/.exec(raw);
      if (!m || m[1] <= asOf) continue;
      const named = patterns.filter((p) => p.re.test(raw)).map((p) => p.e.label);
      if (named.length) lines.push(`DRIFT ${slug} ruling of ${m[1]} is newer than the map (asOf ${asOf}) and names ${[...new Set(named)].join(", ")}: "${raw.trim().slice(0, 160)}"`);
    }
  }
  return { verdict: lines.length ? "DRIFT" : "PASS", read: text.size, lines };
}

/** Today in her zone (Central), YYYY-MM-DD. */
function centralToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Reads <dir>/<slug>.md; null when it is not there. */
export const brainReader = (dir) => (slug) => {
  // The brain AND its topic brains (brain.mjs TOPIC_BRAINS), or null when any is unread.
  try { return readWithTopics(slug, (x) => readFileSync(join(dir, `${x}.md`), "utf8")); } catch { return null; }
};

async function main() {
  const i = process.argv.indexOf("--dir");
  const dir = i > 0 ? process.argv[i + 1] : join(homedir(), "Brains");
  const r = checkMap(BUSINESS_MAP, brainReader(dir));
  for (const l of r.lines) console.log(l);
  console.log(`map-check: ${r.verdict} — ${r.read} brain(s) read from ${dir}, ${mapEntries(BUSINESS_MAP).filter((e) => e.ruling).length} ruling(s) on the map`);
  process.exit(r.verdict === "PASS" ? 0 : r.verdict === "DRIFT" ? 1 : 3);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
