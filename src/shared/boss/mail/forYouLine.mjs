/**
 * The briefing's one "for you" line in the morning email (#1049 adds the field).
 *
 * WHOLE SENTENCES ONLY (her catch, Dec 2026: the line arrived cut off). The split is Wikimedia's SentenceX
 * (https://github.com/wikimedia/sentencex), which knows abbreviations, never a split on every full stop
 * ("the U.S." is not the end of a sentence). The first sentence is always whole, even past the length.
 *
 * Node only: SentenceX is a native library, so this module is for the mail scripts, never the Worker.
 */
import { segment } from "sentencex";

export const FOR_YOU_MAX = 320;

/** The line, or null when the briefing carries none. Read defensively: a string, or the section's first text. */
export function briefingForYou(briefing) {
  if (!briefing || typeof briefing !== "object") return null;
  const first = (v) => {
    if (typeof v === "string") return v.trim().split(/\n+/)[0].trim();
    if (Array.isArray(v)) { for (const x of v) { const t = first(x); if (t) return t; } return ""; }
    if (v && typeof v === "object") return first(v.text ?? v.summary ?? v.body ?? v.bullets ?? v.items ?? "");
    return "";
  };
  const direct = first(briefing.for_you_lead ?? briefing.for_you ?? briefing.what_this_means_for_you);
  const sec = (briefing.sections ?? []).find((s) => s?.key === "what_this_means_for_you");
  const line = direct || (sec ? first(sec.so_what ?? sec.body ?? sec.bullets ?? sec.items ?? sec) : "");
  const plain = line.replace(/\*\*/g, "").replace(/\s*\[\d+\]/g, "").trim();
  if (plain.length <= FOR_YOU_MAX) return plain || null;
  let out = "";
  for (const sentence of segment("en", plain)) {
    if (out && `${out}${sentence}`.trim().length > FOR_YOU_MAX) break;
    out = `${out}${sentence}`;
  }
  return out.trim() || null;
}
