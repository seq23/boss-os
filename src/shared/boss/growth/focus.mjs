/**
 * NOELLE'S FOCUS SLOTS (coordinator 5 Dec 2026, on her ask "i want her to be an expert in all things growth and do it
 * right herself"). The data is `growthFocus` in src/shared/boss/business-map.json: how many focus slots, how often each
 * focus business is judged, the starting focus and the queue. This file is the short weekly check over that data.
 *
 *   - Focus businesses get Noelle's full week every Sunday (1-2 tests each, finalize's focus rule).
 *   - Every other business is on autopilot and steps in for one week only on a trigger: one of her notes dated in the
 *     last 7 days, a season date within 14 days, a number that moved against last week, or a posting queue that ran
 *     low. A trigger that could not be read is "not read" on the card, never "quiet".
 *   - Every `judgeEveryWeeks` a focus business is judged by a model (kind 1) against its playbook's "good looks like"
 *     and "kill rule": working → autopilot, the slot frees; dead → a changed version gets one more round, and dead
 *     again frees the slot; unclear or no answer → it keeps the slot (fail closed: nothing is dropped on a failed read).
 *   - A freed slot is filled from the head of the queue the same Sunday.
 * The live rotation is a state file on her Mac (~/.boss-os/noelle/weekly/focus-state.json); the map is its start.
 */
import { BUSINESS_MAP } from "../businessMap.mjs";
import { moneyWords } from "./moneyWords.mjs";
import { RECAP_ONLY, NO_GROWTH_WORK } from "./weekly.mjs";

const DAY_MS = 86_400_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const days = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / DAY_MS);

export const NOTE_DAYS = 7, SEASON_DAYS = 14;
/** A number "moved" when it changed by at least this many, and at least this share of last week's value. */
export const MOVE_MIN = 3, MOVE_SHARE = 0.25;
export const VERDICTS = Object.freeze(["working", "dead", "unclear"]);

/** Every key a growth playbook lives under on the map (business or unit). */
function playbookKeys(map) {
  const out = new Set();
  for (const b of map?.businesses ?? []) { if (b.playbook) out.add(b.key); for (const u of b.units ?? []) if (u.playbook) out.add(u.key); }
  return out;
}

/** What is wrong with the map's growthFocus (empty list when it is sound). */
export function focusConfigProblems(map = BUSINESS_MAP) {
  const c = map?.growthFocus;
  if (!c) return ["the map has no growthFocus"];
  const p = [];
  const keys = playbookKeys(map);
  if (!Number.isInteger(c.slots) || c.slots < 1) p.push("slots is not a whole number of 1 or more");
  if (!Number.isInteger(c.judgeEveryWeeks) || c.judgeEveryWeeks < 1) p.push("judgeEveryWeeks is not a whole number of 1 or more");
  if (!Number.isInteger(c.queueLowBelow) || c.queueLowBelow < 1) p.push("queueLowBelow is not a whole number of 1 or more");
  const focus = (c.focus ?? []).map((f) => f?.key);
  if (focus.length > c.slots) p.push(`${focus.length} focus businesses for ${c.slots} slots`);
  for (const f of c.focus ?? []) if (!DAY_RE.test(String(f?.since))) p.push(`${f?.key}: since is not a day`);
  const all = [...focus, ...(c.queue ?? [])];
  for (const k of all) if (!keys.has(k)) p.push(`${k} has no playbook on the map`);
  for (const k of all) if (autopilotOnly(c).includes(k)) p.push(`${k} is autopilot only (her 5 Dec 2026 ruling) and never takes a focus slot or a queue place`);
  if (c.autopilotOnly != null && (!Array.isArray(c.autopilotOnly) || c.autopilotOnly.some((k) => !keys.has(k)))) p.push("autopilotOnly is not a list of playbook keys on the map");
  const dup = all.filter((k, i) => all.indexOf(k) !== i);
  if (dup.length) p.push(`listed twice: ${[...new Set(dup)].join(", ")}`);
  return p;
}

export const FOCUS_CONFIG = Object.freeze(BUSINESS_MAP.growthFocus ?? {});

/** Businesses that are always autopilot (growthFocus.autopilotOnly; her 5 Dec 2026 ruling on Porch & Party and Time-2-Read). */
export function autopilotOnly(config = FOCUS_CONFIG) {
  return Array.isArray(config?.autopilotOnly) ? config.autopilotOnly.map(String) : [];
}

/** The rotation's state: the saved one when it reads, else the map's start. */
export function focusState(saved, config = FOCUS_CONFIG) {
  if (saved && Array.isArray(saved.focus) && Array.isArray(saved.queue)) return { numbers: {}, history: [], ...saved };
  return { focus: (config.focus ?? []).map((f) => ({ key: f.key, since: f.since, versions: f.versions ?? 1 })), queue: [...(config.queue ?? [])], numbers: {}, history: [] };
}

export const isDue = (slot, today, weeks) => DAY_RE.test(String(slot?.since)) && days(slot.since, today) >= weeks * 7;

/** A judge's answer → { verdict, why } or null (prose, an unknown verdict or no reason is not read). */
export function readJudge(text) {
  try {
    const j = JSON.parse(String(text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? "");
    return VERDICTS.includes(j?.verdict) && typeof j.why === "string" && j.why.trim() ? { verdict: j.verdict, why: j.why.trim() } : null;
  } catch { return null; }
}
export const JUDGE_SCHEMA = Object.freeze({ type: "object", required: ["verdict", "why"], properties: { verdict: { enum: [...VERDICTS] }, why: { type: "string" } } });

/** One judged focus slot → { keep, slot, line, event }. */
export function applyVerdict(slot, answer, today) {
  const v = answer?.verdict;
  const why = answer?.why ?? "the judge did not answer";
  if (v === "working") return { keep: false, line: `${slot.key}: working after ${days(slot.since, today)} days, now on autopilot (${why})`, event: "autopilot" };
  if (v === "dead" && slot.versions >= 2) return { keep: false, line: `${slot.key}: still not working after a changed version, back to autopilot; the slot frees (${why})`, event: "dead" };
  if (v === "dead") return { keep: true, slot: { ...slot, since: today, versions: slot.versions + 1 }, line: `${slot.key}: not working, so Noelle changes its version and judges it again in 4 weeks (${why})`, event: "new-version" };
  return { keep: true, slot, line: `${slot.key}: judge ${v === "unclear" ? "unclear" : "not read"}, it keeps its slot (${why})`, event: "kept" };
}

/** Her notes dated in the last NOTE_DAYS days (the dates are the structure of the notes field). */
export function noteTrigger(playbookText, today) {
  const m = /Sequoia's notes[^\n]*\n((?:[ \t]+- .+\n?)*)/i.exec(String(playbookText ?? ""));
  if (!m) return { read: false, why: "the playbook has no notes field" };
  const dated = [...m[1].matchAll(/^[ \t]+-\s*(\d{4}-\d{2}-\d{2})/gm)].map((x) => x[1]).filter((d) => { const n = days(d, today); return n >= 0 && n <= NOTE_DAYS; });
  return { read: true, fired: dated.length ? `her note of ${dated[0]}` : null };
}

/** The season date (from a reading model, kind 3) within SEASON_DAYS days. */
export function seasonTrigger(seasons, key, today) {
  if (!seasons || seasons.error) return { read: false, why: seasons?.error ?? "the season dates were not read" };
  if (!(key in seasons)) return { read: false, why: "the season reader skipped it" };
  const d = seasons[key];
  if (d === null) return { read: true, fired: null };
  if (!DAY_RE.test(String(d))) return { read: false, why: "the season date did not read as a day" };
  const n = days(today, d);
  return { read: true, fired: n >= 0 && n <= SEASON_DAYS ? `season date ${d}` : null };
}

/** Its scoreboard numbers against last week's. → { read, fired, now } (now = this week's numbers, to save). */
export function numberTrigger(summary, last = {}) {
  if (!summary) return { read: false, why: "no scoreboard row" };
  if (summary.paused) return { read: false, why: `paused on the scoreboard` };
  const now = {};
  const names = {};
  // Keyed by measure, not channel: two measures share a channel (requests and money are both "all") and one overwrote the other.
  for (const c of summary.channels ?? []) if (typeof c.value === "number" && !c.unread) {
    now[c.measure] = c.value;
    names[c.measure] = { label: c.label, words: c.kind === "money" ? moneyWords : String };
  }
  if (!Object.keys(now).length) return { read: false, why: "every number on its scoreboard row was not read", now };
  const moved = Object.entries(now).filter(([id, v]) => typeof last[id] === "number" && Math.abs(v - last[id]) >= Math.max(MOVE_MIN, MOVE_SHARE * Math.abs(last[id])))
    .map(([id, v]) => `${names[id].label} ${names[id].words(last[id])} → ${names[id].words(v)}`);
  if (!Object.keys(last).length) return { read: true, fired: null, now, first: true };
  return { read: true, fired: moved.length ? `a number moved: ${moved.join(", ")}` : null, now };
}

/** Its posting queues (Noelle's queue reads): one below `below` fires; a failed read is not read. */
export function queueTrigger(queues, key, below) {
  if (!queues || queues.error) return { read: false, why: queues?.error ?? "the queues were not read" };
  const rows = queues[key];
  if (!rows?.length) return { read: true, fired: null };
  const low = rows.filter((r) => typeof r.value === "number" && !r.unread && r.value < below).map((r) => `${r.channel} has ${r.value} queued`);
  const unread = rows.filter((r) => r.unread);
  if (!low.length && unread.length === rows.length) return { read: false, why: unread[0].unread };
  return { read: true, fired: low.length ? `a queue ran low: ${low.join(", ")}` : null };
}

/**
 * The weekly check. input: { state, config, today, playbooks: { key: { text, held } }, summaries: [{ key, channels }],
 * queues, seasons, judge: async (slot) => { verdict, why } | null }.
 * → { state, run: [{ key, focus, why }], lines, notRead: { key: [why] }, stops }.
 */
export async function weeklyFocusCheck({ state: saved, config = FOCUS_CONFIG, today, playbooks = {}, summaries = [], queues, seasons, judge }) {
  const state = focusState(saved, config);
  const lines = [], stops = [];
  // 0. Autopilot-only businesses never hold a focus slot or a queue place, even in a saved rotation.
  const never = autopilotOnly(config);
  const dropped = [...state.focus.map((f) => f.key), ...state.queue].filter((k) => never.includes(k));
  state.focus = state.focus.filter((f) => !never.includes(f.key));
  state.queue = state.queue.filter((k) => !never.includes(k));
  for (const k of [...new Set(dropped)]) lines.push(`${k}: autopilot only (her 5 Dec 2026 ruling), taken out of the focus rotation`);
  const notRead = {};
  // 1. Judge every focus business whose round is up.
  const kept = [];
  for (const slot of state.focus) {
    if (!isDue(slot, today, config.judgeEveryWeeks)) { kept.push(slot); continue; }
    let answer = null;
    try { answer = await judge(slot); } catch { answer = null; }
    const r = applyVerdict(slot, answer, today);
    lines.push(r.line);
    state.history.push({ day: today, key: slot.key, event: r.event, verdict: answer?.verdict ?? "not read", why: answer?.why ?? null });
    if (r.keep) kept.push(r.slot);
  }
  // 2. Fill freed slots from the head of the queue (a held or unknown business is skipped, and stays queued).
  const skipped = [];
  while (kept.length < config.slots && state.queue.length) {
    const key = state.queue.shift();
    if (kept.some((s) => s.key === key)) continue;
    if (!playbooks[key]?.text || playbooks[key]?.held) { skipped.push(key); continue; }
    kept.push({ key, since: today, versions: 1 });
    lines.push(`${key}: takes a focus slot from the queue`);
    state.history.push({ day: today, key, event: "focus", verdict: null, why: "next in the queue" });
  }
  state.queue.unshift(...skipped);
  if (skipped.length) lines.push(`queue: ${skipped.join(", ")} skipped this week (playbook not read or held)`);
  if (kept.length < config.slots) lines.push(`${config.slots - kept.length} focus slot(s) empty: the queue has nothing ready; Noelle proposes the next business on the card${never.length ? ` (never ${never.join(" or ")})` : ""}`);
  state.focus = kept;
  // 3. Autopilot businesses step in on a trigger.
  const focusKeys = new Set(kept.map((s) => s.key));
  const run = kept.map((s) => ({ key: s.key, focus: true, why: `one of your focus businesses: week ${Math.floor(Math.max(0, days(s.since, today)) / 7) + 1} of ${config.judgeEveryWeeks} before Noelle judges it${s.versions > 1 ? ` (its changed version ${s.versions})` : ""}` }));
  for (const [key, pb] of Object.entries(playbooks)) {
    if (focusKeys.has(key) || pb?.held || !pb?.text || RECAP_ONLY.includes(key) || NO_GROWTH_WORK.includes(key)) continue;
    const reads = [
      ["notes", noteTrigger(pb.text, today)],
      ["season", seasonTrigger(seasons, key, today)],
      ["numbers", numberTrigger(summaries.find((s) => s.key === key), state.numbers[key])],
      ["queues", queueTrigger(queues, key, config.queueLowBelow)],
    ];
    const num = reads[2][1];
    if (num.now && Object.keys(num.now).length) state.numbers[key] = num.now;
    const fired = reads.filter(([, r]) => r.read && r.fired).map(([, r]) => r.fired);
    const unread = reads.filter(([, r]) => !r.read).map(([id, r]) => `${id}: ${r.why}`);
    if (unread.length) notRead[key] = unread;
    if (fired.length) run.push({ key, focus: false, why: `on autopilot, stepped in: ${fired.join("; ")}` });
  }
  if (!run.length) stops.push("NAMED STOP [NO_FOCUS] no focus business and no triggered business this week");
  return { state, run, lines, notRead, stops };
}

/** The card's one focus line for a business this week. */
export function focusLine(entry, notRead = []) {
  if (!entry) return null;
  return `${entry.why}${!entry.focus && notRead.length ? ` (not read: ${notRead.map((x) => x.split(":")[0]).join(", ")})` : ""}`;
}
