/**
 * THE MODEL LEDGER'S RULES (model plan draft 3; her words 4 Dec 2026: "claude api fallback is last resort but cap
 * it"; Cloudflare overages up to $10 a month are fine, ruling 30 Nov 2026). Pure: the Worker (models/ledger.ts), the
 * Mac's ledger client (scripts/ops/lib/model-ledger.mjs) and the vault's credit gate all read these.
 *
 * - The Claude API month is the plan's credit month, in Central (America/Chicago), never UTC: it starts at local
 *   midnight on chains.json `claudeApiCap.cycleStartDay` (the 27th: the billing page shows the credit renewing on the
 *   26th or 27th, and the later day means the cap never starts afresh before the credit does). Warn at chains.json `claudeApiCap.warnCents` (one Notices line a month), stop at `stopCents`.
 * - The stop is enforced only once the coordinator turns `claude_api_cap_enforced` on (after reading her real
 *   Console balance). The ledger records and warns either way; a ledger that cannot be read refuses either way.
 * - Workers AI: 10,000 neurons a UTC day free per account, then $0.011 per 1,000 (Cloudflare pricing). Both accounts'
 *   overage counts toward her $10; past it the main account's lane stops and one Notices line goes out that day.
 */
import { CHAINS, CLAUDE_API_CAP, LANE_IDS, claudeApiCents } from "./chains.mjs";

export { claudeApiCents };

export const LEDGER_TZ = "America/Chicago";
export const CAP_SETTING = "claude_api_cap_enforced";
/**
 * Her monthly budget, in whole dollars, as a Boss OS setting (her ask 6 Dec 2026: a cap change is one
 * setting, never a code change): `PUT /api/boss/system/settings/claude_api_cap_dollars` with "300".
 * The warn line sits the same distance below it as chains.json's default ($50). Missing, unreadable,
 * under $1 or over CAP_DOLLARS_MAX -> chains.json's default (a typo never lifts the stop).
 */
export const CAP_DOLLARS_SETTING = "claude_api_cap_dollars";
export const CAP_DOLLARS_MAX = 500;
export function capFromSetting(value) {
  const d = value === null || value === undefined || String(value).trim() === "" ? NaN : Number(value);
  if (!Number.isFinite(d) || d < 1 || d > CAP_DOLLARS_MAX) {
    return { stopCents: CLAUDE_API_CAP.stopCents, warnCents: CLAUDE_API_CAP.warnCents, capFrom: "default" };
  }
  const stopCents = Math.round(d * 100);
  return { stopCents, warnCents: Math.max(0, stopCents - (CLAUDE_API_CAP.stopCents - CLAUDE_API_CAP.warnCents)), capFrom: "setting" };
}
export const CLOUDFLARE_OVERAGE_CAP_CENTS = 1000;
export const WORKERS_AI_FREE_NEURONS_PER_DAY = 10_000;
/** $0.011 per 1,000 neurons = 0.0011 cents a neuron. */
export const NEURON_CENTS = 0.0011;
/** A credit run that started on the key but reported no cost is counted at $1, never as free. */
export const UNKNOWN_RUN_CENTS = 100;
/** Offline, the last total Boss OS gave is trusted this long; older, the API lane refuses. */
export const OFFLINE_TRUST_MS = 6 * 3_600_000;
export const CLOUDFLARE_ACCOUNTS = Object.freeze(["main", "cf2"]);
export const LEDGER_SOURCES = Object.freeze(["worker", "any-model", "ai-run", "talk", "network-os"]);

const parts = (now) => Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
  timeZone: LEDGER_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", weekday: "short", hourCycle: "h23",
}).formatToParts(new Date(now)).map((p) => [p.type, p.value]));

/**
 * "YYYY-MM", the Claude API credit month, in Central: named for the month it starts in. With cycleStartDay 27,
 * 27 Nov 00:00 to 26 Dec 23:59 is "2026-11". Every month has a 27th, so no month is skipped.
 */
export function ledgerMonth(now = Date.now()) {
  const p = parts(now);
  let y = Number(p.year), m = Number(p.month);
  if (Number(p.day) < CLAUDE_API_CAP.cycleStartDay) { m -= 1; if (m === 0) { m = 12; y -= 1; } }
  return `${y}-${String(m).padStart(2, "0")}`;
}
/** "the 27th": the day the Claude API credit month starts again. */
const renewDay = () => { const d = CLAUDE_API_CAP.cycleStartDay; const s = d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"; return `the ${d}${s}`; };
/** "YYYY-MM-DD" in Central. */
export function ledgerDay(now = Date.now()) { const p = parts(now); return `${p.year}-${p.month}-${p.day}`; }
/** Hour (0-23) and weekday ("Mon") in Central. */
export function centralClock(now = Date.now()) { const p = parts(now); return { hour: Number(p.hour), weekday: p.weekday }; }

const dollars = (cents) => `$${(Math.max(0, Number(cents) || 0) / 100).toFixed(2)}`;

/**
 * May a claude_api call go out? `totalCents` null means the ledger could not be read: refused, switch or no switch.
 * Returns { allow, warn, stop, line }: `stop` is the named stop's code when refused.
 */
export function capDecision({ totalCents, enforced, stopCents = CLAUDE_API_CAP.stopCents, warnCents = CLAUDE_API_CAP.warnCents }) {
  if (totalCents === null || totalCents === undefined || !Number.isFinite(Number(totalCents))) {
    return { allow: false, warn: false, stop: "CLAUDE_API_LEDGER_UNREAD", line: "NAMED STOP [CLAUDE_API_LEDGER_UNREAD] the Claude API ledger could not be read, so no API call goes out" };
  }
  const total = Number(totalCents);
  const warn = total >= warnCents;
  if (enforced && total >= stopCents) {
    return { allow: false, warn, stop: CLAUDE_API_CAP.stop, line: `NAMED STOP [${CLAUDE_API_CAP.stop}] the Claude API has used ${dollars(total)} of its ${dollars(stopCents)} this credit month; it stays off until ${renewDay()}` };
  }
  return { allow: true, warn, stop: null, line: `Claude API this credit month: ${dollars(total)} of ${dollars(stopCents)}${enforced ? "" : " (cap not switched on yet)"}` };
}

/** The once-a-month Notices line at the warn mark. One sentence (Done for you keeps the first). */
export function claudeApiWarnLine(month, totalCents, stopCents = CLAUDE_API_CAP.stopCents) {
  return { key: `claude-api:warn:${month}`, text: `The Claude API has used ${dollars(totalCents)} of its ${dollars(stopCents)} this credit month; it stops by itself at ${dollars(stopCents)} until it renews on ${renewDay()}.` };
}

/** Workers AI overage in cents for one account's { "YYYY-MM-DD": neurons }. */
export function workersAiOverageCents(neuronsByDay) {
  return Object.values(neuronsByDay ?? {}).reduce((s, n) => s + Math.max(0, Number(n) - WORKERS_AI_FREE_NEURONS_PER_DAY) * NEURON_CENTS, 0);
}

/** The Notices line when both accounts' overage passes $10 this month, naming each account's share. */
export function cloudflareOverageLine(month, byAccount) {
  const total = Object.values(byAccount).reduce((s, c) => s + c, 0);
  const each = CLOUDFLARE_ACCOUNTS.filter((a) => a in byAccount).map((a) => `${a === "main" ? "main account" : "second account"} ${dollars(byAccount[a])}`).join(", ");
  return { key: `cloudflare-ai:over:${month}`, text: `Workers AI went past the $10 a month you allowed: ${dollars(total)} so far (${each}), so the main account's Workers AI lane is off until the 1st.` };
}

/** ai-run's usage-log engines, as chain lanes. agy runs are logged as "agy:<model>" (agy:gemini-4-neon-high). */
const ENGINE_LANES = { "claude-credit": "claude_api", claude: "claude_seat", "claude-override": "claude_seat", codex: "codex_seat" };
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
  const l = engine.startsWith("agy:") ? agyLane(engine.slice(4)) : ENGINE_LANES[engine];
  return l && LANE_IDS.includes(l) ? l : null;
}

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
  const lanes = [...byLane.entries()].sort((a, b) => sum(b[1]) - sum(a[1])).map(([lane, ks]) => `${lane} ${ks.join(", ")}`).join("; ");
  return { key: "model-usage:week", text: `Models last week: ${total} calls, ${api} of them reached the Claude API (${lanes}).` };
}
const sum = (parts) => parts.reduce((s, p) => s + Number(p.split(" ").pop()), 0);
