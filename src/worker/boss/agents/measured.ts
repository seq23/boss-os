/**
 * AGENTS MEASURED, THE READER (her words 11 Dec 2026: "a green OK with no output shows amber").
 *
 * One read for the Agents page: every seat on the Team roster (the same `employees` query the roster uses,
 * on/off from the business map), what it owes (`employees.owes`), what its duties' runs made this window
 * (alarms/kendra.ts `runsFor`, every executor), its last brief-gate self-test (`agent_test_scores`) and the trace
 * of its newest run. Rules are in src/shared/boss/agents/measured.mjs; a read that fails is "not read".
 */
import type { Env } from "../env";
import { runsFor } from "../alarms/kendra";
import { BUSINESS_MAP } from "@shared/boss/businessMap.mjs";
import { DAY_MS, WINDOW_DAYS, cleanTrace, scoreCell, seatList, seatVerdict, type OwedItem, type MRun } from "@shared/boss/agents/measured.mjs";

export interface Trace {
  duty: string; duty_name: string; started_at: number | null; finished_at: number | null; verdict: string;
  steps: { count: number; names: string[] } | null; outputs: { count: number | null; refs: string[] } | null;
}

const verdictOf = (outcome: string, n: number | null): string =>
  outcome !== "ok" ? "failed" : n === null ? "OK, output not said" : n === 0 ? "OK, made nothing" : "OK";

/** The newest run of one duty, with its steps and outputs where the run recorded them. */
export async function traceFor(env: Env, d: any): Promise<Trace | null> {
  const base = { duty: d.id, duty_name: d.name };
  if (d.executor === "agent") {
    const t = await env.DB.prepare(
      `SELECT t.id, t.started_at, t.finished_at, t.status FROM audit_log a JOIN tasks t ON t.id = json_extract(a.detail, '$.task_id')
        WHERE a.entity_type = 'standing_duty' AND a.entity_id = ? AND a.action = 'materialised' ORDER BY a.ts DESC LIMIT 1`,
    ).bind(d.id).first<any>();
    if (!t) return null;
    const { results } = await env.DB.prepare(`SELECT event FROM task_events WHERE task_id = ? ORDER BY ts LIMIT 200`).bind(t.id).all<{ event: string }>();
    const names = (results ?? []).map((r) => r.event);
    const runs = await runsFor(env, { ...d, output_since: Number(t.started_at ?? 0) - 1 } as any);
    const n = runs[0]?.output_count ?? null;
    const outcome = t.status === "failed" || t.status === "cancelled" ? "failed" : "ok";
    const done = t.status === "done" || outcome === "failed";
    return {
      ...base, started_at: t.started_at ?? null, finished_at: t.finished_at ?? null,
      verdict: done ? verdictOf(outcome, n) : `still ${String(t.status).replace(/_/g, " ")}`,
      steps: names.length ? { count: names.length, names: [...new Set(names)].slice(0, 20) } : null,
      outputs: done ? { count: n, refs: [`task:${t.id}`] } : null,
    };
  }
  if (d.executor === "worker") {
    const a = await env.DB.prepare(
      `SELECT ts, detail FROM audit_log WHERE entity_type = 'standing_duty' AND entity_id = ? AND action = 'ran_in_worker' ORDER BY ts DESC LIMIT 1`,
    ).bind(d.id).first<{ ts: number; detail: string }>();
    if (!a) return null;
    let n: number | null = null;
    try { const v = JSON.parse(a.detail)?.written; n = Number.isFinite(Number(v)) ? Number(v) : null; } catch { n = null; }
    return { ...base, started_at: null, finished_at: a.ts, verdict: verdictOf("ok", n), steps: null, outputs: { count: n, refs: [] } };
  }
  const r = await env.DB.prepare(
    `SELECT started_at, finished_at, outcome, output_count, steps, outputs FROM duty_runs WHERE duty_id = ? ORDER BY finished_at DESC LIMIT 1`,
  ).bind(d.id).first<any>();
  if (!r) return null;
  const made = cleanTrace(r.outputs, "refs");
  return {
    ...base, started_at: r.started_at ?? null, finished_at: r.finished_at, verdict: verdictOf(r.outcome, r.output_count ?? null),
    steps: cleanTrace(r.steps, "names"),
    outputs: r.output_count === null && !made ? null : { count: r.output_count ?? made?.count ?? null, refs: made?.refs ?? [] },
  };
}

export async function measuredSeats(env: Env, now = Date.now()) {
  const [people, duties, scores] = await Promise.all([
    env.DB.prepare(`SELECT id, name, role, charter, owes FROM employees WHERE lifecycle NOT IN ('retired','merged') ORDER BY name`).all<any>(),
    env.DB.prepare(`SELECT id, name, employee_id, executor, created_at, suspended, removed_at, weekdays, output_metric, output_floor, output_runs FROM standing_duties`).all<any>(),
    env.DB.prepare(
      `SELECT s.employee_id, s.agent, s.ok, s.total, s.scored_at, s.rows FROM agent_test_scores s
        WHERE s.scored_at = (SELECT max(scored_at) FROM agent_test_scores x WHERE x.employee_id = s.employee_id)`,
    ).all<any>().catch(() => ({ results: null as any[] | null })),
  ]);
  const dutyById = new Map((duties.results ?? []).map((d: any) => [d.id, d]));
  const scoreBy = scores.results ? new Map(scores.results.map((s: any) => [s.employee_id, s])) : null;
  const seats = seatList(people.results ?? [], (BUSINESS_MAP as any).agents ?? []);

  const out = [];
  for (const s of seats) {
    const score = s.id && scoreBy ? scoreBy.get(s.id) ?? null : null;
    const row: any = { ...s, test: scoreBy ? scoreCell(score, now) : { color: "not read", text: "scores could not be read" }, test_rows: safeRows(score?.rows), trace: null };
    if (!s.here) { out.push({ ...row, verdict: { color: "not read", why: `runs in ${s.system === "west-peek-os" ? "West Peek OS" : s.system}, not read here`, made: null, owed: null, items: [] } }); continue; }
    if (s.status !== "live") { out.push({ ...row, verdict: { color: "paused", why: `${s.status} on the business map, so not measured`, made: null, owed: null, items: [] } }); continue; }
    const items: { item: OwedItem; duty: any; runs: MRun[] | null }[] = [];
    for (const item of s.owes ?? []) {
      const d = dutyById.get(item.duty) ?? null;
      let runs: MRun[] | null = null;
      if (d) {
        try { runs = await runsFor(env, { ...d, output_since: now - WINDOW_DAYS[item.per] * DAY_MS } as any); } catch { runs = null; }
      }
      items.push({ item, duty: d, runs });
    }
    row.verdict = seatVerdict({ owes: s.owes, items, now });
    // The trace is the newest run among the duties it owes.
    let best: Trace | null = null;
    for (const { duty } of items) {
      if (!duty) continue;
      try {
        const t = await traceFor(env, duty);
        if (t && (!best || Number(t.finished_at ?? 0) > Number(best.finished_at ?? 0))) best = t;
      } catch { /* one unreadable duty leaves the trace to the others */ }
    }
    row.trace = best;
    out.push(row);
  }
  return out;
}

function safeRows(raw: unknown): { name: string; ok: boolean; want: string; got: string }[] | null {
  if (typeof raw !== "string") return null;
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v.slice(0, 10) : null; } catch { return null; }
}
