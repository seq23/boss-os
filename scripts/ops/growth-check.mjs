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
 *   - every social account channel an entry lists has its row in the Social Map for that business, or for the
 *     coder-girl persona when the channel's note names her (src/shared/boss/socialMap/manifest.json), so no
 *     playbook names an account the map does not know;
 *   - every play line reads (six parts, a known status); a focus business or A Player Mode with no plays is a
 *     WARN line (5 Dec 2026: plays are being written; a warning never changes the verdict).
 *   - her 5 Dec 2026 channel rulings (CHANNEL_RULINGS below): every consumer app lists a short-video channel;
 *     every live growth business lists backlinks, bar the named exceptions; a friends or client business lists
 *     search-pages and backlinks only (Porch & Party is the one that is different); a channel part that does
 *     not read is named, so no rule passes on a channel it never saw.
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
import { readWithTopics } from "../../src/shared/boss/brains/brain.mjs";
import { growthHomes, growthSection, parseRoster, FOCUS } from "../../src/shared/boss/growth/roster.mjs";
import { entryLockProblems, lockState } from "../../src/shared/boss/growth/channelLock.mjs";
import SOCIAL_MAP from "../../src/shared/boss/socialMap/manifest.json" with { type: "json" };

/** Playbook channel → the Social Map platform its account row starts with. Other channels (search pages, store, KDP, email, outreach, groups) are not an account. */
export const ACCOUNT_CHANNELS = Object.freeze({
  instagram: "Instagram", tiktok: "TikTok", threads: "Threads", "facebook-page": "Facebook Page", "facebook-marketplace": "Facebook Marketplace",
  "google-business-profile": "Google Business Profile", pinterest: "Pinterest", youtube: "YouTube", linkedin: "LinkedIn", x: "X", bluesky: "Bluesky",
  blogger: "Blogger", wordpress: "WordPress",
});
/**
 * THE SHARED PERSONA (her 5 Dec 2026 social account plan, spry and personal brains: "the goal is to consolidate").
 * A channel whose note names the coder-girl persona posts from the persona's account, shared by the five apps and
 * We Keep You Spry, so its Social Map row is the persona's (business `coder-girl`), never the business's own: a
 * quiet old app account (@peacebestillapp, @approvalprep, the Dream Wedding Instagram) does not count for it.
 * This replaces the 29 Nov "WKYS Threads from her own main account" exception: WKYS Threads is the persona's now.
 */
export const PERSONA = Object.freeze({ key: "coder-girl", note: /\bcoder-girl persona\b/i });
/** The Social Map business whose row a channel needs: the persona's when its note names her, else the business's own. */
export const accountOwner = (e, c) => (PERSONA.note.test(c.note ?? "") ? PERSONA.key : e.key);

/**
 * HER 5 DEC 2026 CHANNEL RULINGS, in her words: "PNP doesnt have backlinks ? it should ----hell they all should if
 * possible (except time-2-read) ; friends and client sites get growth that is search and seo/aeo/geo ONLY (PNP is the
 * only one that is different)" and, of Peace Be Still's missing channels, "these are viral video channels!!!".
 * Glory By Us (glorybyus.com) gets network backlinks only and is not a growth business: it has no playbook, is on no
 * list here and is never required (a test proves a map and brains without it pass).
 */
export const CHANNEL_RULINGS = Object.freeze({ date: "5 Dec 2026" });
/** (a) The consumer apps (spry units on the business map with their own app brain). Each lists a short-video channel. */
export const APP_KEYS = Object.freeze(["a-player-mode", "approvalprep", "dream-wedding", "keepmyproof", "peace-be-still"]);
/** A short-video channel: tiktok, instagram or facebook-page carrying a [reel] format, or a youtube or youtube-* channel carrying a [short]. */
export const isShortVideo = (c) => (["tiktok", "instagram", "facebook-page"].includes(c.channel) && c.formats.includes("reel"))
  || (/^youtube(-|$)/.test(c.channel) && c.formats.includes("short"));
/**
 * (b) Playbook keys that need no `backlinks` channel (her 5 Dec 2026 ruling: "except time-2-read"; the rest are not a
 * site of their own to link to). A paused entry with nothing running is not held to (a) or (b) either: it lists
 * what runs once she unpauses it, and the check reads it again then.
 */
export const NO_BACKLINKS = Object.freeze({
  "time-2-read": "her words: \"except time-2-read\"",
  "how-we-know": "a YouTube channel, not a site",
  "whisper-almanac": "a YouTube channel, not a site",
  "local-girl-23": "a YouTube channel that runs itself",
  kdp: "books on Amazon, not a site",
  ket: "a micro-drama app, parked",
  "creator-studios": "each creator posts their own; Noelle reads the weekly recaps only",
});
/** (c) The only channels a friends or client business may list: search and SEO/AEO/GEO only. */
export const SEARCH_ONLY_CHANNELS = Object.freeze(["search-pages", "backlinks"]);
/** (c) The friends-and-family business that is different (her words: "PNP is the only one that is different"). */
export const SEARCH_ONLY_EXEMPT = Object.freeze({ "porch-and-party": "her words: \"PNP is the only one that is different\"" });
/**
 * Who is a friends or client business: the map's `friends` business is the source. Every entry in its brain, every
 * client key (parseRoster's "search" tier: Hicks, Horse wherever listed), and an entry the map names among its
 * aliases though its playbook lives elsewhere (WPP-llm, in the west-peek brain). A paused one is held too, so
 * unpausing never brings in a channel she ruled out (Top Barz / WHA lists search-pages and backlinks; its Instagram
 * is theirs to post, not ours). "none: each creator posts their own" (creator studios) lists no channel and passes.
 */
export function isFriendsOrClient(e, map = BUSINESS_MAP) {
  if (SEARCH_ONLY_EXEMPT[e.key]) return false;
  const f = (map.businesses ?? []).find((b) => b.key === "friends");
  const names = new Set((f?.aliases ?? []).map((a) => String(a).toLowerCase()));
  return e.tier === "search" || (!!f?.brain && e.home === f.brain) || names.has(String(e.key ?? "").toLowerCase()) || names.has(String(e.label ?? "").toLowerCase());
}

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
      if (!platform) continue;
      const owner = accountOwner(e, c);
      if (rows.some((r) => r.business === owner && String(r.platform ?? "").startsWith(platform))) continue;
      lines.push(owner === e.key ? `FAIL ${e.label}: its playbook lists ${c.channel}, and the Social Map has no ${platform} row for ${e.key}`
        : `FAIL ${e.label}: its playbook lists ${c.channel} on the ${owner} persona's account, and the Social Map has no ${platform} row for ${owner}`);
    }
  }
  // 5. Her 5 Dec 2026 channel rulings. A channel part that does not read would be invisible to every rule below: named first.
  const ruled = `her ${CHANNEL_RULINGS.date} ruling`;
  for (const e of entries) for (const p of e.channelsUnread ?? []) lines.push(`FAIL ${e.label}: the channel "${p.slice(0, 60)}" does not read (write "name [format, format] (note)"), so no channel rule can check it`);
  let channelRulesHeld = 0;
  for (const e of entries) {
    channelRulesHeld++;
    const has = (name) => e.channels.some((c) => c.channel === name);
    if (APP_KEYS.includes(e.key) && !e.paused && !e.channels.some(isShortVideo)) lines.push(`FAIL ${e.label}: lists no short-video channel (tiktok, instagram or facebook-page [reel], or youtube-* [short]); ${ruled}: every consumer app gets the viral video channels`);
    if (!NO_BACKLINKS[e.key] && !e.paused && !has("backlinks")) lines.push(`FAIL ${e.label}: lists no backlinks channel; ${ruled}: every growth business gets backlinks where possible, except Time-2-Read`);
    if (isFriendsOrClient(e, map)) for (const c of e.channels) if (!SEARCH_ONLY_CHANNELS.includes(c.channel)) lines.push(`FAIL ${e.label}: lists ${c.channel}; ${ruled}: friends' and client sites get search (search-pages, backlinks) only, Porch & Party is the one that is different`);
  }
  // 6. The plays: a written play line that does not read fails; a focus business or A Player Mode without plays warns.
  for (const e of entries) for (const p of e.playProblems ?? []) lines.push(`FAIL ${e.home}: ${p}`);
  const warnings = [];
  for (const key of PLAYS_WANTED) {
    const e = (byKey.get(key) ?? [])[0];
    if (e && !e.paused && !(e.plays ?? []).length) warnings.push(`WARN ${e.label}: no plays yet (a "- plays:" field with one "  - channel | series | cadence | made by | judged on | status" line per play)`);
  }
  // 7. The channel lock (her ask 5 Dec 2026): a half-locked entry or a change line that does not read fails; a live
  //    entry not locked yet warns until `npm run channels:init -- <key>` locks it.
  const lockWarnings = [];
  for (const e of entries) {
    if (e.paused || !e.channels.length) continue;
    for (const p of entryLockProblems(null, e)) lines.push(`FAIL ${e.home}: ${p}`);
    if (!lockState(e).any) lockWarnings.push(`WARN ${e.label}: channels not locked yet (npm run channels:init -- ${e.key ?? e.label})`);
  }
  const locked = entries.filter((e) => lockState(e).locked).length;
  const plays = entries.reduce((n, e) => n + (e.plays ?? []).length, 0);
  const playProblems = entries.reduce((n, e) => n + (e.playProblems ?? []).length, 0);
  return { verdict: lines.length ? "FAIL" : "PASS", read, entries: entries.length, lines, warnings, plays, playProblems, channelRulesHeld, locked, lockWarnings };
}

/** The businesses whose plays are wanted now (her ask 5 Dec 2026): the 3 focus bets and A Player Mode. */
export const PLAYS_WANTED = Object.freeze([...FOCUS, "a-player-mode"]);

/** Reads <dir>/<slug>.md; null when it is not there. */
export const brainReader = (dir) => (slug) => {
  // The brain AND its topic brains (brain.mjs TOPIC_BRAINS), or null when any is unread.
  try { return readWithTopics(slug, (x) => readFileSync(join(dir, `${x}.md`), "utf8")); } catch { return null; }
};

async function main() {
  const i = process.argv.indexOf("--dir");
  const dir = i > 0 ? process.argv[i + 1] : join(homedir(), "Brains");
  const r = checkPlaybooks(brainReader(dir));
  for (const l of r.lines) console.log(l);
  for (const l of r.warnings ?? []) console.log(l);
  for (const l of r.lockWarnings ?? []) console.log(l);
  console.log(`growth-check: ${r.verdict} — ${r.entries} playbook(s) in ${r.read} brain(s) read from ${dir}, ${r.plays ?? 0} play(s) read, channel rulings held on ${r.channelRulesHeld ?? 0}, channels locked on ${r.locked ?? 0} (${r.lockWarnings?.length ?? 0} not locked yet)${r.warnings?.length ? `, ${r.warnings.length} warning(s)` : ""}`);
  process.exit(r.verdict === "PASS" ? 0 : r.verdict === "FAIL" ? 1 : 3);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
