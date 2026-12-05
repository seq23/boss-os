/**
 * THE CHANNEL INITIALIZATION ENGINE, PURE PARTS (her words 5 Dec 2026: "u need a fucking initialization engine that picks
 * the channels - this process was never formalized"). The script is scripts/ops/channels-init.mjs.
 *
 * Once for any business with no locked channels (a new business, or one she adds), and on demand:
 *   1. read the playbook (customer, offer, strategy, current channels, learned, her notes), its rulings, the growth
 *      craft's channel cards and her accounts plan;
 *   2. a model scores each candidate channel on where this buyer decides, what rivals win with, format fit, cost
 *      (free first) and the accounts she already has; it answers JSON (initPrompt / INIT_SCHEMA);
 *   3. code holds the standing rules (initProblems): the channel names it knows, friends' and client sites search
 *      only except Porch & Party, Time-2-Read partnerships only, the map's growthScope (WHA none, Glory By Us backlinks only), every app a
 *      short-video channel, backlinks where the 5 Dec ruling says; a pick that breaks one is refused by name;
 *   4. the pick becomes the locked `- channels:` line (each channel's why and kill rule, channelLock.mjs), so the lock
 *      governs every change after it;
 *   5. she is told in one statement (initStatement), never asked. New accounts are Noelle's to decide and log; what
 *      reaches her is a sign-in once per platform, or money.
 * Judgment is the model's; rules and stops are code. No customer line: NAMED STOP [NO_CUSTOMER_LINE], never a default.
 */
import { lockedPart } from "./channelLock.mjs";
import { ACCOUNTS_PLAN } from "./accountsPlan.mjs";
import { BUSINESS_MAP } from "../businessMap.mjs";

/** Channel names a pick may use: the ones the playbooks and Noelle's channel owners already know. */
export const KNOWN_CHANNELS = Object.freeze([
  "search-pages", "backlinks", "app-store", "play-store", "pinterest", "instagram", "tiktok", "threads", "x", "linkedin",
  "facebook-page", "facebook-groups", "facebook-marketplace", "google-business-profile", "youtube", "youtube-howweknow",
  "youtube-whisper", "blogger", "wordpress", "email-list", "kdp", "gumroad", "partnerships", "outreach", "reddit",
  "quora", "product-hunt",
]);
const SEARCH_ONLY = Object.freeze(["search-pages", "backlinks"]);
const APP_KEYS = Object.freeze(["a-player-mode", "approvalprep", "dream-wedding", "keepmyproof", "peace-be-still"]);
const NO_BACKLINKS = Object.freeze(["time-2-read", "how-we-know", "whisper-almanac", "local-girl-23", "ket", "kdp", "creator-studios"]);
const isShortVideo = (c) => (["tiktok", "instagram", "facebook-page"].includes(c.channel) && c.formats.includes("reel"))
  || (/^youtube(-|$)/.test(c.channel) && c.formats.includes("short"));

/**
 * The business map's growth scope for a key → { only?, none?, why } or null. The map is the one source of what runs:
 * each `growthScope` block on a map business holds her scope rulings by key (WHA none, Glory By Us backlinks only).
 */
export function mapGrowthScope(key, map = BUSINESS_MAP) {
  if (!key) return null;
  for (const b of map?.businesses ?? []) {
    const s = b?.growthScope?.[key];
    if (s && typeof s === "object" && !key.startsWith("_")) return { ...(s.only ? { only: [...s.only] } : {}), ...(s.none ? { none: s.none } : {}), why: s.why };
  }
  return null;
}

/**
 * Her standing rules for one entry → { only?: string[], none?: string, why } or null. Matched on the playbook key only:
 * the map's growthScope first, then Time-2-Read, then a friends entry is a search-only client site.
 */
export function standingRule(entry, map = BUSINESS_MAP) {
  const key = entry?.key ?? "";
  const scoped = mapGrowthScope(key, map);
  if (scoped) return scoped;
  if (key === "time-2-read") return { only: ["partnerships"], why: "Time-2-Read: partnerships only, and parked" };
  if (key !== "porch-and-party" && entry?.tier === "search") return { only: SEARCH_ONLY, why: "friends' and client sites: search only (Porch & Party is the one that is different)" };
  return null;
}

/**
 * The channels her accounts plan (her yes, 5 Dec 2026) puts this business on → [{ channel, account }]. These are her
 * rulings: the pick must keep each one, and each is locked as "her override", never dropped by the engine.
 */
export function ruledChannels(entry, plan = ACCOUNTS_PLAN) {
  const out = [];
  for (const r of plan.active) if ((r.businesses ?? []).includes(entry?.key)) for (const c of r.channels ?? []) if (!out.some((o) => o.channel === c)) out.push({ channel: c, account: `${r.account}, ${r.where}` });
  return out;
}

/** Channels with a live play today: running work the first lock may not stop (a drop needs data, after the lock). */
export const liveChannels = (entry) => [...new Set((entry?.plays ?? []).filter((p) => p.status === "live").map((p) => String(p.channel).toLowerCase().trim()))].filter((c) => KNOWN_CHANNELS.includes(c));

/** The JSON a model answers with. */
export const INIT_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    channels: { type: "array", items: { type: "object", properties: {
      channel: { type: "string" }, formats: { type: "array", items: { type: "string" } }, why: { type: "string" }, kill: { type: "string" },
    }, required: ["channel", "formats", "why", "kill"] } },
    passed: { type: "array", items: { type: "object", properties: { channel: { type: "string" }, why: { type: "string" } }, required: ["channel", "why"] } },
  },
  required: ["channels", "passed"],
});

/** The instruction the model reads. Judgment only: every rule below is also checked in code after it answers. */
export function initPrompt(entry, { accounts = [], rule = standingRule(entry) } = {}) {
  return [
    `You are a bootstrapped growth lead with 20 years of $0-budget growth. Pick and lock the channels for ${entry.label}.`,
    "NEED FIRST (her words 5 Dec 2026: \"not having a fb account for it is not excuse to pass---does it NEED a fb yes or no ? we determine that first and all channels it fucking needs\"): for every candidate channel, first answer yes or no: does this buyer need it, meaning they look, compare or decide there? Whether an account exists is NEVER a reason to pick or pass: Noelle opens any account the business needs. An existing account only breaks a tie between two channels that serve the buyer equally.",
    "Score every needed channel on: where this buyer actually decides to buy; what the closest rivals win with; whether the business's formats fit the channel; and cost (free first, never ads).",
    "Pick the fewest channels that reach this buyer where they decide, first to last by importance. For each: the channel name from the list, its formats, a one-line why (the buyer's behaviour or a rival's proof, never a guess about her taste) and a kill rule (the number, the floor and the date or weeks that would drop it).",
    "List under passed every channel you considered and did not pick, with a one-line why that answers the need question from the buyer's side: they don't look or decide there, or a picked channel reaches the same people in the same moment (name it and say why it is the same moment). A missing account is never the reason by itself: \"no page exists\" alone is refused; \"we have no Page, and instagram and tiktok already reach the same buyer in the same moment\" is fine.",
    `Channel names you may use: ${KNOWN_CHANNELS.join(", ")}.`,
    rule?.only ? `Her standing rule: ${rule.why}. Pick only from: ${rule.only.join(", ")}.` : "",
    APP_KEYS.includes(entry.key) ? "This is a consumer app: include at least one short-video channel (tiktok, instagram or facebook-page) whose formats include \"reel\"." : "",
    !NO_BACKLINKS.includes(entry.key) && !rule ? "Include backlinks (her ruling: every growth business gets backlinks where possible)." : "",
    liveChannels(entry).length ? `These channels have work running now: ${liveChannels(entry).join(", ")}. Keep them; once locked, a channel is dropped only by its kill rule.` : "",
    "Write plain words; never use the characters ( ) · or | inside a why or a kill rule. Never ask a question.",
    accounts.length ? `Her accounts: ${accounts.join("; ")}.` : "",
    ruledChannels(entry).length ? `Her accounts plan already puts this business on: ${ruledChannels(entry).map((c) => `${c.channel} (${c.account})`).join("; ")}. Keep every one of these; write its why from the buyer's side.` : "",
  ].filter(Boolean).join("\n");
}

/** The model's source: the playbook fields it judges from. Never a private span (the caller passes cut text). */
export function initSource(entry, rulings = "") {
  const f = (k, v) => `${k}: ${String(v ?? "[not written]").trim()}`;
  return [f("Business", entry.label), f("Customer", entry.customer), f("Offer", entry.offer), f("Strategy", entry.strategy),
    f("Channels now", entry.channels.map((c) => `${c.channel} [${c.formats.join(", ")}]${c.note ? ` (${c.note})` : ""}`).join(" · ") || "none"),
    f("Learned", entry.learned), f("Her notes", entry.notes), f("Her rulings", rulings || "none read")].join("\n\n");
}

/** A why or kill rule made fit for the locked line: brackets become commas, the separators plain words. Structure only. */
export const plainCell = (t) => String(t ?? "").replace(/\s*[()]\s*/g, ", ").replace(/\s*·\s*/g, ", ").replace(/\s*\|\s*/g, " or ")
  .replace(/\s*,\s*(,\s*)+/g, ", ").replace(/\s+,/g, ",").replace(/,\s*([.;]|$)/g, "$1").replace(/\s+/g, " ").trim();
/** The pick with every why and kill rule made plain (plainCell); nothing else changes. */
export const plainPick = (pick) => (Array.isArray(pick?.channels) ? { ...pick, channels: pick.channels.map((c) => ({ ...c, why: plainCell(c?.why), kill: plainCell(c?.kill) })) } : pick);

/** Problems with a model's pick ([] when it may be locked). */
export function initProblems(entry, pick) {
  const out = [];
  const chans = Array.isArray(pick?.channels) ? pick.channels : null;
  if (!chans) return ["the answer has no channels list"];
  const rule = standingRule(entry);
  if (rule?.none) return chans.length ? [`${rule.why}: the pick lists ${chans.map((c) => c.channel).join(", ")}`] : [];
  if (!chans.length) out.push("the pick has no channel");
  const seen = new Set();
  for (const c of chans) {
    const ch = String(c?.channel ?? "").toLowerCase();
    if (!KNOWN_CHANNELS.includes(ch)) out.push(`"${ch}" is not a channel name the playbooks know`);
    if (seen.has(ch)) out.push(`${ch} is picked twice`);
    seen.add(ch);
    if (rule?.only && !rule.only.includes(ch)) out.push(`${rule.why}: ${ch} is not allowed`);
    for (const k of ["why", "kill"]) if (!String(c?.[k] ?? "").trim() || /[()·|]/.test(c?.[k] ?? "")) out.push(`${ch}'s ${k} is empty or holds ( ) · or |`);
  }
  const parsed = chans.map((c) => ({ channel: String(c.channel).toLowerCase(), formats: (c.formats ?? []).map((x) => String(x).toLowerCase()) }));
  if (APP_KEYS.includes(entry.key) && !parsed.some(isShortVideo)) out.push("a consumer app needs a short-video channel (tiktok, instagram or facebook-page [reel])");
  if (!rule) for (const r of ruledChannels(entry)) if (!seen.has(r.channel)) out.push(`her accounts plan puts ${entry.label} on ${r.channel} (${r.account}); the pick drops it`);
  for (const c of liveChannels(entry)) if (!seen.has(c) && (!rule?.only || rule.only.includes(c))) out.push(`${c} has a live play; the first lock keeps running work (a drop needs data, after the lock)`);
  if (!rule && !NO_BACKLINKS.includes(entry.key) && !seen.has("backlinks")) out.push("no backlinks channel (her 5 Dec ruling: every growth business gets backlinks where possible)");
  for (const p of Array.isArray(pick?.passed) ? pick.passed : []) if (accountOnlyReason(p?.why)) out.push(`${p.channel} was passed because no account exists; decide it by need (her words 5 Dec 2026: "not having a fb account for it is not excuse to pass")`);
  return out;
}

/**
 * A pass reason that is about a missing account, not the buyer's need (refused, her ruling 5 Dec 2026). Naming the
 * missing account is fine when the reason is that channels we do have already reach the same buyer (her words 5 Dec
 * 2026: "if the engine wants to say \"we dont have that account and the other 2 accounts we do have solves this...\"
 * then thats fine"); only a missing account as the whole reason is refused.
 */
export const COVERED_REASON = /\b(already\s+(covered|cover|covers|reach|reaches|serve|serves)|covered\s+by|reach(es)?\s+the\s+same|serves?\s+the\s+same|solves?\s+(this|it|that)|same\s+(people|buyer|buyers|audience|moment))\b/i;
export const accountOnlyReason = (why) => NO_ACCOUNT_REASON.test(String(why ?? "")) && !COVERED_REASON.test(String(why ?? ""));
export const NO_ACCOUNT_REASON = /\b(no|without an?|lacks an?|doesn'?t have an?|has no)\s+(\w+\s+){0,3}(page|account|profile|handle|channel)\b[^.;]{0,25}\b(exists?|yet|set up|created)\b|\bno\s+(\w+\s+){0,3}(page|account|profile|handle|channel)\s+exists\b/i;

/**
 * The marks mayAct reads in a channel's note (roster.mjs): "waits: ..." at the start and "by hand" anywhere. A re-pick
 * keeps them from the old note, so a channel posted by hand never becomes one an agent posts on.
 */
export function carryMarks(oldNote, why) {
  const old = String(oldNote ?? "");
  let out = String(why ?? "");
  const hand = /by hand[^;·|()]*/i.exec(old);
  if (hand && !/by hand/i.test(out)) out = `${out}, ${hand[0].trim().replace(/[,.]$/, "")}`;
  const waits = /^\s*waits\b[^;·|()]*/i.exec(old);
  if (waits && !/^\s*waits\b/i.test(out)) out = `${waits[0].trim().replace(/[,.]$/, "")}, ${out}`;
  return out;
}

/** The locked `- channels:` line's value for a pick made on `day`. */
export function lockedLine(pick, day, entry = null) {
  const ruled = new Set(ruledChannels(entry).map((r) => r.channel));
  return pick.channels.map((c) => lockedPart({ channel: String(c.channel).toLowerCase(), formats: (c.formats ?? []).map((x) => String(x).toLowerCase()) },
    { why: carryMarks((entry?.channels ?? []).find((o) => o.channel === String(c.channel).toLowerCase())?.note, c.why), since: day, by: ruled.has(String(c.channel).toLowerCase()) ? "her override" : "expert", kill: c.kill })).join(" · ");
}

/** How the pick compares with the channels the playbook lists now: kept, added, dropped. */
export function againstNow(entry, pick) {
  const now = new Set(entry.channels.map((c) => c.channel));
  const picked = new Set(pick.channels.map((c) => String(c.channel).toLowerCase()));
  return { kept: [...picked].filter((c) => now.has(c)), added: [...picked].filter((c) => !now.has(c)), dropped: [...now].filter((c) => !picked.has(c)) };
}

/** Her one statement: what was locked and why. Never a question. */
export function initStatement(entry, pick) {
  const d = againstNow(entry, pick);
  const list = pick.channels.map((c) => c.channel).join(", ");
  const moved = [d.added.length ? `added ${d.added.join(", ")}` : "", d.dropped.length ? `dropped ${d.dropped.join(", ")}` : ""].filter(Boolean).join(", ");
  return `${entry.label}: channels locked by Noelle: ${list}.${moved ? ` Against the old list: ${moved}.` : " Same channels as before, now locked."} Each one's why and kill rule are on its card; they change only when the numbers or you say so.`;
}
