import { dayOf, startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import { heldForReset } from "../../../shared/boss/backends/parkedWait.mjs";
import { outOfPlanRoom } from "../../../shared/boss/supervision/owed.mjs";
import { GRID } from "../../../shared/boss/grid.mjs";

/** Reaches back past a monthly duty and a late finish. */
const LOOK_BACK = 40 * 86_400_000;
const OPEN = new Set(["queued", "running"]);

type DutyTask = {
  duty: string; status: string; created_at: number; run: string | null; claimed_at: number | null;
  seat_exhausted_until: number | null; seat_exhausted_by: string | null; reason: string | null;
};

/** When the plan room holding this unfinished task comes back, or null when something else is wrong with it. */
function planRoomUntil(task: DutyTask, now: number): number | null {
  if (!OPEN.has(task.status)) return null;
  const hold = heldForReset({ ...task, parked: Boolean(task.run) && task.claimed_at == null }, now);
  return hold.held && (hold.kind === "report" || outOfPlanRoom(null, task.reason)) ? hold.until : null;
}

/**
 * The work each duty was last owed: the tasks filed on its latest day before today, finished however late, plus
 * any older one never finished. `waiting` is set only when every unfinished one is held for AI plan room.
 */
async function dutyBatches(db: D1Database, end: number, now: number) {
  try {
    const rows = await db.prepare(`SELECT json_extract(t.input, '$.duty_id') AS duty, t.status, t.created_at, r.id AS run, r.claimed_at,
        b.exhausted_until AS seat_exhausted_until, b.exhausted_by AS seat_exhausted_by, b.exhausted_reason AS reason
      FROM tasks t
      LEFT JOIN backend_runs r ON r.id = (SELECT id FROM backend_runs WHERE task_id = t.id ORDER BY started_at DESC LIMIT 1)
      LEFT JOIN execution_backends b ON b.id = r.backend_id
      WHERE t.created_at < ?2 AND (t.created_at >= ?1 OR t.status IN ('queued', 'running'))
        AND json_extract(t.input, '$.duty_id') IS NOT NULL`).bind(end - LOOK_BACK, end).all<DutyTask>();
    if (!rows.success || !Array.isArray(rows.results)) return null;
    const duties = new Map<string, DutyTask[]>();
    for (const task of rows.results) duties.set(task.duty, [...duties.get(task.duty) ?? [], task]);
    return Object.fromEntries([...duties].map(([duty, tasks]) => {
      const latest = Math.max(0, ...tasks.filter((t) => t.created_at >= end - LOOK_BACK).map((t) => t.created_at));
      const day = latest ? dayOf(latest) : "";
      const batch = tasks.filter((t) => dayOf(t.created_at) === day);
      const older = tasks.filter((t) => OPEN.has(t.status) && dayOf(t.created_at) !== day);
      const unfinished = [...batch.filter((t) => t.status !== "done"), ...older];
      const holds = unfinished.map((t) => planRoomUntil(t, now)).filter((until): until is number => until !== null);
      return [duty, {
        day,
        source: batch.length,
        handled: batch.filter((t) => t.status === "done").length,
        open: batch.filter((t) => OPEN.has(t.status)).length,
        carried: older.length,
        waiting: unfinished.length && holds.length === unfinished.length
          ? { since: Math.min(...unfinished.map((t) => t.created_at)), until: Math.max(...holds) } : null,
      }];
    }));
  } catch {
    return null;
  }
}

/** Counts and run receipts only. Mail, task text, and run logs stay in their source systems. */
export async function workerEvidence(db: D1Database, now: number) {
  const end = startOfDay(now);
  const start = startOfDay(end - 1);
  async function counts(sql: string) {
    try {
      const rows = await db.prepare(sql).bind(start, end).all<{ id: string; source: number; handled: number }>();
      return rows.success && Array.isArray(rows.results)
        ? Object.fromEntries(rows.results.map(({ id, source, handled }) => [id, { source, handled }])) : null;
    } catch {
      return null;
    }
  }

  const [duties, runs, workflows, worker, properties] = await Promise.all([
    dutyBatches(db, end, now),
    counts(`SELECT duty_id AS id, COUNT(*) AS source,
      SUM(CASE WHEN outcome = 'ok' THEN 1 ELSE 0 END) AS handled
      FROM duty_runs WHERE finished_at >= ? AND finished_at < ? AND source = 'launchd' GROUP BY duty_id`),
    counts(`SELECT job AS id, COUNT(*) AS source,
      SUM(CASE WHEN outcome = 'ok' THEN 1 ELSE 0 END) AS handled
      FROM cloud_job_dispatches WHERE due_at >= ? AND due_at < ? AND event <> 'own-run' GROUP BY job`),
    counts(`SELECT 'boss-nightly' AS id, COUNT(*) AS source,
      COALESCE(SUM(CASE WHEN status = 'complete' THEN 1 ELSE 0 END), 0) AS handled
      FROM cron_runs WHERE started_at >= ?1 AND started_at < ?2
      UNION ALL
      SELECT 'cloud-clock', COUNT(*), COUNT(*) FROM cloud_job_dispatches WHERE claimed_at >= ?1 AND claimed_at < ?2 AND event <> 'own-run'`),
    counts(`SELECT reader AS id, COUNT(*) AS source, SUM(checked) AS handled FROM (
      SELECT reader, property_key, MIN(CASE WHEN state = 'blocked' THEN 0 ELSE 1 END) AS checked
      FROM property_health_readings WHERE read_at >= ? AND read_at < ? AND reader IN ('uptime','gsc')
      GROUP BY reader, property_key
    ) GROUP BY reader`),
  ]);

  return { day: dayOf(start), dutyBatches: duties, runs, workflows, worker, properties, propertyCount: GRID.length };
}
