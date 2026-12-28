/**
 * A CARD WITH NO CODE REPOSITORY, RUN ON THE MAC (28 Dec 2026).
 *
 * Such a card used to be refused `no_repo_path`. It now runs on the Claude plan seat, LOCKED: no
 * owner settings, no tools (so no shell, no network, no file read or write), no connectors, no memory.
 * The run can only read its prompt and answer, and the answer is the whole deliverable.
 *
 * One seat only, because one seat can be locked that way. Codex and Antigravity have no equivalent
 * on this machine, so they never take a card.
 *
 * The Worker (consumer, claim and report routes) and the Mac runner both read this file, so the two
 * halves cannot disagree about what a card run is.
 */

/** Where a card's empty working folder is made on the Mac, and removed again after the run. */
export const CARD_ROOT = "/Users/sequoiataylor/.boss-os/cards";

/** The only seat that can be locked, so the only seat that takes a card. */
export const CARD_SEAT = "bk_claude_code";

/**
 * What a runner says at claim time when it knows how to lock a card run. A Mac still on the old
 * runner says nothing, so it is never handed one.
 */
export const CARD_LOCK = "card-draft";

export const cardDir = (taskId) => `${CARD_ROOT}/card-${encodeURIComponent(taskId)}`;

const OPEN = "<draft>";
const CLOSE = "</draft>";

/** Anything pointing under `.boss-os/cards` is a card run, and must then have the whole card shape. */
export function isCardRun(envelope) {
  const paths = [envelope?.repo_path, ...(Array.isArray(envelope?.allowed_paths) ? envelope.allowed_paths : [])];
  return paths.some((p) => typeof p === "string" && /\/\.boss-os\/cards(\/|$)/.test(p));
}

/** Why this envelope is not a well-formed card run, or null when it is. */
export function cardShapeFault(envelope) {
  const dir = String(envelope?.repo_path ?? "");
  const name = dir.startsWith(`${CARD_ROOT}/`) ? dir.slice(CARD_ROOT.length + 1) : "";
  if (!/^card-[A-Za-z0-9_%.-]+$/.test(name)) return "the folder is not a card folder";
  const allowed = envelope?.allowed_paths;
  if (!Array.isArray(allowed) || allowed.length !== 1 || allowed[0] !== dir) return "a card may name only its own folder";
  for (const key of ["materials", "web_tools", "verification"]) {
    if (envelope?.[key]?.length) return `a card run takes no ${key}`;
  }
  for (const key of ["browser", "briefing_steps"]) {
    if (envelope?.[key]) return `a card run takes no ${key}`;
  }
  return null;
}

/** The draft the run returned between its tags, or "" when it returned none. */
export function draftOf(reply) {
  const text = String(reply ?? "");
  const from = text.indexOf(OPEN);
  const to = text.lastIndexOf(CLOSE);
  return from >= 0 && to > from ? text.slice(from + OPEN.length, to).trim() : "";
}

/** The whole reply as she reads it: every word kept, only the two tags taken out. */
export const readableReply = (reply) => String(reply ?? "").replaceAll(OPEN, "").replaceAll(CLOSE, "").trim();
