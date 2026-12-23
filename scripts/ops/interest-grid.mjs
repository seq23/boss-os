#!/usr/bin/env node
/**
 * THE DEAL GRID — every buy and sell in her inbox as one row, and what Monique found for them.
 *
 * Owner, 23 Oct 2026 (contract rules 5–9). Her inbox review found the deal emails unranked, "11
 * people" that were mostly "Nobody", her own address listed as a broker, "Unnamed buyer of Sequoia
 * Taylor" (her own name parsed as a counterparty) and a price printed as "$1,484,000 M". This file is
 * the one place a ledger row becomes something she reads:
 *
 *   - ONE ROW PER DEAL: company, side (Buy / Sell / Yours), size, price or valuation, structure and
 *     fees, from (person and firm), when, and a real Gmail link. Only what the email says; anything
 *     unclear is "—", and a price that cannot be right is "—" rather than printed.
 *   - "YOURS" is her own supply and demand: what she posts to rrlist@, and any row where she is the
 *     one representing the client. Her addresses and her name are NEVER a counterparty or a broker.
 *   - 90 DAYS (owner, 4 Nov): `LOOKBACK_DAYS` in partyLists.mjs. Older
 *     rows drop out of the grid and out of matching, hers included.
 *   - Rainmaker x Rainmaker is never suggested; anybody on her do-not-suggest list never appears.
 *
 * WHERE IT GOES. No email. The morning sections `~/.boss-os/morning/deals.json` and
 * `monique_found.json` (Simone's 06:40 email renders them), and the full grid to the Deals page
 * through `POST /api/boss/capital/deals`. The grid is the Deals page she asked for (rule 5), so the
 * rows cross to D1 by her decision of 23 Oct 2026; the interest ledger itself stays on this Mac.
 *
 *   npm run capital:grid                 # build, write the morning sections, push the grid
 *   npm run capital:grid -- --dry-run    # print what it would write; touch nothing
 *   npm run capital:grid -- --keep-seen  # catch-up run (morning-catchup.mjs): do everything but mark
 *                                         # rows "seen", so the chain's own next run still finds them new
 */

import { brokerageMailbox, ownerGmail } from "../../src/shared/boss/settings/ownerAddresses.mjs";
import fs from "node:fs";
import { issuerKey, resolveIssuers } from "./lib/deal-reading.mjs";
import { isRoleMailbox, roleWords } from "../../src/shared/boss/people/role.mjs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { writeMorningSection } from "../../src/shared/boss/mail/morning.mjs";
import { rankMatches, ageWords, moneyShort, parsePrice, DEFAULT_TOLERANCE, STALE_DAYS } from "../../src/shared/boss/deals/match.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";
import { PUBLIC_SEED, publicList, isPublicCompany } from "../../src/shared/boss/deals/publicCompanies.mjs";
import { loadContacts, reachFor } from "./lib/reach.mjs";
import {
  FIRM_DOMAIN, LOOKBACK_DAYS, withinLookback, withinArchive, isSameFirm, isDoNotSuggest, pairAllowed,
} from "../../src/shared/boss/capital/partyLists.mjs";

export { LOOKBACK_DAYS, withinLookback };

const DIR = process.env.BOSS_OS_CAPITAL_DIR ?? path.join(os.homedir(), ".boss-os", "capital");
const MORNING_DIR = process.env.BOSS_OS_MORNING_DIR ?? path.join(os.homedir(), ".boss-os", "morning");
export const RRLIST = (process.env.RRLIST_ADDRESS ?? `rrlist@${FIRM_DOMAIN}`).toLowerCase();
const ORIGIN = process.env.BOSS_OS_ORIGIN ?? "https://boss.sequoiataylor.com";
export const DEALS_PAGE = `${ORIGIN}/?tab=capital&view=grid`;
export const HOLDERS_PAGE = `${ORIGIN}/?tab=capital&view=holders`;
export const MATCHES_PAGE = `${ORIGIN}/?tab=capital&view=matches`;

// ─── Who she is ──────────────────────────────────────────────────────────────

/**
 * HER IDENTITY, SO SHE IS NEVER HER OWN COUNTERPARTY. Two of the three addresses below are
 * settings (settings/ownerAddresses.mjs); her firm address and any others live in `~/.boss-os/capital/self.json`
 * ({ "names": [], "addresses": [] }) on her Mac, never in this public repo. An address on her firm's
 * domain with the same local part as one of hers is hers too, so her Rainmaker address is caught
 * without being written down here.
 */
const builtinSelf = () => ({
  names: ["Sequoia Taylor"],
  addresses: [brokerageMailbox(), "sequoia@westpeek.ventures", ownerGmail()],
});

export function loadIdentity(file = path.join(DIR, "self.json")) {
  let extra = {};
  try { extra = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* optional */ }
  const self = builtinSelf();
  const names = [...self.names, ...(extra.names ?? [])].map((n) => String(n).trim()).filter(Boolean);
  const addresses = [...self.addresses, ...(extra.addresses ?? [])].map((a) => String(a).toLowerCase().trim()).filter(Boolean);
  return { names, addresses };
}

const localPart = (a) => String(a ?? "").toLowerCase().split("@")[0];
const domainOf = (a) => String(a ?? "").toLowerCase().split("@")[1] ?? "";

/** Is this address hers? Exact, or her local part on her firm's domain or one of her own domains. */
export function isHerAddress(addr, id) {
  const a = String(addr ?? "").toLowerCase().trim();
  if (!a.includes("@")) return false;
  if (id.addresses.includes(a)) return true;
  const mine = new Set(id.addresses.map(localPart));
  const myDomains = new Set([FIRM_DOMAIN, ...id.addresses.map(domainOf)]);
  return mine.has(localPart(a)) && myDomains.has(domainOf(a));
}

/** Current rows carry the model's attribution. Older rows can still identify an exact sender. */
export function isHers(row, id) {
  if (typeof row.hers === "boolean") return row.hers;
  if (row.relayed) return false;
  return [row.from, row.principal_email, row.intermediated_by].some((address) => isHerAddress(address, id));
}

// ─── What a row says, in plain words ─────────────────────────────────────────

const UNIT = { k: 1e3, m: 1e6, mm: 1e6, b: 1e9, bn: 1e9, t: 1e12, tn: 1e12 };
/** No private company is worth more than this; a figure above it is a parse, not a price. */
const MAX_VALUATION = 3e12;
const MAX_SHARE_PRICE = 1e5;
const MAX_BLOCK = 50e9;

export function moneyWords(n) {
  if (!Number.isFinite(n) || n <= 0) return "—";
  const fmt = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1).replace(/\.0$/, "") : x.toFixed(2).replace(/\.?0+$/, ""));
  if (n >= 1e12) return `$${fmt(n / 1e12)}T`;
  if (n >= 1e9) return `$${fmt(n / 1e9)}B`;
  if (n >= 1e6) return `$${fmt(n / 1e6)}M`;
  if (n >= 1e3) return `$${fmt(n / 1e3)}K`;
  return `$${n.toFixed(2)}`;
}

/**
 * THE PRICE, OR "—". Never an absurd number. The order system writes valuations in millions with
 * thousands separators ("$ 590,000 M" is $590B); the same system once wrote "$ 1,484,000 M", which
 * she could not trust, so a trillion-plus figure written in millions is left blank rather than
 * guessed. Anything above $3T, a per-share price above $100,000, or text with no number is "—".
 */
export function priceWords(text) {
  const s = String(text ?? "").trim();
  if (!s) return "—";
  // Fees written where a price belongs ("35/0/0 incl 1%") are structure, not a price.
  if (/\b\d{1,2}\/\d{1,2}\/\d{1,2}\b/.test(s) && !/\$/.test(s)) return "—";
  const nums = [...s.matchAll(/\$?\s*([\d][\d,]*(?:\.\d+)?)\s*(tn|bn|mm|[kmbt])?\b/gi)];
  if (nums.length === 0) return "—";
  for (const m of nums) {
    const n = Number(m[1].replace(/,/g, ""));
    const unit = (m[2] ?? "").toLowerCase();
    const v = n * (UNIT[unit] ?? 1);
    if (!Number.isFinite(v)) return "—";
    if (v > MAX_VALUATION) return "—";
    if (unit === "m" || unit === "mm") { if (v >= 1e12) return "—"; }
  }
  const only = /^\$?\s*([\d][\d,]*(?:\.\d+)?)\s*(tn|bn|mm|[kmbt])?\s*$/i.exec(s);
  if (only) {
    const n = Number(only[1].replace(/,/g, ""));
    const unit = (only[2] ?? "").toLowerCase();
    if (!unit) return n > MAX_SHARE_PRICE ? (n >= 1e9 ? `${moneyWords(n)} valuation` : "—") : `$${n % 1 ? n.toFixed(2) : n} a share`;
    const v = n * UNIT[unit];
    return v >= 1e9 ? `${moneyWords(v)} valuation` : moneyWords(v);
  }
  return s.length <= 48 ? s.replace(/\s+/g, " ") : "—";
}

function priceForRow(row) {
  if (row.price_kind === undefined) return priceWords(row.price_text);
  const amount = row.price_usd;
  if (row.price_kind === "share" && amount > 0 && amount <= MAX_SHARE_PRICE) {
    return `$${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} a share`;
  }
  if (row.price_kind === "valuation" && amount > 0 && amount <= MAX_VALUATION) return `${moneyWords(amount)} valuation`;
  return "—";
}

export function sizeWords(row) {
  const usd = Number(row.size_usd) || 0;
  if (usd > MAX_BLOCK) return "—";
  if (usd > 0) return moneyWords(usd);
  const sh = Number(row.size_shares) || 0;
  if (sh > 0) return `${Math.round(sh).toLocaleString("en-US")} shares`;
  return "—";
}

/** Fees and structure the email states: "8/0/5", SPV, direct, forward, share class, layer. */
export function structureWords(row) {
  return String(row.structure_text ?? "").slice(0, 60) || "—";
}

const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com"]);

/** A firm's name from its domain: "Rainmaker" for her own, else the domain's name, title-cased. */
export function firmOf(addr) {
  const d = domainOf(addr);
  if (!d || FREE_MAIL.has(d)) return "";
  if (d === FIRM_DOMAIN) return "Rainmaker";
  const sld = d.split(".").slice(-2, -1)[0] ?? d;
  // "sternventures" → "Stern Ventures": split a known trailing word off the domain name.
  const SUFFIX = /^(.+?)(ventures|venture|capital|partners|securities|group|advisors|advisers|holdings|funds|fund|investments|management|labs|global|equity|assets|asset|wealth|family|office|markets)$/i;
  const words = [];
  let rest = sld;
  for (let m = SUFFIX.exec(rest); m && m[1].length >= 2; m = SUFFIX.exec(rest)) { words.unshift(m[2]); rest = m[1]; }
  words.unshift(rest);
  return words.map((w, i) => (i === 0 && w.length <= 3 ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
}

const nameFromAddress = (a) => localPart(a).split(/[._-]/).filter((p) => p.length > 1)
  .map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");

/** Who it came from, as person and firm. Her own rows say "You". */
export function fromWords(row, hers) {
  if (hers) return "You";
  // A note she passed on comes from the party it names, not from her (25 Oct 2026).
  /*
   * PLAIN NAMES (owner, 18 Nov 2026: "unnamed seller of Prab Rattan, via prab@… (a note you passed
   * on)"). The person and their firm, never an address: "Prab Rattan (Clarity), for a client" when
   * the principal is unnamed, "Pat Example, through Prab Rattan (Clarity)" when named.
   */
  if (row.relayed) {
    const principal = String(row.principal ?? "").trim();
    const via = String(row.intermediated_by ?? "").trim();
    const viaEmail = /@/.test(via) ? via : "";
    const viaName = (viaEmail ? nameFromAddress(viaEmail) : via) || "";
    const viaFirm = viaEmail ? firmOf(viaEmail) : "";
    const viaWords = [viaName, viaFirm && viaFirm.toLowerCase() !== viaName.toLowerCase() ? `(${viaFirm})` : ""].filter(Boolean).join(" ");
    if (principal && row.principal_named !== false && (row.principal_named === true || row.principal_email)) return viaWords ? `${principal}, through ${viaWords}` : principal;
    return viaWords ? `${viaWords}, for a client` : "From a note you passed on";
  }
  const addr = row.from && !row.outbound ? row.from : (row.intermediated_by || row.principal_email || "");
  const firm = firmOf(addr || row.principal_email);
  // A role mailbox is a team, never a person (26 Oct 2026: "Operations, Rainmaker").
  if (isRoleMailbox(addr, row.from_name)) return roleWords(addr, row.from_name, firm);
  const person = row.from_name || (row.principal_named === false ? "" : String(row.principal ?? "")) || (addr ? nameFromAddress(addr) : "");
  const out = [person, firm].filter(Boolean);
  if (out.length === 2 && out[0].toLowerCase().includes(out[1].toLowerCase())) return out[0];
  return out.join(", ") || "—";
}

/** A Gmail link that opens the message itself in her brokerage mailbox. Never a bare id. */
export const gmailUrl = (id, mailbox = brokerageMailbox()) =>
  `https://mail.google.com/mail/u/${encodeURIComponent(mailbox)}/#all/${encodeURIComponent(String(id))}`;

const SIDE_LABEL = { buy: "Buy", sell: "Sell", yours: "Yours" };
/** Her own deals, one wording everywhere (owner, 24 Oct 2026): email, grid and Matches screen. */
export const yoursLabel = (direction) => (direction === "buy" ? "Yours: buyer" : direction === "sell" ? "Yours: seller" : "Yours: side unclear — open the email");

/** One ledger interest → one grid row. */
export function gridRow(r, { identity, lists, mailbox = brokerageMailbox() }) {
  const hers = isHers(r, identity);
  const side = hers ? "yours" : r.side;
  const company = String(r.asset ?? "").trim();
  const id = createHash("sha256").update(`${r.source_message}|${r.side}|${company.toLowerCase()}|${r.size_usd ?? r.size_shares ?? ""}`).digest("hex").slice(0, 24);
  const parties = [r.principal, r.principal_email, r.intermediated_by, ...(r.relayed ? [] : [r.from, r.from_name])]
    .filter(Boolean).map((s) => String(s).toLowerCase()).join(" | ").slice(0, 600);
  return {
    id,
    company,
    side,
    direction: r.side,
    size_usd: Number(r.size_usd) > 0 && Number(r.size_usd) <= MAX_BLOCK ? Number(r.size_usd) : null,
    size_text: sizeWords(r),
    price_text: priceForRow(r),
    structure_text: structureWords(r),
    from_text: fromWords(r, hers),
    rainmaker: hers || isSameFirm(r, lists) ? 1 : 0,
    received_on: String(r.date ?? "").slice(0, 10),
    email_url: r.source_message ? gmailUrl(r.source_message, mailbox) : null,
    parties: hers ? "" : parties,
    source_message: r.source_message,
    _row: r,
  };
}

/**
 * The grid: inside the lookback, not struck as wrong, nobody on her do-not-suggest list, one row per
 * deal (the same company, side, size and sender on one day is one deal however many mails said it).
 */
const gridInterestKey = (g) => JSON.stringify([g.company.toLowerCase(), g.side, g.direction, g.size_text, g.from_text, g.received_on]);

export function countMissingGridInterests(expected, delivered) {
  if (!Array.isArray(delivered)) return null;
  const keys = new Set(delivered.map(gridInterestKey));
  return expected.filter((row) => !keys.has(gridInterestKey(row))).length;
}

export function buildGrid(interests, { identity, lists, senders = {}, wrong = new Set(), now = Date.now(), mailbox = brokerageMailbox(), archive = false }) {
  const out = new Map();
  for (const raw of interests) {
    if (!raw?.asset || !raw?.side || !raw?.source_message) continue;
    if (wrong.has(raw.source_message)) continue;
    // Her own ask to someone is not their order (26 Oct 2026): never a seller or buyer label for them.
    if (raw.to_recipient) continue;
    // The main grid is the lookback; `archive: true` builds lookback → twelve months (the Archive view).
    if (archive ? (withinLookback(raw.date, now) || !withinArchive(raw.date, now)) : !withinLookback(raw.date, now)) continue;
    const r = { ...(senders[raw.source_message] ?? {}), ...raw };
    if (isDoNotSuggest(r, lists)) continue;
    const g = gridRow(r, { identity, lists, mailbox });
    const key = gridInterestKey(g);
    if (!out.has(key)) out.set(key, g);
  }
  return [...out.values()].sort((a, b) => b.received_on.localeCompare(a.received_on) || (b.size_usd ?? 0) - (a.size_usd ?? 0));
}

/**
 * SELLERS WHO ANSWERED HER PROSPECT EMAILS (Builder L, `~/.boss-os/morning/prospects.json`, rows with
 * side "Sell"): each becomes a Sell row on the grid, linked to the reply thread. Nobody on her
 * do-not-suggest list, and only a real Gmail link.
 */
export function prospectSellRows(prospects, lists) {
  const out = [];
  for (const p of prospects?.rows ?? []) {
    if (!/^sell/i.test(String(p.side ?? ""))) continue;
    const link = String(p.link ?? p.url ?? "");
    const from = String(p.from ?? "").trim() || "—";
    const when = String(p.when ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) continue;
    if (isDoNotSuggest({ from_text: from, principal: from, from: p.from_email }, lists)) continue;
    const company = String(p.company ?? "").trim() || "—";
    out.push({
      id: createHash("sha256").update(`prospect|${link}|${from}|${company}`).digest("hex").slice(0, 24),
      company, side: "sell", direction: "sell",
      size_usd: Number(p.size_usd) > 0 ? Number(p.size_usd) : null,
      size_text: Number(p.size_usd) > 0 ? moneyWords(Number(p.size_usd)) : "—",
      price_text: "—", structure_text: "—", from_text: from, rainmaker: 0, received_on: when,
      email_url: /^https:\/\/mail\.google\.com\//.test(link) ? link : null,
      parties: from.toLowerCase(), source_message: null,
      _row: { side: "sell", principal: from, from: p.from_email ?? null, from_name: from, date: when },
    });
  }
  return out;
}

/**
 * The pulled book mirror as grid rows ("Yours", from the book), skipping any company the inbox grid
 * already shows on that side for her. Empty when no book was ever sent — which is fine now.
 */
/*
 * HER BOOK, IF SHE SENT ONE, IS AN OPTIONAL EXTRA ON THE GRID (owner, 26 Oct 2026: "Yes, inbox only";
 * see lib/her-lots.mjs). Inbox rows win; a book line adds only what the inbox does not show.
 */
export function bookGridRows(mirror, grid = [], issuer = (asset) => asset) {
  if (!mirror?.book || !Array.isArray(mirror.lines)) return [];
  const have = new Set(grid.filter((g) => g.side === "yours").map((g) => `${issuerKey(g.issuer ?? g.company)}|${g.direction}`));
  const day = new Date(Number(mirror.book.received_at) || 0).toISOString().slice(0, 10);
  const out = [];
  for (const l of mirror.lines) {
    const company = String(l.asset ?? "").trim();
    const direction = l.side === "buy" ? "buy" : "sell";
    if (!company || have.has(`${issuerKey(issuer(company))}|${direction}`)) continue;
    have.add(`${issuerKey(issuer(company))}|${direction}`);
    const size = Number(l.size_usd) > 0 ? Number(l.size_usd) : null;
    out.push({
      id: createHash("sha256").update(`book|${company.toLowerCase()}|${direction}|${size ?? ""}`).digest("hex").slice(0, 24),
      company, issuer: issuer(company), side: "yours", direction,
      size_usd: size, size_text: String(l.size_text ?? "") || (size ? moneyWords(size) : "—"),
      price_text: "—", structure_text: "—", from_text: "Your book", rainmaker: 1, received_on: day,
      email_url: null, parties: "", source_message: null, source: "book",
      _row: { side: direction, date: day, asset: company },
    });
  }
  return out;
}

/** The grid row as D1 stores it and the page shows it. */
export const publicRow = (g) => {
  const { _row, source_message, issuer, ...rest } = g;
  return rest;
};

// ─── What Monique found ──────────────────────────────────────────────────────

const mailto = (to, subject, body) =>
  `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

/** The address a note to this row's sender goes to, or null when the mail gave none. */
export function replyAddress(g) {
  const r = g._row ?? {};
  const a = (!r.outbound && r.from) || r.intermediated_by || r.principal_email;
  return a && String(a).includes("@") ? String(a).toLowerCase() : null;
}

/**
 * The other side of each deal, from her own mail: brokers who offered the company (a "Still have it?"
 * note) for her buyers, and people who asked for it for her sellers. Only pairs she may be shown.
 */
export function otherSides(grid, lists, { cap = 3, tolerance = DEFAULT_TOLERANCE, now = Date.now() } = {}) {
  const found = [];
  for (const g of grid) {
    const wantSide = g.direction === "buy" ? "sell" : "buy";
    const hits = grid.filter((o) => o !== g && issuerKey(o.issuer ?? o.company) === issuerKey(g.issuer ?? g.company)
      && o.direction === wantSide && o.from_text !== g.from_text && o.from_text !== "—"
      && !(o.side === "yours" && g.side === "yours")
      && pairAllowed(g._row, o._row, lists, { aIsHers: g.side === "yours", bIsHers: o.side === "yours" }));
    if (hits.length === 0) continue;
    // Size, price and age (owner, 24 Oct 2026): closest price first, a missing price never hides a
    // match (it ranks below, "worth asking"), fresher before older; too far apart on price drops out.
    const { matches, stack } = rankMatches(g, hits, { tolerance, now });
    if (matches.length === 0) continue;
    found.push({ deal: g, hits: matches.slice(0, cap).map((m) => m.other), ranked: matches, stack, total: matches.length });
  }
  return found;
}


/** "Person, Firm" for a row; "you (your own deal)" for hers. */
const whoOf = (g) => (g.side === "yours" ? "you (your own deal)" : g.from_text);
const offerWords = (g) => `${g.direction === "buy" ? "wants to buy" : "has to sell"}${g.size_text !== "—" ? ` ${g.size_text}` : ""}${g.price_text !== "—" ? ` at ${g.price_text}` : ""}${g.structure_text && g.structure_text !== "—" ? ` (${g.structure_text})` : ""}`;

// A greeting uses a person's first name only (from the email's display name), never a firm's word.
const firstOf = (g) => { if (g?._row?.relayed) return ""; const w = String(g?._row?.from_name ?? "").split(/[\s,]+/)[0] ?? ""; return /^[A-Z][a-z'’-]{1,30}$/.test(w) ? w : ""; };
const sizeOf = (g) => (g.size_text !== "—" ? g.size_text : "");
const priceOf = (g) => (g.price_text !== "—" ? ` at ${g.price_text}` : "");

/** What the seller fills of the buyer, in words: "the $25M seller can fill all of the $5M buyer". */
export function pairFillWords(buyer, seller) {
  const b = Number(buyer.size_usd) || 0;
  const s = Number(seller.size_usd) || 0;
  if (!b || !s) return `size unknown on ${!b && !s ? "both sides" : !b ? "the buyer's side" : "the seller's side"} — worth asking`;
  if (s >= b) return `the ${moneyShort(s)} seller can fill all of the ${moneyShort(b)} buyer`;
  return `the ${moneyShort(s)} seller fills ${moneyShort(s)} of the ${moneyShort(b)} buyer`;
}

/** The notes she sends, word for word. Fixed templates: no model writes any part of them. */
/**
 * The two notes, in her voice. HER BUYERS ARE "LPs" in anything that goes out (owner, 24 Oct 2026:
 * "LPs" or "LP relationships", never "buyers"); pinned by tests/outboundWords.test.ts.
 */
export function pairDrafts(buyer, seller) {
  const company = buyer.company;
  const out = [];
  if (seller.side !== "yours") {
    const to = replyAddress(seller);
    if (to) out.push({ to, side: "seller", subject: `Is your ${company} still available?`,
      body: `Hi${firstOf(seller) ? ` ${firstOf(seller)}` : ""},\n\nIs your ${company}${sizeOf(seller) ? ` (${sizeOf(seller)})` : ""} still available? I have an LP looking for ${sizeOf(buyer) || "it"}.${parsePrice(seller.price_text) ? "" : " What price are they looking for?"} Happy to talk today.\n\nSequoia` });
  }
  if (buyer.side !== "yours") {
    const to = replyAddress(buyer);
    if (to) out.push({ to, side: "buyer", subject: `Still looking for ${company}?`,
      body: `Hi${firstOf(buyer) ? ` ${firstOf(buyer)}` : ""},\n\nAre you still looking for ${company}? I have ${sizeOf(seller) ? `${sizeOf(seller)} ` : "a block "}available.${parsePrice(buyer.price_text) ? "" : " What price would work for you?"} Happy to talk today.\n\nSequoia` });
  }
  return out;
}

/** One match, as the email, Today and the Matches screen show it. Pure. */
export function matchView(buyer, seller, rank, { isNew = false, now = Date.now() } = {}) {
  const side = (g) => ({
    who: whoOf(g), named: g.side === "yours" || (g.from_text !== "—" && g._row?.principal_named !== false), email: g.side === "yours" ? null : replyAddress(g), size: g.size_text, price: g.price_text,
    received_on: g.received_on, age: ageWords(g.received_on, now), email_url: g.email_url ?? null, rainmaker: g.rainmaker === 1,
  });
  const drafts = pairDrafts(buyer, seller);
  const fit = matchFit(buyer, seller, rank, now);
  return {
    key: `${buyer.id}|${seller.id}`, company: buyer.company, new: isNew,
    // Both orders, id and price: a dismissed pair comes back only on a new order (25 Oct 2026).
    sig: `${buyer.id}:${buyer.price_text ?? "—"}|${seller.id}:${seller.price_text ?? "—"}`,
    fit, star: fit.star,
    buyer: side(buyer), seller: side(seller),
    fill: pairFillWords(buyer, seller), gap: rank.gap, priced: rank.priced, price: rank.gap_words,
    age: rank.age_words, stale: rank.stale, old: rank.old, oldest_days: rank.oldest_days ?? 0, drafts,
  };
}

/** Who a side is, for counting a pair once: her own deals are one party; anyone else is their address. */
export const partyOf = (g) => (g.side === "yours" ? "yours" : String(g._row?.from ?? g.from_text ?? "").trim().toLowerCase());
/** One buyer and one seller on one company: the unit a match is counted in (case never splits a company). */
export const pairKeyOf = (buyer, seller) => `${String(buyer.issuer ?? buyer.company).trim().toLowerCase()}|${partyOf(buyer)}|${partyOf(seller)}`;

/**
 * Every allowed buy↔sell pair in the grid, ONCE EACH, ranked as `rankMatches` ranks.
 *
 * ONCE means once per buyer, seller and company (24 Oct 2026: "1,305 matches in all; 1,359 within the
 * 15% limit" — a count that contradicted itself). A broker who re-sends the same order every week is
 * one order, not six: before this, two parties who each repeated an order three times were counted
 * nine times, and the totals came from different passes. The best-ranked order pair stands for the
 * pair; `orders` says how many order pairs it stands for. Both directions are one match (keyed
 * buyer|seller, never seller|buyer).
 */
export function allMatches(grid, lists, { newIds = new Set(), now = Date.now(), tolerance = 0.3 } = {}) {
  const raw = [];
  const seen = new Set();
  for (const pair of otherSides(grid, lists, { cap: 999, tolerance, now })) {
    if (pair.deal.direction !== "buy") continue;
    for (const r of pair.ranked) {
      const buyer = pair.deal;
      const seller = r.other;
      const key = `${buyer.id}|${seller.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      raw.push({ ...matchView(buyer, seller, r, { isNew: newIds.has(buyer.id) || newIds.has(seller.id), now }), pair: pairKeyOf(buyer, seller) });
    }
  }
  // Close and priced, then "worth asking", then priced but past her default tolerance: so the order
  // pair standing for a buyer and seller is the one that counts them in when any of theirs does.
  const band = (m) => (m.priced ? (m.gap <= DEFAULT_TOLERANCE ? 0 : 2) : 1);
  raw.sort((a, b) => (band(a) !== band(b) ? band(a) - band(b) : a.old !== b.old ? (a.old ? 1 : -1) : a.stale !== b.stale ? (a.stale ? 1 : -1) : (a.gap ?? 0) - (b.gap ?? 0) || a.oldest_days - b.oldest_days));
  const byPair = new Map();
  for (const m of raw) {
    const kept = byPair.get(m.pair);
    if (!kept) { byPair.set(m.pair, { ...m, orders: 1 }); continue; }
    kept.orders += 1;
    if (m.new) kept.new = true; // a fresh order on a known pair still makes the pair news
  }
  return [...byPair.values()];
}

/** The one set of numbers every caller quotes: matches within the tolerance, never "old", counted once. */
export function matchCounts(all, { tolerance = DEFAULT_TOLERANCE } = {}) {
  const within = all.filter((m) => !m.old && (m.gap === null || m.gap <= tolerance));
  return {
    within: within.length,
    companies: new Set(within.map((m) => String(m.company).toLowerCase())).size,
    stale: within.filter((m) => m.stale).length,
    live: within.filter((m) => !m.stale).length,
  };
}

/** The most matches the email's grid carries (owner, 24 Oct 2026: "never hundreds"). */
export const MAX_EMAIL_MATCHES = 5;
export const NEW_MATCH_MS = 36 * 3_600_000;

/** A holders line: "5 funds hold $310M between them. Biggest: A $120M, B $64M." Partial fills summed. */
export function holdersLine(deal, holders) {
  const named = holders.filter((h) => Number(h.value_usd) > 0).sort((a, b) => b.value_usd - a.value_usd);
  if (named.length === 0) return null;
  const sum = named.reduce((n, h) => n + h.value_usd, 0);
  const top = named.slice(0, 3).map((h) => `${h.fund} ${moneyWords(h.value_usd)}`).join(", ");
  // Owner, 24 Oct 2026: label them for what they are, no "vs", one next step.
  const label = deal.direction === "buy" ? "Public filings, not confirmed sellers" : "Public filings, not confirmed buyers";
  if (named.length === 1) return `${label}: ${named[0].fund} holds ${moneyWords(sum)} of ${deal.company}.`;
  return `${label}: ${named.length} funds hold ${moneyWords(sum)} of ${deal.company} between them. Biggest: ${top}.`;
}

/**
 * ─── THE STAR (owner, 25 Oct 2026) ──────────────────────────────────────────
 *
 * A ⭐ match sorts to the top of the grid, and earns it only when ALL of these hold: both prices are
 * known and within 10% of each other; the seller fills at least 25% of the buyer's size, or at least
 * $10M; and both orders are under 14 days old. Every other match is an ordinary row.
 */
export const STAR = Object.freeze({ maxGap: 0.10, minFillShare: 0.25, minFillUsd: 10e6, maxDays: 14 });
const daysSince = (d, now) => (d ? Math.max(0, Math.floor((now - Date.parse(String(d))) / 86_400_000)) : Infinity);

/** The three fit dots (size, price, age) and the star, from the two orders. Pure. */
export function matchFit(buyer, seller, rank, now = Date.now()) {
  const b = Number(buyer.size_usd) || 0;
  const s = Number(seller.size_usd) || 0;
  const fills = s > 0 && ((b > 0 && s >= STAR.minFillShare * b) || s >= STAR.minFillUsd);
  const size = b > 0 && s >= b ? "good" : fills ? "part" : "poor";
  const priced = rank?.priced === true && typeof rank?.gap === "number";
  const price = priced && rank.gap <= STAR.maxGap ? "good" : priced && rank.gap <= DEFAULT_TOLERANCE ? "part" : "poor";
  const days = Math.max(daysSince(buyer.received_on, now), daysSince(seller.received_on, now));
  const age = days < STAR.maxDays ? "good" : days <= STALE_DAYS ? "part" : "poor";
  const star = priced && rank.gap <= STAR.maxGap && fills && days < STAR.maxDays;
  return { size, price, age, star, days };
}
/*
 * THE FIT IN PLAIN WORDS (26 Oct 2026: "Size ● Price ● Age ●" was unexplained jargon in her email).
 * Same three readings as before — size, price, age — said the way she would say them.
 */
const FIT_WORDS = {
  size: { good: "size fits", part: "fills part", poor: "size small" },
  price: { good: "prices close", part: "prices near", poor: "price unknown or far" },
  age: { good: "fresh", part: "a few weeks old", poor: "may be stale" },
};
export const fitWords = (f) => `${FIT_WORDS.size[f.size]}, ${FIT_WORDS.price[f.price]}, ${FIT_WORDS.age[f.age]}`;
/** The trade's own card in Boss OS: the seller's ready email and Dismiss. */
export const cardUrl = (m) => `${MATCHES_PAGE}&match=${encodeURIComponent(m.key)}`;
// No "?" placeholders (6 Nov 2026 live read: "$15M at price?" made her guess): a missing term is said.
/**
 * ONE MONEY FORMAT ON SCREEN (7 Nov 2026: "$1000 PPS" beside "$1,000 per share" in one match line).
 * Words only: the stored price text (and so every match's dismiss signature) is left as it was. Pure.
 */
export function sharePriceWords(text) {
  return String(text ?? "").replace(/\$?\s*([\d][\d,]*(?:\.\d+)?)\s*(?:pps|\/\s*sh(?:are)?\b|per\s+share|a\s+share)\b/gi, (_, n) => {
    const v = Number(String(n).replace(/,/g, ""));
    return `$${v.toLocaleString("en-US", { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} a share`;
  });
}
const terms = (x) => {
  const size = x.size !== "—" ? x.size : null;
  const price = x.price !== "—" ? sharePriceWords(x.price) : null;
  if (size && price) return `${size} at ${price}`;
  if (size) return `${size}, no price given`;
  if (price) return `size not given, at ${price}`;
  return "no size or price given";
};

/**
 * THE GRID ROWS FOR THE EMAIL (owner, 25 Oct 2026, mock-up v2): every live match within her
 * tolerance — not stale, not old, not dismissed — one row per company ("+N more"), ⭐ first, then
 * freshest, then closest price, at most `MAX_EMAIL_MATCHES`. A row stays until she dismisses it or
 * one side goes stale. No match is ever a Decide item: Decide is for her own moves.
 */
export function gridMatches(within, { dismissed = new Set(), max = MAX_EMAIL_MATCHES } = {}) {
  const live = within.filter((m) => !m.stale && !m.old && !dismissed.has(`${m.pair}#${m.sig}`))
    .sort((a, b) => (a.star === b.star ? 0 : a.star ? -1 : 1) || a.oldest_days - b.oldest_days || (a.gap ?? 2) - (b.gap ?? 2));
  const out = [];
  const seen = new Set();
  for (const m of live) {
    const c = String(m.company).toLowerCase();
    if (seen.has(c)) continue;
    seen.add(c);
    out.push({ ...m, more_on_company: live.filter((x) => String(x.company).toLowerCase() === c).length - 1 });
    if (out.length >= max) break;
  }
  return out;
}

/*
 * WHO LIKELY HOLDS IT, AND ONE PERSON TO WRITE TO (owner, 18 Nov 2026: "Outside your email: public
 * filings and press, not confirmed, on Etched" plus two links was useless). For a company with buyer
 * demand and no seller on her grid: up to three firms whose filings show a position, each with ONE
 * contact from `reachFor` (lib/reach.mjs: a known address from her own mail, or a pattern resting on
 * known addresses at that domain — never a guess), said as verified or not. A firm with no person is
 * left out; no firm, no line. Pure.
 */
export const MAX_HOLDER_FIRMS = 3;
export function likelyHolderLines({ newRows = [], grid = [], found = {}, lists = {}, contacts = null, reach = reachFor }) {
  const out = [];
  const key = (row) => issuerKey(row.issuer ?? row.company);
  const sells = new Set(grid.filter((row) => row.direction === "sell").map(key));
  const wanted = new Map(newRows.filter((row) => row.side === "buy" && !sells.has(key(row)))
    .map((row) => [key(row), row.company]));
  for (const [issuer, company] of wanted) {
    const holders = ((found[issuer] ?? found[String(company).toLowerCase()])?.holders ?? []).filter((h) => !isDoNotSuggest({ principal: h.fund, from_text: h.manager }, lists));
    const firms = [];
    for (const h of holders) {
      const firm = String(h.manager || h.fund || "").trim();
      if (!firm || firms.some((f) => f.firm === firm)) continue;
      const line = (reach({ filer: firm, contacts }).lines ?? []).find((l) => (l.confidence === "known" || l.confidence === "pattern") && l.source && /@/.test(l.text));
      if (!line) continue;
      const person = line.text.replace(/\s+—.*$/, "").trim();
      firms.push({ firm, contact: `${person} (${line.confidence === "known" ? "an address from your own email" : "address not verified"})` });
      if (firms.length >= MAX_HOLDER_FIRMS) break;
    }
    if (firms.length) out.push({ text: `${company}: buyers, no seller yet. Firms whose filings show a position: ${firms.map((f) => `${f.firm}, write to ${f.contact}`).join("; ")}.`, links: [], deal: company });
  }
  return out;
}

/*
 * ONLY A REAL MATCH REACHES HER EMAIL (owner, 18 Nov 2026: "Stripe was the only real one"). A named
 * person on each side, sizes that fit (whole or a real part), and both prices known and close. Every
 * other match stays on the Matches screen. Pure.
 */
const namedSide = (side) => side?.named === true && Boolean(side.who);
export function realMatch(m) {
  return namedSide(m?.seller) && namedSide(m?.buyer) && ["good", "part"].includes(m?.fit?.size) && ["good", "part"].includes(m?.fit?.price);
}

/** One grid row: company | seller → buyer | fit | Open ›; other matches on the company said in words. */
export function gridRowOf(m) {
  return {
    company: `${m.star ? "⭐ " : ""}${m.company}${m.more_on_company > 0 ? ` (and ${m.more_on_company} other ${m.more_on_company === 1 ? "match" : "matches"} on it in Boss OS)` : ""}`,
    trade: `${m.seller.who} ${terms(m.seller)} → ${m.buyer.who} ${terms(m.buyer)}`,
    fit: fitWords(m.fit),
    url: cardUrl(m), url_label: "Open ›",
    match_pair: m.pair, match_sig: m.sig, key: m.key, star: m.star,
  };
}

/**
 * monique_found.json — owner, 25 Oct 2026 (mock-up v2): ONE grid of the best live matches (`grid`),
 * then the filings and press as one link, and the way to the Matches screen. `decide` is always empty: no
 * match goes to Decide. `dismissed` (pair#sig) is what she dismissed; it never comes back until a
 * new order. Every current match is on the Matches screen (`matches`).
 */
export function moniqueFound({ newRows, grid, lists, found = {}, now = Date.now(), firstSeen: _firstSeen = null, dismissed = new Set(), publicNames = PUBLIC_SEED, contacts = null, reach = reachFor }) {
  // A public company is not a live deal (owner, 18 Nov 2026): no match on it anywhere, closed "now public".
  newRows = newRows.filter((g) => !isPublicCompany(g.issuer ?? g.company, publicNames) && !isPublicCompany(g.company, publicNames));
  grid = (grid ?? []).filter((g) => !isPublicCompany(g.issuer ?? g.company, publicNames) && !isPublicCompany(g.company, publicNames));
  const newIds = new Set(newRows.map((g) => g.id));
  const all = allMatches(grid, lists, { newIds, now }).filter((m) => !dismissed.has(`${m.pair}#${m.sig}`));
  const within = all.filter((m) => !m.old && (m.gap === null || m.gap <= DEFAULT_TOLERANCE));
  const counts = matchCounts(all);
  const picks = gridMatches(within.filter(realMatch), { dismissed });
  // The matches and nothing else (owner, 13 Nov 2026): no "Still looking" line and no totals line.
  // The counts ride on the section for the Matches screen; the email never prints them.
  const lines = [];
  const outward = [];
  const rows = [];
  for (const g of newRows) {
    const holders = ((found[issuerKey(g.issuer ?? g.company)] ?? found[g.company.toLowerCase()])?.holders ?? []).filter((h) => !isDoNotSuggest({ principal: h.fund, from_text: h.manager }, lists));
    const press = ((found[issuerKey(g.issuer ?? g.company)] ?? found[g.company.toLowerCase()])?.press ?? []).filter((l) => !isDoNotSuggest({ principal: l.name, from_text: l.org }, lists));
    if (holdersLine(g, holders) || press.length) outward.push(g.company);
    for (const h of holders.slice(0, 5)) rows.push({ company: g.company, fund: h.fund, manager: h.manager ?? "—", value: moneyWords(h.value_usd), as_of: h.as_of ?? "—", url: h.filing_url });
  }
  void outward;
  lines.push(...likelyHolderLines({ newRows, grid, found, lists, contacts, reach }));
  return {
    decide: [], rows, lines, counts,
    grid: picks.map(gridRowOf),
    // Every current match goes to the Matches screen (capital_matches), not into this file.
    matches: all.slice(0, 2000),
    link: { label: "See every match", url: MATCHES_PAGE },
  };
}

/** deals.json — the new rows since yesterday, newest first, at most 12, and the way to the full grid. */
function monthOf(daysBack) {
  return new Date(Date.now() - daysBack * 86_400_000).toLocaleString("en-US", { month: "long", timeZone: "America/Chicago" });
}

const whenWords = (d, now = Date.now()) => {
  const days = Math.floor((now - Date.parse(d)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 14 ? `${days} days ago` : `${Math.round(days / 7)} weeks ago`;
};

/** deals.json — the new rows since yesterday, newest first, at most 12, and the way to the full grid. */
export function morningDeals(newRows, gridSize, now = Date.now()) {
  // The row shape Simone's renderer reads (Builder E, src/shared/boss/mail/morning.mjs).
  const rows = newRows.slice(0, 12).map((g) => ({
    // Owner, 24 Oct 2026: "Yours · You" said nothing. Her own post reads as its side and where it came from.
    company: g.company, side: g.side === "yours" ? yoursLabel(g.direction) : SIDE_LABEL[g.side], size: g.size_text, price: g.price_text,
    from: g.side === "yours" ? "You, on the deal list" : g.from_text, when: whenWords(g.received_on, now), url: g.email_url ?? DEALS_PAGE,
    received_on: g.received_on, structure: g.structure_text ?? "—", id: g.id ?? null,
    ...(g.rainmaker === 1 && g.side !== "yours" ? { tag: "Rainmaker" } : {}),
    // Builder L reads these (catch-ups, prospects): who it came from, as fields, and the size as a number.
    from_email: g.side === "yours" ? null : replyAddress(g),
    from_name: g.side === "yours" ? "You" : (g._row?.from_name ?? g.from_text.split(", ")[0] ?? null),
    from_firm: g.side === "yours" ? null : (firmOf(replyAddress(g) ?? "") || null),
    size_usd: g.size_usd, rainmaker: g.rainmaker === 1,
  }));
  const lines = newRows.length > 12 ? [`And ${newRows.length - 12} more on the Deals page.`] : [];
  return { decide: [], rows, lines, link: { label: `See the full grid (${gridSize} open deals)`, url: DEALS_PAGE } };
}

// ─── The run ─────────────────────────────────────────────────────────────────

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; } };

/** A Boss OS session from the vault passcode, or null with the reason printed. */
export async function bossSession() {
  if (!process.env.BOSS_PASSCODE) { console.error("  Boss OS not reached [NO_PASSCODE] — run under the vault: npm run capital:grid"); return null; }
  const unlock = await fetch(`${ORIGIN}/api/boss/auth/unlock`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode: process.env.BOSS_PASSCODE, jobKey: process.env.BOSS_JOB_KEY }),
  }).catch(() => null);
  if (!unlock?.ok) { console.error(`  Boss OS not reached [UNLOCK_FAILED ${unlock?.status ?? "no response"}]`); return null; }
  const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0];
  return {
    get: (p) => fetch(`${ORIGIN}/api/boss${p}`, { headers: { cookie } }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    post: (p, body) => fetch(`${ORIGIN}/api/boss${p}`, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) }).catch(() => null),
  };
}

/** Her two lists from D1, cached on this Mac so a run with Boss OS unreachable still honours them. */
export async function loadLists(session) {
  const cache = path.join(DIR, "party-lists.json");
  const live = session ? await session.get("/capital/lists") : null;
  const data = live?.data ?? live;
  if (data?.same_firm && data?.do_not_suggest) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(cache, JSON.stringify({ fetched_at: new Date().toISOString(), same_firm: data.same_firm, do_not_suggest: data.do_not_suggest }, null, 2));
    return data;
  }
  const cached = readJson(cache, null);
  if (cached) { console.error(`  lists read from the cache of ${cached.fetched_at}; Boss OS was not reached.`); return cached; }
  return { same_firm: [], do_not_suggest: [] };
}

/**
 * The morning sections go through Builder E's ONE writer (`writeMorningSection`,
 * src/shared/boss/mail/morning.mjs): same shape, same checks, same file Simone reads. A decision
 * whose buttons are not all real links is left out here rather than refusing the whole section.
 */
const realButtons = (d) => (d.buttons ?? []).length > 0 && d.buttons.every((b) => /^(?:https?:\/\/|mailto:)\S+$/.test(String(b?.url ?? "")));
export function writeMorning(name, section) {
  return writeMorningSection(name, { ...section, decide: (section.decide ?? []).filter(realButtons) }, { dir: MORNING_DIR });
}

/**
 * ONE WHOLE PUSH (eng sweep row 10, 22 Nov 2026): parts of 500 under one push id, the last part
 * marked, so Boss OS swaps the set in whole or keeps the previous one. Zero rows is never pushed
 * unless `allowEmpty` (the grid never passes it: an empty grid is a broken read, not "no deals").
 */
export async function pushWhole(session, route, key, items, { allowEmpty = false, size = 500 } = {}) {
  if (items.length === 0 && !allowEmpty) return { ok: false, why: "0 rows: nothing pushed" };
  const push = `mac-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  for (let i = 0; i < items.length || i === 0; i += size) {
    const last = i + size >= items.length;
    const res = await session.post(route, { [key]: items.slice(i, i + size), push, total: items.length, last, offset: i, ...(allowEmpty ? { allowEmpty: true } : {}) });
    if (!res?.ok) return { ok: false, why: `part ${i / size + 1}: ${res?.status ?? "no response"}` };
    const body = last ? await res.json().catch(() => null) : null;
    if (last && body?.data?.committed !== true) return { ok: false, why: "last part not committed" };
    if (last) return { ok: true, why: "", stored: Number(body?.data?.stored ?? 0) };
  }
  return { ok: true, why: "", stored: 0 };
}

/** Each id once, first wins: Boss OS refuses a push that repeats one (DUPLICATE_ID). Pure. */
export function onceEach(items, keyOf) {
  const seen = new Set();
  return items.filter((x) => { const k = keyOf(x); if (seen.has(k)) return false; seen.add(k); return true; });
}

/**
 * How the run ends, once the morning sections are written. A push that did not land is a NAMED STOP
 * and a non-zero exit, so the duty records a failed run instead of a good one; OUTPUT counts only the
 * rows Boss OS saved. Pure.
 */
export function gridRunEnd({ reached, grid, matches }) {
  const stops = [];
  if (!reached) stops.push("NAMED STOP [BOSS_UNREACHABLE] Boss OS could not be reached, so the Deals and Matches screens still show the last good push.");
  else if (!grid?.ok) stops.push(`NAMED STOP [GRID_NOT_PUSHED] ${grid?.why || "no answer"}: the Deals page shows the last good push, whole.`);
  else if (!matches?.ok) stops.push(`NAMED STOP [MATCHES_NOT_PUSHED] ${matches?.why || "no answer"}: the Matches screen shows the last good push, whole.`);
  return { stops, exitCode: stops.length ? 4 : 0, output: outputLine(reached && grid?.ok ? grid.stored : 0, "grid rows") };
}

async function main() {
  const DRY = process.argv.includes("--dry-run");
  const KEEP_SEEN = process.argv.includes("--keep-seen");
  const ledger = readJson(path.join(DIR, "ledger.json"), null);
  if (!ledger?.interests?.length) {
    console.error(`NAMED STOP [NO_LEDGER] ${path.join(DIR, "ledger.json")} is missing or empty. Run npm run capital:scan && npm run capital:extract.`);
    process.exit(5);
  }
  const session = DRY ? null : await bossSession();
  const lists = await loadLists(session);
  const identity = loadIdentity();
  const senders = readJson(path.join(DIR, "senders.json"), { senders: {} }).senders ?? {};
  const wrong = new Set(readJson(path.join(DIR, "wrong.json"), { rows: [] }).rows ?? []);
  const grid = buildGrid(ledger.interests, { identity, lists, senders, wrong });
  const prospects = readJson(path.join(MORNING_DIR, "prospects.json"), null);
  const fromProspects = prospectSellRows(prospects, lists).filter((p) => withinLookback(p.received_on));
  grid.push(...fromProspects.filter((p) => !grid.some((g) => g.id === p.id)));
  const book = readJson(path.join(DIR, "book.json"), null);
  const issuer = await resolveIssuers([...grid.map((row) => row.company), ...(book?.lines ?? []).map((row) => row.asset)]);
  for (const row of grid) row.issuer = issuer(row.company);
  grid.push(...bookGridRows(book, grid, issuer));
  grid.sort((a, b) => b.received_on.localeCompare(a.received_on) || (b.size_usd ?? 0) - (a.size_usd ?? 0));

  const seenFile = path.join(DIR, "grid-seen.json");
  const seenState = readJson(seenFile, null);
  const seen = new Set(seenState?.ids ?? []);
  // The first run has no memory of yesterday: "new" is then what arrived since yesterday, not six months.
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const newRows = seenState ? grid.filter((g) => !seen.has(g.id)) : grid.filter((g) => g.received_on >= yesterday);
  const found = readJson(path.join(DIR, "found.json"), { companies: {} }).companies ?? {};

  // The one list of companies now public (Boss OS setting + the seed); unread → the seed alone.
  const pub = session ? await session.get("/capital/public").catch(() => null) : null;
  const publicNames = publicList(pub?.data?.companies ?? null);
  const deals = morningDeals(newRows.filter((g) => !isPublicCompany(g.issuer ?? g.company, publicNames) && !isPublicCompany(g.company, publicNames)), grid.length);
  // Monique's memory of when each buyer/seller pair was first seen, so "new matches" means new.
  const firstSeenFile = path.join(DIR, "matches-first-seen.json");
  const firstSeen = readJson(firstSeenFile, null)?.pairs ?? null;
  // What she dismissed (one table, read by the screen and Today too); a run without Boss OS keeps the last copy.
  const dismissedCache = path.join(DIR, "dismissed.json");
  const live = session ? await session.get("/capital/dismissed") : null;
  const dismissedRows = live?.data?.dismissed ?? readJson(dismissedCache, { dismissed: [] }).dismissed ?? [];
  if (live?.data?.dismissed) fs.writeFileSync(dismissedCache, JSON.stringify({ fetched_at: new Date().toISOString(), dismissed: dismissedRows }));
  const dismissed = new Set(dismissedRows.map((d) => `${d.pair}#${d.sig}`));
  const monique = moniqueFound({ newRows, grid, lists, found, firstSeen, dismissed, publicNames, contacts: loadContacts() });
  const nowMs = Date.now();
  const nextSeen = {};
  for (const m of monique.matches) nextSeen[m.pair] = firstSeen?.[m.pair] ?? nowMs;
  console.log(`Grid: ${grid.length} deal(s) in the last ${LOOKBACK_DAYS} days, ${newRows.length} new since the last run `
    + `(${grid.filter((g) => g.side === "yours").length} yours, ${grid.filter((g) => g.rainmaker).length} Rainmaker).`);
  console.log(`Monique found: ${monique.grid.length} grid row(s) (${monique.grid.filter((r) => r.star).length} starred), ${dismissed.size} dismissed, ${monique.lines.length} line(s), ${monique.rows.length} holder row(s), ${monique.matches.length} current match(es) on the screen `
    + `(${monique.counts.within} within ${Math.round(DEFAULT_TOLERANCE * 100)}% on ${monique.counts.companies} companies, ${monique.counts.stale} with an order over ${STALE_DAYS} days).`);
  if (DRY) { console.log(JSON.stringify({ deals, monique_found: monique }, null, 2).slice(0, 4000)); return; }

  writeMorning("deals", deals);
  const { matches, ...moniqueSection } = monique;
  writeMorning("monique_found", moniqueSection);

  let gridPush = null;
  let matchesPush = null;
  if (session) {
    // The Archive rides along (owner, 24 Oct 2026): a view by date on the Deals page, never matched.
    const archived = buildGrid(ledger.interests, { identity, lists, senders, wrong, archive: true });
    const rows = onceEach([...grid, ...archived].map(publicRow), (r) => r.id);
    gridPush = await pushWhole(session, "/capital/deals", "rows", rows);
  }
  const pushed = !!gridPush?.ok;
  // THE MATCHES SCREEN: every current match, best first, replaced whole. Zero matches beside a real
  // grid that just landed is a true "none now", so only then may the screen be emptied.
  if (session && pushed) {
    matchesPush = await pushWhole(session, "/capital/matches", "matches", onceEach(matches, (m) => m.key), { allowEmpty: true });
  }
  /*
   * THE HOLDERS TAB: every named holder Danielle's filings read found, per company in the grid's
   * window, minus anyone on her do-not-suggest list. Replaced per company on each push.
   */
  if (session && pushed) {
    const live = new Set(grid.flatMap((g) => [issuerKey(g.issuer ?? g.company), g.company.toLowerCase()]));
    for (const [k, c] of Object.entries(found)) {
      if (!live.has(k)) continue;
      const holders = (c.holders ?? []).filter((h) => !isDoNotSuggest({ principal: h.fund, from_text: h.manager }, lists))
        .map((h) => ({ kind: "nport", ...h }));
      const spvs = (c.spvs ?? []).filter((v) => !isDoNotSuggest({ principal: v.fund }, lists))
        .map((v) => ({ kind: "form_d", fund: v.fund, manager: null, value_usd: null, as_of: v.filed, filing_url: v.filing_url, contact: null }));
      const res = await session.post("/capital/holders", { company: c.company, holders: [...holders, ...spvs].slice(0, 1000) });
      if (!res?.ok) console.error(`  holders for ${c.company} NOT pushed [${res?.status ?? "no response"}]`);
    }
  }
  if (pushed && matchesPush?.ok) {
    fs.writeFileSync(firstSeenFile, JSON.stringify({ updated_at: new Date(nowMs).toISOString(), pairs: nextSeen }));
  }
  if (!KEEP_SEEN && pushed && matchesPush?.ok) fs.writeFileSync(seenFile, JSON.stringify({ updated_at: new Date().toISOString(), ids: grid.map((g) => g.id) }, null, 2));
  console.log(`CAPITAL-GRID-COMPLETE: ${grid.length} row(s), ${newRows.length} new, morning sections written${pushed ? ", Deals page updated" : ""}${KEEP_SEEN ? " (--keep-seen: grid-seen.json untouched)" : ""}.`);
  const end = gridRunEnd({ reached: !!session, grid: gridPush, matches: matchesPush });
  for (const stop of end.stops) console.error(stop);
  console.log(end.output);
  if (process.argv.includes("--daily-check")) {
    const { reviewBrokerage } = await import("./interest-extract.mjs");
    const verify = await reviewBrokerage({
      kind: "daily", identity,
      compare: async (interests) => {
        if (!pushed || !session) return null;
        const actual = await session.get("/capital/deals");
        const delivered = actual?.data?.rows ?? actual?.rows;
        return countMissingGridInterests(buildGrid(interests, { identity, lists, senders, wrong }), delivered);
      },
    }).catch(() => ({ status: "unavailable" }));
    const { nameHeld } = await import("./interest-extract.mjs");
    await nameHeld(verify.held_now, "brokerage emails from yesterday's check");
    if (verify.status !== "complete") {
      const detail = verify.status === "missing" ? `${verify.missing} grid interest(s) missing; ${verify.added} added to the ledger for the next push.`
        : verify.status === "held" ? `${verify.held === 1 ? "One brokerage email" : `${verify.held} brokerage emails`} could not be read after three tries, so ${verify.held === 1 ? "it is" : "they are"} held for you in the morning email; the other ${verify.checked - verify.held} were checked against the Deals grid.`
        : verify.status === "unverified-empty" ? `Couldn't verify zero interests across ${verify.checked} brokerage messages.`
        : verify.status === "allowance-exhausted" ? "Couldn't check the full brokerage day; the free allowance ran out and unread mail will retry."
        : "Couldn't check brokerage coverage; Gmail, the model or the Deals grid was unreadable.";
      console.error(`NAMED STOP [MONIQUE_DAILY_CHECK] ${detail}`);
      process.exitCode = end.exitCode || 10;
      return;
    }
    console.log(`MONIQUE DAILY CHECK: ${verify.checked} brokerage messages read; ${verify.found} interests checked against the Deals grid.`);
    const history = await reviewBrokerage({ kind: "history", identity }).catch(() => ({ status: "unavailable" }));
    await nameHeld(history.held_now, "brokerage emails from the October re-read");
    if (!["complete", "pending"].includes(history.status)) {
      console.error(`NAMED STOP [MONIQUE_REREAD] ${history.status}; the 1 October re-read will resume with unread mail.`);
      process.exitCode = end.exitCode || 10;
      return;
    }
    console.log(`MONIQUE OCTOBER RE-READ: ${history.status}; ${history.checked} messages checked, ${history.added} interests appended this run.`);
  }
  process.exitCode = end.exitCode;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`CAPITAL GRID FAILED: ${err?.stack ?? err}`); process.exit(1); });
}
