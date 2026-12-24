/**
 * ONE ALARM A FALL, WITH AN OWNER (owner, 23 Dec 2026: "an alarm with a named owner when a site's Google
 * views fall"). Pure: the words, the key and the owner. The store is Kendra's `system_alarms`
 * (worker/boss/alarms/kendra.ts) and the route is `POST /api/search-watch/falls`.
 *
 * The key holds the day the fall was opened, so one fall is one alarm however many days it lasts, and a
 * new fall (after the views were back) is a new alarm. A fall's alarm stays open until the views recover
 * (the watch closes it) or someone writes the cause (closing it by hand): a closed one is never reopened.
 */
import { views, shortDay } from "./effects.mjs";

export const FALL_PREFIX = "output:search-fall:";
export const RECOVERED = "Google views are back";
export const TECHNICAL_OWNER = Object.freeze({ seat: "emp_repo", name: "Danielle" });
export const GROWTH_OWNER = Object.freeze({ seat: "emp_growth", name: "Noelle" });
export const HOLDER = Object.freeze({ seat: "emp_chief", name: "Simone" });

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DOMAIN = /^[a-z0-9][a-z0-9.-]{0,80}$/;

export const validDomain = (d) => typeof d === "string" && DOMAIN.test(d);
export const validDay = (d) => typeof d === "string" && DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
export const fallKey = (domain, opened) => `${FALL_PREFIX}${domain}:${opened}`;
/** A slow fall the weekly audit saw. Its own key, so the watch's sharper fall can take the row over. */
export const slipKey = (domain, opened) => `${FALL_PREFIX}${domain}:slow-${opened}`;
/** After an alarm closes, the audit's four-week window still holds that fall for this long (28 days and Google's 3-day lag). */
export const SLIP_QUIET_DAYS = 31;

/**
 * Who works it. A technical fault with a repo the watch may act on is Danielle's (its repair card is the
 * work). Every other fall is Noelle's as growth; while she is off it is Simone's, and says so.
 */
export function fallOwner({ technical, noelleOff }) {
  if (technical) return { ...TECHNICAL_OWNER, held: false };
  return noelleOff ? { ...HOLDER, held: true } : { ...GROWTH_OWNER, held: false };
}

const whose = (owner) => (owner.held ? "Noelle's, held by Simone while Noelle is off." : `${owner.name}'s.`);
const likely = (cause) => (cause ? `Likely cause: ${String(cause).slice(0, 240).replace(/[.\s]+$/, "")}.` : "Cause not known yet.");

/** A slow fall's sentence: four-week totals, as the weekly audit counts them. */
export function slipText({ domain, opened, from, to, owner, cause }) {
  return `${whose(owner)} ${domain}: Google showed it ${views(to)} times in the last four weeks, down from ${views(from)} before the slip (first seen ${shortDay(opened)}). ${likely(cause)} Stays open until the views are back or the cause is written.`;
}

/** The one sentence Kendra and the owner read. `cause` is our own cause check's words, or empty. */
export function fallText({ domain, opened, from, to, owner, cause }) {
  return `${whose(owner)} ${domain}: Google views fell from ${views(from)} a day${to == null ? "" : ` to ${views(to)}`} (fall seen ${shortDay(opened)}). ${likely(cause)} Stays open until the views are back or the cause is written.`;
}
