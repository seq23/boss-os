/**
 * Simone's list of jobs whose work is not proven (23 Dec 2026). Code computes it from every Schedule row and what each
 * run recorded (rule: shared/boss/supervision/owed.mjs); no model decides what is on it. One `system_alarms` row per
 * cause holds it until every job in it is proven again, gives it one owner, asks for one repair, and reaches her
 * Today screen after one working day. `watchSimone` is Kendra's tick, so a missing run of Simone's is red without her.
 */
import schedule from "../../../shared/boss/schedule/manifest.json";
import { isPausedRow, statusOf } from "../../../shared/boss/businessMap.mjs";
import {
  causeLines, maxQuietMs, namesOf, outcomeOf, pastOneWorkingDay, PROBLEM, unprovenLine, type Item, type Outcome, type WorkRun,
} from "../../../shared/boss/supervision/owed.mjs";
import { clearAlarm, raiseAlarm } from "../alarms/kendra";
import type { Env } from "../env";
import { operatingStopped } from "../lib/operatingStop";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { newId } from "../lib/id";

type Row = { id: string; name: string; system?: string; business?: string; brand?: string; slots?: string[]; paused?: unknown; retired?: unknown; trigger?: { duty?: string; repo?: string } };
export type CheckRow = { id: string; coverage: string; state: string; evidence: string; ran?: boolean; work?: { owed: number; done: number } };
interface DutyRow {
  id: string; name: string; suspended: number; removed_at: number | null; created_at: number | string | null; reports: number;
  finished_at: number | null; outcome: string | null; reason: string | null; output_count: number | null;
  owed_count: number | null; wait_until: number | null; wait_for: string | null; down_since: number | null;
}

export const OWED_PREFIX = "output:owed:";
export const SIMONE_ALARM_KEY = "output:simone-daily-check";

const DUTIES = `SELECT d.id, d.name, d.suspended, d.removed_at, d.created_at,
    EXISTS(SELECT 1 FROM duty_runs x WHERE x.duty_id = d.id AND x.owed_count IS NOT NULL) AS reports,
    r.finished_at, r.outcome, r.reason, r.output_count, r.owed_count, r.wait_until, r.wait_for,
    (SELECT MIN(y.finished_at) FROM duty_runs y WHERE y.duty_id = d.id AND y.finished_at >
      COALESCE((SELECT MAX(z.finished_at) FROM duty_runs z WHERE z.duty_id = d.id AND z.outcome = 'ok'), 0)) AS down_since
  FROM standing_duties d LEFT JOIN duty_runs r ON r.id =
    (SELECT id FROM duty_runs WHERE duty_id = d.id ORDER BY finished_at DESC, id DESC LIMIT 1)`;

/** West Peek OS rows are West Peek's to supervise (Wren), not Simone's. */
export const supervisedRows = () => (schedule.rows as unknown as Row[]).filter((row) => row.system !== "west-peek-os");

const RANK: Record<Outcome["state"], number> = { off: 5, stopped: 4, unread: 3, waiting: 2, done: 1, nothing_owed: 1, unproven: 0 };

/** A job's outcome from the Worker-job count check in Simone's report, when that check read something. */
function fromCheck(check: CheckRow | undefined, now: number): Outcome | null {
  if (!check) return null;
  if (check.coverage === "paused") return { state: "off", proof: "Off by your choice." };
  if (check.work) {
    return outcomeOf({ off: false, reports: true, quiet: null, since: null, now,
      run: { at: now, outcome: "ok", reason: null, done: check.work.done, owed: check.work.owed, waitUntil: null, waitFor: null } });
  }
  if (check.state === "missing") return { state: "stopped", code: "FAILED", proof: check.evidence };
  if (check.state === "unknown") return { state: "unread", proof: check.evidence };
  return null;
}

/** Every supervised job with its outcome. Pure over what was read. */
export function judgeJobs(duties: DutyRow[], checks: CheckRow[], now: number): Item[] {
  const byDuty = new Map(duties.map((d) => [d.id, d]));
  type WorkerJob = { schedule?: string; kind?: string; source?: { count?: string }; handled?: { count?: string } };
  const jobs = (schedule as unknown as { workerJobs?: Record<string, WorkerJob> }).workerJobs ?? {};
  // Worker jobs whose items are counted each day: they report their work even on a day with nothing to read.
  const counted_ = new Set(Object.entries(jobs).filter(([, job]) => job.kind !== "plumbing"
    && !["unavailable", "existing"].includes(job.source?.count ?? "") && job.handled?.count !== "unavailable")
    .map(([id, job]) => job.schedule ?? id));
  const byRow = new Map(checks.filter((c) => c.id.startsWith("worker-check:")).map((c) => {
    const job = c.id.slice("worker-check:".length);
    return [jobs[job]?.schedule ?? job, c] as const;
  }));
  // A duty with no Schedule row is judged too: unknown to the list is never fine.
  const listed = new Set((schedule.rows as unknown as Row[]).map((row) => row.trigger?.duty).filter(Boolean));
  const unlisted: Row[] = duties.filter((d) => !listed.has(d.id) && !d.removed_at)
    .map((d) => ({ id: d.id, name: d.name, trigger: { duty: d.id } }));
  return [...supervisedRows(), ...unlisted].map((row) => {
    const duty = row.trigger?.duty ? byDuty.get(row.trigger.duty) : undefined;
    const run: WorkRun | null = duty?.finished_at ? {
      at: duty.finished_at, outcome: duty.outcome ?? "failed", reason: duty.reason, done: duty.output_count,
      owed: duty.owed_count, waitUntil: duty.wait_until, waitFor: duty.wait_for, downSince: duty.down_since,
    } : null;
    const off = isPausedRow(row) || Boolean(duty && (duty.suspended || duty.removed_at));
    const created = duty?.created_at;
    const since = typeof created === "number" ? created : created ? Date.parse(created) || null : null;
    let outcome = outcomeOf({ off, run, reports: Boolean(duty?.reports), quiet: maxQuietMs(row.slots), since, now });
    const check = byRow.get(row.id);
    const counted = off ? null : fromCheck(check, now);
    if (counted && RANK[counted.state] > RANK[outcome.state]) outcome = counted;
    const other = row.trigger?.repo && row.trigger.repo !== "boss-os";
    const okAt = check?.state === "verified" || check?.ran ? now : run?.outcome === "ok" ? run.at : null;
    return { id: row.id, name: row.name, duty: row.trigger?.duty, group: other ? "repos" as const : "jobs" as const,
      reports: Boolean(duty?.reports) || counted_.has(row.id), okAt, ...outcome };
  });
}

const alarmKey = (cause: string) => `${OWED_PREFIX}${cause.replace(/[^A-Za-z0-9_.#:@ -]/g, "-")}`.slice(0, 200);

/**
 * `lines` is the whole list (Updates); `note` is what the morning email says: a problem the day it reaches her, a count
 * of the ones already told, and each told one once when it is proven fixed. Never the same line every day.
 * `replaces` ends the older per-job report lines that one of these lines now says.
 */
export interface Supervision { lines: string[]; note: string[]; coverage: string; items: Item[]; replaces: string[] }

/**
 * May this job leave the line it was on? Proven, switched off or holding a restart time: yes. A job that has never
 * reported work owed cannot prove it, so a good run since it was listed lets it go (never called fixed).
 */
const leaves = (j: Item, listed: number) => j.state === "done" || j.state === "nothing_owed" || j.state === "off"
  || (j.state === "waiting" && j.code !== "PLAN_ROOM")
  || (j.state === "unproven" && !j.reports && (j.okAt ?? 0) > listed);

/** The line is closed: the repair it queued and nobody started is no longer work, so it is not left beside a new one. */
async function cancelRepair(env: Env, key: string, now: number): Promise<void> {
  const task = await env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ task_id: string | null }>();
  if (!task?.task_id) return;
  const gone = await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', finished_at = ?, error = ? WHERE id = ? AND status = 'queued'`)
    .bind(now, "Cancelled: its line on Simone's list closed before the repair started.", task.task_id).run();
  if (gone.meta.changes) {
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'cancelled',?)`)
      .bind(newId("tev"), task.task_id, now, JSON.stringify({ reason: "supervision line closed", alarm_key: key })).run();
  }
}

/** Work the list: open or keep one alarm per cause, escalate after a working day, close only what may leave. */
export async function superviseJobs(env: Env, checks: CheckRow[], now = Date.now()): Promise<Supervision> {
  const { results: duties } = await env.DB.prepare(DUTIES).all<DutyRow>();
  const items = judgeJobs(duties, checks, now);
  const byId = new Map(items.map((i) => [i.id, i]));
  const { results: open } = await env.DB.prepare(
    `SELECT alarm_key, subject_id, first_at, text, hers FROM system_alarms WHERE status = 'open' AND alarm_key LIKE ?`,
  ).bind(`${OWED_PREFIX}%`).all<{ alarm_key: string; subject_id: string | null; first_at: number; text: string; hers: number }>();
  const before = new Map(open.map((a) => [a.alarm_key, a]));
  const causes = new Map(causeLines(items).map((c) => [alarmKey(c.cause), c]));
  const idsOn = (subject: string | null | undefined) => (subject ?? "").split(",").filter((id) => byId.has(id));
  // When each job was first listed, and whether she was told, whatever line it was on then: a new cause is not a new job.
  const known = new Map<string, { first: number; told: boolean }>();
  for (const a of open) {
    for (const id of idsOn(a.subject_id)) {
      const had = known.get(id);
      known.set(id, { first: Math.min(had?.first ?? a.first_at, a.first_at), told: Boolean(had?.told || a.hers) });
    }
  }
  // A duty another open alarm already covers has its repair; two repairs would be two owners.
  const { results: others } = await env.DB.prepare(
    `SELECT subject_id FROM system_alarms WHERE status = 'open' AND alarm_key LIKE 'output:%' AND alarm_key NOT LIKE ?`,
  ).bind(`${OWED_PREFIX}%`).all<{ subject_id: string | null }>();
  const taken = new Set(others.map((a) => a.subject_id));
  const lines: { text: string; hers: boolean; told: boolean }[] = [];
  const fixed: string[] = [];
  for (const key of new Set([...causes.keys(), ...before.keys()])) {
    const now_ = causes.get(key);
    const was = before.get(key);
    // A job that was on this line and may not leave it stays: going quiet is not being fixed.
    const held = idsOn(was?.subject_id).filter((id) => !PROBLEM.has(byId.get(id)!.state) && !leaves(byId.get(id)!, known.get(id)!.first));
    const members = [...new Set([...(now_?.jobs ?? []), ...held])];
    if (!members.length) {
      const left = idsOn(was?.subject_id).map((id) => byId.get(id)!);
      const done = left.filter((j) => j.state === "done" || j.state === "nothing_owed");
      const again = left.filter((j) => j.state === "unproven");
      await clearAlarm(env, key, again.length ? "It ran again; work owed not counted."
        : "No job is left on it: proven, off, waiting with a restart time, or listed under another cause.", now);
      await cancelRepair(env, key, now);
      if (was?.hers && done.length) fixed.push(`FIXED: ${namesOf(done)}.`);
      if (was?.hers && again.length) fixed.push(`RAN AGAIN, work owed not counted: ${namesOf(again)}.`);
      continue;
    }
    const first = Math.min(was?.first_at ?? now, ...members.map((id) => known.get(id)?.first ?? now));
    const hers = pastOneWorkingDay(first, now);
    const more = held.length ? ` ${held.length} more on this line ${held.length === 1 ? "is" : "are"} not proven fixed.` : "";
    const text = now_ ? `${now_.text}${more}` : unprovenLine(members.map((id) => byId.get(id)!));
    // No repair for a wait: there is nothing in the code to change while the plans are out of room.
    const repair = key !== alarmKey("jobs:PLAN_ROOM") && key !== alarmKey("repos:PLAN_ROOM")
      && !members.every((id) => taken.has(byId.get(id)!.duty ?? ""));
    await raiseAlarm(env, { key, kind: "output_floor", text, hers, repair, first_at: first, subject_id: members.join(","), owner: now_?.owner }, now);
    lines.push({ text, hers, told: Boolean(was?.hers) || members.every((id) => known.get(id)?.told) });
  }
  const news = lines.filter((l) => l.hers && !l.told).map((l) => l.text);
  const stillOpen = lines.filter((l) => l.hers && l.told).length + Math.max(0, news.length - 3);
  const live = items.filter((i) => i.state !== "off");
  const reporting = live.filter((i) => i.reports && i.state !== "unproven").length;
  const unproven = live.filter((i) => i.state === "unproven").length;
  const notFine = live.filter((i) => PROBLEM.has(i.state)).length;
  const filed = new Set([...causes.values()].flatMap((c) => c.jobs));
  const jobs = (schedule as unknown as { workerJobs?: Record<string, { schedule?: string }> }).workerJobs ?? {};
  const replaces = checks.filter((c) => c.id.startsWith("worker-check:")).filter((c) => {
    const job = c.id.slice("worker-check:".length);
    return filed.has(jobs[job]?.schedule ?? job);
  }).map((c) => ` — ${c.evidence}`);
  return {
    items,
    replaces,
    lines: lines.sort((a, b) => Number(b.hers) - Number(a.hers)).map((l) => l.text),
    note: [...news.slice(0, 3), ...(stillOpen ? [`${stillOpen} more open ${stillOpen === 1 ? "problem is" : "problems are"} on Today, with who has each.`] : []), ...fixed],
    coverage: `Work owed and done: ${reporting} of ${live.length} jobs report it; ${unproven} are unproven and ${notFine} are not working.`,
  };
}

/**
 * Kendra's tick: red when Simone's daily run stored no report by `fromHour` Central. It never depends on her run.
 * 11: her run fires 06:00-06:20 and again from 10:00 (the Mac is off 07:00-10:00, install-simone-commands.sh).
 */
export async function watchSimone(env: Env, hour: number, now = Date.now(), fromHour = 11): Promise<"ran" | "early" | "off" | "red"> {
  const day = dayIdInZone(now);
  const stored = await env.DB.prepare(`SELECT json_extract(value, '$.day') AS day FROM settings WHERE key = 'simone_operations'`)
    .first<{ day: string | null }>();
  if (stored?.day === day) {
    await clearAlarm(env, SIMONE_ALARM_KEY, "Today's check ran.", now);
    return "ran";
  }
  if (statusOf("Simone") === "off" || await operatingStopped(env.DB)) return "off";
  // Never stored once = not set up here (a new database), not a skipped run.
  if (hour < fromHour || !stored) return "early";
  const open = await env.DB.prepare(`SELECT 1 AS n FROM system_alarms WHERE alarm_key = ? AND status = 'open'`).bind(SIMONE_ALARM_KEY).first();
  if (open) return "red";
  const alarm = {
    key: SIMONE_ALARM_KEY, kind: "output_floor" as const,
    text: `NOT WORKING: Simone's daily check has not run today (last one ${stored.day}), so nothing is checking whether jobs did their work. Kendra has it.`,
  };
  await raiseAlarm(env, alarm, now);
  await raiseAlarm(env, { ...alarm, hers: true }, now);
  return "red";
}
