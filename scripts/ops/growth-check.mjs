#!/usr/bin/env node
/**
 * `npm run growth:check` — THE PLAYBOOK CHECK (Noelle phase 1, 4 Dec 2026).
 *
 * Every business Noelle serves has one playbook: a `### ` entry in the "## Growth" section of the brain
 * the business map names for it (src/shared/boss/business-map.json `playbook`, read by growthHomes in
 * src/shared/boss/growth/roster.mjs). This check holds the three together:
 *
 *   - every map business or unit marked `playbook` has its entry, in the brain the map says;
 *   - every entry states all 10 playbook fields and the lines code reads, with no unknown or doubled field;
 *   - an entry's `paused:` line agrees with the map (the map says what is live; a brain that says "no"
 *     for a parked unit, or holds a live one, contradicts it);
 *   - every social account channel an entry lists has its row in the Social Map for that business
 *     (src/shared/boss/socialMap/manifest.json), so no playbook names an account the map does not know;
 *   - every play line reads (six parts, a known status); a focus business or A Player Mode with no plays is a
 *     WARN line (5 Dec 2026: plays are being written; a warning never changes the verdict).
 *
 * It reads ~/Brains/<slug>.md (the hourly pull's copy) or `--dir <folder>`. CI has no brain access (a
 * public repo with no secrets): tests/growthCheck.test.ts runs the same function on test copies, and the
 * Mac's hourly brain pull (scripts/brains/pull.mjs) runs it on the real brains.
 *
 *   npm run growth:check            # PASS exit 0 · FAIL exit 1 · UNREAD exit 3
 *
 * Rule 0: a growth brain that cannot be read, or a map that names none, is UNREAD (exit 3), never PASS.
 * Nothing is written anywhere.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BUSINESS_MAP } from "../../src/shared/boss/businessMap.mjs";
import { growthHomes, growthSection, parseRoster, FOCUS } from "../../src/shared/boss/growth/roster.mjs";
import SOCIAL_MAP from "../../src/shared/boss/socialMap/manifest.json" with { type: "json" };

/** Playbook channel → the Social Map platform its account row starts with. Other channels (search pages, store, KDP, email, outreach, groups) are not an account. */
export const ACCOUNT_CHANNELS = Object.freeze({
  instagram: "Instagram", tiktok: "TikTok", threads: "Threads", "facebook-page": "Facebook Page", "facebook-marketplace": "Facebook Marketplace",
  "google-business-profile": "Google Business Profile", pinterest: "Pinterest", youtube: "YouTube", linkedin: "LinkedIn", x: "X", bluesky: "Bluesky",
  blogger: "Blogger", wordpress: "WordPress",
});
/** A channel posted from an account that is not the business's own, by her ruling (business:channel → why). */
export const ACCOUNT_ELSEWHERE = Object.freeze({ "we-keep-you-spry:threads": "replies go from her own main account (her 29 Nov 2026 reply ruling)" });

/**
 * The verdict. `readBrain(slug)` returns the brain's text, or null when it cannot be read.
 * → { verdict: "PASS" | "FAIL" | "UNREAD", read, entries, lines, warnings }
 */
export function checkPlaybooks(readBrain, map = BUSINESS_MAP, social = SOCIAL_MAP) {
  const homes = growthHomes(map);
  if (!homes.size) return { verdict: "UNREAD", read: 0, entries: 0, lines: ["NAMED STOP [NO_GROWTH_BRAINS] the business map marks no business or unit with a playbook"] };
  const lines = []; const unread = []; const entries = []; let read = 0;
  for (const slug of homes.keys()) {
    let md = null;
    try { md = readBrain(slug); } catch { md = null; }
    if (typeof md !== "string" || !md.trim()) { unread.push(slug); continue; }
    read++;
    let body = null;
    try { body = growthSection(slug, md); } catch (e) { lines.push(`FAIL ${slug}: ${e.message}`); continue; }
    if (!body) { lines.push(`FAIL ${slug}: the brain has no Growth section`); continue; }
    const got = parseRoster(body, slug, map);
    if (!got.length) lines.push(`FAIL ${slug}: its Growth section has no "### " playbook entry`);
    entries.push(...got);
  }
  if (unread.length) return { verdict: "UNREAD", read, entries: entries.length, warnings: [], lines: [`NAMED STOP [GROWTH_BRAINS_UNREAD] could not read: ${unread.join(", ")} (${read} of ${homes.size} read)`] };

  // 1. Every playbook unit on the map has its entry, in its own brain; a key listed twice anywhere is named.
  const byKey = new Map();
  for (const e of entries) if (e.key) byKey.set(e.key, [...(byKey.get(e.key) ?? []), e]);
  for (const b of map.businesses ?? []) {
    for (const u of b.units ?? []) {
      if (!u.playbook) continue;
      const want = u.brain ?? b.brain; const got = byKey.get(u.key) ?? [];
      if (!got.length) lines.push(`FAIL ${u.label}: no playbook (no "- key: ${u.key}" entry in the ${want} brain's Growth section)`);
      else if (!got.some((e) => e.home === want)) lines.push(`FAIL ${u.label}: its playbook is in the ${got.map((e) => e.home).join(", ")} brain; the map says ${want}`);
    }
  }
  for (const [key, list] of byKey) if (list.length > 1) lines.push(`FAIL key ${key} has ${list.length} playbooks (${list.map((e) => e.home).join(", ")})`);

  // 2. All fields, no strays.
  for (const e of entries) for (const p of e.problems) lines.push(`FAIL ${e.home}: ${p}`);
  for (const e of entries) if (!e.paused && !e.channels.length && !e.channelsNone) lines.push(`FAIL ${e.home}: ${e.label} has no channel line that reads (write "none: why" when it has none)`);

  // 3. Paused agrees with the map. parseRoster already holds a map-paused key; here a brain line that disagrees is named.
  for (const b of map.businesses ?? []) {
    for (const u of [b, ...(b.units ?? [])]) {
      if (!u.playbook) continue;
      const e = (byKey.get(u.key) ?? [])[0]; if (!e) continue;
      const brainSaysPaused = e.paused && !/on the business map/.test(e.paused);
      if (u.status === "live" && brainSaysPaused) lines.push(`FAIL ${u.label}: the map says live, its playbook says paused ("${e.paused.slice(0, 80)}")`);
      if (u.status !== "live" && !brainSaysPaused) lines.push(`FAIL ${u.label}: the map says ${u.status}, its playbook says "paused: no"`);
    }
  }

  // 4. Every account channel has its Social Map row.
  const rows = social?.rows ?? [];
  for (const e of entries) {
    if (e.paused) continue;
    for (const c of e.channels) {
      const platform = ACCOUNT_CHANNELS[c.channel];
      if (!platform || ACCOUNT_ELSEWHERE[`${e.key}:${c.channel}`]) continue;
      if (!rows.some((r) => r.business === e.key && String(r.platform ?? "").startsWith(platform))) lines.push(`FAIL ${e.label}: its playbook lists ${c.channel}, and the Social Map has no ${platform} row for ${e.key}`);
    }
  }
  // 5. The plays: a written play line that does not read fails; a focus business or A Player Mode without plays warns.
  for (const e of entries) for (const p of e.playProblems ?? []) lines.push(`FAIL ${e.home}: ${p}`);
  const warnings = [];
  for (const key of PLAYS_WANTED) {
    const e = (byKey.get(key) ?? [])[0];
    if (e && !e.paused && !(e.plays ?? []).length) warnings.push(`WARN ${e.label}: no plays yet (a "- plays:" field with one "  - channel | series | cadence | made by | judged on | status" line per play)`);
  }
  const plays = entries.reduce((n, e) => n + (e.plays ?? []).length, 0);
  const playProblems = entries.reduce((n, e) => n + (e.playProblems ?? []).length, 0);
  return { verdict: lines.length ? "FAIL" : "PASS", read, entries: entries.length, lines, warnings, plays, playProblems };
}

/** The businesses whose plays are wanted now (her ask 5 Dec 2026): the 3 focus bets and A Player Mode. */
export const PLAYS_WANTED = Object.freeze([...FOCUS, "a-player-mode"]);

/** Reads <dir>/<slug>.md; null when it is not there. */
export const brainReader = (dir) => (slug) => {
  try { return readFileSync(join(dir, `${slug}.md`), "utf8"); } catch { return null; }
};

async function main() {
  const i = process.argv.indexOf("--dir");
  const dir = i > 0 ? process.argv[i + 1] : join(homedir(), "Brains");
  const r = checkPlaybooks(brainReader(dir));
  for (const l of r.lines) console.log(l);
  for (const l of r.warnings ?? []) console.log(l);
  console.log(`growth-check: ${r.verdict} — ${r.entries} playbook(s) in ${r.read} brain(s) read from ${dir}, ${r.plays ?? 0} play(s) read${r.warnings?.length ? `, ${r.warnings.length} warning(s)` : ""}`);
  process.exit(r.verdict === "PASS" ? 0 : r.verdict === "FAIL" ? 1 : 3);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
