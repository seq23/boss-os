/**
 * WHAT EACH SERVICE COSTS (her yes, 1 Jan 2027: one list of every service and its owner; Kendra tracks tool costs).
 * The public map (accounts.json) says who answers for a service. What it costs is private: it sits in D1
 * (`service_costs`, migration 0456) behind the sign-in, and never in this repo.
 * A service with no row reads "not tracked yet", never $0. Only a receipt counts toward the total.
 * One service can bill two ways (a plan plus use), so it can hold one row for each.
 */
export const EVERY = Object.freeze(["month", "year", "usage", "once", "free"]);
export const PROOF = Object.freeze(["receipt", "stated"]);
/** $1,000,000. Above it a figure is a typing mistake. */
const MOST_CENTS = 100_000_000;

/** A day that exists: 2027-02-31 is refused, not rolled into March. */
const realDay = (d) => {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T12:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
};

/** What is wrong with rows sent to be saved; [] when they can all be saved. */
export function costProblems(rows, ids) {
  if (!Array.isArray(rows) || !rows.length) return ["no rows were sent"];
  const out = [], seen = new Set();
  for (const r of rows) {
    const id = String(r?.service_id ?? "");
    if (!ids.has(id)) { out.push(`"${id}" is not on the Accounts map`); continue; }
    if (seen.has(`${id} ${r.every}`)) out.push(`${id} was sent twice for "${r.every}"`);
    seen.add(`${id} ${r.every}`);
    if (!Number.isSafeInteger(r.amount_cents) || r.amount_cents < 0 || r.amount_cents > MOST_CENTS) out.push(`${id}: the amount must be whole cents, from 0 to ${MOST_CENTS}`);
    if (!EVERY.includes(r.every)) out.push(`${id}: how often must be one of ${EVERY.join(", ")}`);
    if (r.every === "free" && r.amount_cents !== 0) out.push(`${id}: a free service cannot have an amount`);
    if (!PROOF.includes(r.proof)) out.push(`${id}: proof must be receipt or stated`);
    if (!realDay(r.checked_on)) out.push(`${id}: the day it was checked is missing or not a real day`);
    for (const k of ["charged_on", "renews_on"]) if (r[k] != null && !realDay(r[k])) out.push(`${id}: ${k} is not a real day`);
  }
  return out;
}

export const money = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

const short = (r) => r.every === "free" ? (r.proof === "receipt" ? "Free" : "Free, as far as we know")
  : { month: `${money(r.amount_cents)} a month`, year: `${money(r.amount_cents)} a year`, usage: `${money(r.amount_cents)} on the last use-based bill`, once: `${money(r.amount_cents)}, paid once` }[r.every];

/** The few words on a service's card before it is opened. */
export const costShort = (rows) => rows.length ? rows.map(short).join(" + ") : "Not tracked yet";

/** One way a service bills, in full. `today` is a yyyy-mm-dd day. */
export function costWords(r, today) {
  return [short(r), r.charged_on ? `last charged ${day(r.charged_on)}` : null,
    r.renews_on ? `${r.renews_on < today ? "was due to renew" : r.every === "year" ? "paid up until" : "renews"} ${day(r.renews_on)}` : null,
    r.note || null,
    r.proof === "stated" && r.every !== "free" ? "no receipt seen, so not in the total" : null,
    `checked ${day(r.checked_on)}`].filter(Boolean).join("; ");
}

/** The lines above the list. Use-based and one-time bills are named apart: neither is a promise about next month. */
export function costSummary(rows, total) {
  const proven = rows.filter((r) => r.proof === "receipt"), sum = (rs) => money(rs.reduce((n, r) => n + r.amount_cents, 0));
  const set = proven.filter((r) => r.every === "month" || r.every === "year");
  const usage = proven.filter((r) => r.every === "usage"), once = proven.filter((r) => r.every === "once");
  const unproven = new Set(rows.filter((r) => r.proof === "stated" && r.every !== "free").map((r) => r.service_id)).size;
  const untracked = total - new Set(rows.map((r) => r.service_id)).size;
  return [
    set.length ? `${money(Math.round(set.reduce((n, r) => n + (r.every === "month" ? r.amount_cents : r.amount_cents / 12), 0)))} a month in set prices with a receipt.` : "No set prices with a receipt yet.",
    usage.length ? `The latest use-based bills came to ${sum(usage)}.` : null,
    once.length ? `One-time bills came to ${sum(once)}.` : null,
    unproven ? `${count(unproven, "service has a price but no receipt, so it is", "services have a price but no receipt, so they are")} not counted.` : null,
    untracked > 0 ? `${untracked} of ${total} services are not tracked yet.` : null,
    unproven || untracked > 0 ? "The real total may be higher." : null,
  ].filter(Boolean).join(" ");
}
