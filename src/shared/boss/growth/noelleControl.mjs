/**
 * SIMONE'S CONTROL OVER NOELLE (29 Nov 2026, the owner's approved plan https://claude.ai/artifact/4yRqaqGbr5nLr445r1kwtJ,
 * step 7; the hostile review's F6). One row in the settings table, key `noelle_control`:
 *   { state: "run" | "paused" | "stopped", redirect: <note Noelle reads first, or "">, caps: { prsPerRun?, requestsPerRun? },
 *     by, at }
 * noelle.sh reads it before a run and the broker before every outward call; unreadable is stopped (fail closed).
 * Simone sets it with her set_noelle_control tool; Sequoia from Noelle's page. Simone can pause, redirect, cap or stop
 * Noelle, never turn her on, and nothing here widens a wall: the walls are files only Sequoia's own landed PRs change (chief-signoff).
 */
export const NOELLE_CONTROL_KEY = "noelle_control";
export const CONTROL_STATES = Object.freeze(["run", "paused", "stopped"]);
/** No row is no yes: a kill switch nobody has set is off. */
export const DEFAULT_CONTROL = Object.freeze({ state: "stopped", redirect: "", caps: {} });
export const REDIRECT_MAX = 4000;
const CAP_KEYS = Object.freeze({ prsPerRun: [0, 300], requestsPerRun: [0, 300] });

/** The stored value, read leniently: a missing row and anything malformed are both stopped. */
export function readControl(raw) {
  if (raw === null || raw === undefined || raw === "") return { ...DEFAULT_CONTROL };
  let v;
  try { v = JSON.parse(raw); } catch { return { state: "stopped", redirect: "", caps: {}, unreadable: true }; }
  if (!v || !CONTROL_STATES.includes(v.state)) return { state: "stopped", redirect: "", caps: {}, unreadable: true };
  return { state: v.state, redirect: typeof v.redirect === "string" ? v.redirect : "", caps: v.caps && typeof v.caps === "object" ? v.caps : {}, by: v.by, at: v.at };
}

/**
 * A change, checked: { state?, redirect?, caps? } merged onto the current stored value (the raw setting string). Caps only ever LOWER Noelle's limits
 * (a cap above the broker's own is refused), so no setter can raise what she may do. Returns { value } or { error }.
 */
export function applyControl(current, change, by, now = Date.now()) {
  if (!change || typeof change !== "object" || Array.isArray(change)) return { error: "CONTROL_SHAPE" };
  const extra = Object.keys(change).filter((k) => !["state", "redirect", "caps"].includes(k));
  if (extra.length) return { error: "CONTROL_SHAPE" };
  const next = { ...readControl(current) };
  if (change.state !== undefined) {
    if (!CONTROL_STATES.includes(change.state)) return { error: "CONTROL_STATE" };
    next.state = change.state;
  }
  if (change.redirect !== undefined) {
    if (typeof change.redirect !== "string" || change.redirect.length > REDIRECT_MAX) return { error: "CONTROL_REDIRECT" };
    next.redirect = change.redirect.trim();
  }
  if (change.caps !== undefined) {
    if (!change.caps || typeof change.caps !== "object" || Array.isArray(change.caps)) return { error: "CONTROL_CAPS" };
    const caps = {};
    for (const [k, v] of Object.entries(change.caps)) {
      const range = CAP_KEYS[k];
      if (!range || !Number.isInteger(v) || v < range[0] || v > range[1]) return { error: "CONTROL_CAPS" };
      caps[k] = v;
    }
    next.caps = caps;
  }
  // Sequoia pressing Run means run: a leftover limit of nothing would leave Noelle on and unable to act. Other limits stay.
  if (by === "owner" && change.state === "run" && change.caps === undefined) next.caps = Object.fromEntries(Object.entries(next.caps).filter(([, v]) => v !== 0));
  // Only Sequoia turns Noelle on (2 Dec 2026). Simone may hold, redirect or cap her, and a note on a missing switch is not a yes.
  if (by === "simone" && next.state === "run" && readControl(current).state !== "run") return { error: "ONLY_SEQUOIA_TURNS_HER_ON" };
  delete next.unreadable;
  return { value: { state: next.state, redirect: next.redirect, caps: next.caps, by, at: now } };
}
