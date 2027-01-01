/**
 * WHICH SIGN-INS ARE DEAD, AND WHICH PLANS ARE AT THEIR LIMIT (1 Jan 2027, plan step p0-deadskip).
 *
 * One table, `agent_lane_state`, read and written by her Mac and the GitHub runner, so a full agent never spends a
 * turn launching a sign-in that is already known not to work.
 *
 *   dead   is per PLACE (`mac`, `cloud`) and credential family. Only a sign-in refusal sets it. A limit, a timeout or
 *          a network fault never does.
 *   limit  is per PLAN (`place = 'plan'`): the same allowance wherever the turn runs.
 *
 * NOTHING IS SKIPPED ON A GUESS. A reading older than two hours, or a table that cannot be read, skips nothing.
 */

export const FRESH_MS = 2 * 3_600_000;
export const LIMIT_MS = 2 * 3_600_000;
/** How far ahead of the server's clock a reading may be stamped before it is not believed. */
export const SKEW_MS = 5 * 60_000;
/** The longest a limit is believed to last: a weekly allowance, with a day to spare. */
export const LIMIT_MAX_MS = 8 * 24 * 3_600_000;

export const PLACES = Object.freeze(["mac", "cloud"]);

/** The sign-in each agent lane uses. Two Antigravity lanes share one. */
export const LANE_FAMILY = Object.freeze({ claude_seat: "claude", codex_seat: "codex", agy_claude: "agy", agy_gemini: "agy", claude_api: "claude_api" });
export const FAMILIES = Object.freeze([...new Set(Object.values(LANE_FAMILY))]);

/** The allowance each lane spends. Antigravity meters its Claude and Gemini models apart. */
export const LANE_PLAN = Object.freeze({ claude_seat: "claude", codex_seat: "codex", agy_claude: "agy_claude", agy_gemini: "agy_gemini" });
export const PLANS = Object.freeze([...new Set(Object.values(LANE_PLAN))]);

/** The launcher's and the runners' own stop codes for a sign-in that was refused or is signed out. */
export const AUTH_STOPS = Object.freeze(["SEAT_TOKEN_REFUSED", "CLAUDE_SIGNED_OUT", "CLAUDE_API_401", "CLAUDE_API_403", "AGY_SIGNIN_NEEDED", "CODEX_NOT_SIGNED_IN", "PROBE_REFUSED"]);
export const LIMIT_STOPS = Object.freeze(["CLAUDE_LIMIT", "AGY_LIMIT", "CODEX_LIMIT"]);
/** Why a row says `ok`: a turn answered, the daily check answered, or her plan's own usage reading. */
/** A refused sign-in or a met limit: the lane is out, whatever it did before the run ended. */
export const laneOut = (stop) => AUTH_STOPS.includes(stop) || LIMIT_STOPS.includes(stop);

export const OK_REASONS = Object.freeze(["ANSWERED", "PROBE", "READING"]);

const fresh = (row, now) => Number.isFinite(row?.read_at) && now - row.read_at <= FRESH_MS && row.read_at - now <= SKEW_MS;

/** Why this lane must not be launched here, or null to launch it. `rows` that are not a list skip nothing. */
export function skipOf(rows, place, lane, now) {
  if (!Array.isArray(rows)) return null;
  const family = LANE_FAMILY[lane];
  const dead = rows.find((r) => r?.place === place && r.family === family && r.state === "dead" && fresh(r, now));
  if (dead && AUTH_STOPS.includes(dead.reason)) return dead.reason;
  const plan = LANE_PLAN[lane];
  const limit = plan && rows.find((r) => r?.place === "plan" && r.family === plan && r.state === "limit" && fresh(r, now) && Number(r.until) > now);
  return limit && LIMIT_STOPS.includes(limit.reason) ? limit.reason : null;
}

const limitCode = (plan) => (plan.startsWith("agy_") ? "AGY_LIMIT" : `${plan.toUpperCase()}_LIMIT`);

/** What one lane's stop teaches: a dead sign-in, a plan at its limit, or (a timeout, a network fault) nothing. */
export function rowsForStop(place, lane, stop, now) {
  const family = LANE_FAMILY[lane];
  if (family && AUTH_STOPS.includes(stop)) return [{ place, family, state: "dead", reason: stop, read_at: now }];
  const plan = LANE_PLAN[lane];
  if (plan && LIMIT_STOPS.includes(stop)) return [{ place: "plan", family: plan, state: "limit", until: now + LIMIT_MS, reason: stop, read_at: now }];
  return [];
}

/** A lane that did the work clears both: its sign-in here, and its plan's limit. */
export function rowsForAnswer(place, lane, now) {
  const family = LANE_FAMILY[lane];
  const plan = LANE_PLAN[lane];
  return [
    ...(family ? [{ place, family, state: "ok", reason: "ANSWERED", read_at: now }] : []),
    ...(plan ? [{ place: "plan", family: plan, state: "ok", reason: "ANSWERED", read_at: now }] : []),
  ];
}

/** The credential check's own rows that stand for an agent's sign-in, and the stop a refusal there means. */
const PROBE_FAMILY = Object.freeze({
  cred_claude_seat: ["claude", "SEAT_TOKEN_REFUSED"],
  cred_lane_codex: ["codex", "CODEX_NOT_SIGNED_IN"],
  cred_lane_agy_simone: ["agy", "AGY_SIGNIN_NEEDED"],
});

/**
 * What the daily probe teaches about her Mac. `unknown` writes nothing. The Claude seat check also says `dead` for a
 * missing plan token, which is no refusal, so only its own `refused` marks it. A probe never writes a plan's limit.
 */
export function rowsForProbes(probes, now) {
  return (probes ?? []).flatMap((p) => {
    const [family, stop] = PROBE_FAMILY[p?.id] ?? [];
    if (!family) return [];
    if (p.state === "live") return [{ place: "mac", family, state: "ok", reason: "PROBE", read_at: now }];
    if (p.state === "dead" && (family !== "claude" || p.refused === true)) return [{ place: "mac", family, state: "dead", reason: stop, read_at: now }];
    return [];
  });
}

/**
 * Her Claude plan's own usage reading (the status line's file, or a run's rate_limit_event). The fullest window
 * decides; a full one is a limit until that window resets. Anything that is not a reading gives no row.
 */
export function rowForReading(reading) {
  const readAt = Number(reading?.saved_at) * 1000;
  if (!Number.isFinite(readAt) || readAt <= 0) return null;
  const windows = Object.values(reading?.rate_limits ?? {})
    .map((w) => ({ used: Number(w?.used_percentage), resets: Number(w?.resets_at) * 1000 }))
    // A window that has already reset says nothing about now.
    .filter((w) => Number.isFinite(w.used) && w.used >= 0 && !(w.resets <= readAt));
  if (!windows.length) return null;
  const used = Math.min(100, Math.round(Math.max(...windows.map((w) => w.used))));
  const full = windows.filter((w) => w.used >= 100 && Number.isFinite(w.resets));
  const base = { place: "plan", family: "claude", used_pct: used, read_at: readAt };
  return full.length
    ? { ...base, state: "limit", until: Math.max(...full.map((w) => w.resets)), reason: "CLAUDE_LIMIT" }
    : { ...base, state: "ok", reason: "READING" };
}

/**
 * A headless run's own limit notice: a `rate_limit_event` line in its stream whose status is `rejected`, with the
 * reset time in seconds (Agent SDK, SDKRateLimitEvent). It says when the limit ends, which the stop code does not.
 */
export function rowForRateEvent(log, now) {
  for (const line of String(log ?? "").split("\n").reverse()) {
    if (!line.includes("rate_limit_event")) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.type !== "rate_limit_event") continue;
    const until = Number(event.rate_limit_info?.resetsAt) * 1000;
    if (event.rate_limit_info?.status !== "rejected" || !(until > now)) return null;
    return { place: "plan", family: "claude", state: "limit", until: Math.min(until, now + LIMIT_MAX_MS), reason: "CLAUDE_LIMIT", used_pct: 100, read_at: now };
  }
  return null;
}

const ROW_KEYS = ["place", "family", "state", "until", "reason", "used_pct", "read_at"];
const STAMP = (v) => Number.isSafeInteger(v) && v > 0;

/**
 * A row a caller sent, checked to the letter. The answer is the row to store or the reason it is refused. No field
 * outside the list is taken, and no field takes free text, so no account name or message can be written.
 */
export function checkRow(input, now) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { refused: "not a row" };
  const extra = Object.keys(input).find((k) => !ROW_KEYS.includes(k));
  if (extra !== undefined) return { refused: "a field this table does not hold" };
  const { place, family, state, reason } = input;
  const until = input.until ?? null;
  const used = input.used_pct ?? null;
  if (place === "plan" ? !PLANS.includes(family) : !(PLACES.includes(place) && FAMILIES.includes(family))) return { refused: "unknown place or family" };
  if (place === "plan" ? !["ok", "limit"].includes(state) : !["ok", "dead"].includes(state)) return { refused: "a limit belongs to a plan and a dead sign-in to a place" };
  if (state === "dead" && !AUTH_STOPS.includes(reason)) return { refused: "only a sign-in refusal marks a sign-in dead" };
  if (state === "limit" && !(LIMIT_STOPS.includes(reason) && reason === limitCode(family))) return { refused: "not this plan's limit code" };
  if (state === "ok" && !OK_REASONS.includes(reason)) return { refused: "unknown reason" };
  if (state === "limit" ? !STAMP(until) : until !== null) return { refused: "a limit, and only a limit, says until when" };
  if (used !== null && !(Number.isInteger(used) && used >= 0 && used <= 100)) return { refused: "used_pct is 0 to 100" };
  if (!STAMP(input.read_at) || input.read_at - now > SKEW_MS) return { refused: "read_at is not a past time" };
  return { row: { place, family, state, until: until === null ? null : Math.min(until, now + LIMIT_MAX_MS), reason, used_pct: used, read_at: Math.min(input.read_at, now) } };
}

/** The one redacted status line a turn leaves (agent-turn.mjs publicLine): fixed words only. */
export const STATUS_LINE = /^(?:NAMED STOP \[MAC_ONLY\] The turn was handed back to her Mac|(?:done|refused|idle|retry)(?: [A-Z0-9_]{1,50})?(?: lane=(?:claude_seat|codex_seat|agy_claude|agy_gemini|claude_api|none) cred=(?:oauth|api_key|none|unknown)(?: output=(?:\d{1,3}|none))?)?)$/;
export const TURN_AGENTS = Object.freeze(["simone", "noelle"]);
const TURN_KEYS = ["place", "agent", "line", "skipped", "run_id"];

export function checkTurn(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { refused: "not a turn" };
  if (Object.keys(input).some((k) => !TURN_KEYS.includes(k))) return { refused: "a field this table does not hold" };
  const { place, agent, line } = input;
  const skipped = input.skipped ?? [];
  const runId = input.run_id ?? null;
  if (!PLACES.includes(place) || !TURN_AGENTS.includes(agent)) return { refused: "unknown place or agent" };
  if (typeof line !== "string" || !STATUS_LINE.test(line)) return { refused: "not the redacted status line" };
  if (!Array.isArray(skipped) || skipped.length > 8 || skipped.some((f) => !FAMILIES.includes(f) && !PLANS.includes(f))) return { refused: "skipped names sign-in families" };
  if (runId !== null && !(typeof runId === "string" && /^\d{1,20}$/.test(runId))) return { refused: "run_id is a run number" };
  return { turn: { place, agent, line, skipped: [...new Set(skipped)].join(","), run_id: runId } };
}
