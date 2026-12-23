#!/usr/bin/env node
/**
 * `npm run channels:init -- <business key> [--dry-run] [--again] [--override "<her words>"] [--dir <brains folder>]` — THE CHANNEL INITIALIZATION ENGINE
 * (her words 5 Dec 2026: "u need a fucking initialization engine that picks the channels"). Pure parts and the why:
 * src/shared/boss/growth/channelInit.mjs; the lock it writes: channelLock.mjs.
 *
 * Runs once for a business whose channels are not locked (a new business, or one she adds), and on demand. A model
 * picks (kind 2, private: no free lane); code checks the pick against her standing rules; the locked line replaces
 * the playbook's `- channels:` line through the brains' one save path; she gets one statement in the morning email's
 * Growth section. --dry-run reads ~/Brains (or --dir), prints the pick and writes nothing.
 *
 * Exit: 0 locked (or already locked, said so) · 2 NAMED STOP that needs a playbook fix (NOT_ON_ROSTER,
 * NO_CUSTOMER_LINE, PAUSED, PICK_REFUSED, CHANNELS_LINE_UNREAD) · 3 NAMED STOP the engine could not run (BRAIN_UNREAD,
 * MODEL_UNSURE, NO_PASSCODE, NOT_SAVED). Never exit 0 having locked nothing without saying why.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { BUSINESS_MAP } from "../../src/shared/boss/businessMap.mjs";
import { readWithTopics, withTopicBrains } from "../../src/shared/boss/brains/brain.mjs";
import { growthHomes, growthSection, parseRoster, rulingsFor } from "../../src/shared/boss/growth/roster.mjs";
import { ACCOUNTS_PLAN } from "../../src/shared/boss/growth/accountsPlan.mjs";
import { lockState } from "../../src/shared/boss/growth/channelLock.mjs";
import { INIT_SCHEMA, plainPick, againstNow, initProblems, initPrompt, initSource, initStatement, lockedLine } from "../../src/shared/boss/growth/channelInit.mjs";

const ORIGIN = process.env.BOSS_ORIGIN ?? "https://boss.sequoiataylor.com";
const stop = (code, name, why) => Object.assign(new Error(`NAMED STOP [${name}] ${why}`), { exit: code });
const RULINGS_MAX = 12000;

/** The entry for `key` in the brains `read(slug)` returns → { entry, home, md }. */
export function findPlaybook(key, read, map = BUSINESS_MAP) {
  for (const [slug] of growthHomes(map)) {
    const matches = [];
    for (const home of withTopicBrains([slug])) {
      const md = read(home);
      if (md == null) throw stop(3, "BRAIN_UNREAD", `could not read the ${home} brain`);
      const body = growthSection(slug, md);
      for (const entry of parseRoster(body, slug, map)) {
        if (entry.key === key) matches.push({ entry, home, md });
      }
    }
    if (matches.length > 1) throw stop(2, "DUPLICATE_PLAYBOOK", `more than one playbook entry has "- key: ${key}" in the ${slug} brain and its topics`);
    if (matches.length === 1) return matches[0];
  }
  throw stop(2, "NOT_ON_ROSTER", `no playbook entry has "- key: ${key}"`);
}

/** The pick for one entry, checked. `ask(input)` is the model call (readAnyModel's contract). */
export async function pickChannels({ entry, md, read, ask }) {
  if (!String(entry.customer ?? "").trim() || /^\[MISSING\]$/i.test(entry.customer.trim())) throw stop(2, "NO_CUSTOMER_LINE", `${entry.label}'s playbook has no customer line; channels are picked from where this buyer decides, so nothing is picked without it`);
  if (entry.paused) throw stop(2, "PAUSED", `${entry.label} is paused: ${String(entry.paused).slice(0, 120)}`);
  const r = rulingsFor(entry, entry.brain === entry.home ? md : read(entry.brain), entry.brain === entry.home ? null : md);
  const rulings = [...r.own, ...r.shared].map((g) => `${g.heading}\n${g.body}`).join("\n\n").slice(0, RULINGS_MAX);
  const accounts = ACCOUNTS_PLAN.active.map((a) => `${a.account} on ${a.where}: ${a.posts}`);
  const once = async (fix) => {
    const res = await ask({
      worker: "noelle", kind: 2, private: true, maxOutputTokens: 2048,
      instruction: initPrompt(entry, { accounts }) + (fix.length ? `\nYour last pick was refused by her standing rules: ${fix.join("; ")}. Pick again within them.` : ""),
      source: initSource(entry, rulings), json: { name: "channel_init", schema: INIT_SCHEMA },
    });
    try { return res?.status === "ok" ? plainPick(JSON.parse(String(res.text).replace(/^[^{]*/, "").replace(/[^}]*$/, ""))) : { unsure: res?.status ?? "no answer" }; } catch { return { unsure: "unreadable answer" }; }
  };
  // One pick, and one more with the refusal's reasons if the rules refuse it; never a third, never a default.
  let pick = await once([]);
  let problems = pick.unsure ? [] : initProblems(entry, pick);
  if (problems.length) { pick = await once(problems); problems = pick.unsure ? [] : initProblems(entry, pick); }
  if (pick.unsure) throw stop(3, "MODEL_UNSURE", `no model gave a usable pick for ${entry.label} (${pick.unsure}); nothing locked`);
  if (problems.length) throw Object.assign(stop(2, "PICK_REFUSED", `${entry.label}: ${problems.join("; ")}`), { pick });
  return pick;
}

/** The brain with this entry's `- channels:` line replaced (only that line changes). */
export function withLockedChannels(md, entry, line) {
  const lines = String(md).split("\n");
  const at = lines.findIndex((l) => l.trim() === `- key: ${entry.key}`);
  let i = at;
  while (i >= 0 && ++i < lines.length && !/^###\s/.test(lines[i])) if (/^- channels:/.test(lines[i])) break;
  if (at < 0 || i >= lines.length || !/^- channels:/.test(lines[i] ?? "")) throw stop(2, "CHANNELS_LINE_UNREAD", `${entry.label}: no "- channels:" line under its key`);
  if (/^\s+\S/.test(lines[i + 1] ?? "")) throw stop(2, "CHANNELS_LINE_UNREAD", `${entry.label}: its channels line runs onto the next line; write it on one line first`);
  lines[i] = `- channels: ${line}`;
  return lines.join("\n");
}

/**
 * Her override for a re-pick (`--override "<her words>"`): one change line per channel added or dropped goes into the
 * entry's learned field, and her words into its sequoia's notes, so the brain's save path sees each change backed
 * (channelLock: unbacked). Her words carry no double quote; they are kept verbatim.
 */
export function withOverride(md, entry, diff, words, day) {
  const w = String(words ?? "").replace(/"/g, "'").trim();
  if (!w) throw stop(2, "OVERRIDE_EMPTY", "--override needs her words");
  const lines = String(md).split("\n");
  const at = lines.findIndex((l) => l.trim() === `- key: ${entry.key}`);
  if (at < 0) throw stop(2, "CHANNELS_LINE_UNREAD", `${entry.label}: no key line`);
  let end = at + 1;
  while (end < lines.length && !/^###\s/.test(lines[end]) && !/^- key:/.test(lines[end])) end++;
  const field = (name) => { for (let i = at; i < end; i++) if (lines[i].startsWith(`- ${name}:`)) return i; return -1; };
  const changes = [...diff.added.map((c) => ["add", c]), ...diff.dropped.map((c) => ["drop", c])]
    .map(([op, c]) => `  - ${day} channel change: ${op} ${c} — her override: "${w}"`);
  if (!changes.length) return md;
  const li = field("learned");
  if (li < 0) throw stop(2, "LEARNED_UNREAD", `${entry.label}: no "- learned:" field`);
  lines.splice(li + 1, 0, ...changes);
  end += changes.length; // the fields after learned moved down; without this a last "sequoia's notes" was missed and duplicated
  // A channel added on her override is locked by her override, not by the expert (channelLock entryLockProblems).
  const ci = field("channels");
  if (ci >= 0) for (const c of diff.added) {
    lines[ci] = lines[ci].split(" · ").map((part) => {
      const head = part.replace(/^- channels:\s*/, "");
      return head.startsWith(`${c} `) || head.startsWith(`${c}[`) || head === c ? part.replace(/; locked ([^,;]+), expert;/, "; locked $1, her override;") : part;
    }).join(" · ");
  }
  const ni = field("sequoia's notes");
  const note = `  - ${day}: "${w}"`;
  if (ni < 0) { let i = end; while (i > at + 1 && !lines[i - 1].trim()) i--; lines.splice(i, 0, "- sequoia's notes: her words, verbatim", note); }
  else if (!lines.slice(ni, end).join("\n").includes(w)) {
    if (/none yet/i.test(lines[ni])) lines[ni] = "- sequoia's notes: her words, verbatim";
    lines.splice(ni + 1, 0, note);
  }
  return lines.join("\n");
}

async function api(passcode) {
  if (!passcode) throw stop(3, "NO_PASSCODE", "BOSS_PASSCODE is not set; run through the vault");
  const u = await fetch(`${ORIGIN}/api/boss/auth/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ passcode, jobKey: process.env.BOSS_JOB_KEY }) });
  if (!u.ok) throw stop(3, "BRAIN_UNREAD", `Boss OS refused the passcode (${u.status})`);
  const cookie = (u.headers.get("set-cookie") ?? "").split(";")[0];
  const cache = new Map();
  for (const slug of withTopicBrains([...growthHomes().keys()])) {
    const g = await fetch(`${ORIGIN}/api/boss/brains/${slug}`, { headers: { cookie } });
    cache.set(slug, g.ok ? (await g.json()).data.body_md : null);
  }
  return { cookie, read: (slug) => cache.get(slug) ?? null };
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry-run");
  const di = args.indexOf("--dir");
  const oi0 = args.indexOf("--override");
  const key = args.filter((a, i) => !a.startsWith("--") && !(di >= 0 && i === di + 1) && !(oi0 >= 0 && i === oi0 + 1))[0];
  if (!key) { console.log("usage: npm run channels:init -- <business key> [--dry-run] [--dir <brains folder>]"); process.exit(2); }
  const dir = di >= 0 ? args[di + 1] : join(homedir(), "Brains");
  const conn = dry ? { read: (slug) => { try { return readFileSync(join(dir, `${slug}.md`), "utf8"); } catch { return null; } } } : await api(process.env.BOSS_PASSCODE);
  const { entry, home, md } = findPlaybook(key, conn.read);
  if (lockState(entry).locked && !args.includes("--again")) { console.log(`channels-init: ALREADY_LOCKED ${entry.label}: its channels are locked; they change only on data or her override (--again re-picks)`); return; }
  const { readAnyModel } = await import("./lib/any-model.mjs");
  const read = (slug) => readWithTopics(slug, conn.read);
  const pick = await pickChannels({ entry, md: read(entry.home), read, ask: (input) => readAnyModel(input, process.env) });
  const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  const line = lockedLine(pick, day, entry);
  const d = againstNow(entry, pick);
  console.log(`channels-init: ${entry.label} (${home} brain)`);
  console.log(`  locked line: - channels: ${line}`);
  for (const p of pick.passed ?? []) console.log(`  passed: ${p.channel}: ${p.why}`);
  console.log(`  against today's playbook: kept ${d.kept.join(", ") || "none"} · added ${d.added.join(", ") || "none"} · dropped ${d.dropped.join(", ") || "none"}`);
  const statement = initStatement(entry, pick);
  console.log(`  her statement: ${statement}`);
  if (dry) { console.log("channels-init: DRY RUN, nothing written"); return; }
  const oi = args.indexOf("--override");
  let next = withLockedChannels(md, entry, line);
  if (oi >= 0) next = withOverride(next, entry, d, args[oi + 1], day);
  const p = await fetch(`${ORIGIN}/api/boss/brains/${home}`, { method: "PUT", headers: { cookie: conn.cookie, "content-type": "application/json" }, body: JSON.stringify({ body_md: next, note: `Channels locked for ${entry.label} (channels:init)` }) });
  if (!p.ok) throw stop(3, "NOT_SAVED", `Boss OS did not keep the lock (${p.status}): ${(await p.text()).slice(0, 300)}`);
  const { addMorningLines } = await import("../../src/shared/boss/mail/morning.mjs");
  addMorningLines("growth", { lines: [statement] });
  console.log(`channels-init: LOCKED ${entry.label}: ${pick.channels.length} channel(s); her morning email says so`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => { console.log(`channels-init: ${e.message}`); process.exit(e.exit ?? 3); });
}
