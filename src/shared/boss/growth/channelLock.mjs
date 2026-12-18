/**
 * THE CHANNEL LOCK (her ask 5 Dec 2026: "SHE SHOULD HAVE SOME SORT OF ENGINE THAT DECIDES CHANNELS AND LOCKS THEM IN
 * THEN TELLS ME AND ONLY CHANGES IT BASED ON DATA AND MY OVERRIDE SHOULD I CHOOSE"; spry brain, Settled decisions,
 * 5 Dec: "Noelle decides channels; Sequoia is never asked"). Then: "NO do not fucking come to me about creating new
 * accounts. hopefully u only need my sign in once".
 *
 * WHERE A LOCK LIVES: in the playbook's own `- channels:` line (roster.mjs parseChannels), inside each channel's note:
 *   search-pages [guide] (founders ask Google first; locked 2026-12-05, expert; kill: under 50 impressions a week by week 8)
 *   <why>; locked <date>, <expert | her override>; kill: <this channel's kill rule>
 * The why is the growth expert's reason, or her override's words; the kill rule is the data verdict that would drop it.
 *
 * HOW A LOCKED CHANNEL CHANGES: only on a data verdict or her override, each logged as a line in the entry's `learned`:
 *   - <date> channel change: <add | drop> <channel> — data: "<words from its kill rule or a learned line>"
 *   - <date> channel change: <add | drop> <channel> — her override: "<her words, as kept in sequoia's notes>"
 * channelChangeProblems compares a brain before and after a save; the brains' one save path (routes/brains.ts
 * saveBrainBody) refuses a save it names (NAMED STOP [CHANNEL_CHANGE_UNBACKED]). A format change ([reel] → [reel,
 * carousel]) is not a channel change.
 *
 * WHAT MAY REACH HER (channelAsk): a password, a verification code or a one-time sign-in click (once per platform:
 * signIns.json records where she has already signed in), and money. Asking her to choose, keep or drop a channel,
 * or to open an account, is refused by name: CHANNEL_ASK; a second sign-in ask for a platform she already signed
 * into is SIGNIN_ASKED_TWICE. These are safety stops on our own outgoing words, never a read of what she meant.
 */
import { mergeTopicMd, sectionBody, stripConfidential, topicBrainsOf, topicParentOf } from "../brains/brain.mjs";
import { growthHomes, parseRoster } from "./roster.mjs";
import SIGN_INS from "./signIns.json" with { type: "json" };

export const SIGNED_IN = Object.freeze(SIGN_INS.signedIn);
export const LOCK_BY = Object.freeze(["expert", "her override"]);
const LOCK_RE = /;\s*locked\s+(\d{4}-\d{2}-\d{2}),\s*(expert|her override)\s*;\s*kill:\s*(.+?)\s*$/i;
const CHANGE_RE = /^(\d{4}-\d{2}-\d{2})\s+channel change:\s*(add|drop)\s+([a-z0-9][a-z0-9-]*)\s*[—–-]+\s*(data|her override):\s*"([^"]+)"\s*\.?$/i;
/** A data or override quote must be a real phrase, never a word or two. */
export const QUOTE_MIN = 12;

/** One channel's lock from its note → { why, since, by, kill } or null (not locked). */
export function lockOf(note) {
  const m = LOCK_RE.exec(String(note ?? ""));
  if (!m) return null;
  const why = String(note).slice(0, m.index).trim();
  return { why, since: m[1], by: m[2].toLowerCase(), kill: m[3].trim() };
}

/** A lock written into a channel part: `name [formats] (why; locked date, by; kill: rule)`. */
export function lockedPart({ channel, formats = [] }, { why, since, by, kill }) {
  for (const [k, v] of Object.entries({ why, kill })) if (!String(v ?? "").trim() || /[()·|]/.test(v)) throw new Error(`a channel lock's ${k} must be plain words without ( ) · or |: "${v}"`);
  if (!LOCK_BY.includes(by)) throw new Error(`a lock is by ${LOCK_BY.join(" or ")}, not "${by}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error(`a lock's date is YYYY-MM-DD, not "${since}"`);
  return `${channel}${formats.length ? ` [${formats.join(", ")}]` : ""} (${why.trim()}; locked ${since}, ${by}; kill: ${kill.trim()})`;
}

/** An entry's lock: locked when every channel carries one; `partial` names the channels that do not. */
export function lockState(entry) {
  const channels = (entry?.channels ?? []).map((c) => ({ channel: c.channel, formats: c.formats, lock: lockOf(c.note) }));
  const stamped = channels.filter((c) => c.lock);
  return { locked: channels.length > 0 && stamped.length === channels.length, any: stamped.length > 0, channels, unlocked: channels.filter((c) => !c.lock).map((c) => c.channel) };
}

/** The channel-change lines in an entry's learned field → { changes, problems }. */
export function channelChanges(learned) {
  const changes = []; const problems = [];
  for (const raw of String(learned ?? "").split("\n")) {
    const l = raw.replace(/^\s*[-*]\s*/, "").trim();
    if (!/channel change:/i.test(l)) continue;
    const m = CHANGE_RE.exec(l);
    if (!m) { problems.push(`a channel change line does not read: "${l.slice(0, 90)}" (write: <date> channel change: add|drop <channel> — data: "<quote>" or her override: "<her words>")`); continue; }
    changes.push({ date: m[1], op: m[2].toLowerCase(), channel: m[3].toLowerCase(), basis: m[4].toLowerCase(), quote: m[5].trim(), line: l });
  }
  return { changes, problems };
}

const norm = (s) => String(s ?? "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
/** Learned without its channel-change lines: a change can never be its own evidence. */
const evidenceLines = (learned) => String(learned ?? "").split("\n").filter((l) => !/channel change:/i.test(l)).join("\n");

/**
 * Is this change backed? data: the quote stands in the dropped channel's kill rule, the entry's kill rule or a
 * learned line (never a change line); her override: the quote stands in the entry's sequoia's notes (her words,
 * verbatim, as addNote keeps them). → null when backed, else why not.
 */
export function unbacked(change, entry, before = null) {
  if (!change) return "no channel change line in learned";
  if (norm(change.quote).length < QUOTE_MIN) return `the quote "${change.quote}" is too short to be evidence`;
  const q = norm(change.quote);
  if (change.basis === "data") {
    const oldKill = before ? lockOf((before.channels ?? []).find((c) => c.channel === change.channel)?.note)?.kill : null;
    const homes = [oldKill, entry.kill, evidenceLines(entry.learned)].map(norm);
    return homes.some((h) => h.includes(q)) ? null : `its data quote is not in the channel's kill rule, the kill rule or a learned line: "${change.quote}"`;
  }
  return norm(entry.notes).includes(q) ? null : `her override's words are not in sequoia's notes: "${change.quote}"`;
}

/**
 * Problems a save would make in one entry's lock. `before` / `after` are parsed roster entries (same key).
 * An entry not locked before may be locked whole in one save (the first lock, or channels:init); after that, every
 * channel added or dropped needs a backed change line that the save adds, and no lock is removed or re-dated.
 */
export function entryLockProblems(before, after) {
  const out = [];
  const a = lockState(after);
  if (a.any && !a.locked) out.push(`${after.label}: channels ${a.unlocked.join(", ")} have no lock (each locked channel's note ends "; locked <date>, expert|her override; kill: <rule>")`);
  const { changes, problems } = channelChanges(after.learned);
  out.push(...problems.map((p) => `${after.label}: ${p}`));
  const b = before ? lockState(before) : null;
  if (!b?.locked) return out;
  if (!a.any) return [...out, `${after.label}: the save removes the channel lock`];
  const old = new Set(changes.length ? channelChanges(before.learned).changes.map((c) => c.line) : []);
  const fresh = changes.filter((c) => !old.has(c.line));
  const was = new Map(b.channels.map((c) => [c.channel, c]));
  const now = new Map(a.channels.map((c) => [c.channel, c]));
  const moves = [...[...now.keys()].filter((k) => !was.has(k)).map((k) => ["add", k]), ...[...was.keys()].filter((k) => !now.has(k)).map((k) => ["drop", k])];
  for (const [op, ch] of moves) {
    const c = fresh.find((x) => x.op === op && x.channel === ch);
    const why = unbacked(c, after, before);
    if (why) out.push(`${after.label}: ${op} ${ch} without data or her override (${why})`);
    else if (op === "add" && now.get(ch).lock && now.get(ch).lock.by !== (c.basis === "data" ? "expert" : "her override")) out.push(`${after.label}: ${ch} is locked by "${now.get(ch).lock.by}" but its change line says ${c.basis}`);
  }
  for (const [ch, c] of now) {
    const w = was.get(ch);
    if (w?.lock && c.lock && (w.lock.since !== c.lock.since || w.lock.by !== c.lock.by)) {
      const backed = fresh.find((x) => x.channel === ch && !unbacked(x, after, before));
      if (!backed) out.push(`${after.label}: ${ch}'s lock was re-dated or re-attributed without a backed change line`);
    }
  }
  return out;
}

/** The parsed Growth entries of one brain's markdown, by key (or label), private spans cut first. */
function entries(slug, md) {
  const body = sectionBody(stripConfidential(String(md ?? "")), "Growth");
  if (body == null) return new Map();
  return new Map(parseRoster(body, slug).map((e) => [e.key ?? e.label, e]));
}

/** Every channel-lock problem a save of one brain would make ([] when none, or for a brain with no playbook). */
export function channelChangeProblems(slug, beforeMd, afterMd, map) {
  if (!growthHomes(map).has(slug)) return [];
  const before = entries(slug, beforeMd);
  const after = entries(slug, afterMd);
  const out = [];
  for (const [k, e] of after) out.push(...entryLockProblems(before.get(k) ?? null, e));
  // An entry whose locked channels vanish with the entry is a drop too.
  for (const [k, e] of before) if (lockState(e).locked && !after.has(k)) out.push(`${e.label}: the save removes a locked playbook entry`);
  return out;
}

/**
 * The same check for a brain in a topic family (TOPIC_BRAINS, 18 Dec 2026): a save of the parent or of one child is judged
 * on the parent read with its children, the way every reader sees it. So moving a locked entry from wkys's Growth into
 * wkys-growth is no drop, and a child's save can never drop a locked entry unseen. `docs` holds every family member's
 * current text by slug; a member missing from it reads as empty, so its entries count as gone (fails closed).
 */
export function familyChangeProblems(slug, nextMd, docs, map) {
  const parent = topicParentOf(slug) ?? slug;
  const kids = topicBrainsOf(parent);
  if (!kids.length) return channelChangeProblems(slug, docs[slug] ?? "", nextMd, map);
  const merged = (d) => mergeTopicMd(d[parent] ?? "", kids.map((k) => d[k] ?? ""));
  return channelChangeProblems(parent, merged(docs), merged({ ...docs, [slug]: nextMd }), map);
}

/** The weekly card's statement (never a question): what is locked, and what changed since `since` and why. */
export function lockStatement(entry, since = "0000-00-00", names = {}, { whys = true } = {}) {
  const s = lockState(entry);
  const name = (c) => names[c] ?? c;
  const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "");
  if (!s.channels.length) return `${entry.label}: no channels yet.`;
  const recent = channelChanges(entry.learned).changes.filter((c) => c.date >= since);
  const changed = recent.length
    ? ` Changed: ${recent.map((c) => `${c.op === "add" ? "added" : "dropped"} ${name(c.channel)} because ${c.basis === "data" ? "the numbers said" : "you said"} "${c.quote}"`).join("; ")}.`
    : " Changed: nothing this week.";
  // Not locked: the playbook's list is what runs; it is locked by the initialization engine (channels-init.mjs), which
  // runs on demand, so the statement promises no date (5 Dec 2026: "on her next run" was not true of the weekly run).
  if (!s.locked) return `${entry.label}: channels not locked yet, so the playbook's list stands: ${list(s.channels.map((c) => name(c.channel)))}.${changed}`;
  // `whys: false` names the channels only (Noelle's weekly card holds the statement to one or two short sentences).
  const locked = whys ? `Channels locked: ${s.channels.map((c) => `${name(c.channel)} (${c.lock.why})`).join("; ")}.` : `Channels locked: ${list(s.channels.map((c) => name(c.channel)))}.`;
  return `${entry.label}: ${locked}${changed}`;
}

// ---------------------------------------------------------------------------------------------------------------
// CHANNEL_ASK: what may reach her.
const CHANNEL_WORDS = /\b(channels?|instagram|tiktok|threads|pinterest|linkedin|facebook|youtube|shorts|twitter|reddit|quora|blogger|wordpress|kdp|snapchat|product hunt|substack|medium|discord|bluesky|marketplace|accounts?|profiles?|handles?)\b|\bX\b/i;
const CHOICE_WORDS = /\b(which|choose|pick|keep|drop|add|remove|stop|start|switch|open|create|make|set up|sign up for|prefer|focus on|go with|decide|should (we|i|she|noelle)|do you want|would you like|want (me|us|her|noelle) to|your call|up to you|ok to|okay to|yes or no)\b/i;
const SIGN_IN_WORDS = /\b(sign[ -]?in|signed in|log[ -]?in|password|verification code|one-time code|2fa|passkey|verify)\b/i;
const MONEY_WORDS = /(\$\s?\d|\b(pay|payment|checkout|charge|card|spend|invoice|subscription|price|cost)\b)/i;
const sentences = (t) => String(t ?? "").split(/(?<=[.?!])\s+|\n+/).map((s) => s.trim()).filter(Boolean);

/**
 * Is this text, sent to her, asking her about a channel or an account? → null, or { stop, why }.
 * Per sentence: one that names a platform, channel or account with a choice word and is not a sign-in or money
 * ask is CHANNEL_ASK; a sign-in ask for a platform in `signedIn` is SIGNIN_ASKED_TWICE.
 */
export function channelAsk(text, { signedIn = SIGNED_IN } = {}) {
  for (const s of sentences(text)) {
    if (SIGN_IN_WORDS.test(s)) {
      const again = signedIn.find((p) => new RegExp(`\\b${p.platform.replace(/[-]/g, "[- ]?")}\\b`, "i").test(s));
      if (again) return { stop: "SIGNIN_ASKED_TWICE", why: `she already signed in to ${again.platform} (${again.date}); never ask again: "${s.slice(0, 120)}"` };
      continue;
    }
    if (MONEY_WORDS.test(s)) continue;
    if (CHANNEL_WORDS.test(s) && CHOICE_WORDS.test(s)) return { stop: "CHANNEL_ASK", why: `channels and accounts are Noelle's call, never a question to her: "${s.slice(0, 120)}"` };
  }
  return null;
}

/** The same check over a morning section's asks (decide items) and lines → problems ([] when clean). */
export function sectionChannelAsks(obj, opts) {
  const out = [];
  for (const [i, d] of (obj?.decide ?? []).entries()) {
    const hit = channelAsk(`${d?.title ?? ""}. ${d?.body ?? ""}`, opts);
    if (hit) out.push(`decide[${i}] NAMED STOP [${hit.stop}] ${hit.why}`);
  }
  for (const [i, l] of (obj?.lines ?? []).entries()) {
    const t = typeof l === "string" ? l : l?.text;
    // A line is a statement; only one that asks (ends in "?") can be an ask.
    if (!/\?/.test(String(t ?? ""))) continue;
    const hit = channelAsk(t, opts);
    if (hit) out.push(`lines[${i}] NAMED STOP [${hit.stop}] ${hit.why}`);
  }
  return out;
}
