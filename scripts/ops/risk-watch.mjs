#!/usr/bin/env node
/**
 * TONI'S DAILY RISK WATCH — money and mail, quiet unless something moves (owner, 22 Oct 2026).
 *
 * duty_risk_watch (migration 0288), daily 05:12 CT on her Mac, before the 06:40 email, through duty-run.sh. Toni is the Chief
 * Risk Officer; her trading lane is untouched — this duty lives in the `ops` lane and never trades,
 * never spends (R32), never touches `trading_authority`.
 *
 * What it reads, each one an answer or a NAMED STOP line (never faked):
 *   openrouter     balance never below $0, and any new spend since the last run (every model call is
 *                  meant to be $0 — AI cost posture, 11 Oct 2026)
 *   cloudflare     Workers / account subscriptions and their price (needs Billing Read on the token)
 *   cloudflare-usage  this bill month's Workers requests, D1 rows read/written and D1 storage, projected to
 *                  the bill month's end, against what the Workers Paid plan includes (GraphQL analytics)
 *   cloudflare-overage  ONE number: every per-use Cloudflare charge on both accounts this bill month (from the
 *                  12th), used and projected, with the $5 plan, against her $30 (1 Jan 2027); a charge that could
 *                  not be read is named, never $0; a Decide card the day it reaches $30
 *   github         this month's metered use, what included discounts cover, and what is due (the Mac's
 *                  `gh` sign-in; the billing API needs its `user` scope, which only she can grant)
 *   stripe         every live Stripe key in the vault: a failed payout in 30 days, or payouts switched off
 *   billing        a vendor's "we could not charge your card" mail in either mailbox (14 days back), read
 *                  by the model, never by subject keywords (owner, 19 Nov 2026, phase 1 billing watch:
 *                  GitHub's "payment failed, attempt 3 of 3" sat unseen while its metered use was covered)
 *   supabase       organisation plans (needs SUPABASE_ACCESS_TOKEN)
 *   renewals       every registered name (the domain map) and sender domain, over public RDAP; inside 30 days is named
 *   charges        receipt and invoice notices in both mailboxes (service account and direct read-only OAuth
 *                  respectively): every message of the window is triaged by the shared free reader on its
 *                  sender domain, date and subject, and only the ones worth reading are opened as bounded
 *                  full threads (toni-mail.mjs, 29 Nov 2026); her personal Gmail falls back to the Claude
 *                  connector and its query while no grant exists or Google refused it
 *   senders        per outreach sender: complaints, bounces, unsubscribes over 14 days; one over
 *                  threshold is PAUSED (PUT /outreach/business/:key) and named
 *   dkim           google._domainkey for every sender domain (theindustryguides.com stuck since 13 Oct)
 *
 * WHAT SHE SEES (owner, 23 Oct 2026, rules 1 and 3): routine risk is NOT its own email any more. A
 * reading that moved becomes, by `planRisk`: a Decide item in Simone's morning email (a renewal, a paid
 * plan — only she pays), a line under "Done for you" (a receipt, a sender paused for complaints, a
 * reading back to normal), or a fix job for the team (a source it cannot read, a token missing a
 * permission, a DKIM gap). Only money at risk RIGHT NOW (paid model calls on OpenRouter) is its own
 * email, as a problem email, sent after the team's fix job is open. Rule 0: every source unreadable
 * → exit 3.
 *
 *   npm run risk:watch              # read, pause what must pause, email what moved
 *   npm run risk:watch -- --dry     # read and print; no pause, no email, state not saved
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import {
  bossApi, loadState, readNothingStop, saveState, sendAs, toMorning, fixJob,
} from "./lib/duty-kit.mjs";
import { gmailSearchLink } from "../../src/shared/boss/mail/plain.mjs";
import { ownerEmail } from "../../src/shared/boss/mail/ownerLayout.mjs";
import { registrable } from "../../src/shared/boss/maps/chain.mjs";
import { HOME_TZ, ownerTime } from "../../src/shared/boss/ownerTime.mjs";
import { CLOUDFLARE_BUDGET_CENTS, CLOUDFLARE_OVERAGE_CAP_CENTS, CLOUDFLARE_PLAN_CENTS, cloudflareCycle } from "../../src/shared/models/ledger.mjs";
import { macLedger } from "./lib/model-ledger.mjs";
import { usd as usdCents } from "./lib/ai-search-usage.mjs";
import { NEVER_READ, readCloudflareMonth } from "./lib/cloudflare-month.mjs";
import { countsLine, mailboxReading, mailCounts, nameToniHeld, readToniMail, reconcileToniReadings } from "./lib/toni-mail.mjs";

const DRY = process.argv.includes("--dry");
const DAY = 86_400_000;

export const THRESHOLDS = Object.freeze({
  openrouterFloorUsd: 0,
  renewalWarnDays: 30,
  bounceRate: 0.03,
  bounceMinSample: 20,
  bounceAbsolute: 3,
  unsubscribeRate: 0.02,
  unsubscribeMinSample: 20,
});

// ─── Pure judgements (tested) ───────────────────────────────────────────────

/** The OpenRouter reading from /credits plus the last run's usage. */
export function openrouterReading(credits, prevUsage) {
  const total = Number(credits?.total_credits ?? NaN);
  const usage = Number(credits?.total_usage ?? NaN);
  if (!Number.isFinite(total) || !Number.isFinite(usage)) return { key: "openrouter", state: "stop", line: "OpenRouter answered without a balance." };
  const balance = total - usage;
  if (balance < THRESHOLDS.openrouterFloorUsd) {
    return { key: "openrouter", state: "alert", line: `OpenRouter balance is $${balance.toFixed(2)} — below $0. Paid calls are being made on credit; every model call is meant to be free.`, usage };
  }
  if (Number.isFinite(prevUsage) && usage - prevUsage > 0.0001) {
    // A sentence in cents she reads (23 Nov 2026 live read: "New OpenRouter spend: $0.5225 since …").
    const spent = usage - prevUsage;
    // Spend inside the prepaid credit she set is not an alert (owner, 25 Nov 2026: "its 0.09 cent against an
    // openrouter credit i set ---its irrelevant tell her to stand down"). It is recorded on the quiet line only;
    // a balance below $0 above is still an alert.
    return { key: "openrouter", state: "ok", line: `OpenRouter used ${spent < 0.01 ? "under 1 cent" : `$${spent.toFixed(2)}`} of the prepaid credit since the last check; $${balance.toFixed(2)} is left.`, usage };
  }
  return { key: "openrouter", state: "ok", line: `OpenRouter balance $${balance.toFixed(2)}, no new spend.`, usage };
}

/** Days until a domain's RDAP expiration, or null. */
export function rdapExpiry(rdap) {
  const ev = (rdap?.events ?? []).find((e) => /expiration/i.test(String(e?.eventAction ?? "")));
  const t = ev ? Date.parse(ev.eventDate) : NaN;
  return Number.isFinite(t) ? t : null;
}

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
/** A payment read this long before a due date is for that renewal; a map date moved this far forward is a renewal recorded. */
const PAID_AHEAD_DAYS = 45;
const MAP_MOVED_DAYS = 30;
/** A refund or failed payment this long after the payment that proved a renewal takes that proof back. */
const REFUND_REACH_DAYS = 90;
/** This long past the registry's own date, a paid name the registry still shows as due was not renewed. */
const UNRENEWED_AFTER_DAYS = 3;

/** A name that could not be read. One already past its date is still said: an outage or a deleted name never silences a lapse. Pure. */
export function unreadRenewal(domain, why, lapsedOn) {
  const key = `renewal:${domain}`;
  if (!lapsedOn) return { key, state: "stop", line: `${domain}: ${why}.` };
  return { key, state: "past", line: `${domain} passed its renewal date (${lapsedOn}) and was not proved renewed at the last check. ${why} today, so check the registrar.` };
}

/**
 * RENEWED MEANS THE REGISTRY'S OWN DATE MOVED, WITH THE MAIL AS SUPPORT (2 Jan 2027). An email alone is never proof,
 * and a registry moves a date on by itself when a name expires (RFC 3915, auto-renew grace period), so:
 *  - on or after the owed date, a moved date counts only with a payment read for it (or the domain map's `expires` moved);
 *  - before the owed date a moved date counts by itself, unless a payment failed or was refunded and none came after;
 *  - an unmoved date is never "renewed", whatever the mail says.
 * Pure.
 */
export function renewalReading(domain, expiresAt, now, { due, paid, paidAt, listed, mapped, proved, reversed, past: lapsedOn, unread, receipts = [], refunds = [], unchecked = [] } = {}) {
  const key = `renewal:${domain}`;
  if (expiresAt === null) return unreadRenewal(domain, "RDAP gave no expiry date", lapsedOn);
  const registry = isoDay(expiresAt);
  const mapMoved = Date.parse(listed) - Date.parse(mapped ?? due) > MAP_MOVED_DAYS * DAY;
  // A payment failed or was refunded and no payment has been read since.
  const refunded = Math.max(reversed ?? -Infinity, ...refunds);
  const takenBack = refunded > -Infinity && !mapMoved && !receipts.some((at) => at > refunded);
  // It takes back the renewal it paid for, and the date that renewal was for is owed again.
  const undone = Boolean(proved) && takenBack && refunded >= proved.at && refunded - proved.at <= REFUND_REACH_DAYS * DAY;
  const owed = undone ? proved.owed : due ?? listed ?? registry;
  const paidBy = receipts.filter((at) => at > refunded && at >= Date.parse(owed) - PAID_AHEAD_DAYS * DAY);
  // A renewal already proved for this date: a preview's refund that the full read did not bear out leaves it proved.
  const provedIt = !takenBack && proved?.mail === true && proved.owed === owed;
  const read = paidBy.length > 0 || mapMoved || provedIt || (paid === true && !takenBack);
  const lastPaid = Math.max(paidAt ?? -Infinity, ...paidBy, provedIt ? proved.at : -Infinity);
  const moved = registry > owed;
  const accepted = moved && !takenBack && (read || isoDay(now) < owed);
  const proven = accepted
    ? { owed, at: lastPaid > -Infinity ? lastPaid : mapMoved ? now : Math.min(now, Date.parse(owed)) - PAID_AHEAD_DAYS * DAY, ...(read ? { mail: true } : {}) }
    : undone && !unread ? undefined : proved;
  const held = (more) => ({
    ...more, ...(listed ? { mapped: listed } : {}), ...(proven ? { proved: proven } : {}),
    // Saved from a full read only: a preview's word is acted on this run and read again.
    ...(takenBack && (!unread || reversed !== undefined) ? { reversed: unread ? reversed : refunded } : {}),
  });
  const unproven = takenBack ? "a payment or order for it failed or was refunded"
    : unchecked.length ? `whether it was paid couldn't be checked: ${unchecked.join(" and ")} ${unchecked.length === 1 ? "was" : "were"} not read in full`
      : unread ? "whether it was paid couldn't be checked: an email about it was not read in full"
        : "no payment for it has been read";
  const past = (date, said) => ({ key, state: "past", held: held({ due: date, past: date, ...(read && !moved ? { paid: true, paidAt: lastPaid } : {}) }), line: said });
  const noProof = (date) => past(date, `${domain} passed its renewal date (${date}) and ${unproven}. A registry moves the date on by itself, so check the registrar.`);
  // A refund on a name with no date saved or listed has nothing to be measured against, so it keeps none.
  const firstSight = !due && !listed;
  if (moved && !accepted && isoDay(now) >= owed) return noProof(owed);
  if (takenBack && (moved || firstSight)) {
    return { key, state: "alert", held: held(firstSight ? {} : { due: owed }), line: `${domain}: a payment or order for it failed or was refunded and none has been read since. The registry shows ${registry}, which is not proof it was paid. Check the registrar.` };
  }
  if (!moved && !read && expiresAt <= now) return noProof(registry);
  if (!moved && read && now - expiresAt >= UNRENEWED_AFTER_DAYS * DAY) {
    return past(registry, `${domain}: a payment for it was read, but the registry still shows ${registry}, so it has not been renewed. Check the registrar.`);
  }
  const renewed = accepted ? (read ? proven.at : undefined) : proven?.mail && !takenBack ? proven.at : undefined;
  const kept = { key, held: held({ due: registry, ...(read && !moved ? { paid: true, paidAt: lastPaid } : {}) }), ...(renewed !== undefined ? { renewed } : {}) };
  const days = Math.floor((expiresAt - now) / DAY);
  if (days > THRESHOLDS.renewalWarnDays) return { ...kept, state: "ok", line: `${domain}: ${days} days to renewal.` };
  if (read && !moved) return { ...kept, state: "alert", line: `${domain}: a payment for it was read, but the registry still shows ${registry}, so it is not counted as renewed yet. Check the registrar.` };
  if (takenBack) return { ...kept, state: "alert", line: `${domain}: a payment or order for it failed or was refunded. It renews in ${days} day${days === 1 ? "" : "s"} (${registry}). Check the registrar.` };
  return { ...kept, state: "alert", line: `${domain} renews in ${days} day${days === 1 ? "" : "s"} (${registry}) — a renewal is a charge; nobody on the team pays it (R32).` };
}

/**
 * The pause reason for one outreach sender, or null. The tick's own brakes pause on complaints and
 * bounces; Toni holds the same line AND unsubscribes, and catches a sender the tick has not reached.
 */
export function senderPauseReason(b) {
  const h = b?.health_14d ?? {};
  const sent = Number(h.sent ?? 0), bounced = Number(h.bounced ?? 0), complaints = Number(h.complaints ?? 0);
  const unsub = Number(b?.replies?.unsubscribe ?? b?.replies?.unsubscribed ?? 0);
  if (complaints > 0) return `${complaints} spam complaint${complaints === 1 ? "" : "s"} in 14 days (any complaint pauses)`;
  if (sent >= THRESHOLDS.bounceMinSample && bounced / sent > THRESHOLDS.bounceRate) return `bounce rate ${((bounced / sent) * 100).toFixed(1)}% (${bounced} of ${sent}) is over 3%`;
  if (sent < THRESHOLDS.bounceMinSample && bounced >= THRESHOLDS.bounceAbsolute) return `${bounced} bounces in ${sent} sends`;
  if (sent >= THRESHOLDS.unsubscribeMinSample && unsub / sent > THRESHOLDS.unsubscribeRate) return `unsubscribe rate ${((unsub / sent) * 100).toFixed(1)}% (${unsub} of ${sent}) is over 2%`;
  return null;
}

/** The RDAP server to ask for a domain. Pure. */
export function rdapUrl(domain) {
  const tld = String(domain).split(".").pop().toLowerCase();
  if (tld === "com" || tld === "net") return `https://rdap.verisign.com/${tld}/v1/domain/${domain}`;
  if (tld === "org") return `https://rdap.publicinterestregistry.org/rdap/domain/${domain}`;
  // rdap.org's bootstrap has no server for these two (404, checked 2 Jan 2027), so the registries are asked.
  if (tld === "vc") return `https://rdap.identitydigital.services/rdap/domain/${domain}`;
  if (tld === "co") return `https://rdap.registry.co/co/domain/${domain}`;
  return `https://rdap.org/domain/${domain}`;
}

/** Whether a TXT answer carries a DKIM key with a non-empty p=. */
export function hasDkim(txts) {
  return (txts ?? []).some((t) => /v=DKIM1/i.test(t) && /\bp=[A-Za-z0-9+/]{20,}/.test(t.replace(/["\s]/g, "")));
}

/** "$1,234.50". Pure. */
const usd = (n) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * GitHub's billing usage summary (GET /users/<login>/settings/billing/usage/summary) → one reading. The
 * metered total, what included discounts cover, and what is due; anything due is an alert. Pure.
 */
export function githubUsageReading(summary) {
  const items = Array.isArray(summary?.usageItems) ? summary.usageItems : null;
  if (!items) return { key: "github", state: "stop", line: "GitHub answered the billing read without usage items." };
  const sum = (f) => Math.round(items.reduce((a, i) => a + Number(i?.[f] ?? 0), 0) * 100) / 100;
  const gross = sum("grossAmount"), discount = sum("discountAmount"), net = sum("netAmount");
  const covered = net <= 0.005;
  const line = covered
    ? `GitHub this month: ${usd(gross)} of metered use, all covered by included discounts, so ${usd(0)} is due from it.`
    : `GitHub this month: ${usd(gross)} of metered use, ${usd(discount)} covered by included discounts, ${usd(net)} due.`;
  return { key: "github", state: covered ? "ok" : "alert", line, gross, net };
}

/**
 * What the Workers Paid plan includes each month (Cloudflare pricing, read 20 Nov 2026). The account is
 * on it: 25 D1 databases is past the free plan's 10, and 61 million rows read in one day is past free's 5
 * million (both CONFIRMED 20 Nov 2026).
 */
export const CLOUDFLARE_INCLUDED = Object.freeze({
  requests: { label: "Workers requests", included: 10_000_000 },
  rowsRead: { label: "D1 rows read", included: 25_000_000_000 },
  rowsWritten: { label: "D1 rows written", included: 50_000_000 },
  storageBytes: { label: "D1 storage", included: 5_000_000_000 },
});
/** A share of the included amount, projected to the month's end, that counts as "near its cap". */
export const NEAR_CAP = 0.8;

const big = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : Math.round(n).toLocaleString("en-US"));

/**
 * Month-to-date Cloudflare use → one reading. Counters are projected to the month's end from the days
 * already complete; storage is read as it stands. Any projection at NEAR_CAP of what the plan includes is
 * an alert naming it. Pure.
 */
export function cloudflareUsageReading(mtd, { daysDone, daysInMonth }) {
  const near = [];
  const parts = [];
  for (const [k, { label, included }] of Object.entries(CLOUDFLARE_INCLUDED)) {
    const v = Number(mtd?.[k]);
    if (!Number.isFinite(v)) return { key: "cloudflare-usage", state: "stop", line: `Cloudflare use: ${label} was not in the analytics answer.` };
    const projected = k === "storageBytes" ? v : (v / Math.max(1, daysDone)) * daysInMonth;
    const share = projected / included;
    const words = k === "storageBytes" ? `${(v / 1e9).toFixed(2)} GB of ${included / 1e9} GB` : `${big(projected)} of ${big(included)} expected this bill month`;
    parts.push(`${label} ${words}`);
    if (share >= NEAR_CAP) near.push(`${label} at ${Math.round(share * 100)}% of what the plan includes`);
  }
  return near.length
    ? { key: "cloudflare-usage", state: "alert", line: `Cloudflare is heading past what its plan includes: ${near.join("; ")} (${parts.join(", ")}). Past it, Cloudflare charges per use.` }
    : { key: "cloudflare-usage", state: "ok", line: `Cloudflare use is inside its plan: ${parts.join(", ")}.` };
}

/** Her budget in words, from the one constant. */
const BUDGET = `$${CLOUDFLARE_BUDGET_CENTS / 100}`;
const PLAN = `$${CLOUDFLARE_PLAN_CENTS / 100}`;
export const CLOUDFLARE_CARD_TITLE = `Cloudflare is heading past your ${BUDGET} this month`;
/** The title under her 30 Nov ruling: a card carried from before 1 Jan 2027 is still settled by the same reading. */
const OLD_CARD_TITLES = ["Cloudflare is heading past your $10 this month"];

/**
 * ONE MONTH, ONE NUMBER (her ruling 1 Jan 2027: $30 a month for everything on Cloudflare, agents and storage
 * included, the $5 plan inside it; domain names are separate). `month` is readCloudflareMonth's answer for both
 * accounts. At $30, used or projected, she is told that day and Boss OS turns off only its own extra AI lane
 * (src/worker/boss/router/modelLedger.ts). A charge that could not be read is named and the line is never ok then;
 * what no saved key reads at all is named every time. Pure.
 */
export function cloudflareMonthReading(month, cycle) {
  const key = "cloudflare-overage";
  const total = (cents) => usdCents(CLOUDFLARE_PLAN_CENTS + cents);
  const when = `this bill month (${cycle.label})`;
  const used = total(month.usedCents), projected = total(month.projectedCents);
  const [top] = Object.entries(month.byProduct ?? {}).filter(([, c]) => c.projectedCents >= 1).sort((a, b) => b[1].projectedCents - a[1].projectedCents);
  const mostly = top ? `, mostly ${top[0]}` : "";
  const unread = month.unread ?? [];
  const notRead = unread.length ? ` NOT READ, so not in that figure: ${unread.join(", ")}${month.why?.length ? ` (${month.why.join("; ")})` : ""}.` : "";
  const never = ` No saved key reads ${NEVER_READ}; these are Cloudflare's usage figures, not its bill.`;
  const roughly = unread.length ? "at least" : "about";
  if (Math.max(month.usedCents, month.projectedCents) >= CLOUDFLARE_OVERAGE_CAP_CENTS) {
    return { key, state: "alert", line: `Cloudflare is heading for ${roughly} ${projected} ${when}, at or over your ${BUDGET} (the ${PLAN} plan included); ${used} used so far${mostly}.${notRead}${never}` };
  }
  if (unread.length) return { key, state: "stop", line: `Cloudflare's month is not fully read: at least ${used} of your ${BUDGET} used ${when}, the ${PLAN} plan included${mostly}.${notRead}${never}` };
  return { key, state: "ok", line: `Cloudflare: ${used} of your ${BUDGET} used ${when}, the ${PLAN} plan included, heading for about ${projected}${mostly}.${never}` };
}

/**
 * The main account's rows (readCloudflareMonth) → what the plan includes is counted in: complete days of the bill
 * month (its first day: today so far), D1 storage at each database's latest size. A dataset not read stays
 * undefined, so the reading says so instead of counting 0. Pure.
 */
export function cloudflareIncludedUse(rows, cycle) {
  const counted = (list) => list?.filter((r) => !cycle.daysDone || r.dimensions.date < cycle.today);
  const add = (list, field) => list?.reduce((n, r) => n + Number(r.sum?.[field] ?? 0), 0);
  const latest = new Map();
  for (const r of rows?.d1Store ?? []) {
    const had = latest.get(r.dimensions.databaseId), bytes = Number(r.max?.databaseSizeBytes ?? 0);
    if (!had || r.dimensions.date > had.date || (r.dimensions.date === had.date && bytes > had.bytes)) latest.set(r.dimensions.databaseId, { date: r.dimensions.date, bytes });
  }
  return {
    requests: add(counted(rows?.workers), "requests"),
    rowsRead: add(counted(rows?.d1), "rowsRead"),
    rowsWritten: add(counted(rows?.d1), "rowsWritten"),
    storageBytes: rows?.d1Store ? [...latest.values()].reduce((n, d) => n + d.bytes, 0) : undefined,
  };
}

/**
 * Both accounts' bill month, read once (read-only keys) and given to Boss OS, which turns its own extra AI lane
 * off at $30. A post that fails is said in the line: the lane then goes off after 2 days without a reading, never
 * stays on. --dry posts nothing.
 */
export async function readCloudflareUsage(now, { env = process.env, fetchImpl = fetch, boss = bossApi, dry = DRY } = {}) {
  const cycle = cloudflareCycle(now);
  const month = await readCloudflareMonth({
    main: { id: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_ANALYTICS_READ_TOKEN, aiSearchToken: env.CLOUDFLARE_AI_SEARCH_TOKEN },
    cf2: { id: env.CF2_ACCOUNT_ID, token: env.CF2_WORKERS_AI_TOKEN },
  }, cycle, fetchImpl);
  const reading = cloudflareMonthReading(month, cycle);
  if (!dry) {
    try {
      const api = await boss();
      await api.post("/model-ledger/cloudflare-month", { cycle: cycle.first, usedCents: month.usedCents, projectedCents: month.projectedCents, unread: month.unread });
    } catch {
      reading.line += " Boss OS was not given this reading; its extra AI lane goes off if that lasts 2 days.";
    }
  }
  const included = cloudflareUsageReading(cloudflareIncludedUse(month.raw.main, cycle), { daysDone: Math.max(1, cycle.daysDone), daysInMonth: cycle.days });
  return [included, reading];
}

/** One Stripe account's payouts (last 30 days) and account record → one reading. Pure. */
export function stripeReading(label, { payouts, account }) {
  const key = `stripe:${label}`;
  if (!Array.isArray(payouts)) return { key, state: "stop", line: `Stripe (${label}): payouts could not be read.` };
  const failed = payouts.filter((p) => p?.status === "failed");
  if (failed.length) {
    const f = failed[0];
    return { key, state: "alert", line: `Stripe (${label}) could not pay out ${usd(Number(f.amount ?? 0) / 100)} to the bank${f.failure_message ? `: ${String(f.failure_message).replace(/\.\s*$/, "").slice(0, 140)}` : ""}${failed.length > 1 ? ` (${failed.length} failed payouts in 30 days)` : ""}.` };
  }
  if (account && account.payouts_enabled === false) {
    return { key, state: "alert", line: `Stripe (${label}) has payouts switched off${account.requirements?.disabled_reason ? ` (${account.requirements.disabled_reason})` : ""}; money stays in Stripe until it is fixed.` };
  }
  return { key, state: "ok", line: `Stripe (${label}): ${payouts.length} payout(s) in 30 days, none failed.` };
}

/**
 * Billing-problem notices (a model already read each one as `payment_failed`) → one alert per vendor,
 * keyed by its newest message, so a later failed attempt is news again and the same one is said once.
 * Pure.
 */
export function billingProblemReadings(notices) {
  const byVendor = new Map();
  for (const n of notices ?? []) {
    if (n?.kind !== "payment_failed") continue;
    // A vendor billing through Stripe mails from stripe.com: the vendor the model names is the one owed.
    const d = String(n.from_domain ?? "unknown").toLowerCase();
    const who = String(n.vendor ?? "").trim();
    const id = who ? `${d}/${who.toLowerCase()}` : d;
    const prev = byVendor.get(id);
    if (!prev) byVendor.set(id, { domain: d, who, newest: n, count: 1 });
    else { prev.count += 1; if (String(n.date ?? "") >= String(prev.newest.date ?? "")) prev.newest = n; }
  }
  return [...byVendor.values()].map(({ domain, who, newest, count }) => ({
    key: `billing-problem:${domain}:${String(newest.id).slice(0, 40)}`,
    state: "alert",
    domain,
    vendor: who || vendorName(domain),
    subject: String(newest.subject ?? "").slice(0, 120),
    line: `Your payment to ${who || vendorName(domain)} did not go through${dayWords(newest.date)}${count > 1 ? ` (${count} notices)` : ""}${newest.detail ? `: ${String(newest.detail).replace(/\.\s*$/, "").slice(0, 160)}` : ""}.`,
  }));
}

/** " on 17 Nov" from "2026-11-17"; "" when there is no date. Pure. */
export function dayWords(day) {
  const t = Date.parse(`${String(day ?? "").slice(0, 10)}T12:00:00Z`);
  return Number.isFinite(t) ? ` on ${new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}` : "";
}

/** "github.com" → "GitHub"; others by their domain's first label. Pure. */
export function vendorName(domain) {
  const known = { "github.com": "GitHub", "cloudflare.com": "Cloudflare", "stripe.com": "Stripe", "google.com": "Google", "apple.com": "Apple", "anthropic.com": "Anthropic", "openai.com": "OpenAI" };
  const d = String(domain ?? "").toLowerCase().replace(/^(?:[a-z0-9-]+\.)*?([a-z0-9-]+\.[a-z]{2,})$/, "$1");
  if (known[d]) return known[d];
  const first = d.split(".")[0] ?? "A vendor";
  return first.charAt(0).toUpperCase() + first.slice(1);
}

/** Where to fix a vendor's payment. Pure. */
export function billingPage(domain) {
  const d = String(domain ?? "").toLowerCase();
  if (d.endsWith("github.com")) return "https://github.com/settings/billing";
  if (d.endsWith("cloudflare.com")) return "https://dash.cloudflare.com/?to=/:account/billing";
  return null;
}

// ─── Readers ────────────────────────────────────────────────────────────────

async function readOpenRouter(prev) {
  if (!process.env.OPENROUTER_API_KEY) return { key: "openrouter", state: "stop", line: "OpenRouter: no key in the vault run. Missing key: OPENROUTER_API_KEY" };
  const r = await fetch("https://openrouter.ai/api/v1/credits", { headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
  if (!r.ok) return { key: "openrouter", state: "stop", line: `OpenRouter refused the balance read (${r.status}).` };
  return openrouterReading((await r.json())?.data, Number(prev?.openrouter_usage));
}

async function readCloudflare() {
  const token = process.env.CLOUDFLARE_BILLING_TOKEN ?? process.env.CLOUDFLARE_API_TOKEN;
  if (!token) return { key: "cloudflare", state: "stop", line: "Cloudflare bills: no token. Missing key: CLOUDFLARE_BILLING_TOKEN" };
  const h = { authorization: `Bearer ${token}` };
  const acc = await fetch("https://api.cloudflare.com/client/v4/accounts", { headers: h }).then((r) => r.json()).catch(() => ({}));
  const id = acc?.result?.[0]?.id;
  if (!id) return { key: "cloudflare", state: "stop", line: "Cloudflare bills: the token sees no account." };
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${id}/subscriptions`, { headers: h });
  if (r.status === 403) {
    return { key: "cloudflare", state: "stop", line: "Cloudflare bills cannot be read: the vault's token has no Billing Read permission (probed 22 Oct 2026, 403). Missing key: CLOUDFLARE_BILLING_TOKEN — a token with Account › Billing › Read, emailed as SECRET CLOUDFLARE_BILLING_TOKEN=…" };
  }
  if (!r.ok) return { key: "cloudflare", state: "stop", line: `Cloudflare bills: subscriptions read refused (${r.status}).` };
  const subs = (await r.json())?.result ?? [];
  const paid = subs.filter((s) => Number(s?.price ?? 0) > 0);
  const total = paid.reduce((a, s) => a + Number(s.price), 0);
  return { key: "cloudflare", state: paid.length ? "alert" : "ok", line: paid.length ? `Cloudflare: ${paid.length} paid subscription(s), $${total.toFixed(2)} per period (${paid.map((s) => s?.rate_plan?.public_name ?? s?.product?.name ?? "plan").join(", ")}).` : "Cloudflare: no paid subscriptions.", fingerprint: total.toFixed(2) };
}

/** The scope line she runs once so Toni can read GitHub's bill (interactive sign-in: only she can). */
export const GITHUB_SCOPE_COMMAND = "gh auth refresh -h github.com -s user";

function readGithub(run = execFileSync) {
  const gh = (args) => run("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000 });
  try {
    const login = gh(["api", "/user", "-q", ".login"]).trim();
    return githubUsageReading(JSON.parse(gh(["api", `/users/${login}/settings/billing/usage/summary`])));
  } catch (e) {
    const why = String(e?.stderr ?? e?.message ?? e);
    if (/needs the "user" scope|Resource not accessible|404/i.test(why)) {
      return { key: "github", state: "stop", needsHer: true, line: `GitHub's bill cannot be read yet: the Mac's GitHub sign-in lacks the billing permission. One line in Terminal adds it (a sign-in, so only you can): ${GITHUB_SCOPE_COMMAND}` };
    }
    return { key: "github", state: "stop", line: `GitHub's bill could not be read (${why.trim().split("\n").pop().slice(0, 120)}).` };
  }
}

/** Every live Stripe key in the vault, one reading per account (two keys on one account read once). */
async function readStripe(now) {
  const keys = Object.keys(process.env).filter((k) => /^STRIPE_[A-Z0-9_]+_LIVE_(SECRET|RESTRICTED)$/.test(k)).sort();
  if (!keys.length) return [{ key: "stripe", state: "stop", line: "Stripe: no live key in the vault run." }];
  const out = [], seen = new Set();
  for (const k of keys) {
    const label = k.replace(/^STRIPE_/, "").replace(/_LIVE_(SECRET|RESTRICTED)$/, "").toLowerCase().replace(/_/g, "-");
    const h = { authorization: `Bearer ${process.env[k]}` };
    try {
      const acc = await fetch("https://api.stripe.com/v1/account", { headers: h });
      const account = acc.ok ? await acc.json() : null; // a restricted key may not read the account (403): payouts still tell
      if (account?.id) { if (seen.has(account.id)) continue; seen.add(account.id); }
      const since = Math.floor((now - 30 * DAY) / 1000);
      const r = await fetch(`https://api.stripe.com/v1/payouts?limit=100&created[gte]=${since}`, { headers: h });
      out.push(stripeReading(label, { payouts: r.ok ? (await r.json())?.data : null, account }));
    } catch (e) {
      out.push({ key: `stripe:${label}`, state: "stop", line: `Stripe (${label}): unreachable (${String(e?.message ?? e).slice(0, 100)}).` });
    }
  }
  return out;
}

async function readSupabase() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) return { key: "supabase", state: "stop", line: "Supabase bills cannot be read: no management token in the vault. Missing key: SUPABASE_ACCESS_TOKEN" };
  const r = await fetch("https://api.supabase.com/v1/organizations", { headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) return { key: "supabase", state: "stop", line: `Supabase: organisations read refused (${r.status}).` };
  const orgs = await r.json();
  const paid = (orgs ?? []).filter((o) => o?.plan && !/free/i.test(String(o.plan)));
  return { key: "supabase", state: paid.length ? "alert" : "ok", line: paid.length ? `Supabase: ${paid.length} organisation(s) on a paid plan (${paid.map((o) => o.plan).join(", ")}).` : `Supabase: ${(orgs ?? []).length} organisation(s), none on a paid plan the API reports.` };
}

export async function readRenewals(domains, now, heldFor) {
  const out = [];
  for (const d of domains) {
    try {
      // rdap.org answers 403 to a request with no User-Agent (CONFIRMED 22 Oct 2026); the registries' own
      // RDAP servers are asked directly for .com/.net and .org, rdap.org's bootstrap for the rest.
      const r = await fetch(rdapUrl(d), { headers: { accept: "application/rdap+json", "user-agent": "boss-os-risk-watch/1.0 (+https://boss.sequoiataylor.com)" }, redirect: "follow" });
      out.push(r.ok ? renewalReading(d, rdapExpiry(await r.json()), now, heldFor(d)) : unreadRenewal(d, `RDAP answered ${r.status}`, heldFor(d).past));
    } catch {
      out.push(unreadRenewal(d, "RDAP unreachable", heldFor(d).past));
    }
  }
  return out;
}

export const BILLING_MAIL = {
  days: 14,
  // Each message is classified from sender, subject and Gmail's short preview first. A lapsed or unsure renewal,
  // and a domain receipt whose preview named no domain, is then read in full (toni-mail.mjs owesFullRead), paid
  // lanes first. Her personal Gmail may use a free lane (her ruling 18 Dec 2026); the brokerage mailbox stays on
  // paid models (17 Dec 2026).
  preview: true,
  kinds: ["receipt", "payment_failed", "renewal", "personal", "other"],
  // The model also answers, per message, whether something of hers HAS already lapsed (toni-mail.mjs).
  lapsed: true,
  // Her personal Gmail, while it is read through the connector (no read-only grant yet), is searched with the
  // same query it used before #584 plus expired and lapsed (26 Dec 2026); the model then reads what each one is.
  connectorQuery: '(newer_than:2d subject:(receipt OR invoice OR "payment received" OR "your order" OR "you were charged" OR "payment confirmation" OR renewal OR renewed OR transfer OR transferred OR refund OR refunded OR cancelled)) OR (newer_than:14d -from:notifications@github.com subject:(payment OR billing OR declined OR "past due" OR overdue OR "payment failed" OR "unable to charge" OR suspended OR expired OR lapsed))',
  // The metadata triage (toni-mail.mjs, 29 Nov 2026): what is worth opening, from sender, date and subject alone.
  triage: "Worth opening: a receipt, an invoice, a payment that failed, was declined or is overdue, an account suspended or limited for non-payment, an upcoming renewal or subscription charge, a domain renewal or transfer confirmation, a refund or a cancelled order, or a household or personal bill. Not worth opening: newsletters, marketing and promotions, social notifications, job listings, and code or repository notices.",
  instruction: "Distinguish business receipts or invoices, failed or overdue business payments, upcoming business renewals, household/personal bills, and other mail. For a failed payment name the business that could not take payment (a processor may be sending for it), and quote the payment detail and retry attempt if stated. A security restriction or a CI failure is not a payment failure. A notice that something of hers has expired or lapsed is a renewal too. For every renewal set lapsed to \"yes\" only when the mail says something of hers has already expired or lapsed by now; \"no\" when it is still active, expires later, or only says what happens after or if it expires; \"unsure\" when the words do not settle which. For every other kind set lapsed to \"no\". When a renewal's lapsed is \"yes\" or \"unsure\", set domains to every domain name the mail says has expired (never the sender's or the registrar's own website), and [] if it names none. For mail about paying or ordering to register, renew, or transfer domain names into her account (a receipt or confirmation, a transfer that completed and not one only requested, or a payment or order that failed or was taken back) set domain_purchase to true and domains to every one of those names, and call a confirmation or a refund notice a receipt; otherwise set domain_purchase to false. Set unpaid_domains to only those of these names whose own payment or order failed, was declined, cancelled, reversed or refunded (a refunded duplicate charge or add-on is not this), and [] when none did. Set domain_seller to true only when the sending address belongs to a domain registrar, reseller or host that sells domain names, or to a payment processor billing in its name; otherwise false. When none of these apply set domains to [].",
};

const MAILBOX_NAMES = { spry: "the spry.vc mailbox", personal: "her personal Gmail" };

/**
 * SOMETHING OF HERS THAT HAS ALREADY LAPSED (21 Dec 2026: "[Action Required] Your Squarespace Domain has expired" was filed
 * under "6 new receipts" and never shown). Whether it has is the model's `lapsed` answer, never a word match (26 Dec
 * 2026: "after it has expired a fee applies" was reported as expired). "yes" is hers to decide, named once per domain,
 * looked for over the whole 14 days, never a receipt. No model means no notice, so the mailbox reads as unread. Pure.
 */
export const isLapsed = (m) => m?.kind === "renewal" && m.lapsed === "yes";
/** A renewal the model could not settle: said to her as "could not tell", never as expired and never as fine. Pure. */
export const lapseUnsure = (m) => m?.kind === "renewal" && m.lapsed !== "yes" && m.lapsed !== "no";
const DOMAIN_ROWS = JSON.parse(fs.readFileSync(new URL("../../src/shared/boss/maps/domains.json", import.meta.url), "utf8")).rows;
/** Names she let go (`tier: "retire"`, or an address she moved an app off, `moved_to`): never raised, never asked about (her words 21 Dec 2026). */
export const LET_GO = new Set(DOMAIN_ROWS.filter((d) => d.moved_to || d.tier === "retire").map((d) => d.domain));
export const isLetGo = (domain) => { const d = String(domain ?? "").toLowerCase(); return [...LET_GO].some((x) => d === x || d.endsWith(`.${x}`)); };

/** Why a registered name is never asked about: she let it go, or the register says why. Every other name in the register is watched. */
export const NOT_WATCHED = new Map(DOMAIN_ROWS.map((d) => [d.domain,
  d.moved_to || d.tier === "retire" ? "let go" : d.tier === "sunset" ? "let go at expiry" : d.not_watched]).filter(([, why]) => why));
/** Every name in the domain register that is watched. */
export const WATCHED = DOMAIN_ROWS.map((d) => d.domain).filter((d) => !NOT_WATCHED.has(d));

const LISTED = new Map(DOMAIN_ROWS.filter((d) => d.expires).map((d) => [d.domain, d.expires]));
const ASK_AFTER = new Map(DOMAIN_ROWS.filter((d) => d.ask_after).map((d) => [d.domain, d.ask_after]));
/** A name already on her list for a later day (`ask_after` in the domains map): until then it is stated, never asked. Pure. */
export const askLater = (key, now) => isoDay(now) < (ASK_AFTER.get(registrable(String(key).replace(/^(renewal|lapsed|lapse-check):/, ""))) ?? "");

/** What is known about one name's renewal: what was saved, its map date, and the payments read for it. Pure. */
export const renewalHeld = (domain, saved = {}, notices = []) => {
  const names = (list) => (list ?? []).some((d) => registrable(d) === domain);
  const at = (m) => m.at ?? Date.parse(m.date);
  const all = notices.filter(Boolean);
  return {
    ...saved?.[domain], listed: LISTED.get(domain),
    // A preview is never proof of a payment: only a notice read in full, sent by someone who sells domains.
    receipts: all.filter((m) => m.kind === "receipt" && m.full !== false && m.domain_purchase && m.domain_seller && names(m.domains) && !names(m.unpaid_domains)).map(at),
    refunds: all.filter((m) => names(m.unpaid_domains)).map(at),
    unread: all.some((m) => m.full === false && (names(m.domains) || names(m.unpaid_domains))),
  };
};
/** Names at or past their date with no payment proved yet: while there is one, every receipt is read in full. Pure. */
export const unproved = (saved, domains, now) => domains.filter((d) => {
  const due = saved?.[d]?.due ?? LISTED.get(d);
  return Boolean(due) && isoDay(now) >= due && !saved?.[d]?.paid;
});
/**
 * A name can be past its renewal date and also named by an expiry email. Before its `ask_after` day the past line
 * says it and no card is made. A card never silences the past line: a card shows three mornings, a lapse lasts until
 * it is paid or renewed. Pure.
 */
export function oncePerLapse(said, now) {
  const name = (r) => registrable(r.key.slice(r.key.indexOf(":") + 1));
  const past = new Set(said.filter((r) => r.state === "past").map(name));
  return said.filter((r) => !(r.key.startsWith("lapsed:") && askLater(r.key, now) && past.has(name(r))));
}
/**
 * A renewal proved after a notice answers it: that notice no longer says the name expired, and the name's expiry
 * card is over, so "renewed" and "has expired" never show together. Pure.
 */
export function closeRenewed(notices, cards = {}, readings = []) {
  const paid = new Map(readings.filter((r) => r.renewed !== undefined).map((r) => [r.key.slice("renewal:".length), r.renewed]));
  const open = (notices ?? []).flatMap((m) => {
    if (!(isLapsed(m) || lapseUnsure(m)) || !m.domains?.length) return [m];
    const left = m.domains.filter((d) => !((m.at ?? Date.parse(m.date)) <= paid.get(registrable(d))));
    return left.length ? [{ ...m, domains: left }] : [];
  });
  const still = new Set(lapsedReadings(open, cards ?? {}).map((r) => r.key));
  const name = (key) => registrable(key.slice(key.indexOf(":") + 1));
  const over = Object.entries(cards ?? {}).filter(([key]) => /^(lapsed|lapse-check):/.test(key) && !still.has(key) && paid.has(name(key)));
  const gone = new Set(over.map(([key]) => key));
  // A card made before its titles were kept in state is closed by the name itself.
  const saidAgain = new Set([...still].map(name));
  const named = [...paid.keys()].filter((d) => !saidAgain.has(d)).flatMap((d) => [expiredTitle(d), unsureTitle(d)]);
  return { notices: open, cards: Object.fromEntries(Object.entries(cards ?? {}).filter(([key]) => !gone.has(key))), titles: [...new Set([...over.flatMap(([, card]) => card.titles), ...named])] };
}
/** The saved renewals after a run: a name that could not be read keeps what it had. Pure. */
export const keepRenewals = (saved = {}, readings = []) => ({
  ...saved, ...Object.fromEntries(readings.filter((r) => r.held).map((r) => [r.key.slice("renewal:".length), r.held])),
});
/** This run's news, and what is said every morning until it ends: a name past its date. Pure. */
export const saidToday = (readings, moved) => moved.concat(readings.filter((r) => r.state === "past" && !moved.some((m) => m.key === r.key)));
/**
 * The states to save. A name not asked about yet is not saved as alerting, so it is stated every morning until its
 * `ask_after` day and asked about then. Pure.
 */
export const unasked = (states, now) => Object.fromEntries(Object.entries(states)
  .filter(([key, state]) => !(state === "alert" && /^(renewal|lapsed|lapse-check):/.test(key) && askLater(key, now))));

/**
 * The names a renewal is asked about. A registry holds registered names only, so levels.time-2-read.com is asked about as
 * time-2-read.com (the registry answers 404 for the subdomain), once, even when no list names the parent. Let-go addresses
 * stay out.
 */
export const renewalDomains = (domains) => [...new Set(domains.filter((d) => !isLetGo(d)).map(registrable))].filter((d) => !isLetGo(d) && !NOT_WATCHED.has(d)).sort();
const expiredTitle = (thing) => `${thing} has expired`;
const unsureTitle = (thing) => `Could not tell if ${thing} has already expired`;
const companyOf = (m) => m.vendor || m.from_domain || "a company";
const UNNAMED = "Something at ";

/** "email of Fri 1 Jan, 9:14 AM CT": which email an unnamed notice came from, in her home zone. */
function emailOf(m) {
  if (!Number.isFinite(m.at)) return `email of ${m.date ?? "an unknown date"}`;
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: HOME_TZ, weekday: "short", day: "numeric", month: "short" }).formatToParts(m.at).map((p) => [p.type, p.value]));
  return `email of ${part.weekday} ${part.day} ${part.month}, ${ownerTime(m.at)}`;
}

/**
 * What one notice is about: every name the model read that she still holds, or, with no name, that one email. Each
 * email has its own card, so a second expiry from the same company is heard. One already on a card made before this
 * (keyed by the sender) stays there, so a card she closed does not come back.
 */
function lapsedThings(m, cards) {
  const names = m.domains ?? [];
  if (names.length) return names.filter((d) => !isLetGo(d)).map((d) => ({ id: d, thing: d }));
  const sender = String(m.from_domain ?? "unknown").toLowerCase();
  const old = cards[`${isLapsed(m) ? "lapsed" : "lapse-check"}:${sender}`];
  const onOld = old?.ids.includes(String(m.id)) && old.titles.some((t) => t.includes(UNNAMED));
  return [onOld ? { id: sender, thing: `${UNNAMED}${companyOf(m)}` } : { id: `msg:${m.id}`, thing: `${UNNAMED}${companyOf(m)} (${emailOf(m)})` }];
}

export function lapsedReadings(notices, cards = {}) {
  const by = new Map();
  for (const m of (notices ?? []).filter((x) => isLapsed(x) || lapseUnsure(x))) {
    for (const { id, thing } of lapsedThings(m, cards)) {
      const prev = by.get(id) ?? { thing, m, all: [] };
      // A "yes" is never displaced by an unsure one; between equals the newest wins.
      const wins = (isLapsed(m) && !isLapsed(prev.m)) || (isLapsed(m) === isLapsed(prev.m) && String(m.date ?? "") >= String(prev.m.date ?? ""));
      by.set(id, { thing, m: wins ? m : prev.m, all: [...prev.all, m] });
    }
  }
  return [...by.entries()].map(([id, { thing, m, all }]) => ({
    key: `${isLapsed(m) ? "lapsed" : "lapse-check"}:${id}`, state: "alert", thing,
    from: companyOf(m), subject: String(m.subject ?? "").slice(0, 120),
    line: `${m.vendor || m.from_domain || "The company"} says: ${String(m.detail ?? m.subject ?? "").replace(/\.\s*$/, "").slice(0, 160)}.`,
    ids: all.filter((x) => isLapsed(x) === isLapsed(m)).map((x) => String(x.id)),
  }));
}

/**
 * What each lapsed card was made from: the titles she was shown and the messages that said so, by reading key, kept
 * in the job's own state. A card is called off by these, never because its mail left the 14-day window. A message
 * that has been answered is retired from its card for good: kept, it would leave the window and then hold every later
 * card for that domain (#1230 review). A card with no message left is over. Pure.
 */
export function lapseCards(notices, previous = {}) {
  const cards = { ...(previous ?? {}) };
  // A message once carded with no name, now read in full, leaves that card: its names carry it from here.
  const named = new Set(renewalNotices(notices).filter((m) => m.domains?.length).map((m) => String(m.id)));
  for (const [key, card] of Object.entries(cards)) {
    if (card.titles.every((t) => t.includes(UNNAMED))) cards[key] = { titles: card.titles, ids: card.ids.filter((id) => !named.has(id)) };
  }
  for (const r of lapsedReadings(notices, previous ?? {})) {
    const title = (r.key.startsWith("lapsed:") ? expiredTitle : unsureTitle)(r.thing);
    const card = cards[r.key] ?? { titles: [], ids: [] };
    cards[r.key] = { titles: [...new Set([...card.titles, title])], ids: [...new Set([...card.ids, ...r.ids])] };
  }
  const read = lapseAnswers(notices);
  const replaced = replacedTitles(notices);
  for (const [key, card] of Object.entries(cards)) {
    const ids = card.titles.some((t) => replaced.has(t)) ? [] : card.ids.filter((id) => !settles(key, read.get(id)));
    cards[key] = { titles: card.titles, ids };
  }
  return cards;
}

const renewalNotices = (notices) => (notices ?? []).filter((m) => m?.kind === "renewal");
const lapseAnswers = (notices) => new Map(renewalNotices(notices).map((m) => [String(m.id), m.lapsed]));
/** Whether this answer settles a message of this card: "could not tell" is settled by either, "has expired" only by "no". */
const settles = (key, answer) => (key.startsWith("lapse-check:") ? ["yes", "no"] : ["no"]).includes(answer);
/** The "could not tell" titles a "has expired" notice has taken over from. */
const replacedTitles = (notices) => new Set(renewalNotices(notices).filter(isLapsed).flatMap((m) => (m.domains ?? []).map(unsureTitle)));

/**
 * Cards that are now over. "Has expired" leaves only when every message it rests on is read again as "no"; "could not
 * tell" when each is read as yes or no, or another notice says that domain has expired. A message that is no longer
 * there and was never answered says nothing, so its card stays hers to answer. Pure.
 */
export function calledOff(notices, cards = {}) {
  const read = lapseAnswers(notices);
  const answered = Object.entries(cards ?? {}).flatMap(([key, card]) => (card.ids.every((id) => settles(key, read.get(id))) ? card.titles : []));
  return [...new Set([...answered, ...replacedTitles(notices)])];
}

/** What this run's model reads said, for the log: how a run is shown to have asked at all. Pure. */
export function lapseCount(notices) {
  const renewals = (notices ?? []).filter((m) => m?.kind === "renewal");
  return `LAPSE-CHECK: ${renewals.length} renewal notice(s) judged by a model: ${renewals.filter(isLapsed).length} expired, ${renewals.filter(lapseUnsure).length} could not tell.`;
}

/** The saved charge and billing keys an unread mailbox cannot clear. Pure. */
export function unreadKeys(states = {}, owners = {}, unreadBoxes = new Set()) {
  if (!unreadBoxes.size) return [];
  return Object.keys(states ?? {}).filter((key) => /^(charge|billing-problem|lapsed|lapse-check):/.test(key)
    && (owners?.[key] ? unreadBoxes.has(owners[key]) : true));
}

/** Which mailbox each live charge key came from, kept only for keys still in the state. Pure. */
export function keepOwners(states = {}, previous = {}, now = {}) {
  const all = { ...(previous ?? {}), ...now };
  return Object.fromEntries(Object.entries(all).filter(([key]) => Object.hasOwn(states, key)));
}

/** A charge notice's reading: failed payments are gathered by vendor later; the rest are notices. Pure. */
export function chargeReading(m, where) {
  return { key: `charge:${String(m.id).slice(0, 40)}`, state: "notice", line: `Charge notice ${m.date ?? ""}: ${m.from_domain ?? "unknown"} — "${String(m.subject ?? "").slice(0, 120)}" (${where}).` };
}

/** Readings from model-read notices of one mailbox. Pure. */
export function noticeReadings(notices, where, sourceKey, now = Date.now(), lastCompleteAt = now, cards = {}) {
  const list = notices ?? [];
  // Receipts and renewals are news for 2 days; only a billing problem is looked for 14 days back.
  const since = Math.min(now - 2.5 * DAY, lastCompleteAt);
  const recent = (m) => { const at = m?.at ?? Date.parse(m?.date); return !Number.isFinite(at) || at >= since; };
  return list.filter((m) => (m?.kind === "receipt" || m?.kind === "renewal") && !isLapsed(m) && !lapseUnsure(m) && recent(m)).map((m) => chargeReading(m, where))
    .concat(billingProblemReadings(list))
    .concat(lapsedReadings(list, cards))
    .concat([{ key: sourceKey, state: "ok", line: `${where.charAt(0).toUpperCase()}${where.slice(1)} read: ${list.filter((m) => ["receipt", "payment_failed", "renewal"].includes(m?.kind)).length} business charge or billing notice(s).` }]);
}

async function readSenders(api) {
  let data;
  try { data = await api.get("/outreach"); } catch (e) { return [{ key: "senders", state: "stop", line: `Outreach health could not be read from Boss OS (${String(e?.message ?? e).slice(0, 120)}).` }]; }
  const out = [];
  for (const b of data?.businesses ?? []) {
    const reason = senderPauseReason(b);
    const key = `sender:${b.key}`;
    if (!reason) { out.push({ key, state: b.paused ? "paused" : "ok", line: `${b.sender}: ${b.paused ? `paused (${b.pause_reason ?? "no reason"})` : "healthy"}.` }); continue; }
    if (!b.paused && !DRY) {
      try {
        await api.put(`/outreach/business/${encodeURIComponent(b.key)}`, { pause: true, by: "toni", pause_reason: `Paused by Toni (risk watch): ${reason}.` });
        out.push({ key, state: "alert", line: `PAUSED ${b.sender} (${b.brand}): ${reason}. Monique's card says why; Resume on Team → Outreach sends again once the cause is fixed.` });
      } catch (e) {
        out.push({ key, state: "alert", line: `${b.sender} is over threshold (${reason}) and the pause FAILED: ${String(e?.message ?? e).slice(0, 100)}.` });
      }
    } else {
      out.push({ key, state: b.paused ? "paused" : "alert", line: `${b.sender}: ${reason}${b.paused ? " — already paused" : ""}.` });
    }
  }
  if (!out.length) out.push({ key: "senders", state: "stop", line: "Boss OS listed no outreach senders." });
  return { readings: out, domains: [...new Set((data?.businesses ?? []).map((b) => String(b.sender ?? "").split("@")[1]).filter(Boolean))] };
}

async function readDkim(domain) {
  const key = `dkim:${domain}`;
  try {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=google._domainkey.${domain}&type=TXT`, { headers: { accept: "application/dns-json" } });
    if (!r.ok) return { key, state: "stop", line: `${domain}: DKIM lookup answered ${r.status}.` };
    const txts = ((await r.json())?.Answer ?? []).map((a) => String(a.data ?? ""));
    return hasDkim(txts)
      ? { key, state: "ok", line: `${domain}: Google DKIM published.` }
      : { key, state: "alert", line: `${domain}: no Google DKIM key published — live sends from it are refused until it is (mailAuthRefusal).` };
  } catch {
    return { key, state: "stop", line: `${domain}: DKIM lookup unreachable.` };
  }
}

// ─── What she sees, from what moved (pure; tested) ───────────────────────────

const RISK_LABELS = [
  [/^openrouter$/, () => "OpenRouter spend"], [/^cloudflare$/, () => "Cloudflare bills"], [/^supabase$/, () => "Supabase bills"],
  [/^github$/, () => "GitHub's bill"], [/^cloudflare-usage$/, () => "Cloudflare use"], [/^cloudflare-overage$/, () => "Cloudflare's month"], [/^stripe:(.+)$/, (m) => `Stripe payouts (${m[1]})`],
  [/^billing-problem:([^:]+):/, (m) => `${vendorName(m[1])}'s payment`],
  [/^charges:(.+)$/, (m) => `${MAILBOX_NAMES[m[1]] ?? `the ${m[1]} mailbox`} for charges`],
  [/^renewal:(.+)$/, (m) => `The ${m[1]} renewal`], [/^sender:(.+)$/, (m) => `Outreach from ${m[1]}`], [/^dkim:(.+)$/, (m) => `The ${m[1]} sending setup`],
];
const upperFirst = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const labelOf = (key) => { for (const [re, f] of RISK_LABELS) { const m = re.exec(key); if (m) return f(m); } return key.split(":")[0]; };

/** Money at risk is an alarm (C, owner layout 7 Nov 2026): line 1 says why and that the team has it. Pure. */
export function urgentEmail(urgent) {
  return ownerEmail({ who: "Toni", layout: "alarm", subject: urgent.subject, why: "Money is at risk: a job is paying for AI calls that should be free",
    act: "Nothing to do. The team is switching it back to a free model", broke: urgent.happened, doing: urgent.did, status: urgent.status });
}

/**
 * The Decide titles that are answered because their reading is ok again, sent every run: a card carried from an earlier
 * morning leaves once the thing itself is fine (21 Dec 2026: "heading past your $10" sat above "back to normal"). Pure.
 */
export function settledTitles(states = {}, notices = [], cards = {}) {
  const ok = (k) => states?.[k] === "ok";
  return [
    ...[...LET_GO].flatMap((d) => [`Renew ${d}?`, expiredTitle(d), unsureTitle(d)]),
    ...calledOff(notices, cards),
    ...(ok("cloudflare-overage") ? [CLOUDFLARE_CARD_TITLE, ...OLD_CARD_TITLES] : []),
    ...(ok("cloudflare-usage") ? ["Cloudflare use is near what the plan includes"] : []),
    ...(ok("github") ? ["GitHub will charge for this month's use"] : []),
    ...Object.keys(states ?? {}).filter((k) => k.startsWith("renewal:") && ok(k)).map((k) => `Renew ${k.slice("renewal:".length)}?`),
  ];
}

/**
 * `{ urgent, decide, lines, fixes }` for the readings that moved. `urgent` is the one problem email
 * (money at risk now); everything else goes into the morning email or to the team.
 */
export function planRisk(moved, { github = null, now = Date.now() } = {}) {
  const out = { urgent: null, decide: [], lines: [], fixes: [] };
  const receipts = [];
  const cantCheck = [];
  for (const r of moved) {
    const key = r.key;
    if (r.state === "stop" && r.needsHer) {
      // A sign-in only she can give (interactive): said once, as a Decide item, never a team chore.
      out.decide.push({ title: `Let Toni read ${labelOf(key)}?`, body: r.line, buttons: [{ label: "What the line does", url: "https://cli.github.com/manual/gh_auth_refresh" }], priority: 0 });
      continue;
    }
    if (r.state === "stop") {
      cantCheck.push(labelOf(key));
      out.fixes.push({ title: `Toni cannot check ${labelOf(key)}`, prompt: `Toni's daily risk watch (scripts/ops/risk-watch.mjs) could not read ${key}: ${r.line} Fix the read (a token, a permission, a key in the vault) so the check runs again. This is a team chore, never her email.` });
      continue;
    }
    // A name past its date, or one not to be asked about yet, is stated and never a card.
    if (r.state === "past" || (r.state === "alert" && /^(renewal|lapsed|lapse-check):/.test(key) && askLater(key, now))) { out.lines.push(r.line); continue; }
    if (r.state === "ok" || r.state === "cleared") {
      // A name that only left the list (let go) was not renewed: say nothing.
      if (r.state === "cleared" && key.startsWith("renewal:")) continue;
      // A billing-problem mail ageing out of the 14-day search is not proof it was paid: say nothing.
      if (/^(billing-problem|lapsed|lapse-check):/.test(key)) continue;
      if (r.was === "alert" || r.was === "paused" || r.was === "past") out.lines.push(`${upperFirst(labelOf(key))} is back to normal.`);
      continue;
    }
    if (key.startsWith("lapse-check:")) {
      out.decide.push({ title: unsureTitle(r.thing), body: `${r.line} The short preview does not settle it. Open the email to check.`, buttons: [{ label: "Open the email", url: gmailSearchLink(r.subject) }], priority: 3 });
      continue;
    }
    if (key.startsWith("lapsed:")) {
      out.decide.push({ title: expiredTitle(r.thing), body: `${r.line} Renew it, or let it go. Only you can renew it.`, buttons: [{ label: "Open the email", url: gmailSearchLink(r.subject) }], priority: 3 });
      continue;
    }
    if (key.startsWith("billing-problem:")) {
      const domain = r.domain ?? key.split(":")[1];
      const extra = domain === "github.com" && github && github.state !== "stop" ? ` ${github.line}` : "";
      const page = billingPage(domain);
      out.decide.push({
        title: `${r.vendor ?? vendorName(domain)} could not take a payment`,
        body: `${r.line}${extra} Only you can update the card or pay it.`,
        buttons: [...(page ? [{ label: "Open the billing page", url: page }] : []), { label: "Open the email", url: r.subject ? gmailSearchLink(r.subject) : `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`from:${domain}`)}` }],
        priority: 3,
      });
      continue;
    }
    if (key === "github") {
      out.decide.push({ title: "GitHub will charge for this month's use", body: `${r.line} Included discounts no longer cover it.`, buttons: [{ label: "Open the billing page", url: "https://github.com/settings/billing" }], priority: 2 });
      continue;
    }
    if (key === "cloudflare-usage") {
      out.decide.push({ title: "Cloudflare use is near what the plan includes", body: r.line, buttons: [{ label: "Open Cloudflare billing", url: "https://dash.cloudflare.com/?to=/:account/billing" }], priority: 1 });
      continue;
    }
    if (key === "cloudflare-overage") {
      out.decide.push({ title: CLOUDFLARE_CARD_TITLE, body: `${r.line} Boss OS turns off only its own extra AI lane; your sites, files and databases are never stopped.`, buttons: [{ label: "Open Cloudflare billing", url: "https://dash.cloudflare.com/?to=/:account/billing" }], priority: 1 });
      continue;
    }
    if (key.startsWith("stripe:")) {
      out.decide.push({ title: `Stripe payouts need you (${key.slice(7)})`, body: r.line, buttons: [{ label: "Open Stripe payouts", url: "https://dashboard.stripe.com/payouts" }], priority: 3 });
      continue;
    }
    if (key === "openrouter") {
      out.fixes.push({ title: "Paid AI calls on OpenRouter — switch them back to free", touches: "money", prompt: `Toni's risk watch: ${r.line} Every model call is meant to be $0 (AI cost posture). Find which job called a paid model, switch it back to a free one, and say what it was.` });
      out.urgent = {
        ref: `risk:${key}`,
        subject: "Paid AI calls are being charged — the team is on it",
        happened: r.line.replace(/\s*Paid calls are being made on credit;.*$/, "").replace(/\s*Something called a paid model\.?$/, ""),
        did: "Opened a job for the team to find the job that called a paid model and switch it back to a free one.",
        status: "Being fixed now; what it was will be in tomorrow's morning email.",
      };
      continue;
    }
    if (key === "cloudflare" || key === "supabase") {
      const url = key === "cloudflare" ? "https://dash.cloudflare.com/" : "https://supabase.com/dashboard/org";
      out.decide.push({ title: `Keep paying for ${key === "cloudflare" ? "Cloudflare" : "Supabase"}?`, body: r.line, buttons: [{ label: "Open the billing page", url }], priority: 1 });
      continue;
    }
    if (key.startsWith("renewal:")) {
      const domain = key.slice("renewal:".length);
      out.decide.push({ title: `Renew ${domain}?`, body: r.line, buttons: [{ label: "See who it is registered with", url: `https://lookup.icann.org/en/lookup?name=${encodeURIComponent(domain)}` }], priority: 2 });
      continue;
    }
    if (key.startsWith("charge:")) {
      const subj = /"([^"]+)"/.exec(r.line)?.[1] ?? "";
      const from = /:\s*([a-z0-9.-]+\.[a-z]{2,})\s*—/i.exec(r.line)?.[1] ?? "a company";
      receipts.push({ from, subj });
      continue;
    }
    if (key.startsWith("dkim:")) {
      out.fixes.push({ title: `Publish the Google DKIM key for ${key.slice(5)}`, touches: "outreach", prompt: `Toni's risk watch: ${r.line} Publish the google._domainkey record (Google Admin → Gmail → Authenticate email, then the DNS record) and confirm live sends are allowed again.` });
      continue;
    }
    if (key.startsWith("sender:")) {
      // Bounces are the bounce agent's (rule 4): it replaces the address and restarts outreach itself.
      if (/bounce/i.test(r.line)) continue;
      out.lines.push(`${labelOf(key)} paused itself to protect the sending address: ${r.line.replace(/^[^:]+:\s*/, "")}`);
      continue;
    }
    out.lines.push(r.line);
  }
  // New receipts are one line however many came in (a day of five receipts is not five lines).
  if (receipts.length === 1) {
    const { from, subj } = receipts[0];
    out.lines.push({ text: `New receipt from ${from}${subj ? `: "${subj}"` : ""}.`, links: subj ? [{ label: "Open the email", url: gmailSearchLink(subj) }] : [] });
  } else if (receipts.length > 1) {
    const froms = [...new Set(receipts.map((x) => x.from))];
    out.lines.push({ text: `${receipts.length} new receipts, from ${froms.slice(0, 4).join(", ")}${froms.length > 4 ? ` and ${froms.length - 4} more` : ""}.`, links: receipts.filter((x) => x.subj).slice(0, 3).map((x) => ({ label: `Open the ${x.from} email`, url: gmailSearchLink(x.subj) })) });
  }
  // An unreadable source is said once, when it first goes unreadable (a reading only moves when it changes), as
  // "couldn't check", never as a failed run: the team already has the fix job above.
  if (cantCheck.length) out.lines.push(`Couldn't check ${[...new Set(cantCheck)].join(", ")} today; the team has it and will look again tomorrow.`);
  return out;
}

// ─── The run ────────────────────────────────────────────────────────────────

async function main() {
  const now = Date.now();
  const prev = loadState("risk-watch");
  const readings = [];

  const or = await readOpenRouter(prev);
  readings.push(or);
  readings.push(await readCloudflare());
  readings.push(await readSupabase());
  const github = readGithub();
  readings.push(github);
  readings.push(...[await readCloudflareUsage(now)].flat());
  readings.push(...(await readStripe(now)));
  // The model ledger: ai-run's and talk's Claude API spend from the usage log, and anything queued offline, posted
  // daily so the $150 Notices line never waits for the next credit run (scripts/ops/lib/model-ledger.mjs).
  if (!DRY) {
    const synced = await macLedger(process.env).sync().catch((e) => ({ error: String(e?.message ?? e).slice(0, 120) }));
    console.log(`  model ledger: ${synced.error ? `not synced (${synced.error})` : `${synced.spend} spend and ${synced.calls} call rows posted`}`);
  }

  let api = null;
  try { api = await bossApi(); } catch (e) { readings.push({ key: "senders", state: "stop", line: String(e?.message ?? e) }); }
  const senders = api ? await readSenders(api) : { readings: [], domains: [] };
  readings.push(...(Array.isArray(senders) ? senders : senders.readings));
  const senderDomains = Array.isArray(senders) ? [] : senders.domains;
  for (const d of [...new Set([...senderDomains, "theindustryguides.com"])]) readings.push(await readDkim(d));

  const domains = [...WATCHED, ...senderDomains];
  const receiptsInFull = unproved(prev.renewals, renewalDomains(domains), now).length > 0;
  const mail = await readToniMail({ ...BILLING_MAIL, receiptsInFull }, prev.mail, now);
  const notices = mail.flatMap((box) => box.notices);
  // After the mail: a payment read this morning is what proves a renewal.
  const unchecked = mail.filter((box) => box.why || box.capped).map((box) => box.label);
  readings.push(...(await readRenewals(renewalDomains(domains), now, (d) => ({ ...renewalHeld(d, prev.renewals, notices), unchecked }))));
  const closed = closeRenewed(notices, prev.lapse_cards, readings);
  const owners = {};
  for (const box of mail) {
    const key = `charges:${box.id}`;
    const rows = noticeReadings(closeRenewed(box.notices, closed.cards, readings).notices, box.label, key, now, prev.mail?.[box.id]?.through, closed.cards);
    rows[rows.length - 1] = mailboxReading(key, box, ["from sender, subject and a short preview", "anything expired in full"].join("; "));
    for (const r of rows) if (/^(charge|billing-problem|lapsed|lapse-check):/.test(r.key)) owners[r.key] = box.id;
    readings.push(...rows);
  }

  for (const r of readings) console.log(`  [${r.state}] ${r.line}`);
  console.log(lapseCount(notices));
  const stop = readNothingStop(readings, "RISK_WATCH_READ_NOTHING");
  if (stop) { console.error(stop); process.exit(3); }

  // Only the mailbox that went unread holds its alerts (#584 review F2): a spry.vc problem still clears when
  // spry.vc was read, whatever happened to personal Gmail. A key saved before mailboxes were recorded is held
  // whenever any mailbox is unread, as before.
  // Two sets (28 Nov 2026): a box still draining its backlog (capped) holds its alerts like an unread one, so
  // nothing clears off an incompletely read mailbox; only an errored box fails the run and withholds the all-clear.
  const unreadBoxes = new Set(mail.filter((box) => box.why).map((box) => box.id));
  const heldBoxes = new Set(mail.filter((box) => box.why || box.capped).map((box) => box.id));
  const unread = unreadKeys(prev.states, prev.owners, heldBoxes);
  const { moved, states } = reconcileToniReadings(readings, prev.states, unread);
  console.log(`OUTPUT ${readings.filter((r) => r.state !== "stop").length} readings`);
  console.log(`risk watch: ${readings.length} readings, ${readings.filter((r) => r.state === "alert" || r.state === "past").length} alerting, ${readings.filter((r) => r.state === "stop").length} unreadable, ${moved.length} moved since the last run.`);
  if (DRY) { console.log("RISK-WATCH-COMPLETE: dry"); return; }
  const heldCount = await nameToniHeld(mail, "charge or billing emails");
  if (heldCount) console.log(`NOTE [HELD_FOR_HER] ${heldCount} charge or billing emails held for her in the morning email after three uncertain reads.`);

  const lapse_cards = lapseCards(closed.notices, closed.cards);
  const plan = planRisk(oncePerLapse(saidToday(readings, moved), now), { github, now });
  for (const f of plan.fixes) { const why = api ? await fixJob(api, f) : "Boss OS was not reachable"; console.log(`  fix job: ${f.title}${why ? ` — NOT opened (${why})` : ""}`); }
  // ONE post of the risk section, every run that read something (repair rc_m8p7jjssfemp3y5g, 30 Nov 2026).
  // The morning email reads a missing copy as "its producer did not run" (rule 0, 1 Nov 2026), so the copy
  // can never depend on what the run found. On 29 Nov both mailboxes were rate-limited, the one reading that
  // moved was a stop (a fix job, no lines, no cards), and the "!unreadBoxes.size" clause #584 added to the
  // all-clear skipped the post: her email said the check never reported in while 53 of 58 readings were fine.
  // An empty copy claims nothing (the email renders lines and Decide cards only); it proves the run reported in.
  // An unread mailbox stays the team's chore (the fix job above) and the COULDNT_CHECK note below.
  if (!toMorning("risk", { lines: plan.lines, decide: plan.decide, settled: [...closed.titles, ...settledTitles(states, heldBoxes.size ? [] : closed.notices, heldBoxes.size ? {} : lapse_cards)] })) { console.error("state not saved so the next run says it again."); process.exit(8); }
  if (plan.urgent) {
    const laid = urgentEmail(plan.urgent);
    if (!(await sendAs("Toni", { subject: laid.subject, text: laid.text, prelaid: laid, alert: "money-at-risk", alertKey: plan.urgent.ref }))) { console.error("NAMED STOP [NO_MAIL_SENT] money at risk and no email could be sent; state not saved so the next run says it again."); process.exit(8); }
  }
  const counts = mailCounts(mail, prev.counts, now);
  saveState("risk-watch", { at: new Date(now).toISOString(), states: unasked(states, now), owners: keepOwners(states, prev.owners, owners), lapse_cards, renewals: keepRenewals(prev.renewals, readings), mail:Object.fromEntries(mail.map((box) => [box.id, box.checkpoint])), counts, openrouter_usage: or.usage ?? prev.openrouter_usage ?? null });
  console.log(countsLine("risk-watch", counts, now));
  if (mail.some((box) => box.why)) {
    // Said once in her email as "couldn't check" (planRisk); the checkpoint is kept so the next run retries.
    // Not a failed run: the other readings were read and posted (her ruling 18 Dec 2026).
    console.log(`NOTE [COULDNT_CHECK] ${mail.filter((box) => box.why).map((box) => box.label).join(", ")} could not be read; it is retried on the next run.`);
  }
  console.log(`RISK-WATCH-COMPLETE: ${moved.length} moved; ${unreadBoxes.size} mailboxes unread`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => { console.error(`RISK-WATCH FAILED: ${err?.message ?? err}`); process.exit(1); });
}
