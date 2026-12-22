/**
 * EVERY OFFICE (her words 11 Dec 2026: "each needs an office"; panel /Work/tasks/panel-offices-zora-imani.md, go with
 * changes 12 Dec 2026). One generic office page shows, for every live seat: who she is, how to email her, what she
 * owes and whether she delivered it. These are the pure rules behind the two new rows, shared by the page and tests.
 *
 * - SEAT_ADDRESSES is the ONE map of seat → mail address. scripts/ops/notify.mjs builds its sender ROSTER from it,
 *   and scripts/validate/every-employee-address-receives.mjs checks every address in it against the Email Routing
 *   rules (live, or the pinned fixture in CI), so an office never shows an address that bounces.
 * - owesLine reads the same measured verdict the Agents page shows (src/shared/boss/agents/measured.mjs through
 *   GET /api/employees/measured). No data is "not read", a run that said OK and made nothing is amber: never 0 and
 *   never green without data (Rule 0).
 * - Retired seats (the five business GMs, 4 Dec 2026; intake and router, 0175) are never offices: they are not in
 *   the map, and the page shows them as merged into the seat that took their work.
 */
import { ROSTER as BUSINESS_KIT } from "../businesses/roster.mjs";
import { findEntry } from "../businessMap.mjs";

export const SEAT_MAIL_DOMAIN = "sequoiataylor.com";

/** employees.id → the local part of her address. Only live seats; a retired seat has no office and no line here. */
export const SEAT_ADDRESSES = Object.freeze({
  emp_chief: "simone",
  emp_research: "camille",
  emp_repo: "danielle",
  emp_knowledge: "zora",
  emp_relationship: "monique",
  emp_continuity: "kendra",
  emp_risk: "toni",
  emp_practice: "imani",
  emp_legal: "constance",
  emp_growth: "noelle",
});

/** Boss OS's own inbox is Simone's front door too (owner, 26 Oct 2026; intake/mail.mjs BOSS_INTAKE_MAILBOX). */
export const SEAT_ALSO = Object.freeze({ emp_chief: Object.freeze(["boss"]) });

/** Every address a seat answers at, her own first; [] for a seat with no office (retired or unknown). */
export function seatAddresses(id) {
  const local = SEAT_ADDRESSES[id];
  if (!local) return [];
  return [local, ...(SEAT_ALSO[id] ?? [])].map((l) => `${l}@${SEAT_MAIL_DOMAIN}`);
}

/** A retired or merged seat: shown as merged, never as a live office. */
export function isRetiredSeat(e) {
  return Boolean(e) && (e.lifecycle === "retired" || e.lifecycle === "merged" || e.status === "retired");
}

const WORD = { green: "On track", amber: "Look at", red: "Behind", paused: "Nothing due", "not read": "Not read" };

/**
 * The office's owes row, from one seat of GET /api/employees/measured (null when the read failed or the seat is not
 * in it). tone: green | amber | red | quiet. Never a number that was not measured, never green with nothing made.
 */
export function owesLine(seat) {
  if (!seat || !seat.verdict) return { tone: "quiet", text: "Owes: not read", items: [] };
  const v = seat.verdict;
  const items = (v.items ?? []).map((i) => ({
    duty: i.duty, what: i.what, per: i.per, count: i.count,
    tone: toneOf(i.color, i.made), word: WORD[i.color] ?? "Not read", why: i.why ?? "",
  }));
  if (seat.status && seat.status !== "live") return { tone: "quiet", text: `Owes nothing while ${seat.status}`, items: [] };
  if (v.made === null || v.made === undefined || v.owed === null || v.owed === undefined) {
    return { tone: "quiet", text: `Owes: not read${v.why ? ` (${v.why})` : ""}`, items };
  }
  if (v.color === "paused" && !v.owed) return { tone: "quiet", text: "Owes nothing due yet this week", items };
  return { tone: toneOf(v.color, v.made), text: `Owes ${v.owed}, made ${v.made} this week`, items };
}

function toneOf(color, made) {
  if (color === "red") return "red";
  if (color === "amber") return "amber";
  // Green with nothing made would be a green OK on no output: amber, never green.
  if (color === "green") return Number(made) >= 1 ? "green" : "amber";
  return "quiet";
}

/**
 * The businesses whose daily loops a seat runs (Noelle since 4 Dec 2026), each with its status from the business
 * map, never hard-coded: [{ name, status }]. A business the map does not know reads "not on the map".
 */
export function businessesRunBy(seatId, kit = BUSINESS_KIT, find = findEntry) {
  return kit
    .filter((b) => b?.owner?.seat === seatId)
    .map((b) => ({ name: String(b.name).replace(/\s*\(.*\)\s*$/, ""), status: find(b.map ?? b.key)?.status ?? find(b.name)?.status ?? "not on the map" }));
}
