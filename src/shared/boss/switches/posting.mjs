/**
 * WHAT A SENDER OUTSIDE BOSS OS ASKS BEFORE IT RELEASES ANYTHING (24 Dec 2026). Her words: "why does a pause
 * have to be fucking built. it should flip a switch".
 *
 * Pin feeds, two creator studios and the affiliate links run on their own sites, so no duty pause and no Mac
 * pause reaches them. Each asks `GET /api/public/posting/<name>` when it is about to release something:
 *   { v: 1, post: boolean, held: [[fromDay, toDay | null], ...] }
 * `post` false = release nothing. `held` = the Chicago days a stop covered: a dated queue slides by the length
 * of each, so nothing held comes out in one burst afterwards. A sender that cannot read this answer holds.
 *
 * Only her own senders are named here. A friend's studio or site is never switched by her stops (panel
 * decision 14, 23 Dec 2026). Pure: the Worker and the tests share it.
 */
import { classesFor } from "./cover.mjs";

/** name -> the class in cover.mjs that decides which stop reaches it. */
export const POSTERS = Object.freeze({
  "approvalprep-pins": "marketing",
  "a-player-mode-pins": "marketing",
  "dream-wedding-pins": "marketing",
  "clips-studio": "marketing",
  "dream-wedding-affiliate-links": "marketing",
  "pnp-studio": "stays",
});

/**
 * The senders whose own site is asked what it is doing: each answers `GET <url>` with the header
 * `x-posting-switch: on | held | unreadable`. The pin feeds are read from the feed itself instead. A sender on
 * this list is always a row on the page: one that does not answer reads "Not checked", it never drops off.
 */
export const POSTER_CHECKS = Object.freeze([
  { name: "clips-studio", label: "Clips studio posting", business: "Creator studios", url: "https://clips-studio.spryexecutiveos.com/api/posting-switch" },
  { name: "pnp-studio", label: "Porch & Party Studio posting", business: "porch-and-party", url: "https://pnpstudio.spryexecutiveos.com/api/posting-switch" },
  { name: "dream-wedding-affiliate-links", label: "Dream Wedding affiliate links", business: "dream-wedding", url: "https://weddingplannerfree.com/api/posting-switch" },
]);

/** The pin feeds that obey the switch, and those that do not yet (Dream Wedding waits on its open feed change). */
export const PIN_FEEDS = Object.freeze({ obey: ["Approval Prep pins", "A Player Mode pins"], waiting: ["Dream Wedding pins"], cls: "marketing" });

/** What a sender's header may say. Anything else is no answer. */
export const SAID = Object.freeze(["on", "held", "unreadable"]);

/** The classes a sender can be in. */
export const POSTER_CLASSES = Object.freeze([...new Set(Object.values(POSTERS))]);

export const chicagoDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(ms));

/** When the oldest stop still standing on this class began, or null when none covers it. `asked`: stopRead.ts. */
export function stoppedSince(cls, asked) {
  const since = [];
  if (asked.noelle !== null && classesFor("noelle").includes(cls)) since.push(asked.noelle);
  if (asked.everything !== null && classesFor("everything", asked.keepsSearch).includes(cls)) since.push(asked.everything);
  return since.length ? Math.min(...since) : null;
}

/** A stored window list, checked. Anything else throws: a window that cannot be read is never "nothing held". */
export function readWindows(raw) {
  if (raw === null || raw === undefined) return {};
  const all = JSON.parse(raw);
  const bad = () => { throw new Error("posting_windows_unreadable"); };
  if (!all || typeof all !== "object" || Array.isArray(all)) bad();
  for (const list of Object.values(all)) {
    if (!Array.isArray(list)) bad();
    for (const w of list) {
      if (!Array.isArray(w) || w.length !== 2 || !Number.isFinite(w[0]) || !(w[1] === null || Number.isFinite(w[1]))) bad();
    }
  }
  return all;
}

/** The windows after looking at what she has asked now: a stop opens one, the last one lifting closes it. */
export function nextWindows(windows, asked, now) {
  const out = {};
  for (const cls of POSTER_CLASSES) {
    const list = [...(windows[cls] ?? [])];
    const last = list.at(-1);
    const open = last && last[1] === null;
    const since = stoppedSince(cls, asked);
    // Never before the last window ended: two windows never cover the same day twice.
    if (since !== null && !open) list.push([Math.max(since, last?.[1] ?? since), null]);
    if (since === null && open) list[list.length - 1] = [last[0], Math.max(now, last[0])];
    if (list.length) out[cls] = list;
  }
  return out;
}

/** The answer one sender gets, or null for a name this list does not hold. */
export function postingAnswer(name, asked, windows) {
  if (!Object.hasOwn(POSTERS, name)) return null;
  const cls = POSTERS[name];
  return {
    v: 1,
    post: stoppedSince(cls, asked) === null,
    held: (windows[cls] ?? []).map(([from, to]) => [chicagoDay(from), to === null ? null : chicagoDay(to)]),
  };
}
