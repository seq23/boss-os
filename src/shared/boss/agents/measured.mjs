/**
 * AGENTS MEASURED (her words 11 Dec 2026: "Agents measured: each agent gets a job description, a scored test set
 * and a trace of every run; a green OK with no output shows amber.")
 *
 * Pure rules, shared by the Worker (GET /api/employees/measured), the Agents page and the Mac scripts:
 *
 * - The job description is the seat's charter plus `employees.owes` (migration 0408): what it owes, per day,
 *   week or month, each item tied to the standing duty whose runs deliver it.
 * - What it made is read from that duty's runs (alarms/kendra.ts `runsFor`, every executor). A run that ended
 *   OK with 0 outputs is AMBER, never green; a run whose output is unknown (no OUTPUT line) is amber too.
 * - A seat with no source data is "not read", never 0 and never green (Rule 0).
 * - The test set (scripts/ops/agent-tests/<agent>.json) is a SELF-TEST OF THE BRIEF GATE, never a score of the agent:
 *   its cases are briefs typed into the file, and scripts/ops/agent-tests/score.mjs asks ~/bin/pov-gates.mjs whether it
 *   lets the right ones run. No agent runs, so it cannot move when a seat gets worse. The seat is judged by what it
 *   made against what it owes (seatVerdict) alone; the self-test is never counted there and never shown green.
 * - The trace of a Mac run comes from its own log: `STEP <name>` and `MADE <id or link>` lines, read by
 *   scripts/ops/duty-ran.mjs with `traceFromLog`.
 */

export const DAY_MS = 86_400_000;
/** How far back each period is measured. */
export const WINDOW_DAYS = { day: 7, week: 7, month: 31 };
/** A self-test older than this is shown as stale (score.mjs is run by hand on the Mac; Simone's Monday weekly learn names every stale, failing or missing set). */
export const SCORE_STALE_DAYS = 8;
/** At most this many step names and output refs are kept per run. */
export const TRACE_CAP = 20;

const PERIODS = new Set(["day", "week", "month"]);

/** Parse `employees.owes`. Anything unreadable is null ("not read"), never an empty list that reads as "owes nothing". */
export function parseOwes(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  let list;
  try { list = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const x of list) {
    const count = Number(x?.count);
    if (typeof x?.duty !== "string" || !x.duty || typeof x?.what !== "string" || !PERIODS.has(x?.per) || !Number.isInteger(count) || count < 1) return null;
    out.push({ duty: x.duty, what: x.what, per: x.per, count });
  }
  return out.length ? out : null;
}

/** The days of the window (ms start of each 24h slice, oldest first) that a duty with these weekdays (0=Sun) runs on. */
function dueDays(windowStart, now, weekdays) {
  const days = [];
  for (let t = windowStart; t + DAY_MS <= now + 1; t += DAY_MS) {
    const wd = new Date(t).getUTCDay();
    if (!weekdays?.length || weekdays.includes(wd)) days.push(t);
  }
  return days;
}

/**
 * How many deliveries an owed item was due in its window. A duty created inside the window owes only from its
 * first day; a suspended duty owes nothing (it is paused, and the seat is not blamed for it).
 */
export function owedIn(item, duty, now) {
  if (!duty || duty.suspended === 1 || duty.removed_at) return 0;
  const windowStart = now - WINDOW_DAYS[item.per] * DAY_MS;
  const from = Math.max(windowStart, Number(duty.created_at) || windowStart);
  if (item.per !== "day") return from > windowStart + DAY_MS ? 0 : item.count;
  let weekdays = null;
  try { weekdays = typeof duty.weekdays === "string" ? JSON.parse(duty.weekdays) : duty.weekdays ?? null; } catch { weekdays = null; }
  return dueDays(from, now, Array.isArray(weekdays) ? weekdays : null).length * item.count;
}

/**
 * What one owed item's runs add up to. A failed run that was redone (a later run of the same duty, inside one
 * period of `per`, finished OK and made at least 1) counts as `redone`, not `failed`: the work owed for that
 * period was delivered (12 Dec 2026, Kendra red for a 1 Dec read that was re-run and delivered on 12 Dec).
 */
export function tallyRuns(runs, per) {
  const t = { runs: 0, made: 0, ok_zero: 0, unknown: 0, failed: 0, redone: 0 };
  const span = ({ day: 1, week: 7, month: 31 }[per] ?? 0) * DAY_MS;
  const goodAt = (runs ?? []).filter((r) => r.outcome === "ok" && Number(r.output_count) >= 1 && Number.isFinite(Number(r.finished_at))).map((r) => Number(r.finished_at));
  for (const r of runs ?? []) {
    t.runs++;
    if (r.outcome !== "ok") {
      const at = Number(r.finished_at);
      if (span && Number.isFinite(at) && goodAt.some((g) => g > at && g - at <= span)) t.redone++;
      else t.failed++;
      continue;
    }
    if (r.output_count === null || r.output_count === undefined) t.unknown++;
    else if (Number(r.output_count) >= 1) t.made++;
    else t.ok_zero++;
  }
  return t;
}

/**
 * One owed item's colour. A daily item may be one short (today's run can still be due): that is the margin,
 * and it is written on the item, never hidden.
 */
export function itemVerdict(item, owed, t) {
  // The runs are judged first: a paused or new duty that still ran and made nothing is amber, not "nothing due".
  if (t.failed > 0) return { color: "red", why: `${t.failed} run${t.failed === 1 ? "" : "s"} failed` };
  if (t.ok_zero > 0) return { color: "amber", why: `${t.ok_zero} run${t.ok_zero === 1 ? "" : "s"} said OK and made nothing` };
  if (t.unknown > 0) return { color: "amber", why: `${t.unknown} run${t.unknown === 1 ? "" : "s"} said OK without saying what it made` };
  if (owed === 0) return { color: "paused", why: t.made ? `made ${t.made}; its duty is paused or new, so nothing was due` : "its duty is paused or new, so nothing was due" };
  if (t.runs === 0) return { color: "red", why: `no run in the window, ${owed} due` };
  const allowance = item.per === "day" ? 1 : 0;
  if (t.made < owed - allowance) return { color: "amber", why: `made ${t.made} of ${owed} owed` };
  const redo = t.redone ? `; ${t.redone} failed run${t.redone === 1 ? " was" : "s were"} redone` : "";
  return { color: "green", why: (t.made < owed ? `made ${t.made} of ${owed}; today's run may still be due` : `made ${t.made} of ${owed} owed`) + redo };
}

const RANK = { red: 3, amber: 2, green: 1, paused: 0 };

/**
 * The seat's line on the Agents page. `reads` is null when the seat's runs could not be read at all.
 * items: [{ item, duty, runs }] with `runs` null when that duty's runs were not read.
 */
export function seatVerdict({ owes, items, now }) {
  if (!owes) return { color: "not read", why: "no job description with owed outputs yet", made: null, owed: null, items: [] };
  const lines = [];
  let made = 0, owed = 0, readAny = false;
  for (const { item, duty, runs } of items) {
    if (!duty) { lines.push({ ...item, color: "not read", why: `duty ${item.duty} is not on the schedule`, made: null, owed: null }); continue; }
    if (runs === null || runs === undefined) { lines.push({ ...item, color: "not read", why: "its runs could not be read", made: null, owed: null }); continue; }
    readAny = true;
    const o = owedIn(item, duty, now);
    const t = tallyRuns(runs, item.per);
    const v = itemVerdict(item, o, t);
    made += t.made; owed += o;
    lines.push({ ...item, ...t, owed: o, color: v.color, why: v.why });
  }
  if (!readAny) return { color: "not read", why: "none of its duties' runs could be read", made: null, owed: null, items: lines };
  const worst = lines.filter((l) => l.color in RANK).sort((a, b) => RANK[b.color] - RANK[a.color])[0];
  const unread = lines.some((l) => l.color === "not read");
  let color = worst?.color === "paused" ? "paused" : worst?.color ?? "not read";
  // A seat with an unread item is never shown green: part of its work is unseen.
  if (color === "green" && unread) color = "amber";
  const why = worst && worst.color !== "green" ? `${worst.what}: ${worst.why}` : unread ? "part of its work could not be read" : `made ${made} of ${owed} owed`;
  return { color, why, made, owed, items: lines };
}

/** The gate self-test cell: none is "not read"; an old one or a miss is amber; a full pass is quiet, never green, as it says nothing of the seat's own work. */
export function scoreCell(score, now) {
  if (!score || !Number.isFinite(Number(score.total)) || Number(score.total) < 1) return { color: "not read", text: "not run yet" };
  const ok = Number(score.ok), total = Number(score.total);
  const days = Math.floor((now - Number(score.scored_at)) / DAY_MS);
  const text = `${ok}/${total} typed examples judged right; no agent ran`;
  if (!Number.isFinite(days) || days > SCORE_STALE_DAYS) return { color: "amber", text: `${text}, stale (${Number.isFinite(days) ? days : "?"} days old)` };
  return { color: ok === total ? "paused" : "amber", text };
}

/**
 * The seats the page lists: every Boss OS employee not retired or merged (the same query the Team screen's
 * roster uses), with on/off from the business map; then the map's agents that are not on this roster
 * (they run in another system, so their runs are "not read" here).
 */
export function seatList(roster, mapAgents) {
  const byName = new Map((mapAgents ?? []).map((a) => [String(a.name ?? "").toLowerCase(), a]));
  const seen = new Set();
  const seats = (roster ?? []).map((e) => {
    const m = byName.get(String(e.name ?? "").toLowerCase());
    if (m) seen.add(String(m.name).toLowerCase());
    const status = m ? m.status : "live";
    return { id: e.id, name: e.name, role: e.role, charter: e.charter ?? "", owes: parseOwes(e.owes), status, here: true };
  });
  for (const a of mapAgents ?? []) {
    const k = String(a.name ?? "").toLowerCase();
    if (!k || seen.has(k)) continue;
    seats.push({ id: null, name: a.name, role: a.role ?? "", charter: "", owes: null, status: a.status, here: false, system: a.system ?? "west-peek-os" });
  }
  return seats;
}

const STEP_RE = /^STEP ([^\n]{1,80})$/;
const MADE_RE = /^MADE ([^\s]{1,300})$/;

/**
 * A Mac run's trace, from its own log: `STEP <name>` per step or tool call, `MADE <id or link>` per output.
 * No such line = null ("not read"), never a zero.
 */
export function traceFromLog(text) {
  const steps = [], made = [];
  for (const line of String(text ?? "").split("\n")) {
    const s = STEP_RE.exec(line.trimEnd());
    if (s) { steps.push(s[1].trim()); continue; }
    const m = MADE_RE.exec(line.trimEnd());
    if (m) made.push(m[1]);
  }
  return {
    steps: steps.length ? { count: steps.length, names: [...new Set(steps)].slice(0, TRACE_CAP) } : null,
    outputs: made.length ? { count: made.length, refs: made.slice(0, TRACE_CAP) } : null,
  };
}

/** Clean a client-sent trace part: anything malformed is dropped to null, never trusted. */
export function cleanTrace(v, key) {
  if (v === null || v === undefined) return null;
  let o = v;
  if (typeof v === "string") { try { o = JSON.parse(v); } catch { return null; } }
  const list = Array.isArray(o?.[key]) ? o[key] : null;
  const count = Number(o?.count);
  if (!list || !Number.isInteger(count) || count < list.length || count > 1_000_000) return null;
  const items = list.filter((x) => typeof x === "string" && x.length > 0 && x.length <= 300).slice(0, TRACE_CAP);
  if (items.length !== Math.min(list.length, TRACE_CAP)) return null;
  return { count, [key]: items };
}
