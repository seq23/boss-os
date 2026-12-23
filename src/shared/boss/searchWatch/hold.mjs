/**
 * THE PAUSE, as a change to a site's own search-loop.config.json: text in, text out, nothing sent.
 * That file sits in a public repo, so the reason written there is fixed words: no view number, ever.
 *
 *  hold     publishing off, with a fixed reason, the date and how to undo it written beside it
 *  ease     the views came back: slow, not normal
 *  release  EASE_DAYS later: back to what it was
 *  undo     the owner's one step back, at any time
 *
 * A site already off by hand is never given our mark, so it is never switched back on by us. A mode
 * a person changed while we held it is left exactly as they set it: only our mark is removed.
 */
import { daysBetween } from "./rules.mjs";

export const EASE_DAYS = 14;
export const CONFIG = "search-loop.config.json";
export const ACTIONS = Object.freeze(["hold", "ease", "release", "undo"]);

const no = (why) => ({ done: false, why });
const already = (why) => ({ done: true, why, text: null });

export function applyHold(text, domain, { action, date }) {
  if (!ACTIONS.includes(action)) return no("unknown action");
  let c;
  try { c = JSON.parse(text); } catch { return no("its search settings file could not be read"); }
  if (c?.site !== domain) return no("no_switch");
  const ours = c.search_watch_hold ?? null;
  const write = (why) => ({ done: true, why, text: `${JSON.stringify(c, null, 2)}\n` });
  const setOrDrop = (key, value) => { if (value === null || value === undefined) delete c[key]; else c[key] = value; };
  const unmark = () => { setOrDrop("mode_reason", ours.previous_reason); delete c.search_watch_hold; };
  const restore = () => { setOrDrop("mode", ours.previous_mode); unmark(); };
  const expected = ours?.eased ? "slow" : "off";

  if (action === "hold") {
    if (!ours && c.mode === "off") return no("already switched off by hand");
    if (ours && c.mode === "off" && !ours.eased) return already("already paused");
    const previous = ours ? ours.previous_mode : (c.mode ?? null);
    c.search_watch_hold = { since: ours?.since ?? date, previous_mode: previous, previous_reason: ours ? ours.previous_reason : (c.mode_reason ?? null) };
    c.mode = "off";
    c.mode_reason = `Paused by Boss OS on ${date}: search watch. To publish again, ${previous ? `set "mode" to "${previous}"` : `delete "mode"`} and delete "search_watch_hold".`;
    return write("paused");
  }
  if (!ours) return no("not paused by Boss OS");
  if (c.mode !== expected) { unmark(); return write("changed by hand, left as it is"); }
  if (action === "undo") { restore(); return write("publishing back"); }
  if (action === "ease") {
    if (ours.eased) return already("already slow");
    c.search_watch_hold = { ...ours, eased: date };
    c.mode = "slow";
    c.mode_reason = `Slow since ${date}: the views came back. Boss OS returns it to what it was after ${EASE_DAYS} days.`;
    return write("slow");
  }
  if (!ours.eased) return no("not eased yet");
  if (daysBetween(ours.eased, date) < EASE_DAYS) return no("still in the slow weeks");
  restore();
  return write("publishing back");
}
