/**
 * KENDRA'S ALARMS (owner, 5 Nov 2026: stop "green but did nothing"). The one Systems alert path.
 *
 * An alarm is a row in `system_alarms` (migration 0350), one open row per key, owned by Kendra
 * (emp_continuity, Systems). When it opens she is given ONE repair task through the same admission
 * every repair uses; it closes itself when the condition clears. It reaches the owner's Today only
 * when it is `hers` (a key only she holds) — everything else is the team's to fix.
 *
 * The checks, run on the Worker's hourly tick (`runKendraChecks`), beside duties/staleness.ts:
 *   A. output floors   — a duty below its floor for `output_runs` runs in a row
 *                        ("<job> ran but produced <n> <metric> (needs <floor>)").
 *   B. first-run loops — every duty created after its floor existed gets an Open Loops row
 *                        "Check <job> produced <metric> by <created + 2 days>", owner Kendra, closed by
 *                        its first above-floor run.
 *   G2. stale tasks    — a task "running" for more than twice its usual duration, or two hours with
 *                        no recorded progress, naming its title and seat.
 * G1 (owner-bound email that fails) is read on her Mac (scripts/ops/owner-mail-watch.mjs), because
 * West Peek OS's database is not this Worker's; it raises through POST /api/boss/alarms.
 *
 * The rules are pure, in src/shared/boss/alarms/rules.mjs. This file only reads and writes.
 */
import type { Env } from "../env";
import { cleanText } from "../../../shared/boss/mail/plain.mjs";
import { newId } from "../lib/id";
import { repairTargetFor } from "../../../shared/boss/repoChange/lane.mjs";
import { admitTask } from "../tasks/admit";
import { REPEAT_EVENT } from "../repoChange/repairQueue";
import { logEvent } from "../lib/log";
import {
  KENDRA, floorVerdict, floorAlarmText, CLEAR_NO_FLOOR, firstRunLoop, firstRunMet, usualDuration, staleTaskVerdict, staleTaskText, centralDay,
} from "../../../shared/boss/alarms/rules.mjs";
import { wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { dutyHoldReason } from "../../../shared/boss/schedule/heldDuties.mjs";
import { watchSimone } from "../agents/supervision";
import { runHeartbeatChecks, type HeartbeatResult } from "../agents/heartbeat";
import { checkGithubLane, type LaneProof } from "../agents/laneProof";
import { ringSimoneForStuck } from "../agents/stuckWork";
import { ringForAlerts } from "./alertCards";
import { watchWaitingDrafts } from "../agents/waitingDrafts";
import { snapshotWindowOpensAt, SNAPSHOT_MIN_BYTES } from "../cron/cadence";
import { getSetting, getSettings, setSetting } from "../lib/settings";
import { CONTAINER_KEY } from "../agents/cloud/turns";
import { COPY_SEEN_KEY, COPY_WATCH_KEY } from "../../../shared/boss/simone/memoryCopy.mjs";
import { appendMorningLines } from "../mail/morningSection";

export type AlarmKind = "output_floor" | "stale_task" | "owner_mail";

export interface RaiseInput {
  key: string;
  kind: AlarmKind;
  text: string;
  subject_id?: string | null;
  hers?: boolean;
  /** Who works it; Kendra unless the caller names another desk. */
  owner?: string;
  /** When it started, if the caller knows it began before this row: the age only ever gets older. */
  first_at?: number;
  /**
   * Unset: one repair when the row opens, none for `hers`. False: another open alarm already has the repair.
   * True: ask whenever the row has none, even after it reached her.
   */
  repair?: boolean;
}

export interface Run {
  outcome: "ok" | "failed";
  output_count: number | null;
  finished_at: number;
  /** Passed its own delivery floor by filing "nothing new" with its searches on record (duties/floors.ts). */
  honest_zero?: boolean;
}

const KEY_RE = /^(output|task|mail):[A-Za-z0-9_.#:@ -]{1,200}$/;
export const isAlarmKey = (k: unknown): k is string => typeof k === "string" && KEY_RE.test(k);

/**
 * Raise or refresh one alarm. A key already open is refreshed (its words and `seen`), never doubled;
 * a closed or new key opens a row and gives Kendra one repair task (none for `hers`: she alone can act).
 */
export async function raiseAlarm(env: Env, a: RaiseInput, now = Date.now()): Promise<{ action: "opened" | "kept" | "reopened"; id: string }> {
  if (!isAlarmKey(a.key)) throw new Error(`NAMED STOP [ALARM_KEY] "${a.key}" is not an alarm key`);
  const text = a.text.trim().slice(0, 600);
  const hers = a.hers ? 1 : 0;
  const row = await env.DB.prepare(`SELECT id, status, task_id, first_at FROM system_alarms WHERE alarm_key = ?`).bind(a.key)
    .first<{ id: string; status: string; task_id: string | null; first_at: number }>();
  const facts = { key: a.key, kind: a.kind, text, subject_id: a.subject_id ?? null, at: now };
  if (row?.status === "open") {
    await env.DB.prepare(`UPDATE system_alarms SET text = ?, hers = ?, subject_id = COALESCE(?, subject_id), first_at = COALESCE(MIN(first_at, ?), first_at), last_at = ?, seen = seen + 1 WHERE id = ?`)
      .bind(text, hers, a.subject_id ?? null, a.first_at ?? null, now, row.id).run();
    if (a.repair && !row.task_id) await admitRepair(env, { id: row.id, ...facts, at: Math.min(a.first_at ?? now, row.first_at) });
    return { action: "kept", id: row.id };
  }
  const id = row?.id ?? newId("alm");
  if (row) {
    await env.DB.prepare(
      `UPDATE system_alarms SET status = 'open', text = ?, hers = ?, subject_id = COALESCE(?, subject_id), first_at = ?, last_at = ?, seen = 1, task_id = NULL, closed_at = NULL, closed_reason = NULL WHERE id = ?`,
    ).bind(text, hers, a.subject_id ?? null, a.first_at ?? now, now, id).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO system_alarms (id, alarm_key, kind, owner, subject_id, text, hers, status, first_at, last_at, seen) VALUES (?,?,?,?,?,?,?,'open',?,?,1)`,
    ).bind(id, a.key, a.kind, a.owner ?? KENDRA, a.subject_id ?? null, text, hers, a.first_at ?? now, now).run();
  }
  if (a.repair ?? !hers) await admitRepair(env, { id, ...facts });
  return { action: row ? "reopened" : "opened", id };
}

/** A day for the next run to close the alarm once the repair that took it in has finished. */
export const REFILE_AFTER_MS = 86_400_000;

/**
 * A fault folded into another's repair is not in that builder's prompt, and its alarm keeps that repair's task id, so
 * nothing would ask again. File it again once that repair has finished and the alarm is still open a day on, or at once
 * when the repair was withdrawn by hand (never the fault that repair itself was filed for: that was the withdrawal).
 */
export async function refileFolded(env: Env, now = Date.now()): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT a.id, a.alarm_key, a.kind, a.text, a.subject_id, a.first_at
      FROM system_alarms a JOIN tasks t ON t.id = a.task_id LEFT JOIN repo_changes rc ON rc.task_id = t.id
     WHERE a.status = 'open' AND a.hers = 0
       AND EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.event = ?1 AND json_extract(e.detail, '$.alarm_key') = a.alarm_key)
       AND CASE WHEN t.status = 'cancelled' THEN json_extract(t.input, '$.alarm_key') IS NOT a.alarm_key
                ELSE rc.phase = 'done' AND rc.done_at <= ?2 END
     ORDER BY a.first_at, a.id`)
    .bind(REPEAT_EVENT, now - REFILE_AFTER_MS)
    .all<{ id: string; alarm_key: string; kind: string; text: string; subject_id: string | null; first_at: number }>();
  const filed: string[] = [];
  for (const a of results) {
    if (await admitRepair(env, { id: a.id, key: a.alarm_key, kind: a.kind, text: a.text, subject_id: a.subject_id, at: a.first_at })) filed.push(a.text.slice(0, 140));
  }
  return filed;
}

/** Alarms for a paid Claude read refused for good (router/claudeApi.ts), which opens them without a repair. */
export const REFUSED_READ_KEY = "output:claude-api-refused:";

/** One repair for each refused-read alarm still open at the daily run that has none yet; a refusal since answered is closed. */
export async function fileRefusedReads(env: Env): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT id, alarm_key, kind, text, subject_id, first_at FROM system_alarms
     WHERE status = 'open' AND hers = 0 AND task_id IS NULL AND substr(alarm_key, 1, ?1) = ?2 ORDER BY first_at, id`)
    .bind(REFUSED_READ_KEY.length, REFUSED_READ_KEY)
    .all<{ id: string; alarm_key: string; kind: string; text: string; subject_id: string | null; first_at: number }>();
  const filed: string[] = [];
  for (const a of results) {
    if (await admitRepair(env, { id: a.id, key: a.alarm_key, kind: a.kind, text: a.text, subject_id: a.subject_id, at: a.first_at })) filed.push(a.text.slice(0, 140));
  }
  return filed;
}

/** One repair task for an open alarm, its id kept on the row. A refusal is logged; the row keeps the id it had. */
async function admitRepair(env: Env, a: Parameters<typeof alarmFacts>[0]): Promise<boolean> {
  const { id, text } = a;
  /*
   * THE REPAIR GOES TO DANIELLE'S REPAIR LANE, NEVER A MODEL'S PROSE (7 Nov 2026). Until now the
   * repair was a one-off on Kendra's desk: a free cloud model with no tools and no data, asked to
   * "find why at source". It invented a "Morning System Report: 31 Oct 2026" (a "Task D", a
   * "dev-sandbox-04", "84GB headroom") and ended "Waiting for Partner approval", which put it in her
   * Inbox. Now it is a repo-change repair on Danielle's desk (kind `kendra_alarm` in REPAIR_KINDS):
   * real code, real reads, no plan approval (repairs never wait on her, 25 Oct 2026), one plain
   * line after. The prompt carries the recorded facts and nothing else (`alarmFacts`).
   */
  const facts = alarmFacts(a);
  const target = await alarmRepairTarget(env, a.key);
  const r = await admitTask(env, {
    title: `Fix Kendra's alarm: ${text.replace(/^(?:"?(?:Fix )?Kendra's alarm:\s*)+/i, "").slice(0, 140)}`,
    lane: "ops",
    employee_id: REPAIR_SEAT,
    input: {
      origin: "repair", repair_kind: "kendra_alarm", alarm_id: id, alarm_key: a.key, build_ask: true, repair_target: target,
      prompt: `${target} — Kendra's Systems alarm (${a.kind}). Recorded facts, the only facts:\n${facts}\n` +
        `Find why at source in the code and the live records, and fix it, then let the next run prove it: ` +
        `the alarm closes itself when the condition clears. A floor that is simply wrong is changed on the duty row ` +
        `(standing_duties.output_floor) and in its Schedule row's "output", with the reason. A stuck claim, lock or ` +
        `hung run is cleared, re-run or reaped by you, logged, never put to her. Write only what you read; a value you ` +
        `did not read is "not read: <reason>". Ask her only for money, her own accounts or sign-ins, legal steps, or ` +
        `publishing that cannot be undone.`,
    },
  } as any).catch((err: unknown) => ({ created: false, reason: err instanceof Error ? err.message : String(err) }) as any);
  // A repeat of a queued repair hands back that repair's task: the alarm follows it.
  if (r?.task_id) await env.DB.prepare(`UPDATE system_alarms SET task_id = ? WHERE id = ?`).bind(r.task_id, id).run();
  else console.error(`kendra: the repair for alarm ${a.key} was not admitted (${r?.reason ?? "no reason"})`);
  return Boolean(r?.task_id);
}

/**
 * Where an alarm's repair goes. The alarm is Boss OS's own; one about a failed repo change follows what that
 * change recorded (`repairTargetFor`). Never read from the alarm's words, which quote other repositories.
 */
async function alarmRepairTarget(env: Env, key: string): Promise<string> {
  const failedId = /^task:repair:(.+)$/.exec(key)?.[1];
  if (!failedId) return repairTargetFor();
  const t = await env.DB.prepare(`SELECT error, json_extract(input, '$.repo_change.github_repo') AS repo FROM tasks WHERE id = ?`)
    .bind(failedId).first<{ error: string | null; repo: string | null }>();
  return repairTargetFor({ error: t?.error, githubRepo: t?.repo });
}

/** Danielle's desk: every repair Boss OS opens itself runs there (lane.mjs REPAIR_KINDS). */
export const REPAIR_SEAT = "emp_repo";

/** The alarm's recorded facts, one per line: what the repair is told and what its report may say. Pure. */
export function alarmFacts(a: { id: string; key: string; kind: string; text: string; subject_id: string | null; at: number }): string {
  return [
    `- alarm ${a.id} (${a.kind}), key ${a.key}, opened ${new Date(a.at).toISOString()}`,
    `- what Kendra's check read: ${a.text}`,
    a.subject_id ? `- about: ${a.subject_id}` : null,
  ].filter(Boolean).join("\n");
}

/** Is this task's input one of Kendra's own alarm repairs? Pure. */
export function isKendraRepair(input: unknown): boolean {
  let v: any = input;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return false; } }
  return Boolean(v) && typeof v === "object" && v.origin === "repair" && v.repair_kind === "kendra_alarm";
}

/** Close an open alarm whose condition cleared. Returns whether one was open. */
export async function clearAlarm(env: Env, key: string, reason: string, now = Date.now()): Promise<boolean> {
  const r = await env.DB.prepare(`UPDATE system_alarms SET status = 'closed', closed_at = ?, closed_reason = ? WHERE alarm_key = ? AND status = 'open'`)
    .bind(now, reason.slice(0, 300), key).run();
  return (r.meta.changes ?? 0) > 0;
}

// ─── Reading a duty's runs, whichever way it runs ─────────────────────────────────────────────

interface DutyFloorRow {
  id: string; name: string; executor: string; created_at: number | string | null;
  output_metric: string | null; output_floor: number | null; output_runs: number | null; output_since: number | null;
}

const MAX_RUNS = 12;

/*
 * WHAT AN AGENT DUTY DELIVERED (8 Nov 2026, alarm output:duty_exec_intel). The agent branch used to
 * score a done task by `tasks.output`, which only the cloud completion paths write. Every agent duty is
 * dispatched to a seat and finishes through POST /backends/report, which closes the task and never
 * writes `output` — so the morning report, delivered at 06:15 Central both days, scored 0 two runs in
 * a row and raised a false alarm (and the four other agent duties would have followed). A run's real
 * output is the rows it wrote into the table its task declares in `input.delivers`, the one contract
 * duties/deliverReport.ts guards on. Each statement is STATIC so validate:sql EXPLAINs it against the
 * real schema (an interpolated table name is skipped by that validator). Bounded by `output_since`,
 * grouped by task. scripts/validate/duties-deliver-somewhere.mjs check 11 fails the build when a
 * floored agent duty declares a key this map does not hold.
 */
export const DELIVERY_CENSUS = {
  executive_reports:
    `SELECT task_id, COUNT(*) AS n FROM executive_reports WHERE task_id IS NOT NULL AND status <> 'failed' AND generated_at >= ? GROUP BY task_id`,
  practice_week:
    `SELECT task_id, COUNT(*) AS n FROM practice_week WHERE task_id IS NOT NULL AND status <> 'failed' AND generated_at >= ? GROUP BY task_id`,
  sourcing_candidates:
    `SELECT r.task_id AS task_id, COUNT(*) AS n FROM sourcing_candidates x JOIN backend_runs r ON r.id = x.run_id WHERE x.updated_at >= ? GROUP BY r.task_id`,
  link_prospects:
    `SELECT r.task_id AS task_id, COUNT(*) AS n FROM link_prospects x JOIN backend_runs r ON r.id = x.run_id WHERE x.updated_at >= ? GROUP BY r.task_id`,
  tool_suggestions:
    `SELECT r.task_id AS task_id, COUNT(*) AS n FROM tool_suggestions x JOIN backend_runs r ON r.id = x.run_id WHERE x.updated_at >= ? GROUP BY r.task_id`,
  quality_reads:
    `SELECT task_id, COUNT(*) AS n FROM quality_reads WHERE task_id IS NOT NULL AND at >= ? GROUP BY task_id`,
} as const;
export type DeliveryKey = keyof typeof DELIVERY_CENSUS;

/** Rows delivered per task into one declared table since the floor was set. */
async function deliveredByTask(env: Env, key: DeliveryKey, since: number): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare(DELIVERY_CENSUS[key]).bind(since).all<{ task_id: string | null; n: number }>();
  const m = new Map<string, number>();
  for (const r of results ?? []) if (r.task_id) m.set(r.task_id, Number(r.n) || 0);
  return m;
}

/**
 * HONEST ZEROS (16 Nov 2026, alarm output:duty_brokerage_sourcing). A sourcing run may deliver no
 * row and still pass its floor check (`honestNothingNew`, duties/floors.ts) when it files its
 * searches and the firms it turned down; that check is kept in `delivery_measures` with
 * `measured.nothing_new`. Without this read Kendra scored two such runs 0 and raised a false alarm.
 * Static, bound by deliverable and `output_since`, newest first: a task's FIRST row is its newest check.
 */
const HONEST_ZEROS = `SELECT task_id, pass, measured FROM delivery_measures WHERE deliverable = ? AND at >= ? AND task_id IS NOT NULL ORDER BY at DESC LIMIT 200`;

async function honestZeroTasks(env: Env, key: string, since: number): Promise<Set<string>> {
  const { results } = await env.DB.prepare(HONEST_ZEROS).bind(key, since).all<{ task_id: string; pass: number; measured: string | null }>();
  const seen = new Set<string>();
  const honest = new Set<string>();
  for (const r of results ?? []) {
    if (seen.has(r.task_id)) continue;
    seen.add(r.task_id);
    let nothingNew = false;
    try { nothingNew = Boolean(JSON.parse(r.measured ?? "{}")?.nothing_new); } catch { nothingNew = false; }
    if (Number(r.pass) === 1 && nothingNew) honest.add(r.task_id);
  }
  return honest;
}

/**
 * The duty's runs since its floor was set, newest first. A Mac or cloud job reports through
 * /duties/ran (duty_runs.output_count, from its OUTPUT line). A Worker reader's run is its
 * `ran_in_worker` audit row (the rows it wrote). An agent duty's run is the task it materialised:
 * done counts the rows it delivered into the table its task declares (`delivers`, DELIVERY_CENSUS),
 * failed is a failed run, still open is not judged yet.
 */
export async function runsFor(env: Env, d: DutyFloorRow): Promise<Run[]> {
  const since = Number(d.output_since ?? 0);
  if (d.executor === "worker") {
    const { results } = await env.DB.prepare(
      `SELECT ts, detail FROM audit_log WHERE entity_type = 'standing_duty' AND entity_id = ? AND action = 'ran_in_worker' AND ts >= ? ORDER BY ts DESC LIMIT ?`,
    ).bind(d.id, since, MAX_RUNS).all<{ ts: number; detail: string }>();
    return (results ?? []).map((r) => {
      let written: number | null = null;
      try { const v = JSON.parse(r.detail)?.written; written = Number.isFinite(Number(v)) ? Number(v) : null; } catch { written = null; }
      return { outcome: "ok", output_count: written, finished_at: r.ts };
    });
  }
  if (d.executor === "agent") {
    const { results } = await env.DB.prepare(
      `SELECT a.ts, t.id AS task_id, t.status, t.output, json_extract(t.input, '$.delivers') AS delivers
         FROM audit_log a JOIN tasks t ON t.id = json_extract(a.detail, '$.task_id')
        WHERE a.entity_type = 'standing_duty' AND a.entity_id = ? AND a.action = 'materialised' AND a.ts >= ?
        ORDER BY a.ts DESC LIMIT ?`,
    ).bind(d.id, since, MAX_RUNS).all<{ ts: number; task_id: string; status: string; output: string | null; delivers: string | null }>();
    // ONE grouped read per delivery table this duty's runs declare, not one per run.
    const delivered = new Map<string, Map<string, number>>();
    const honest = new Map<string, Set<string>>();
    for (const r of results ?? []) {
      if (r.status !== "done" || !r.delivers || !(r.delivers in DELIVERY_CENSUS) || delivered.has(r.delivers)) continue;
      delivered.set(r.delivers, await deliveredByTask(env, r.delivers as DeliveryKey, since));
      honest.set(r.delivers, await honestZeroTasks(env, r.delivers, since));
    }
    const out: Run[] = [];
    for (const r of results ?? []) {
      if (r.status === "failed" || r.status === "cancelled") out.push({ outcome: "failed", output_count: 0, finished_at: r.ts });
      else if (r.status === "done") {
        const census = r.delivers ? delivered.get(r.delivers) : undefined;
        // A declared delivery table is the truth: a done task with no row delivered nothing and still scores 0.
        // Only a task that declares no table the census holds falls back to the cloud path's `tasks.output`.
        const n = census ? (census.get(r.task_id) ?? 0) : (r.output && r.output.trim() ? 1 : 0);
        // A zero whose own floor check passed on an honest "nothing new" record is not low.
        const honestZero = n === 0 && !!r.delivers && !!honest.get(r.delivers)?.has(r.task_id);
        out.push(honestZero ? { outcome: "ok", output_count: 0, finished_at: r.ts, honest_zero: true } : { outcome: "ok", output_count: n, finished_at: r.ts });
      }
      // queued / running / awaiting approval: not finished, so not judged — and not a reason to stop counting.
    }
    return out;
  }
  // A run that says nothing was owed, and made nothing. With a minimum, it is not a run of the work: neither low nor the
  // proof that clears. With no minimum it is the honest zero itself, so it is read, as 0, and it clears.
  const nothingOwed = `(outcome = 'ok' AND owed_count IS 0 AND COALESCE(output_count, 0) = 0)`;
  const { results } = await env.DB.prepare(
    `SELECT outcome, CASE WHEN ${nothingOwed} THEN 0 ELSE output_count END AS output_count, finished_at
       FROM duty_runs WHERE duty_id = ? AND finished_at >= ?
       ${Number(d.output_floor) > 0 ? `AND NOT ${nothingOwed}` : ""} ORDER BY finished_at DESC LIMIT ?`,
  ).bind(d.id, since, MAX_RUNS).all<Run>();
  return results ?? [];
}

/** A job's first-run row: opened until a run answers it, closed by that run. `met`: how it was answered, or null. */
async function firstRunRow(env: Env, loop: ReturnType<typeof firstRunLoop>, met: string | null, now: number): Promise<"opened" | "closed" | null> {
  const existing = await env.DB.prepare(`SELECT id, status FROM owner_open_loops WHERE source_key = ?`).bind(loop.source_key).first<{ id: string; status: string }>();
  if (!existing && met === null) {
    await env.DB.prepare(
      `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, created_at, updated_at)
       VALUES (?,?,?,?,?,?,'personal','not_finished','open','agent_report',?,?,?)`,
    ).bind(newId("olp"), loop.title, loop.finish_line, loop.next_step, loop.owner, loop.next_date, loop.source_key, now, now).run();
    return "opened";
  }
  if (existing?.status !== "open" || met === null) return null;
  await env.DB.prepare(`UPDATE owner_open_loops SET status = 'closed', closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ?`)
    .bind(met, now, now, existing.id).run();
  return "closed";
}

const createdMs = (v: number | string | null): number => {
  const n = typeof v === "number" ? v : Date.parse(String(v ?? ""));
  return Number.isFinite(n) ? n : NaN;
};

// ─── The hourly checks ───────────────────────────────────────────────────────────────────────

export interface KendraResult {
  duties: number;
  floors: { opened: string[]; kept: string[]; cleared: string[] };
  first_run: { opened: string[]; closed: string[] };
  stale: { opened: string[]; kept: string[]; cleared: string[]; repairs?: number; held?: number };
  running: number;
  morning?: MorningVerdict | "not read";
  vault?: VaultVerdict | "not read";
  simone?: "ran" | "early" | "off" | "red" | "not read";
  beats?: HeartbeatResult | "not read";
  /** The weekly proof of the GitHub lane for a sleeping Mac (laneProof.ts). */
  laneProof?: LaneProof;
}

// ─── C. The morning email that did not go ────────────────────────────────────────────────────

/** From this Central hour a morning email that has not gone is said out loud: the 07:50 safety tick has had its turn. */
export const MORNING_MISSING_FROM_HOUR = 9;
export const MORNING_ALARM_KEY = "mail:morning-email";
export type MorningVerdict = "sent" | "early" | "told" | "already told";

/**
 * THE MORNING EMAIL CAN NEVER GO MISSING SILENTLY (owner, 13 Nov 2026: on 10 Nov both ticks ended
 * "send refused" and nothing told her). Read HERE, on the Worker's hourly tick, because it shares
 * nothing with what failed: not the GitHub runner, not the email's builder, not its plain-words gate.
 * "Sent" is the day's own mark (`morning_digests.sent_at`, written by the run after the send) or a
 * digest in the sent log since midnight. Not sent by 09:00 Central: Kendra's alarm opens (ONE repair
 * for Danielle) and ONE notice a day is written, which her Mac's drain sends as an alarm email
 * (`morning_missing`, scripts/ops/task-notices.mjs). The email itself is sent by the next tick of
 * job-your-day.yml that works (09:30, 12:30); the alarm closes when it has gone.
 */
export async function morningEmailCheck(env: Env, now = Date.now()): Promise<MorningVerdict> {
  const day = centralDay(now);
  const hour = wallClock(now).h;
  const marked = await env.DB.prepare(`SELECT sent_at FROM morning_digests WHERE day = ?`).bind(day).first<{ sent_at: number | null }>();
  const mailed = marked?.sent_at != null || (await env.DB
    .prepare(`SELECT 1 AS x FROM boss_sent_mail WHERE layout = 'digest' AND delivery_state = 'sent' AND sent_at >= ? LIMIT 1`)
    .bind(now - (hour + 1) * 3600_000).first<{ x: number }>()) != null;
  if (mailed) {
    // It went after all: the notice still held for Simone is overtaken, so nothing says later that it did not.
    await env.DB.prepare(`UPDATE boss_task_notices SET sent_at = ? WHERE task_id = ? AND kind = 'morning_missing' AND sent_at IS NULL`)
      .bind(now, `morning-${day}`).run();
    await clearAlarm(env, MORNING_ALARM_KEY, "the morning email went", now);
    return "sent";
  }
  if (hour < MORNING_MISSING_FROM_HOUR) return "early";
  await raiseAlarm(env, {
    key: MORNING_ALARM_KEY, kind: "owner_mail", subject_id: day,
    text: `Simone's morning email for ${day} had not been sent by ${hour}:00 Central (no sent mark on the day's morning and no digest in the sent log). Read the job's private log (job-your-day.yml, scripts/ops/your-day.mjs), fix the cause at source, and let its next tick send it`,
  }, now);
  const noticeKey = `morning-${day}`;
  const told = await env.DB.prepare(`SELECT id FROM boss_task_notices WHERE task_id = ? AND kind = 'morning_missing' LIMIT 1`).bind(noticeKey).first<{ id: string }>();
  if (told) return "already told";
  const body = [
    // Each part says something new (23 Nov 2026 live read: "What happened" repeated line 1 word for word,
    // and "as soon as it works" was said twice).
    `What broke: By ${hour <= 12 ? hour : hour - 12} ${hour < 12 ? "am" : "pm"} it still had not been sent.`,
    "What was lost: Nothing. Today's decisions, deals and briefing are on your Today page in Boss OS.",
    "What is being done: Danielle has a repair job for it, and the email is tried again later this morning and at midday.",
  ].join("\n");
  await env.DB.prepare(
    `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Kendra','morning_missing',?,?,?,1)`,
  ).bind(newId("tnt"), noticeKey, "Your morning email did not go out today", body, now).run();
  return "told";
}

/** The last 50 done tasks of one title, or of one intake kind: each one's WORK time (finish minus the newest claim, else the start). */
const USUAL_BY_TITLE = `SELECT t.finished_at - COALESCE((SELECT MAX(r.claimed_at) FROM backend_runs r WHERE r.task_id = t.id), t.started_at) AS ms
  FROM tasks t WHERE t.status = 'done' AND t.title = ? AND t.started_at IS NOT NULL AND t.finished_at IS NOT NULL
  ORDER BY t.finished_at DESC LIMIT 50`;
const USUAL_BY_KIND = `SELECT t.finished_at - COALESCE((SELECT MAX(r.claimed_at) FROM backend_runs r WHERE r.task_id = t.id), t.started_at) AS ms
  FROM tasks t WHERE t.status = 'done' AND COALESCE(t.intake_kind, '') = ? AND t.started_at IS NOT NULL AND t.finished_at IS NOT NULL
  ORDER BY t.finished_at DESC LIMIT 50`;
async function usualOf(env: Env, sql: typeof USUAL_BY_TITLE | typeof USUAL_BY_KIND, value: string): Promise<number | null> {
  const { results } = await env.DB.prepare(sql).bind(value).all<{ ms: number }>();
  return usualDuration((results ?? []).map((r) => r.ms));
}

/** Open floor alarms about a duty outside the census (suspended, removed, or its floor set to NULL), with the reason; a live floor of 0 is the loop's. Static for validate:sql. */
export const ORPHAN_FLOOR_ALARMS = `SELECT a.alarm_key, a.subject_id,
    CASE WHEN d.removed_at IS NOT NULL THEN 'the job was removed'
         WHEN d.suspended <> 0 THEN 'the job is suspended'
         ELSE ? END AS reason
  FROM system_alarms a JOIN standing_duties d ON d.id = a.subject_id
  WHERE a.kind = 'output_floor' AND a.status = 'open'
    AND a.alarm_key NOT LIKE 'output:owed:%' AND (d.removed_at IS NOT NULL OR d.suspended <> 0 OR d.output_floor IS NULL)`;

export async function runKendraChecks(env: Env, now = Date.now()): Promise<KendraResult> {
  const out: KendraResult = {
    duties: 0, floors: { opened: [], kept: [], cleared: [] }, first_run: { opened: [], closed: [] },
    stale: { opened: [], kept: [], cleared: [], repairs: 0 }, running: 0,
  };

  // ── D first: a broken backup is told even when a later check throws ─────────────────────────
  out.vault = await vaultBackupCheck(env, now).catch(async (e: unknown) => {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`kendra: the backup check did not run (${message})`);
    await logEvent(env.DB, { level: "error", scope: "alarms", event: "vault_check_unread", lane: "ops", entityId: "kendra", detail: { message } }).catch(() => {});
    return "not read" as const;
  });

  // ── A and B: every live duty that declares a floor ─────────────────────────────────────────
  const { results: duties } = await env.DB.prepare(
    `SELECT id, name, executor, created_at, output_metric, output_floor, output_runs, output_since
       FROM standing_duties WHERE suspended = 0 AND removed_at IS NULL AND output_floor IS NOT NULL`,
  ).all<DutyFloorRow>();
  out.duties = (duties ?? []).length;
  // Rule 0: the migration declared a floor on every duty; reading none means the guard sees nothing.
  if (out.duties === 0) throw new Error("NAMED STOP [NO_FLOORS] no live duty declares an output floor, so nothing can be judged");

  for (const d of duties ?? []) {
    const key = `output:${d.id}`;
    // A JOB THE BUSINESS MAP HOLDS IS PAUSED, NOT SHORT (25 Dec 2026: the KDP read's alarm stayed open a week into
    // its pause). Its runner skips it, so no run could ever clear it. Paused on the map or on its own Schedule row
    // (1 Jan 2027: jobs paused on her word had old runs that said nothing). Live again, judged again.
    const held = dutyHoldReason(d.id);
    if (held) {
      const why = held.replace(/^SKIPPED \[PAUSED_BY_OWNER\] [^:]+: /, "");
      if (await clearAlarm(env, key, `the job is paused: ${why}`, now)) out.floors.cleared.push(d.id);
      continue;
    }
    const runs = await runsFor(env, d);
    const v = floorVerdict(d, runs);
    if (v.alarm) {
      const r = await raiseAlarm(env, { key, kind: "output_floor", subject_id: d.id, text: floorAlarmText(d, v) }, now);
      (r.action === "kept" ? out.floors.kept : out.floors.opened).push(d.id);
    } else if (v.clear && (await clearAlarm(env, key, v.clear, now))) {
      // The close is the rule's (floorVerdict `clear`), never a second reading of the run list here
      // (5 Dec 2026, alarm output:duty_growth_director: its floor was corrected to 0 and the alarm
      // waited a day for a run that proved nothing).
      out.floors.cleared.push(d.id);
    }

    // B. A duty born after its floor existed gets its first-run check; the first good run closes it.
    const born = createdMs(d.created_at);
    if (!Number.isFinite(born) || born < Number(d.output_since ?? Infinity)) continue;
    const met = runs.find((r) => firstRunMet(r, d.output_floor));
    const said = !met ? null : !(Number(d.output_floor) > 0) ? "first run finished cleanly"
      : met.honest_zero ? "first run found nothing new and filed its searches" : `first run produced ${met.output_count} ${d.output_metric}`;
    const did = await firstRunRow(env, firstRunLoop({ ...d, created_at: born }), said, now);
    if (did) out.first_run[did].push(d.id);
  }

  // THE CLOUDFLARE BACKUP is a Worker lane with no duty: the same first-run check from the day its switch went on,
  // closed by its first answered turn.
  const backup = await env.DB.prepare(`SELECT value, updated_at FROM settings WHERE key = ?`).bind(CONTAINER_KEY).first<{ value: string; updated_at: number }>();
  if (backup?.value === "on") {
    const answered = await env.DB.prepare(
      `SELECT 1 AS yes FROM task_events WHERE event = 'container_run' AND json_extract(detail, '$.answered') = 1 LIMIT 1`,
    ).first();
    const loop = firstRunLoop({ id: "cloud-backup", name: "the Cloudflare backup", output_metric: "an answered turn", output_floor: 0, created_at: backup.updated_at });
    const did = await firstRunRow(env, loop, answered ? "its first turn answered" : null, now);
    if (did) out.first_run[did].push("cloud-backup");
  }

  /*
   * A FLOOR ALARM WHOSE DUTY LEFT THE CENSUS (5 Dec 2026). A duty that is suspended, removed or
   * carries no floor at all (NULL) is not in the SELECT above, so its open output_floor alarm could never close.
   * Its condition no longer exists: close it, saying which. Joined on subject_id, so an output_floor alarm
   * raised about no duty (output:vault-snapshot) is never touched.
   */
  const { results: orphanFloors } = await env.DB.prepare(ORPHAN_FLOOR_ALARMS).bind(CLEAR_NO_FLOOR).all<{ alarm_key: string; subject_id: string; reason: string }>();
  for (const a of orphanFloors ?? []) {
    if (await clearAlarm(env, a.alarm_key, a.reason, now)) out.floors.cleared.push(a.subject_id);
  }

  // ── G2: tasks that sit "running" ───────────────────────────────────────────────────────────
  /*
   * THE CLOCK IS THE WORK'S (9 Nov 2026). tasks.started_at is stamped when the task enters the cloud,
   * a second before its run is parked on a seat; a run no machine has claimed is waiting, not running,
   * and names no seat it "runs on". The newest run's claim decides both.
   */
  const { results: running } = await env.DB.prepare(
    `SELECT t.id, t.title, t.intake_kind, t.started_at, t.input,
            (SELECT MAX(ts) FROM task_events e WHERE e.task_id = t.id) AS last_event_at,
            (SELECT MAX(COALESCE(r.claimed_at, r.started_at)) FROM backend_runs r WHERE r.task_id = t.id) AS last_claim_at,
            (SELECT COUNT(*) FROM backend_runs r WHERE r.task_id = t.id) AS run_count,
            (SELECT r.backend_id FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1) AS run_seat,
            (SELECT r.claimed_at FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1) AS claimed_at,
            (SELECT MAX(r.started_at) FROM backend_runs r WHERE r.task_id = t.id) AS parked_at,
            (SELECT r.claimable_from FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1) AS claimable_from,
            (SELECT b.exhausted_until FROM execution_backends b
              WHERE b.id = (SELECT r.backend_id FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1)) AS seat_exhausted_until,
            (SELECT b.exhausted_by FROM execution_backends b
              WHERE b.id = (SELECT r.backend_id FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1)) AS seat_exhausted_by,
            (SELECT b.exhausted_reason FROM execution_backends b
              WHERE b.id = (SELECT r.backend_id FROM backend_runs r WHERE r.task_id = t.id ORDER BY r.started_at DESC LIMIT 1)) AS seat_exhausted_reason
       FROM tasks t WHERE t.status = 'running'`,
  ).all<{
    id: string; title: string; intake_kind: string | null; started_at: number | null; input?: string | null;
    last_event_at: number | null; last_claim_at: number | null; run_count: number | null; run_seat: string | null; claimed_at: number | null; parked_at: number | null;
    seat_exhausted_until: number | null; seat_exhausted_by: string | null; seat_exhausted_reason: string | null; claimable_from: number | null;
  }>();
  out.running = (running ?? []).length;
  const usual = new Map<string, number | null>();
  const stillStale = new Set<string>();
  /*
   * HELD FOR A USAGE RESET (30 Nov 2026, alarm alm_m8n6c6sw9w181gf0): a run parked on a seat whose
   * plan is out of usage is waiting on her rule, not stuck (parkedWait, backends/parkedWait.mjs; its
   * wait counts from `claimable_from`, so the hold never turns into polling hours when it ends). It raises
   * nothing, but it is never silent: one log event per scan names every held task and its reset, and
   * the count is in the result, so a wait that should have been a hand-off stays on the record hourly.
   */
  const held = new Map<string, { seat: string | null; until: number; kind: "report" | "device" }>();
  for (const t of running ?? []) {
    /*
     * NO ALARM ON KENDRA'S OWN REPAIR (7 Nov 2026). Each repair of a stale task ran long, went stale
     * itself, and opened a repair of the repair: "Kendra's alarm: Kendra's alarm: Kendra's alarm: …",
     * one an hour from 20:00 to 03:00 UTC on 6-7 Nov. The alarm it serves is still open and is the
     * record; the repair is counted here, never raised again.
     */
    if (isKendraRepair(t.input)) { out.stale.repairs = (out.stale.repairs ?? 0) + 1; continue; }
    /*
     * "ITS USUAL" IS THE JOB'S OWN (9 Nov 2026, alarm task:tsk_m702ww3013yvqr98). The kind's median
     * mixed every research job (0 to 1,647 min over the last 50) into a 9-minute "usual" for the
     * Brokerage Sourcing Sweep; the title's own work times come first once it has USUAL_MIN_SAMPLES
     * finished runs, the kind's only before then. Both are WORK time: finish minus the newest claim.
     */
    const kind = t.intake_kind ?? "";
    const titleKey = `title:${t.title}`;
    if (!usual.has(titleKey)) usual.set(titleKey, await usualOf(env, USUAL_BY_TITLE, t.title));
    let usualMs = usual.get(titleKey) ?? null;
    if (usualMs == null) {
      const kindKey = `kind:${kind}`;
      if (!usual.has(kindKey)) usual.set(kindKey, await usualOf(env, USUAL_BY_KIND, kind));
      usualMs = usual.get(kindKey) ?? null;
    }
    const last = Math.max(Number(t.last_event_at ?? 0), Number(t.last_claim_at ?? 0)) || null;
    const parked = Number(t.run_count ?? 0) > 0 && t.claimed_at == null;
    const v = staleTaskVerdict({
      started_at: t.started_at, claimed_at: t.claimed_at, parked, parked_at: t.parked_at, last_progress_at: last,
      seat_exhausted_until: t.seat_exhausted_until, seat_exhausted_by: t.seat_exhausted_by, claimable_from: t.claimable_from,
    }, usualMs, now);
    if (v.why === "waiting_for_reset" && v.until != null) {
      held.set(t.id, { seat: t.run_seat, until: v.until, kind: v.kind === "device" ? "device" : "report" });
      continue;
    }
    if (!v.stale) continue;
    stillStale.add(t.id);
    const r = await raiseAlarm(env, {
      key: `task:${t.id}`,
      kind: "stale_task",
      subject_id: t.id,
      text: staleTaskText({ title: t.title, seat: parked ? null : t.run_seat, parked_on: t.run_seat, hold_reason: t.seat_exhausted_reason }, v),
      hers: v.why === "device_hold",
    }, now);
    (r.action === "kept" ? out.stale.kept : out.stale.opened).push(t.id);
  }
  // A stale alarm whose task finished, failed or moved on is cleared.
  const { results: openStale } = await env.DB.prepare(`SELECT alarm_key, subject_id FROM system_alarms WHERE kind = 'stale_task' AND status = 'open'`)
    .all<{ alarm_key: string; subject_id: string }>();
  for (const a of openStale ?? []) {
    if (stillStale.has(a.subject_id)) continue;
    const h = held.get(a.subject_id);
    const reason = h
      ? (h.kind === "device"
        ? `it is held while her Mac cannot work ${h.seat ?? "its seat"} (checked again at ${new Date(h.until).toISOString()})`
        : `it is waiting for ${h.seat ?? "its seat"}'s usage to reset at ${new Date(h.until).toISOString()}`)
      : "the task is no longer stuck running";
    if (await clearAlarm(env, a.alarm_key, reason, now)) out.stale.cleared.push(a.subject_id);
  }
  out.stale.held = held.size;
  if (held.size) {
    await logEvent(env.DB, {
      level: "info", scope: "alarms", event: "stale_waiting_for_reset", lane: "ops", entityId: "kendra",
      detail: { tasks: [...held].map(([id, h]) => ({ task_id: id, seat: h.seat, kind: h.kind, until: new Date(h.until).toISOString() })) },
    }).catch(() => {});
  }
  // ── C: the morning email ───────────────────────────────────────────────────────────────────
  // Simone checks the jobs; this checks Simone, without her.
  out.simone = await watchSimone(env, wallClock(now).h, now).catch((e: unknown) => {
    console.error(`kendra: Simone's daily check could not be read (${e instanceof Error ? e.message : String(e)})`);
    return "not read" as const;
  });
  out.morning = await morningEmailCheck(env, now).catch((e: unknown) => { console.error(`kendra: the morning email check did not run (${e instanceof Error ? e.message : String(e)})`); return "not read" as const; });
  // ── Quiet, stuck or costly: Simone and Noelle (her words 26 Dec 2026). ───────────────────────
  // Simone first (27 Dec 2026): stopped work and held notices become her next turn. A failure here holds them.
  await ringSimoneForStuck(env, now).catch((e: unknown) => { console.error(`kendra: Simone was not rung for stopped work (${e instanceof Error ? e.message : String(e)})`); });
  // An emailed ask not done after a day, drafted or not, gets a card and her own alarm (agents/waitingDrafts.ts).
  await watchWaitingDrafts(env, now).catch((e: unknown) => { console.error(`kendra: waiting drafts were not checked (${e instanceof Error ? e.message : String(e)})`); });
  // Alert cards past their deadline are hers too (alertCards.ts).
  await ringForAlerts(env, now).catch((e: unknown) => { console.error(`kendra: Simone was not rung for alerts (${e instanceof Error ? e.message : String(e)})`); });
  out.laneProof = await checkGithubLane(env, now);
  await checkMemoryCopyFresh(env, now).catch((e: unknown) => { console.error(`kendra: the memory copy was not checked (${e instanceof Error ? e.message : String(e)})`); });
  out.beats = await runHeartbeatChecks(env, now).catch((e: unknown) => { console.error(`kendra: the heartbeat check did not run (${e instanceof Error ? e.message : String(e)})`); return "not read" as const; });
  return out;
}

/**
 * The Mac copies her task sheets and handoff for a run off the Mac, every tick. If it never does, the failed-copy card
 * never comes either (nothing ran to send it), so a day without a finished copy is an alarm from here.
 */
export async function checkMemoryCopyFresh(env: Env, now: number): Promise<void> {
  const rows = await getSettings(env.DB, [COPY_SEEN_KEY, COPY_WATCH_KEY]);
  let since = Number(rows[COPY_SEEN_KEY]) || Number(rows[COPY_WATCH_KEY]);
  if (!since) {
    await setSetting(env.DB, COPY_WATCH_KEY, String(now));
    since = now;
  }
  const key = "output:memory-copy-stale";
  if (now - since <= 24 * 60 * 60 * 1000) return void (await clearAlarm(env, key, "the Mac copied her files again", now));
  await raiseAlarm(env, {
    key,
    kind: "output_floor",
    text: "The copy of her task sheets and handoff for a sleeping Mac has not finished for over a day. Check that Simone's Mac job is running, and its log in ~/Library/Logs/simone-commands.",
    repair: false,
  }, now);
}

// ─── D. The nightly backup that did not happen ───────────────────────────────────────────────

/**
 * THE BOSS OS NIGHTLY COPY, JUDGED EVERY HOUR (4 Dec 2026). The copy failed every night from 6 Nov to
 * 3 Dec and nobody heard: it wrote "failed" into its own table and a line into the event log, and
 * the drill that should have caught it never looked at it. Now a failed, stuck, missing or near-empty
 * copy is ONE line in the Notices of her morning email the day it happens (repeated each day it stays
 * broken), and a Kendra alarm with its repair task; a good copy closes the alarm.
 *
 * Judged per evening window (cron/cadence.ts, 20:00 Central). A failed or too-small copy is told at
 * once; "no copy yet" waits VAULT_GRACE_MS after the window opens, and until then last night is judged.
 */
export const VAULT_ALARM_KEY = "output:vault-snapshot";
export const VAULT_GRACE_MS = 4 * 3600_000;
const VAULT_STUCK_MS = 45 * 60_000;
const VAULT_NOTICED = "vault_backup_noticed_day";
export type VaultVerdict = "ok" | "told" | "already told";

interface SnapRow { id: string; ts: number; status: string; bytes: number | null }

/** What is wrong with the copy for the window opening at `opensAt`, or null when it is good. Read only. */
async function vaultProblem(env: Env, opensAt: number, now: number): Promise<string | null> {
  const { results } = await env.DB.prepare(
    `SELECT id, ts, status, bytes FROM vault_snapshots WHERE ts >= ? AND label != 'drill' ORDER BY ts DESC LIMIT 20`,
  ).bind(opensAt).all<SnapRow>();
  const rows = results ?? [];
  if (rows.some((r) => (r.status === "complete" && Number(r.bytes ?? 0) >= SNAPSHOT_MIN_BYTES) || r.status === "skipped")) return null;
  const small = rows.find((r) => r.status === "complete");
  if (small) return `the copy holds only ${Number(small.bytes ?? 0)} bytes`;
  const failed = rows.find((r) => r.status === "failed");
  if (failed) {
    const ev = await env.DB.prepare(`SELECT detail FROM system_events WHERE event = 'snapshot_failed' AND entity_id = ? ORDER BY ts DESC LIMIT 1`)
      .bind(failed.id).first<{ detail: string }>();
    let why = "no reason recorded";
    try { why = String(JSON.parse(ev?.detail ?? "{}").message ?? why); } catch { /* keep the plain words */ }
    return `the copy failed: ${why.replace(/\s+/g, " ").slice(0, 140)}`;
  }
  if (rows.some((r) => r.status === "pending" && now - r.ts > VAULT_STUCK_MS)) return "the copy started and never finished";
  if (rows.some((r) => r.status === "pending")) return null; // still running: judged next hour
  return "no copy was taken";
}

export async function vaultBackupCheck(env: Env, now = Date.now()): Promise<VaultVerdict> {
  const tonight = snapshotWindowOpensAt(now);
  const opened = tonight <= now ? tonight : snapshotWindowOpensAt(now - 86_400_000);
  const fresh = await vaultProblem(env, opened, now);
  // Inside the grace a missing copy is not yet a miss: last night must stand on its own.
  const problem = fresh === "no copy was taken" && now - opened < VAULT_GRACE_MS
    ? await vaultProblem(env, snapshotWindowOpensAt(opened - 86_400_000), now)
    : fresh;
  if (!problem) {
    await clearAlarm(env, VAULT_ALARM_KEY, "a good nightly copy is in the vault", now);
    return "ok";
  }
  const last = await env.DB.prepare(`SELECT ts, bytes FROM vault_snapshots WHERE status = 'complete' AND bytes >= ? ORDER BY ts DESC LIMIT 1`)
    .bind(SNAPSHOT_MIN_BYTES).first<{ ts: number; bytes: number }>();
  const newest = last ? centralDay(last.ts) : "none on record";
  await raiseAlarm(env, {
    key: VAULT_ALARM_KEY, kind: "output_floor",
    text: `The Boss OS nightly backup is not working: ${problem}. Newest good copy: ${newest}. Read the snapshot_failed events and routes/vault.ts takeSnapshot, fix the cause at source, then take one by hand (POST /api/boss/vault/snapshots) and prove it restores (scripts/backup/vault-drill.mjs)`,
  }, now);
  const day = centralDay(now);
  if ((await getSetting(env.DB, VAULT_NOTICED)) === day) return "already told";
  const { problems } = await appendMorningLines(env.DB, {
    section: "notices", job: "kendra-vault-backup", day, now,
    lines: [{ key: `backup:boss-vault:${day}`, text: `Boss OS nightly backup: NOT WORKING — ${problem}; newest good copy ${newest}; Kendra has the repair`, links: [] }],
  });
  if (problems.length) throw new Error(`NAMED STOP [VAULT_NOTICE_REFUSED] ${problems.join("; ")}`);
  await setSetting(env.DB, VAULT_NOTICED, day);
  return "told";
}

/**
 * Open alarms only the owner can fix, for her Today: every one, in plain words. A cap of ten dropped the oldest,
 * which is the one that had waited on her longest, and code names and machine stamps meant nothing to her.
 */
export async function herAlarms(db: D1Database): Promise<{ text: string; alarm_key: string; subject_id: string | null }[]> {
  const { results } = await db.prepare(`SELECT text, alarm_key, subject_id FROM system_alarms WHERE status = 'open' AND hers = 1 ORDER BY last_at DESC`)
    .all<{ text: string; alarm_key: string; subject_id: string | null }>()
    .catch(() => ({ results: [] as { text: string; alarm_key: string; subject_id: string | null }[] }));
  return (results ?? []).map((a) => ({ ...a, text: cleanText(a.text) || a.text }));
}
