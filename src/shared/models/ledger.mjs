/**
 * THE MODEL LEDGER'S RULES (model plan draft 3; her words 4 Dec 2026: "claude api fallback is last resort but cap
 * it"; Cloudflare $30 a month at most for everything, ruling 1 Jan 2027). Pure: the Worker (models/ledger.ts), the
 * Mac's ledger client (scripts/ops/lib/model-ledger.mjs) and the vault's credit gate all read these.
 *
 * - The Claude API is a two-key pool (chains.json `claudeApiPool`, her ask 9 Dec 2026). Each key has its own cap and
 *   its own credit month, in Central (America/Chicago), never UTC: a month starts at local midnight on the key's
 *   `cycleStartDay` (her own key: the 27th, the later of the two days the billing page shows, so the cap never starts
 *   afresh before the credit does). Warn at the key's `warnCents` (one Notices line a month), stop at `stopCents`.
 * - A scope (boss-os, west-peek) uses the keys in its `order`. When its first key is at its cap or out of credit it
 *   moves to the next key it holds: CLAUDE_API_KEY_FAILOVER, a named stop written to the ledger. A key the scope does
 *   not hold (Boss OS never holds the West Peek key) is CLAUDE_API_KEY_UNREACHABLE, never a call on it.
 * - The stop always holds: no setting turns it off. `claude_api_cap_dollars` moves the figure (whole dollars, 1 to
 *   500), a missing or unreadable setting means the default, and a ledger that cannot be read refuses. Reaching the
 *   stop writes one Notices line that month. Nothing here ever reloads or raises anything.
 * - Workers AI: 10,000 neurons a UTC day free per account, then $0.011 per 1,000 (Cloudflare pricing). Both accounts'
 *   overage counts toward her $25 of usage; past it the main account's lane stops and one Notices line goes out that day.
 */
import { CHAINS, CLAUDE_API_POOL, LANE_IDS, POOL_KEY_IDS, claudeApiCents, poolKey } from "./chains.mjs";

export { claudeApiCents };

export const LEDGER_TZ = "America/Chicago";
/**
 * Her monthly budget, in whole dollars, as a Boss OS setting (her ask 6 Dec 2026: a cap change is one
 * setting, never a code change): `PUT /api/boss/system/settings/claude_api_cap_dollars` with "300".
 * The warn line sits the same distance below it as chains.json's default ($50). Missing, unreadable,
 * under $1 or over CAP_DOLLARS_MAX -> chains.json's default (a typo never lifts the stop).
 */
export const CAP_DOLLARS_SETTING = poolKey("seq").dollarsSetting;
export const CAP_DOLLARS_MAX = poolKey("seq").maxDollars;
/** Each pool key's own budget setting (the West Peek key: claude_api_cap_dollars_westpeek, at most its $100 credit). */
export const CAP_DOLLARS_SETTINGS = Object.freeze(Object.fromEntries(POOL_KEY_IDS.map((id) => [poolKey(id).dollarsSetting, id])));
export function capFromSetting(value, key = "seq") {
  const k = poolKey(key);
  const d = value === null || value === undefined || String(value).trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(d) || d < 1 || d > k.maxDollars) {
    return { stopCents: k.stopCents, warnCents: k.warnCents, capFrom: "default" };
  }
  const stopCents = Math.round(d * 100);
  return { stopCents, warnCents: Math.max(0, stopCents - (k.stopCents - k.warnCents)), capFrom: "setting" };
}
/** Her ruling 1 Jan 2027: $30 a month for everything on Cloudflare, the $5 Workers Paid plan inside it (domain names are separate). */
export const CLOUDFLARE_BUDGET_CENTS = 3000;
export const CLOUDFLARE_PLAN_CENTS = 500;
/** What the budget leaves for per-use charges, both accounts together: at or past it our optional Cloudflare work stops. */
export const CLOUDFLARE_OVERAGE_CAP_CENTS = CLOUDFLARE_BUDGET_CENTS - CLOUDFLARE_PLAN_CENTS;
/** The day of the month the bill period starts (read by hand on 1 Jan 2027: the period then running began on 12 Dec). */
export const CLOUDFLARE_BILL_DAY = 12;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The bill month `now` falls in, in UTC days as Cloudflare counts them: { first, last, today, days, daysDone, label }. */
export function cloudflareCycle(now = Date.now()) {
  const d = new Date(now);
  const month = d.getUTCMonth() - (d.getUTCDate() < CLOUDFLARE_BILL_DAY ? 1 : 0);
  const start = Date.UTC(d.getUTCFullYear(), month, CLOUDFLARE_BILL_DAY);
  const end = Date.UTC(d.getUTCFullYear(), month + 1, CLOUDFLARE_BILL_DAY) - 86_400_000;
  const day = (t) => new Date(t).toISOString().slice(0, 10);
  const short = (t) => `${new Date(t).getUTCDate()} ${MONTHS[new Date(t).getUTCMonth()]}`;
  return {
    first: day(start), last: day(end), today: day(d.getTime()),
    days: Math.round((end - start) / 86_400_000) + 1,
    daysDone: Math.floor((d.getTime() - start) / 86_400_000),
    label: `${short(start)} to ${short(end)}`,
  };
}
export const WORKERS_AI_FREE_NEURONS_PER_DAY = 10_000;
/** $0.011 per 1,000 neurons = 0.0011 cents a neuron. */
export const NEURON_CENTS = 0.0011;
/** A credit run that started on the key but reported no cost is counted at $1, never as free. */
export const UNKNOWN_RUN_CENTS = 100;
/** Offline, the last total Boss OS gave is trusted this long; older, the API lane refuses. */
export const OFFLINE_TRUST_MS = 6 * 3_600_000;
export const LEDGER_SOURCES = Object.freeze(["worker", "any-model", "ai-run", "talk", "network-os", "west-peek"]);

const parts = (now) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
  timeZone: LEDGER_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short", hourCycle: "h23",
}).formatToParts(new Date(now)).map((p) => [p.type, p.value]));

/**
 * "YYYY-MM", one key's Claude API credit month, in Central: named for the month it starts in. With cycleStartDay 27,
 * 27 Nov 00:00 to 26 Dec 23:59 is "2026-11". Every month has a 27th (and a 9th), so no month is skipped.
 */
export function ledgerMonth(now = Date.now(), key = "seq") {
  const start = poolKey(key).cycleStartDay;
  const p = parts(now);
  let y = Number(p.year), m = Number(p.month);
  if (Number(p.day) < start) { m -= 1; if (m === 0) { m = 12; y -= 1; } }
  return `${y}-${String(m).padStart(2, "0")}`;
}
/** "the 27th": the day a key's Claude API credit month starts again. */
const renewDay = (key = "seq") => { const d = poolKey(key).cycleStartDay; const s = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"; return `the ${d}${s}`; };
/** "YYYY-MM-DD" in Central. */
export function ledgerDay(now = Date.now()) { const p = parts(now); return `${p.year}-${p.month}-${p.day}`; }
/** Hour (0-23) and weekday ("Mon") in Central. */
export function centralClock(now = Date.now()) { const p = parts(now); return { hour: Number(p.hour), weekday: p.weekday }; }

const dollars = (cents) => `$${(Math.max(0, Number(cents) || 0) / 100).toFixed(2)}`;

/** "the Claude API" for her own key, "the West Peek Claude API key" for the other: the words a stop line uses. */
const keyName = (key) => (key === "seq" ? "the Claude API" : `the ${key === "westpeek" ? "West Peek" : key} Claude API key`);
const cap1 = (t) => t[0].toUpperCase() + t.slice(1);

/**
 * May a claude_api call go out on one key? `totalCents` null means its ledger could not be read: refused. So is a
 * total at or past `stopCents`, and `creditOut` (Anthropic said this key's credit is used up this month, a ledger
 * row): the API itself would refuse. Returns { allow, warn, stop, line, key }: `stop` is the named stop when refused.
 */
export function capDecision({ totalCents, key = "seq", creditOut = false, stopCents = poolKey(key).stopCents, warnCents = poolKey(key).warnCents }) {
  const name = keyName(key);
  if (totalCents === null || totalCents === undefined || !Number.isFinite(Number(totalCents))) {
    return { allow: false, warn: false, key, stop: "CLAUDE_API_LEDGER_UNREAD", line: `NAMED STOP [CLAUDE_API_LEDGER_UNREAD] the ledger for ${name} could not be read, so no API call goes out on it` };
  }
  const total = Number(totalCents);
  const warn = total >= warnCents;
  if (creditOut === true) {
    return { allow: false, warn, key, stop: CLAUDE_API_POOL.creditStop, line: `NAMED STOP [${CLAUDE_API_POOL.creditStop}] Anthropic says ${name} has no credit left this month (${dollars(total)} counted); it stays off until ${renewDay(key)}` };
  }
  if (total >= stopCents) {
    return { allow: false, warn, key, stop: CLAUDE_API_POOL.stop, line: `NAMED STOP [${CLAUDE_API_POOL.stop}] ${name} has used ${dollars(total)} of its ${dollars(stopCents)} this credit month; it stays off until ${renewDay(key)}` };
  }
  return { allow: true, warn, key, stop: null, line: `${cap1(name)} this credit month: ${dollars(total)} of ${dollars(stopCents)}` };
}

/**
 * Which key a scope's claude_api call goes out on. `decisions` is { keyId: capDecision } for the keys read; a key
 * missing from it counts as unread (refused). Walks the scope's order: the first key the scope holds and capDecision
 * allows is used. Using any key but the first is CLAUDE_API_KEY_FAILOVER (allowed, named, for the ledger); a key the
 * scope does not hold is CLAUDE_API_KEY_UNREACHABLE and never used. No key allowed: refused with the first key's stop.
 * An unknown scope is refused: a caller never silently gets another scope's order.
 */
/** Keys a scope may reach only while her emergency switch is on (chains.json claudeApiPool.emergencyOnly). */
export function emergencyOnlyKeys(scope) {
  const e = CLAUDE_API_POOL.emergencyOnly;
  return (e && Object.hasOwn(e.scopes ?? {}, String(scope))) ? e.scopes[scope] : [];
}

/** Is her emergency switch on at `now`? The setting is the epoch ms it runs until; unset, unreadable or past = off. */
export function emergencyOn(value, now = Date.now()) {
  const until = Number(value);
  return Number.isFinite(until) && until > now;
}

export function poolDecision({ scope, decisions, emergency = false }) {
  const order = Object.hasOwn(CLAUDE_API_POOL.order, String(scope)) ? CLAUDE_API_POOL.order[scope] : null;
  if (!order) return { allow: false, key: null, stop: "CLAUDE_API_UNKNOWN_SCOPE", line: `NAMED STOP [CLAUDE_API_UNKNOWN_SCOPE] ${String(scope)} is not a scope in chains.json claudeApiPool`, failover: null, unreachable: [], keys: {} };
  const keys = {};
  const unreachable = [];
  let chosen = null;
  for (const id of order) {
    if (!poolKey(id).heldBy.includes(scope)) { unreachable.push(id); continue; }
    if (!emergency && emergencyOnlyKeys(scope).includes(id)) { unreachable.push(id); continue; }
    const d = decisions?.[id] ?? capDecision({ totalCents: null, key: id });
    keys[id] = d;
    if (d.allow && !chosen) chosen = id;
  }
  const first = order[0];
  const firstD = keys[first] ?? null;
  const gone = unreachable.length ? `; ${unreachable.map(keyName).join(" and ")} is not held by ${scope} (${CLAUDE_API_POOL.unreachable})` : "";
  if (!chosen) {
    const lead = firstD ?? Object.values(keys)[0] ?? capDecision({ totalCents: null, key: first });
    const others = Object.values(keys).filter((d) => d !== lead).map((d) => d.line).join("; ");
    return { allow: false, key: null, stop: lead.stop, line: `${lead.line}${others ? `; ${others}` : ""}${gone}, so no API call goes out`, failover: null, unreachable, keys };
  }
  const d = keys[chosen];
  if (chosen === first) return { allow: true, key: chosen, stop: null, line: d.line, failover: null, unreachable, keys };
  const why = firstD ? firstD.stop : CLAUDE_API_POOL.unreachable;
  const line = `NAMED STOP [${CLAUDE_API_POOL.failover}] ${keyName(first)} is off (${why}), so this call goes out on ${keyName(chosen)} (${d.line[0].toLowerCase()}${d.line.slice(1)})`;
  return { allow: true, key: chosen, stop: CLAUDE_API_POOL.failover, line, failover: { from: first, to: chosen, why }, unreachable, keys };
}

/** The once-a-month Notices line at a key's warn mark. One sentence (Done for you keeps the first). */
export function claudeApiWarnLine(month, totalCents, stopCents, key = "seq") {
  const stop = stopCents ?? poolKey(key).stopCents;
  return { key: key === "seq" ? `claude-api:warn:${month}` : `claude-api:warn:${key}:${month}`, text: `${cap1(keyName(key))} has used ${dollars(totalCents)} of its ${dollars(stop)} this credit month; it stops by itself at ${dollars(stop)} until it renews on ${renewDay(key)}.` };
}

/** The once-a-month Notices line when a key first refuses at its cap. One sentence. */
export function claudeApiStopLine(month, totalCents, stopCents, key = "seq") {
  const stop = stopCents ?? poolKey(key).stopCents;
  return { key: key === "seq" ? `claude-api:stop:${month}` : `claude-api:stop:${key}:${month}`, text: `${cap1(keyName(key))} has used ${dollars(totalCents)}, so it has stopped at its ${dollars(stop)} cap and no more calls go out on it until ${renewDay(key)}.` };
}

/** Workers AI overage in cents for one account's { "YYYY-MM-DD": neurons }. */
export function workersAiOverageCents(neuronsByDay) {
  return Object.values(neuronsByDay ?? {}).reduce((s, n) => s + Math.max(0, Number(n) - WORKERS_AI_FREE_NEURONS_PER_DAY) * NEURON_CENTS, 0);
}

/** The Notices line, once a bill month, when both accounts' charges reach what the budget leaves. */
export function cloudflareBudgetLine(cycle, cents) {
  return { key: `cloudflare:over:${cycle.first}`, text: `Cloudflare is at or heading past your ${dollars(CLOUDFLARE_BUDGET_CENTS)} for ${cycle.label}: ${dollars(cents + CLOUDFLARE_PLAN_CENTS)} with the ${dollars(CLOUDFLARE_PLAN_CENTS)} plan, so Boss OS's own extra Workers AI lane is off (live sites, files and databases are not touched).` };
}

/** ai-run's usage-log engines, as chain lanes. agy runs are logged as "agy:<model>" (agy:gemini-4-neon-high). */
const ENGINE_LANES = { "claude-credit": "claude_api", claude: "claude_seat", "claude-override": "claude_seat", "claude-wp": "wp_claude_seat", codex: "codex_seat" };
/**
 * A `claude` line can be West Peek's Claude too, the same signs seq-bin's night-repair reads: the login under
 * ~/.claude-wp, or a caller's token from the two seq-bin callers that hand ai-run West Peek's plan token (the partner
 * repair and the scooter-watch tail). Never counted as her seat.
 */
const WP_TOKEN_CALLERS = new Set(["night-repair-partner", "scooter-watch-run-fix.sh"]);
const onWestPeekSeat = ({ seat, caller }) => seat === "login:west-peek" || (seat === "caller-token" && WP_TOKEN_CALLERS.has(caller));
/** agy's model groups (chains.json lanes.*.agyGroup): Gemini models are one allowance, Claude and GPT the other. */
const agyLane = (model) => (/^gemini-/.test(model) ? "agy_gemini" : /^(claude-|gpt-)/.test(model) ? "agy_claude" : null);

/** One ai-run usage-log line → { at, fields } or null. */
export function parseAiRunLine(line) {
  const cols = String(line ?? "").split("\t");
  const when = Date.parse((cols[0] ?? "").replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  if (!Number.isFinite(when)) return null;
  const fields = Object.fromEntries(cols.slice(1).map((c) => { const i = c.indexOf("="); return i > 0 ? [c.slice(0, i), c.slice(i + 1)] : null; }).filter(Boolean));
  return fields.engine ? { at: when, fields } : null;
}

/** Spend in cents of a credit-run line: its reported cost, $1 when it ran on the key with no cost, null when it never started. */
export function aiRunLineCents(fields) {
  if (fields.engine !== "claude-credit" || !("cost_usd" in fields)) return null;
  const usd = Number(fields.cost_usd);
  if (fields.cost_usd !== "unknown" && Number.isFinite(usd) && usd >= 0) return { cents: Math.ceil(usd * 10_000) / 100, known: true };
  return { cents: UNKNOWN_RUN_CENTS, known: false };
}

/** The lane an ai-run line ran on, or null for an engine the plan does not name. */
export function aiRunLineLane(fields) {
  const engine = String(fields.engine ?? "");
  let l = engine.startsWith("agy:") ? agyLane(engine.slice(4)) : ENGINE_LANES[engine];
  if (l === "claude_seat" && onWestPeekSeat(fields)) l = "wp_claude_seat";
  return l && LANE_IDS.includes(l) ? l : null;
}

/** Lanes the Monday line names in words; the rest read as their chain lane id. */
const LANE_WORDS = { wp_claude_seat: "West Peek's Claude" };

/**
 * The Monday usage line from { lane, kind, calls } rows of the last 7 days. One sentence.
 * Kinds are chain kinds ("3") or ai-run roles ("worker"); both read plainly.
 */
export function weeklyUsageLine(rows) {
  const list = (rows ?? []).filter((r) => Number(r.calls) > 0);
  if (!list.length) return { key: "model-usage:week", text: "Models last week: no calls were recorded by any lane, so the usage count itself needs a look." };
  const total = list.reduce((s, r) => s + Number(r.calls), 0);
  const api = list.filter((r) => r.lane === "claude_api").reduce((s, r) => s + Number(r.calls), 0);
  const kindName = (k) => (CHAINS.kinds[k]?.name ? `kind ${k}` : k);
  const byLane = new Map();
  for (const r of list) byLane.set(r.lane, [...(byLane.get(r.lane) ?? []), `${kindName(r.kind)} ${r.calls}`]);
  const lanes = [...byLane.entries()].sort((a, b) => sum(b[1]) - sum(a[1])).map(([lane, ks]) => `${LANE_WORDS[lane] ?? lane} ${ks.join(", ")}`).join("; ");
  return { key: "model-usage:week", text: `Models last week: ${total} calls, ${api} of them reached the Claude API (${lanes}).` };
}
const sum = (parts) => parts.reduce((s, p) => s + Number(p.split(" ").pop()), 0);
