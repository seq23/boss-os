#!/usr/bin/env node
/**
 * THE RUN AND COST LOG, IN THE CLOUD (the owner's yes to the 16 Dec 2026 operating map, build step 5: "a run and cost
 * log in both OSes: minutes saved per agent, with a daily total in the morning email").
 *
 * Every morning at 05:45 Central (GitHub job `.github/workflows/job-run-log.yml`, Schedule row `run-log`, fired by the
 * Worker clock), one short block in the morning email: yesterday's duty runs per agent, the Claude API spend tied to
 * each, and the minutes of her time those runs saved, then a total line first.
 *
 *   - Runs: `duty_runs` in the last 24 hours, by the duty's owner (`standing_duties.employee_id` → `employees.name`).
 *   - Cost: `claude_api_ledger.cents` in the last 24 hours. A row is tied to an agent when its `caller` is one of that
 *     agent's duty ids or scripts (`task_input.$.local_job`, with or without its extension); the rest is shown as
 *     "not tied to an agent", never dropped. Most runs use plan seats or free lanes, so $0.00 is the usual answer.
 *   - Minutes saved: per duty, the estimate in `src/shared/boss/agents/minutesSaved.json`, counted once for each duty
 *     that ran ok at least once. Said as an estimate; the count of duties with no estimate is in the total line.
 *
 * Reads only. Each of the two parts is read or says "not read: <why>", never a quiet zero. RULE 0: prints
 * `OUTPUT <n> parts read (<m> not read)`. Nothing read at all is NAMED STOP [RUN_LOG_NOTHING_READ].
 *
 *   node scripts/ops/run-log.mjs [--dry]
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SECTION = "run_log";
export const TITLE = "⏱ Runs, cost and time saved yesterday";
const DAY = 86_400_000;
const MAX_AGENTS = 8;

export class Stop extends Error { constructor(code, s, exit = 2) { super(`NAMED STOP [${code}] ${s}`); this.exit = exit; } }

export function loadEstimates(path = new URL("../../src/shared/boss/agents/minutesSaved.json", import.meta.url)) {
  return JSON.parse(readFileSync(path, "utf8")).duties ?? {};
}

const strip = (s) => String(s ?? "").trim().replace(/\.(mjs|js|sh|ts)$/, "");
export const money = (cents) => `$${(Math.round(Number(cents) || 0) / 100).toFixed(2)}`;
export function minutesText(m) {
  const n = Math.round(m);
  if (n < 60) return `${n} min`;
  const h = Math.floor(n / 60), r = n % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

/**
 * Per agent: `{ agents: [{owner, runs, failed, cents, minutes}], total: {...}, untiedCents, unestimated }`. Pure.
 * `runs` rows: {duty_id, local_job, outcome, owner}. `spend` rows: {caller, cents}.
 */
export function tally({ runs = [], spend = [], estimates = {} } = {}) {
  const byOwner = new Map();
  const dutyOwner = new Map();
  const okDuties = new Map();
  const seenDuties = new Set();
  for (const r of runs) {
    if (!r?.duty_id) continue;
    const owner = r.owner || "No owner";
    const a = byOwner.get(owner) ?? { owner, runs: 0, failed: 0, cents: 0, minutes: 0 };
    a.runs++;
    if (r.outcome !== "ok") a.failed++;
    else okDuties.set(r.duty_id, owner);
    byOwner.set(owner, a);
    seenDuties.add(r.duty_id);
    dutyOwner.set(r.duty_id, owner);
    if (r.local_job) dutyOwner.set(strip(r.local_job), owner);
  }
  for (const [duty, owner] of okDuties) {
    const est = Number(estimates[duty]?.minutes);
    if (Number.isFinite(est) && est > 0) byOwner.get(owner).minutes += est;
  }
  let untiedCents = 0;
  for (const s of spend) {
    const c = Number(s?.cents) || 0;
    const owner = dutyOwner.get(String(s?.caller ?? "")) ?? dutyOwner.get(strip(s?.caller));
    if (owner && byOwner.has(owner)) byOwner.get(owner).cents += c; else untiedCents += c;
  }
  const agents = [...byOwner.values()].sort((a, b) => b.minutes - a.minutes || b.runs - a.runs || a.owner.localeCompare(b.owner));
  const total = agents.reduce((t, a) => ({ runs: t.runs + a.runs, failed: t.failed + a.failed, cents: t.cents + a.cents, minutes: t.minutes + a.minutes }), { runs: 0, failed: 0, cents: untiedCents, minutes: 0 });
  const unestimated = [...seenDuties].filter((d) => !(Number(estimates[d]?.minutes) > 0)).length;
  return { agents, total, untiedCents, unestimated };
}

/** The block's lines. `runs`/`spend` are arrays, or null with their `<part>Error`. Pure. Returns `{ lines, read, unread }`. */
export function logLines({ runs = null, runsError = null, spend = null, spendError = null, estimates = {} } = {}) {
  let read = 0, unread = 0;
  if (runs) read++; else unread++;
  if (spend) read++; else unread++;
  const t = tally({ runs: runs ?? [], spend: spend ?? [], estimates });
  const lines = [];
  const runPart = runs
    ? `${t.total.runs} duty run${t.total.runs === 1 ? "" : "s"}${t.total.failed ? ` (${t.total.failed} failed)` : ""}`
    : `runs not read (${runsError ?? "no answer"})`;
  const costPart = spend ? `${money(t.total.cents)} Claude API spend` : `spend not read (${spendError ?? "no answer"})`;
  const minPart = runs
    ? `about ${minutesText(t.total.minutes)} of your time saved (estimate${t.unestimated ? `; ${t.unestimated} dut${t.unestimated === 1 ? "y has" : "ies have"} no estimate yet` : ""})`
    : "time saved not read";
  lines.push(`Yesterday: ${runPart}, ${costPart}, ${minPart}.`);
  if (runs) {
    for (const a of t.agents.slice(0, MAX_AGENTS)) {
      lines.push(`${a.owner}: ${a.runs} run${a.runs === 1 ? "" : "s"}${a.failed ? ` (${a.failed} failed)` : ""}${spend ? `, ${money(a.cents)}` : ""}${a.minutes ? `, about ${minutesText(a.minutes)} saved` : ""}.`);
    }
    if (t.agents.length > MAX_AGENTS) lines.push(`And ${t.agents.length - MAX_AGENTS} more agents.`);
  }
  if (spend && t.untiedCents > 0) lines.push(`Not tied to an agent: ${money(t.untiedCents)} of Claude API spend.`);
  return { lines, read, unread };
}

/** Reads yesterday's runs and spend from the production database `boss-os` (as weekly-learn.mjs does). */
export async function readAll({ env = process.env, now = Date.now(), fetchImpl = fetch } = {}) {
  const { d1Query, macContext } = await import("./lib/scorecard-readers.mjs");
  const mctx = { ...macContext({ env, now }), fetch: fetchImpl };
  const since = now - DAY;
  const part = async (sql) => {
    try { return { rows: await d1Query(mctx, "boss-os", sql) }; } catch (e) { return { error: String(e?.message ?? e).slice(0, 160) }; }
  };
  const [r, s] = await Promise.all([
    part(`SELECT r.duty_id, r.outcome, json_extract(s.task_input, '$.local_job') AS local_job, e.name AS owner
            FROM duty_runs r JOIN standing_duties s ON s.id = r.duty_id LEFT JOIN employees e ON e.id = s.employee_id
           WHERE r.finished_at >= ${since}`),
    part(`SELECT caller, SUM(cents) AS cents FROM claude_api_ledger WHERE at >= ${since} GROUP BY caller`),
  ]);
  return { runs: r.rows ?? null, runsError: r.error ?? null, spend: s.rows ?? null, spendError: s.error ?? null };
}

export async function run({ env = process.env, now = Date.now(), fetchImpl = fetch, dry = false, reads = readAll, estimates = loadEstimates(), write } = {}) {
  const got = await reads({ env, now, fetchImpl });
  const out = logLines({ ...got, estimates });
  if (!out.read) throw new Stop("RUN_LOG_NOTHING_READ", `not one of the ${out.unread} parts could be read`);
  if (!dry) {
    const writer = write ?? (await import("../../src/shared/boss/mail/morning.mjs")).writeMorningSection;
    writer(SECTION, { title: TITLE, lines: out.lines }, { now });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run({ dry: process.argv.includes("--dry") }).then((r) => {
    for (const l of r.lines) console.log(l);
    console.log(`OUTPUT ${r.read} parts read (${r.unread} not read)`);
  }, (e) => { console.error(String(e?.message ?? e)); process.exit(e?.exit ?? 1); });
}
