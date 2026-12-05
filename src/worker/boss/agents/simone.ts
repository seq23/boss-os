import type { Env } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { AppError } from "../lib/http";
import { activeRoster } from "../intake/inboundMail";
import { offDesk } from "../../../shared/boss/intake/mail.mjs";
import { admitTask } from "../tasks/admit";
import { classifyAtDoor } from "../intake/taskRead";
import type { Classification } from "../intake/classify";
import { DEFAULT_MODEL_ACCESS } from "../../../shared/boss/governance";
import { readAssignments, type SimoneAssignment } from "../../../shared/boss/intake/simoneRouting.mjs";
import { shortTitle } from "../../../shared/boss/intake/triage.mjs";
import { constraintsOnRecord } from "../service/constraints";
import { dueLine, heldDue } from "../../../shared/boss/service/dueTime.mjs";
import { sizeUsdIn } from "../../../shared/boss/intake/handoff.mjs";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { OPERATIONS_ENABLED, operatingStopped, STOP_UNREAD_LINE } from "../lib/operatingStop";
import { SIMONE, SIMONE_RUN_ATTEMPTS, SIMONE_TOOL_STEPS } from "./simoneAuthority";
import { dailyUnits, operatingReport, UNIT_ROWS } from "./simoneOperations";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { noticeOnce } from "../service/notices";
export { SIMONE } from "./simoneAuthority";

export const SIMONE_LEASE_MS = 3 * 60 * 60_000;
export const SIMONE_AVAILABLE = "json_extract(input, '$.taken_over') IS NULL AND json_extract(input, '$.held_by_her') IS NULL";
const CHIEF = "CASE WHEN json_valid(input) THEN json_extract(input, '$.agent') END = 'simone'";

export interface SimoneMessage {
  source: "boss_inbound_mail" | "tell_simone" | "boss_page" | "simone_daily";
  subject: string;
  body: string;
  context?: string;
  mail_id?: string;
  console?: true;
  has_mail_material?: boolean;
  from?: string;
  message_id?: string;
  reply_chain?: string[];
  simone_handoff_plan?: SimoneAssignment[];
  simone_handoff_reply?: { text?: string; work?: string[] };
  thread_jobs?: Array<{ id: string; employee: string; title: string; status: string }>;
  to?: string;
  /** No model could check her email for a stop (operatingStop.ts): her reply says so and how to stop. */
  stop_unread?: true;
  /** A daily wake's unit: the inventory kind it covers (fileSimoneDaily), or "rest" for everything else. */
  unit?: string;
  /** Work earlier attempts of this task finished and recorded before a stop (releaseSimone). Never redone. */
  simone_done?: Array<{ lease: number; text: string; work: string[] }>;
}

const DAILY_WHOLE = "Read the operating inventory and its receiving-end evidence. Inspect the misses you can address with your existing tools, act where you have authority, and record what changed. Keep any unreadable or unproven result open.";

/**
 * THE DAILY WAKE, ONE TASK PER UNIT (28 Nov 2026). The first wake of a Central day decides the day's
 * units from that day's operating report: one task per inventory kind with a miss (`dailyUnits`) and
 * one for the rest of her daily work. Each is keyed by day and unit, so a later wake files nothing new
 * and a unit's fatal stop re-queues that unit alone. With no report yet, the day is one whole task, as
 * before: a missing inventory is itself the miss she reads first.
 */
export async function fileSimoneDaily(env: Env, now = Date.now()) {
  const key = dayIdInZone(now).replaceAll("-", "");
  const rest = `tsk_${(await sha256Hex(`simone:${key}`)).slice(0, 32)}`;
  if (await env.DB.prepare(`SELECT 1 FROM tasks WHERE id = ?`).bind(rest).first()) return [rest];
  const report = await operatingReport(env.DB, now);
  const units = report ? dailyUnits(report) : [];
  const ids: string[] = [];
  for (const unit of units) {
    ids.push(await fileSimoneMessage(env, {
      source: "simone_daily", subject: `Simone’s daily work: ${unit.name}`, unit: unit.kind,
      body: `Your unit of today’s daily work: the ${unit.count} ${unit.name} in the operating inventory that are not proven fine. ` +
        `Their rows are in the context block${unit.count > UNIT_ROWS ? ` (the first ${UNIT_ROWS}; read the rest with operations)` : ""}. ` +
        "Inspect each miss you can address with your existing tools, act where you have authority, and record what changed. " +
        "Other kinds are their own units today; leave them. Keep any unreadable or unproven result open.",
      context: JSON.stringify(unit.rows),
    }, `${key}:${unit.kind}`, now));
  }
  ids.unshift(await fileSimoneMessage(env, {
    source: "simone_daily", subject: "Simone’s daily work", unit: units.length ? "rest" : "whole",
    body: units.length
      ? `Read the operating inventory summary and its receiving-end evidence. Today’s misses in ${units.map(({ name }) => name).join(", ")} are each their own task; leave those rows to them. ` +
        "Do the rest of your daily work with your existing tools, act where you have authority, and record what changed. Keep any unreadable or unproven result open."
      : DAILY_WHOLE,
  }, key, now));
  return ids;
}

/** The classification Simone's own work list declares; the first read may only tighten it. */
export const SIMONE_DECLARED: Classification = {
  intakeKind: "one_off", risk: "low", sensitivity: "internal", modelAccess: DEFAULT_MODEL_ACCESS, audience: "internal",
  executionAssignment: "AI_EXECUTE_WITH_NOTICE", reason: "A message on Simone's work list.", matched: ["declared_simone"],
};

export async function fileSimoneMessage(env: Env, message: SimoneMessage, key?: string, now?: number): Promise<string>;
export async function fileSimoneMessage(env: Env, message: SimoneMessage, key: string, now: number, arrival: { objectKey: string | null }): Promise<string | null>;
export async function fileSimoneMessage(env: Env, message: SimoneMessage, key?: string, now = Date.now(), arrival?: { objectKey: string | null }) {
  const id = key ? `tsk_${(await sha256Hex(`simone:${key}`)).slice(0, 32)}` : newId("tsk");
  const title = message.subject.slice(0, 180) || "Message to Simone";
  /*
   * SIMONE'S WORK LIST IS A DOOR TOO (4 Dec 2026, "The first read reads every door, not mail only"). Her message's kind
   * stays this door's own (`one_off`, run by Simone with notice); the first read may only raise its risk or mark it as
   * going outside. No model answered: the declared row stands, and `task_first_read` logs why.
   */
  // A keyed message filed before (a redelivery, the daily list asked again) is not read twice: the insert below keeps the first.
  const filed = key ? await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE id = ?`).bind(id).first<{ x: number }>().catch(() => null) : null;
  const { classification: c, read } = filed
    ? { classification: SIMONE_DECLARED, read: null }
    : await classifyAtDoor(env, "simone", { title, prompt: message.body ?? "" }, { declared: SIMONE_DECLARED, now });
  const input = { ...message, agent: "simone", first_read: read };
  const [, , linked] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, intake_kind,
         execution_assignment, risk, sensitivity, audience, cost_mode)
       VALUES (?, 'ops', ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, 'FREE_ONLY')
       ON CONFLICT(id) DO NOTHING`,
    ).bind(id, SIMONE, title, JSON.stringify(input), now, c.intakeKind, c.executionAssignment, c.risk, c.sensitivity, c.audience),
    env.DB.prepare(
      `INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'intake') ON CONFLICT(id) DO NOTHING`,
    ).bind(`tev_${id}_intake`, id, now),
    ...(arrival ? [env.DB.prepare(
      `UPDATE boss_inbound_mail SET outcome = 'SIMONE_QUEUED', why = 'Simone has the message on her work list.',
         employee_id = ?, task_id = ?, object_key = ?, reply_state = 'agent_pending'
       WHERE id = ? AND authorised = 1 AND outcome = 'RECEIVED'
         AND id = (SELECT json_extract(input, '$.mail_id') FROM tasks WHERE id = ?)`,
    ).bind(SIMONE, id, arrival.objectKey, message.mail_id, id), env.DB.prepare(
      `UPDATE boss_inbound_mail SET outcome = 'DUPLICATE', why = 'This delivery already has a Simone run.',
         object_key = ?, reply_state = 'none_due'
       WHERE id = ? AND authorised = 1 AND outcome = 'RECEIVED'`,
    ).bind(arrival.objectKey, message.mail_id)] : []),
  ]);
  return !arrival || linked?.meta.changes ? id : null;
}

interface ClaimedTask {
  id: string;
  input: string;
  attempts: number;
  created_at: number;
}

/*
 * HER MAIL BEFORE THE DAILY UNITS (28 Nov 2026): the daily wake is now several tasks, one claimed a
 * tick, so an owner message is claimed ahead of every daily unit instead of waiting behind them.
 */
export async function claimSimone(env: Env, now = Date.now(), cloud = false) {
  if (await operatingStopped(env.DB)) return null;
  const [roster, constraints] = await Promise.all([activeRoster(env), constraintsOnRecord(env.DB)]);
  const row = await env.DB.prepare(
    `UPDATE tasks SET status = 'running', started_at = ?, attempts = COALESCE(attempts, 0) + 1,
       input = json_set(input, '$.simone_tool_steps', 0)
       WHERE id = (
         SELECT id FROM tasks WHERE employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE}
           AND (status = 'queued' OR (status = 'running' AND started_at <= ?)) AND ${OPERATIONS_ENABLED}
           AND (? = 0 OR (json_extract(input, '$.source') IN ('boss_inbound_mail', 'tell_simone', 'boss_page') AND created_at <= ?))
         ORDER BY json_extract(input, '$.source') = 'simone_daily', attempts, created_at, id LIMIT 1
       ) RETURNING id, input, attempts, created_at`,
  ).bind(now, SIMONE, now - SIMONE_LEASE_MS, Number(cloud), now - 30 * 60_000).first<ClaimedTask>();
  if (!row) return null;
  const message: SimoneMessage = JSON.parse(row.input);
  return {
    id: row.id, lease: row.attempts, message, roster, constraints,
    receivedAt: new Date(row.created_at).toISOString(), pendingHandoffs: message.simone_handoff_plan,
  };
}

export async function simoneMessageStatus(env: Env, id: string) {
  const row = await env.DB.prepare(
    `SELECT status, output FROM tasks WHERE id = ? AND employee_id = ? AND ${CHIEF}
       AND (json_extract(input, '$.source') IN ('tell_simone', 'boss_page') OR json_extract(input, '$.console') = 1)`,
  ).bind(id, SIMONE).first<{ status: string; output: string | null }>();
  if (!row) return null;
  const result = row.output ? JSON.parse(row.output) : null;
  return { status: row.status, reply: result?.text ?? null };
}

export interface SimoneRelease {
  /** Work this attempt finished before its stop: kept on the task and shown to the retry, never redone. */
  partial?: { text: string; work: string[] };
  /** The attempt produced nothing at all (no reply, no receipt): one retry, then failed with one notice. */
  zero?: boolean;
  /** The session never started (the engine or launcher stopped it): retried inside the attempts budget, never "empty". */
  launcher?: { why?: string };
}

/*
 * The step cap stops the RUN; the attempts budget stops the JOB (28 Nov 2026: the first daily wake
 * after #582 hit the cap once and was failed for good, the day's reading lost). A capped run below
 * SIMONE_RUN_ATTEMPTS re-queues with SIMONE_STEP_CAP on the record, and the next claim resets the
 * steps; the cap on the last attempt is terminal. Bounded: attempts x SIMONE_TOOL_STEPS calls.
 */

/*
 * NOTHING FINISHED IS THROWN AWAY; NOTHING EMPTY LOOPS (28 Nov 2026, her "ok go do it all"). A stop
 * after real work keeps that work (`simone_done`, one `partial` event per attempt) and the retry is
 * told it is done, so only the rest runs again; every consequential tool is keyed by the task id, so a
 * repeated call is the same row. A run that produced nothing gets ONE more try; the second empty run
 * fails the task and leaves one plain line on her Notices, never a third silent try.
 */
export async function releaseSimone(env: Env, id: string, lease: number, code: string, { partial, zero = false, launcher }: SimoneRelease = {}, now = Date.now()) {
  const held = `id = ? AND employee_id = ? AND ${CHIEF} AND status = 'running' AND attempts = ?`;
  const capped = `json_extract(input, '$.simone_tool_steps') >= ?`;
  const zeros = `COALESCE(json_extract(input, '$.simone_zero_runs'), 0)`;
  const starts = `COALESCE(json_extract(input, '$.simone_launcher_stops'), 0)`;
  const kept = partial?.work.length && !containsCredential(JSON.stringify(partial), env)
    ? { lease, text: partial.text.trim().slice(0, 4000), work: partial.work.slice(0, 100) } : null;
  const stopped = Boolean(launcher) && !zero && !kept;
  const said = stopped ? launcherWhy(env, code, launcher?.why) : "";
  const db = env.DB;
  const writes = await db.batch([
    ...(kept ? [
      db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, id, ?, 'partial', ? FROM tasks
        WHERE ${held} ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_partial_${lease}`, now, JSON.stringify(kept.work), id, SIMONE, lease),
      db.prepare(`UPDATE tasks SET input = json_set(input, '$.simone_done',
          json_insert(COALESCE(json_extract(input, '$.simone_done'), '[]'), '$[#]', json(?)))
        WHERE ${held} AND COALESCE(json_array_length(input, '$.simone_done'), 0) < 10`).bind(JSON.stringify(kept), id, SIMONE, lease),
    ] : []),
    ...(stopped ? [
      db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) SELECT ?, id, ?, 'launcher', ? FROM tasks
        WHERE ${held} ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_launcher_${lease}`, now, said, id, SIMONE, lease),
    ] : []),
    db.prepare(
      `UPDATE tasks SET status = CASE WHEN ${capped} AND attempts >= ? THEN 'failed' WHEN ? = 1 AND ${zeros} >= 1 THEN 'failed'
           WHEN ? = 1 AND ${starts} + 1 >= ? THEN 'failed' ELSE 'queued' END,
         started_at = NULL, error = CASE WHEN ${capped} THEN 'SIMONE_STEP_CAP' ELSE ? END,
         input = CASE WHEN ? = 1 THEN json_set(input, '$.simone_zero_runs', ${zeros} + 1)
           WHEN ? = 1 THEN json_set(input, '$.simone_launcher_stops', ${starts} + 1) ELSE input END
         WHERE ${held}`,
    ).bind(SIMONE_TOOL_STEPS, SIMONE_RUN_ATTEMPTS, Number(zero), Number(stopped), SIMONE_RUN_ATTEMPTS, SIMONE_TOOL_STEPS, code,
      Number(zero), Number(stopped), id, SIMONE, lease),
  ]);
  const released = Boolean(writes.at(-1)?.meta.changes);
  if (released && zero) await tellNothingTwice(env, id, lease, code);
  if (released && stopped) await tellNeverStarted(env, id, lease, code, said);
  return released;
}

/** What the engine said, as one plain line: never a credential, never more than 200 characters. */
function launcherWhy(env: Env, code: string, why: string | undefined) {
  const text = typeof why === "string" ? why.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  return text && !containsCredential(text, env) ? text : `the launcher stopped with ${code} and said nothing readable`;
}

/*
 * A SESSION THAT NEVER STARTED IS NOT AN EMPTY RUN (3 Dec 2026: Claude's weekly limit, unread, was failed
 * as "Simone's run produced nothing" on the second try). It re-queues without spending the empty-run life, counted
 * in `simone_launcher_stops`; the SIMONE_RUN_ATTEMPTS-th such stop fails it with ONE line saying the session never started, and why.
 */
async function tellNeverStarted(env: Env, id: string, lease: number, code: string, said: string) {
  const task = await env.DB.prepare(`SELECT id, lane, title, json_extract(input, '$.source') AS source FROM tasks
    WHERE id = ? AND status = 'failed' AND attempts = ? AND error = ? AND json_extract(input, '$.simone_launcher_stops') >= ?`)
    .bind(id, lease, code, SIMONE_RUN_ATTEMPTS).first<{ id: string; lane: string; title: string; source: string | null }>();
  if (!task) return;
  await noticeOnce(env, {
    task, fromName: "Simone", kind: `stop:${code}`, subject: "NOT WORKING: Simone’s session never started",
    lines: [`Simone tried “${task.title.slice(0, 160)}” ${SIMONE_RUN_ATTEMPTS} times and her session never started (${code}): ${said}.`,
      "It is stopped, not done, and no step of it was recorded as done."],
    ...(task.source === "simone_daily" ? { needsHer: false } : {}),
  });
}

/** The second empty run: one plain line through the shared notice writer (Updates; her inbox when she asked). */
async function tellNothingTwice(env: Env, id: string, lease: number, code: string) {
  const task = await env.DB.prepare(`SELECT id, lane, title, json_extract(input, '$.source') AS source FROM tasks
    WHERE id = ? AND status = 'failed' AND attempts = ? AND error = ? AND json_extract(input, '$.simone_zero_runs') >= 2`)
    .bind(id, lease, code).first<{ id: string; lane: string; title: string; source: string | null }>();
  if (!task) return;
  await noticeOnce(env, {
    task, fromName: "Simone", kind: `stop:${code}`, subject: "NOT WORKING: Simone’s run produced nothing",
    lines: [`Simone ran “${task.title.slice(0, 160)}” twice and it produced nothing either time (${code}).`,
      "It is stopped, not done, and no step of it was recorded as done."],
    ...(task.source === "simone_daily" ? { needsHer: false } : {}),
  });
}

export async function replySimone(env: Env, result: { id: string; lease: number; text: string; work: string[]; stop?: "ACTION_RESTRICTED" }, now = Date.now()) {
  const said = result.text.trim();
  const refused = result.stop === "ACTION_RESTRICTED";
  const unread = said && await env.DB.prepare(`SELECT 1 FROM tasks WHERE id = ? AND json_extract(input, '$.stop_unread') = 1`)
    .bind(result.id).first();
  const text = unread && !said.includes(STOP_UNREAD_LINE) ? `${said}\n\n${STOP_UNREAD_LINE}` : said;
  if (!text || (!refused && !result.work.length) || !result.work.every((item) => typeof item === "string" && item.trim())) return false;
  if (containsCredential(JSON.stringify(result), env)) return false;
  const db = env.DB;
  const noticeId = `tnt_${result.id}_simone`;
  const leased = `id = ? AND employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ?`;
  const newer = await db.prepare(`UPDATE tasks SET input = json_remove(input, '$.steer_pending'), status = 'queued', started_at = NULL
    WHERE ${leased} AND json_extract(input, '$.steer_pending') = 1`).bind(result.id, SIMONE, result.lease).run();
  if (newer.meta.changes) return false;
  const current = `${leased} AND json_extract(input, '$.steer_pending') IS NULL AND ${OPERATIONS_ENABLED}`;
  const receipts = JSON.stringify(result.work);
  const writes = await db.batch([
    db.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
       SELECT ?, id, lane, 'Simone', 'simone_result', json_extract(input, '$.subject'), ?, ?, 1
       FROM tasks WHERE ${current} AND json_extract(input, '$.source') = 'boss_inbound_mail'
         AND json_extract(input, '$.console') IS NULL
       ON CONFLICT(id) DO NOTHING`,
    ).bind(noticeId, text, now, result.id, SIMONE, result.lease),
    db.prepare(
      `INSERT INTO task_events (id, task_id, ts, event, detail)
       SELECT ?, id, ?, ?, ? FROM tasks WHERE ${current}
       ON CONFLICT(id) DO NOTHING`,
    ).bind(`tev_${result.id}_reply`, now, refused ? "refused" : "completed", receipts, result.id, SIMONE, result.lease),
    db.prepare(
      `UPDATE boss_inbound_mail SET reply_state = (
         SELECT CASE WHEN json_extract(input, '$.console') = 1 THEN 'shown_on_screen' ELSE 'due' END
         FROM tasks WHERE id = ?
       )
       WHERE outcome = 'SIMONE_QUEUED' AND reply_state = 'agent_pending' AND authorised = 1
         AND id = (SELECT json_extract(input, '$.mail_id') FROM tasks WHERE ${current})`,
    ).bind(result.id, result.id, SIMONE, result.lease),
    db.prepare(
      `UPDATE tasks SET status = ?, output = ?, finished_at = ?, error = ? WHERE ${current}`,
    ).bind(refused ? "cancelled" : "done", JSON.stringify({ text, work: result.work }), now, result.stop ?? null,
      result.id, SIMONE, result.lease),
  ]);
  return Boolean(writes.at(-1)?.meta.changes);
}

/** Materialize only verbatim owner instructions, using the team’s normal permission envelopes and queue. */
export async function handoffSimone(env: Env, request: { id: string; lease: number; assignments: unknown; text?: string; work?: string[] }) {
  const row = await env.DB.prepare(
    `SELECT input FROM tasks WHERE id = ? AND employee_id = ? AND ${CHIEF}
       AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ? AND ${OPERATIONS_ENABLED}`,
  ).bind(request.id, SIMONE, request.lease).first<Pick<ClaimedTask, "input">>();
  if (!row) return null;
  const message: SimoneMessage = JSON.parse(row.input);
  if (message.source === "simone_daily") return null;
  const roster = await activeRoster(env);
  const proposed = readAssignments(message.simone_handoff_plan ?? request.assignments, { message, roster });
  if (!proposed?.length) return null;
  const saved = await env.DB.prepare(`UPDATE tasks SET input = CASE
      WHEN json_type(input, '$.simone_handoff_plan') IS NULL
      THEN json_set(input, '$.simone_handoff_plan', json(?), '$.simone_handoff_reply', json(?)) ELSE input END
    WHERE id = ? AND employee_id = ? AND ${CHIEF} AND ${SIMONE_AVAILABLE} AND status = 'running' AND attempts = ?
      AND ${OPERATIONS_ENABLED} RETURNING input`)
    .bind(JSON.stringify(proposed), JSON.stringify({ text: request.text, work: request.work }),
      request.id, SIMONE, request.lease).first<{ input: string }>();
  if (!saved) return null;
  const stored: SimoneMessage = JSON.parse(saved.input);
  const assignments = readAssignments(stored.simone_handoff_plan, { message, roster });
  if (!assignments?.length) return null;
  const out: { name: string; id: string; start?: SimoneAssignment["start"] }[] = [];
  const refused: string[] = [];
  let unavailable = 0;
  for (const assignment of assignments) {
    const seat = roster.find((employee) => employee.id === assignment.employee)!;
    // A desk that is off on the business map (Noelle until her word, 4 Dec 2026) is never handed work: Simone's
    // reply says so and how to get it done, so nothing waits on a desk nobody is working.
    const off = offDesk(seat.name);
    if (off) { refused.push(`I did not hand this to ${seat.name}: she is ${off}. Reply "you do it" and I will, or switch her on.`); continue; }
    const key = await sha256Hex(JSON.stringify([request.id, seat.id, assignment.words]));
    const id = `tsk_${key.slice(0, 32)}`;
    const startAt = assignment.start ? Date.parse(assignment.start.at) : null;
    const hunt = assignment.hunt && {
      asset: assignment.hunt.asset, size_usd: sizeUsdIn(assignment.hunt.size), side: assignment.hunt.side,
    };
    try {
      const existing = await env.DB.prepare(`SELECT status, envelope_id FROM tasks WHERE id = ?`).bind(id)
        .first<{ status: string; envelope_id: string | null }>();
      if (existing) {
        if (!existing.envelope_id) {
          refused.push(`I didn’t hand this to ${seat.name}: the earlier copy of the job has no permission envelope.`);
          continue;
        }
        if (existing.status === "queued") {
          const delay = startAt === null ? 0 : Math.ceil((startAt - Date.now()) / 1000);
          await env.TASKS.send({ taskId: id, lane: seat.lane }, delay > 0 ? { delaySeconds: delay } : undefined);
        }
      } else {
        const admitted = await admitTask(env, {
          title: shortTitle(assignment.words, 80) || "Work from Simone", lane: seat.lane, employee_id: seat.id,
          cost_mode: "FREE_ONLY",
          not_before: startAt,
          input: {
            source: message.source === "boss_inbound_mail" ? message.source : "boss_page",
            body: assignment.words, mail_id: message.mail_id,
            ...(message.context ? { untrusted_context: message.context } : {}),
            ...(assignment.delivery === "repository" ? { build_ask: true } : {}),
            ...(assignment.start ? { not_before: assignment.start, due: heldDue(null, assignment.start) } : {}),
            ...(hunt ? { hunt } : {}),
            ...(assignment.follows ? { follows_task: assignment.follows } : {}),
            from: message.from, subject: message.subject, simone_handoff: request.id,
          },
        }, {
          id, chrome: assignment.delivery === "chrome",
          ...(assignment.delivery === "research_page" ? { researchQuestion: assignment.words } : {}),
        });
        if (!admitted.created) {
          refused.push(admitted.reason ?? `${seat.name} did not accept the request.`);
          continue;
        }
      }
    } catch (error) {
      // A refusal of this one request (a 4xx) is its answer; an outage leaves it for the retry. Either
      // way the other handoffs in the plan still go, and each is keyed, so the retry admits only the rest.
      if (error instanceof AppError && error.status >= 400 && error.status < 500) refused.push(error.message);
      else unavailable += 1;
      continue;
    }
    out.push({ name: seat.name, id, ...(assignment.start ? { start: assignment.start } : {}) });
  }
  return { handoffs: out, refused, unavailable, reply: stored.simone_handoff_reply };
}

export async function finishSimoneHandoff(env: Env, request: { id: string; lease: number; assignments: unknown; text?: string; work?: string[] }) {
  const completed = await handoffSimone(env, request);
  if (!completed || completed.unavailable) return { replied: false, refused: false };
  const { handoffs, refused, reply } = completed;
  const names = [...new Set(handoffs.map(({ name }) => name))];
  const note = names.length ? `I handed this to ${new Intl.ListFormat("en-US", { type: "conjunction" }).format(names)}.` : null;
  const holds = handoffs.flatMap(({ name, start }) => start && Date.parse(start.at) > Date.now()
    ? [`${name}’s work is held until ${dueLine({ due_at: start.at, due_words: start.words })!.replace(/^due /, "")}.`] : []);
  const work = [...(reply?.work ?? []), ...handoffs.map(({ id }) => id)];
  const stopped = !work.length && refused.length > 0;
  const replied = await replySimone(env, {
    id: request.id, lease: request.lease, text: [reply?.text, note, ...holds, ...refused].filter(Boolean).join("\n\n"),
    work,
    ...(stopped ? { stop: "ACTION_RESTRICTED" as const } : {}),
  });
  return { replied, refused: replied && stopped };
}
