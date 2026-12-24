/**
 * WHAT WORLD AND THE OFFICES SAY, IN HER WORDS (21 Dec 2026: her live page read "NAMED STOP [WHERE_MAP_DRIFT] …
 * (src/shared/boss/maps/where.json)" and "no run in the window, 1 due"). Pure: our own machine strings in, a
 * sentence out. A text it does not know keeps its words and loses only codes, file paths and commit ids.
 */
const BY_CODE = Object.freeze({
  AI_USAGE_EXHAUSTED: "the AI plans it runs on were used up; it runs again at its next time",
  SR_AI_ROOM_OUT: "the search repair job has waited three nights or more for AI room and is not finished",
  INVITES_MAILBOX_UNREAD: "it could not sign in to one of the mailboxes it reads",
  WHERE_MAP_DRIFT: "something on the map of where things live is no longer in that place on the Mac",
});

/** Cut at a whole word, with "…" so a cut never looks like the end. */
const cut = (s, max) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, "").replace(/[\s,;:(]+$/, "")}…`);

/** Codes, file paths and commit ids out; the words stay. */
export function withoutCodes(text) {
  return String(text ?? "")
    .replace(/NAMED STOP\s*(\[[^\]]*\])?:?\s*/g, "")
    .replace(/\s*\((?:[\w.-]+\/)+[\w.-]+\)/g, "")
    .replace(/\s+at [0-9a-f]{12,40}\b/g, "")
    .replace(/\bseq23\/([\w.-]+)#(\d+)/g, "$1 change $2")
    .replace(/\s*\(\d{3}\)/g, "")
    .replace(/\s+/g, " ").trim();
}

/** Why a job's last run failed. */
export function plainFault(reason, max = 170) {
  const code = /NAMED STOP\s*\[([A-Z0-9_]+)\]/.exec(String(reason ?? ""))?.[1];
  if (code && BY_CODE[code]) return `Last run failed: ${BY_CODE[code]}`;
  const words = withoutCodes(reason).replace(/[.\s]+$/, "");
  return words ? `Last run failed: ${cut(words, max)}` : "Last run failed, no reason recorded";
}

/** A seat's verdict line (agents/measured.mjs itemVerdict), said to her. */
export function plainVerdict(why) {
  return withoutCodes(why)
    .replace(/no run in the window, \d+ due/, "it was due and did not run")
    .replace(/said OK and made nothing/, "ran but made nothing")
    .replace(/said OK without saying what it made/, "ran without saying what it made")
    .replace(/^made (\d+) of (\d+) owed/, (m, a, b) => (Number(a) >= Number(b) ? "everything due was done" : `${a} of ${b} due were done`))
    .replace(/its duty is paused or new, so nothing was due/, "nothing was due");
}

/** A business map line, said to her: her quoted ruling stays on the map, and "she" is "you". */
export function toHer(line) {
  return String(line ?? "")
    .replace(/\s*\(her words[^()]*\)/g, "")
    .replace(/^—\s*/, "")
    .replace(/\bshe unparks it\b/g, "until you unpark it")
    .replace(/\bshe ((?:re)?starts)\b/g, (m, v) => `you ${v.slice(0, -1)}`)
    .trim();
}
