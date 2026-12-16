/*
 * HER REWRITE REASONS (overhaul task 23, 11 Dec 2026: "save her rewrite reasons"; the auto-send rule: a note she leaves
 * "feeds the next round"). One store, `owner_rewrite_reasons` (migration 0412): every reason she gives when she
 * corrects an agent's work, written where her words arrive (src/worker/boss/rewriteReasons/store.ts) and read into
 * that agent's next prompt for that business, so she never corrects the same thing twice.
 *
 * Private lines (rule private-data-routes: her mail, calendar and chat text, children's and WKYS client text never
 * reach a free or training model route; LP and deal text are kept to the same lane here): a reason is private when it came from a private surface or business, or when the business is
 * unknown (doubt is the strict lane). Decided by where it came from, never by reading its words. In a prompt a private
 * line sits inside a confidential span, so the existing cut at every non-Claude exit (routeCompletion,
 * dispatchRunForTask, /backends/claim) removes it, and it is left out entirely when the caller says the run is not
 * for her Claude seat. Pure.
 */
import { CONFIDENTIAL_CLOSE, CONFIDENTIAL_OPEN } from "../brains/brain.mjs";

export const REASON_KINDS = Object.freeze(["change", "hold", "skip", "undo", "note"]);
/** Businesses whose text is private: the brokerage (deals), the fund (LPs), WKYS (client text), Time-2-Read (children). */
export const PRIVATE_BUSINESSES = Object.freeze(["brokerage", "west-peek-ventures", "wkys", "time-2-read"]);
/** Surfaces whose items are LP, deal or buyer correspondence, private whatever the business says. */
export const PRIVATE_SURFACES = Object.freeze(["lp_reply", "prospect_template", "buyer_letter"]);
export const RECENT_DAYS = 90;
export const RECENT_LIMIT = 12;
export const NOTE_MAX = 2000;

export function reasonIsPrivate({ business, surface }) {
  if (typeof business !== "string" || !business.trim()) return true;
  return PRIVATE_BUSINESSES.includes(business) || PRIVATE_SURFACES.includes(surface);
}

/** Her words as stored: trimmed, at most NOTE_MAX characters, or null when there is nothing to keep. */
export function cleanNote(note) {
  if (typeof note !== "string") return null;
  const text = note.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, NOTE_MAX) : null;
}

/**
 * The block an agent's prompt carries: her recent corrections, newest first. Rows: { business, kind, note, private,
 * created_at }. keepPrivate=false leaves private lines out entirely (a run that is not for her Claude seat).
 * Empty string when there is nothing to say.
 */
export function reasonsBlock(rows, { keepPrivate = false } = {}) {
  const lines = [];
  for (const row of rows ?? []) {
    const note = cleanNote(row?.note);
    if (!note) continue;
    const day = new Date(Number(row.created_at) || 0).toISOString().slice(0, 10);
    const line = `- ${day} · ${row.business || "business not named"} · ${row.kind}: ${note}`;
    if (row.private) {
      if (keepPrivate) lines.push(`${CONFIDENTIAL_OPEN}\n${line}\n${CONFIDENTIAL_CLOSE}`);
    } else lines.push(line);
  }
  if (!lines.length) return "";
  return [
    "HER RECENT CORRECTIONS OF YOUR WORK (newest first). She gave each reason when she changed, held, skipped or undid",
    "something of yours. Apply every one to this work; never repeat what she corrected.",
    ...lines,
  ].join("\n");
}
