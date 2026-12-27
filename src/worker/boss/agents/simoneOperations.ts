import { z } from "zod";
import { BOSS_INTAKE_MAILBOX, SIMONE_MAILBOX } from "../../../shared/boss/intake/mail.mjs";
import { BRAND_MAILBOXES } from "../../../shared/boss/commands/parse.mjs";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { BOSS_ORIGIN } from "../../../shared/boss/research/page.mjs";
import { dayIdInZone } from "../../../shared/boss/timezone";
import type { Env } from "../env";
import { AppError, badRequest } from "../lib/http";
import { OPERATIONS_ENABLED, operatingStopped } from "../lib/operatingStop";
import { simoneActivitySummary } from "../mail/morningSection";
import { workerEvidence } from "./workerEvidence";
import { superviseJobs } from "./supervision";
import { agentUse, POWERS_TITLE, weekOf } from "../../../shared/boss/agents/agentUse.mjs";
import { startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import { REPLY_LOOKBACK_DAYS } from "../../../shared/boss/mail/arrival.mjs";

export const SIMONE_OPERATIONS_SETTING = "simone_operations";
const text = (max: number) => z.string().trim().min(1).max(max);
const reportShape = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rows: z.array(z.object({
    id: text(300), name: text(240), aim: text(1600), evidence: text(350),
    kind: z.enum(["agent", "duty", "launchd", "workflow", "worker_cron", "schedule", "initiative", "sender", "mailbox", "site"]),
    coverage: z.enum(["listed", "unlisted", "not_running", "paused", "unknown"]),
    state: z.enum(["verified", "nothing_due", "missing", "unknown", "no_proof"]),
    work: z.object({ until: z.number().int().optional(), owed: z.number().int().nonnegative(), done: z.number().int().nonnegative() }).strict().optional(),
    ran: z.boolean().optional(),
  }).strict()).min(1).max(2000),
  issues: z.array(text(600)).max(2000),
  proposal: text(500).nullable(),
}).strict();
type Report = z.infer<typeof reportShape>;

const ATTENTION_STATES = new Set(["missing", "unknown", "no_proof"]);
const ATTENTION_COVERAGE = new Set(["unlisted", "not_running", "unknown"]);
/** A row she must look at: not proven fine, or not covered, unless it is paused on purpose. */
export const needsAttention = (row: { state: string; coverage: string }) => row.coverage !== "paused" &&
  (ATTENTION_STATES.has(row.state) || ATTENTION_COVERAGE.has(row.coverage));

async function readReport(db: D1Database) {
  const row = await db.prepare("SELECT value, updated_at FROM settings WHERE key = ?").bind(SIMONE_OPERATIONS_SETTING)
    .first<{ value: string; updated_at: number }>();
  return row ? { ...JSON.parse(row.value) as Report, observedAt: row.updated_at } : null;
}

export async function operatingInputs(db: D1Database, now = Date.now(), includeWorkerEvidence = true) {
  const day = dayIdInZone(now);
  if (await operatingStopped(db)) return { day, stopped: true };
  const saved = await readReport(db);
  if (saved?.day === day) return { day, checked: true };
  // Same employee and duty registries used by the dispatchers. Omit briefs, message bodies, and run logs.
  const [agents, duties] = await db.batch([
    db.prepare(`SELECT id, name, role, status = 'paused' AS paused FROM employees
      WHERE lane = 'ops' AND lifecycle IN ('active', 'provisional') AND status IN ('active','paused')`),
    db.prepare(`SELECT d.id, d.name, d.employee_id AS employeeId, d.suspended AS paused,
      (d.next_due_at IS NOT NULL OR d.executor = 'local_job') AS scheduled
      FROM standing_duties d JOIN employees e ON e.id = d.employee_id
      WHERE d.lane = 'ops' AND d.removed_at IS NULL AND e.lifecycle IN ('active','provisional')`),
  ]);
  return { day, agents: agents?.results, duties: duties?.results,
    workerEvidence: includeWorkerEvidence ? await workerEvidence(db, now) : undefined,
    arrivals: includeWorkerEvidence ? await arrivalInputs(db, now) : undefined, mailboxes: [
    { id: "boss-intake", name: BOSS_INTAKE_MAILBOX, handler: "the Boss OS mail handler" },
    { id: "simone-intake", name: SIMONE_MAILBOX, handler: "the Boss OS mail handler" },
    ...BRAND_MAILBOXES.map(({ brand }) => ({ id: brand, name: brand + " Workspace inbox", handler: "the Workspace intake and account readers" })),
    { id: "pnp-corporate-outreach", name: "Porch & Party office replies", handler: "the Porch & Party outreach forwarding handler" },
  ] };
}

/**
 * WHAT THE ARRIVAL CHECK READS (owner, 28 Nov 2026: "sent" and "forwarded" count only when the receiving
 * end shows it arrived; rules in src/shared/boss/mail/arrival.mjs). Every agent email recorded as
 * sent on the previous Central day (ids and addresses only, never a body), and the kept
 * mornings with the card keys each carried and the send that carried it. The Mac asks the receiving
 * end about each one (scripts/ops/lib/simone-operations.mjs `readArrivals`).
 */
export async function arrivalInputs(db: D1Database, now = Date.now()) {
  const end = startOfDay(now);
  const start = startOfDay(end - 1);
  const [sent, mornings] = await db.batch([
    db.prepare(`SELECT id, message_id, from_addr, layout, sent_at FROM boss_sent_mail
      WHERE delivery_state = 'sent' AND sent_at >= ? AND sent_at < ? ORDER BY sent_at LIMIT 400`).bind(start, end),
    // Every morning the reply feed can reach back to: ten read a reply shown three weeks ago as never shown.
    db.prepare(`SELECT day, payload, sent_at, created_at FROM morning_digests ORDER BY day DESC LIMIT ?`).bind(REPLY_LOOKBACK_DAYS + 5),
  ]);
  const keysOf = (payload: string) => {
    try {
      const p = JSON.parse(payload) as { decide?: { key?: string | null }[]; still_yours?: { key?: string | null }[] };
      return [...(p.decide ?? []), ...(p.still_yours ?? [])].map((d) => d?.key).filter((k): k is string => typeof k === "string" && k.startsWith("reply:"));
    } catch { return []; }
  };
  const rows = (mornings?.results ?? []) as { day: string; payload: string; sent_at: number | null; created_at: number }[];
  const carried = [];
  for (const m of rows) {
    // The send that carried this morning: its digest in the sent log on or after the build, that day.
    const mail = m.sent_at == null ? null : await db.prepare(`SELECT id, message_id, from_addr, layout, sent_at FROM boss_sent_mail
      WHERE layout = 'digest' AND delivery_state = 'sent' AND sent_at >= ? AND sent_at < ? ORDER BY sent_at LIMIT 1`)
      .bind(startOfDay(m.sent_at), m.sent_at + 3_600_000).first<{ id: string; message_id: string; from_addr: string; layout: string; sent_at: number }>();
    carried.push({ day: m.day, built_at: m.created_at, sent_at: m.sent_at, keys: keysOf(m.payload), mail: mail ?? null });
  }
  return { start, end, sent: sent?.results ?? [], mornings: carried };
}

export async function operatingReport(db: D1Database, now = Date.now()) {
  const report = await readReport(db);
  return report?.day === dayIdInZone(now) ? report : null;
}

/**
 * ONE POWERS CHECK A WEEK (parity gap G9, 27 Dec 2026): null when this week's is already on Updates.
 * A week whose log could not be read is not used up, so a later day still checks it. Warns only.
 */
async function weeklyPowers(db: D1Database, day: string) {
  const week = `simone-powers-${weekOf(day)}`;
  const read = <T>(what: string, sql: string) => db.prepare(sql).all<T>().then(({ results }) => results).catch((error: unknown) => {
    console.error(`simone: powers check could not read ${what} (${error instanceof Error ? error.message : String(error)})`);
    return null;
  });
  if (await db.prepare(`SELECT 1 FROM boss_task_notices WHERE id = ?`).bind(week).first()) return null;
  const [log, firsts, runs] = await Promise.all([
    read<{ agent: string; tool: string; last: string }>("the action log",
      `SELECT agent, tool, MAX(day) AS last FROM agent_actions WHERE phase = 'result' AND outcome = 'ok' GROUP BY agent, tool`),
    read<{ agent: string; first: string }>("the action log", `SELECT agent, MIN(day) AS first FROM agent_actions GROUP BY agent`),
    read<{ agent: string; at: number }>("the job records",
      `SELECT LOWER(e.name) AS agent, MAX(r.finished_at) AS at FROM duty_runs r
       JOIN standing_duties d ON d.id = r.duty_id JOIN employees e ON e.id = d.employee_id
       WHERE r.outcome = 'ok' AND r.source <> 'manual' GROUP BY e.name`),
  ]);
  const scheduled = runs?.map(({ agent, at }) => ({ agent, last: dayIdInZone(at) })) ?? null;
  return { key: log && firsts && scheduled ? week : `${week}-unread`, ...agentUse({ today: day, log, firsts, scheduled }) };
}

export async function storeOperatingReport(env: Env, input: unknown, now = Date.now()) {
  const parsed = reportShape.safeParse(input);
  if (!parsed.success || parsed.data.day !== dayIdInZone(now)) throw badRequest("The operating report needs today's nonempty inventory.");
  const report = parsed.data;
  let value = JSON.stringify(report);
  if (new TextEncoder().encode(value).length > 850_000 || containsCredential(value, env)) throw badRequest("The operating report was refused.");
  // Whether each job did the work it owed (agents/supervision.ts). Nothing is opened while she has operations stopped.
  const work = await operatingStopped(env.DB) ? null : await superviseJobs(env, report.rows, now).catch((error: unknown) => {
    console.error(`simone: the jobs' work list was not read (${error instanceof Error ? error.message : String(error)})`);
    const unread = ["COULDN'T CHECK: whether the jobs did their work; the list could not be read."];
    return { lines: unread, note: unread, coverage: null, replaces: [] as string[], paused: [] as string[] };
  });
  if (work) report.issues = [...work.lines, ...report.issues.filter((line) => !work.replaces.some((end) => line.endsWith(end))), ...work.paused];
  const powers = await weeklyPowers(env.DB, report.day).catch((error: unknown) => {
    console.error(`simone: the powers check did not run (${error instanceof Error ? error.message : String(error)})`);
    return null;
  });
  value = JSON.stringify(powers ? { ...report, powers: powers.rows } : report);
  const actionable = report.issues.filter((line) => line.startsWith("NOT WORKING:") || line.startsWith("COULDN'T CHECK:"));
  // The jobs' list speaks through `note`, so a line she was already told is not sent again (supervision.ts).
  const listed = new Set(work?.lines ?? []);
  const notices = actionable.filter((line) => line.startsWith("NOT WORKING:") && !listed.has(line));
  const previous = await readReport(env.DB);
  // "No proof yet" is a standing total, so it is news when it grows and on Monday with the proposal, not every morning.
  const unproven = (rows: { state: string; coverage: string }[]) => rows.filter((row) => row.coverage !== "paused" && row.state === "no_proof").length;
  const proofIsNews = Boolean(report.proposal) || !previous || unproven(report.rows) > unproven(previous.rows);
  const summary = [
    ...(work?.note ?? []),
    ...(notices.length ? notices.slice(0, 3) : actionable.filter((line) => !listed.has(line)).slice(0, 1)),
    ...(actionable.length > 3 ? [`The inventory has ${actionable.length} warnings in all.`] : []),
    ...(proofIsNews ? report.issues.filter((line) => line.endsWith("no proof yet.")).slice(0, 1) : []),
    ...(proofIsNews && work?.coverage ? [work.coverage] : []),
  ];
  const moves = await env.DB.prepare(`SELECT json_extract(detail, '$.line') AS line FROM task_events
    WHERE event = 'simone_route_changed' AND ts > ? AND ts <= ? ORDER BY ts, id`)
    .bind(previous?.observedAt ?? now - 86_400_000, now).all<{ line: string }>();
  const activity = await simoneActivitySummary(env.DB, now);
  const note = { section: "operations", at: new Date(now).toISOString(), title: "Simone’s operating check",
    lines: [...summary, ...moves.results.map(({ line }) => line), activity.line, ...(powers?.lines ?? []), ...(report.proposal ? [report.proposal] : [])],
    // A screen, never an /api link: her email holds the whole morning when it carries one (28 Nov 2026).
    link: { label: "See it on Updates", url: `${BOSS_ORIGIN}/?tab=updates` },
  };
  const key = `simone-operations-${report.day}`;
  const [saved] = await env.DB.batch([
    env.DB.prepare(`INSERT INTO settings (key, value, updated_at)
      SELECT ?, ?, ? WHERE ${OPERATIONS_ENABLED}
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      WHERE json_extract(settings.value, '$.day') < json_extract(excluded.value, '$.day')`).bind(SIMONE_OPERATIONS_SETTING, value, now),
    // changes() comes from the preceding setting write in this transaction. A duplicate or a
    // stop during the read cannot produce a second owner notice or replace the daily note.
    env.DB.prepare(`INSERT INTO morning_sections (section, job, day, body, status, told_at, created_at, updated_at)
      SELECT 'operations', 'simone', ?, ?, 'fresh', NULL, ?, ? WHERE changes() > 0
      ON CONFLICT(section) DO UPDATE SET day = excluded.day, body = excluded.body, status = 'fresh',
      told_at = NULL, updated_at = excluded.updated_at`).bind(report.day, JSON.stringify(note), now, now),
    env.DB.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
      SELECT ?, ?, 'ops', 'Simone', 'update', ?, ?, ?, 0
      WHERE changes() > 0 AND ? > 0 ON CONFLICT(id) DO NOTHING`)
      .bind(key, key, summary.some((line) => line.startsWith("NOT WORKING:")) ? "NOT WORKING: Simone’s operating check" : "COULDN'T CHECK: Simone’s operating check",
        summary.join("\n").slice(0, 2000), now, actionable.length),
  ]);
  if (!saved?.meta.changes && await operatingStopped(env.DB)) throw new AppError(409, "The owner stopped operations.");
  // On the Updates page only, never an email (needs_her 0): "i do not want all these emails".
  if (powers && saved?.meta.changes) await env.DB.prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her)
    VALUES (?, ?, 'ops', 'Simone', 'update', ?, ?, ?, 0) ON CONFLICT(id) DO NOTHING`)
    .bind(powers.key, powers.key, POWERS_TITLE, powers.lines.join("\n").slice(0, 2000), now).run();
  return { saved: Boolean(saved?.meta.changes), rows: report.rows.length, coverage: work?.coverage ?? null };
}
