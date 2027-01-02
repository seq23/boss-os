/**
 * WHAT EACH SERVICE COSTS (her yes, 1 Jan 2027: one list of every service and its owner; Kendra tracks tool costs).
 * The public map (accounts.json) says who answers for a service. What it costs is private: it sits in D1
 * (`service_costs`, migration 0456) behind the sign-in, and never in this repo.
 * A service with no row reads "not tracked yet", never $0. Only a receipt counts toward the total.
 */
export const EVERY = Object.freeze(["month", "year", "usage", "once", "free"]);
export const PROOF = Object.freeze(["receipt", "stated"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with rows sent to be saved; [] when they can all be saved. */
export function costProblems(rows, ids) {
  if (!Array.isArray(rows) || !rows.length) return ["no rows were sent"];
  const out = [], seen = new Set();
  for (const r of rows) {
    const id = String(r?.service_id ?? "");
    if (!ids.has(id)) { out.push(`"${id}" is not on the Accounts map`); continue; }
    if (seen.has(id)) out.push(`${id} was sent twice`);
    seen.add(id);
    if (!Number.isInteger(r.amount_cents) || r.amount_cents < 0) out.push(`${id}: the amount must be whole cents, 0 or more`);
    if (!EVERY.includes(r.every)) out.push(`${id}: how often must be one of ${EVERY.join(", ")}`);
    if (r.every === "free" && r.amount_cents !== 0) out.push(`${id}: a free service cannot have an amount`);
    if (!PROOF.includes(r.proof)) out.push(`${id}: proof must be receipt or stated`);
    if (!DAY.test(r.checked_on ?? "")) out.push(`${id}: the day it was checked is missing`);
    for (const k of ["charged_on", "renews_on"]) if (r[k] != null && !DAY.test(r[k])) out.push(`${id}: ${k} is not a date`);
  }
  return out;
}

export const money = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** One service's cost, as she reads it. `row` undefined = nothing saved. */
export function costWords(row) {
  if (!row) return "Not tracked yet";
  const amount = { free: "Free", month: `${money(row.amount_cents)} a month`, year: `${money(row.amount_cents)} a year`,
    usage: `Changes with use; the last bill was ${money(row.amount_cents)}`, once: `${money(row.amount_cents)}, paid once` }[row.every];
  return [amount, row.charged_on ? `last charged ${day(row.charged_on)}` : null, row.renews_on ? `renews ${day(row.renews_on)}` : null,
    row.proof === "receipt" ? null : "no receipt seen, so not in the total"].filter(Boolean).join("; ");
}

/** The line above the list. Usage bills are named apart: last month's is not a promise about the next. */
export function costSummary(rows, total) {
  const proven = rows.filter((r) => r.proof === "receipt");
  const monthly = proven.reduce((n, r) => n + (r.every === "month" ? r.amount_cents : r.every === "year" ? r.amount_cents / 12 : 0), 0);
  const usage = proven.filter((r) => r.every === "usage");
  return `${money(Math.round(monthly))} a month in set prices with a receipt`
    + (usage.length ? `, plus ${money(usage.reduce((n, r) => n + r.amount_cents, 0))} on the latest use-based bills` : "")
    + `. ${Math.max(0, total - rows.length)} of ${total} services are not tracked yet, so the real total may be higher.`;
}
