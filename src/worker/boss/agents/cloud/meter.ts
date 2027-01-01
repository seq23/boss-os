/**
 * What the cloud turns cost: one 'container_turn' row when a turn starts and one 'container_run' row when
 * it ends (task_events, no new table). Dollars are Cloudflare's list price with no included usage taken
 * off, so the figure runs high, never low. A meter that cannot be read is "unknown", never "under".
 */
import type { Env } from "../../env";
import { noticeOnce } from "../../service/notices";

// standard-1: 1/2 vCPU, 4 GiB memory, 8 GB disk. Per-second list prices read 1 Jan 2027 at
// developers.cloudflare.com/containers/pricing/
export const DOLLARS_PER_SECOND = 4 * 0.0000025 + 0.5 * 0.00002 + 8 * 0.00000007;
export const CAP_DOLLARS = 10;
export const DAY_HOURS_NOTE = 4;
/** A turn with no end row never counts for more than the runner's own hour. */
const TURN_MAX_SECONDS = 3600;

export async function startRun(db: D1Database, turn: string, taskId: string, agent: string, now: number) {
  await db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'container_turn', ?) ON CONFLICT(id) DO NOTHING`)
    .bind(`tev_turn_${turn}`, taskId, now, JSON.stringify({ agent })).run();
}

/** Once per turn. `ran` false: the container never started, so it cost nothing. */
export async function endRun(db: D1Database, turn: string, now: number, ran = true) {
  await db.prepare(
    `INSERT INTO task_events (id, task_id, ts, event, detail)
     SELECT ?1, task_id, ?2, 'container_run', json_object('seconds', s, 'dollars', s * ?3)
       FROM (SELECT task_id, CASE WHEN ?4 = 1 THEN MIN(?5, MAX(0, (?2 - ts) / 1000.0)) ELSE 0 END AS s FROM task_events WHERE id = ?6)
      WHERE true ON CONFLICT(id) DO NOTHING`,
  ).bind(`tev_run_${turn}`, now, DOLLARS_PER_SECOND, ran ? 1 : 0, TURN_MAX_SECONDS, `tev_turn_${turn}`).run();
}

export interface Spent { monthDollars: number; daySeconds: number }

/** This UTC month's dollars and this UTC day's seconds, a still-open turn counted up to now. Null: not known. */
export async function spent(db: D1Database, now: number): Promise<Spent | null> {
  const at = new Date(now);
  const month = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1);
  const day = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  try {
    const row = await db.prepare(
      `SELECT COALESCE(SUM(secs), 0) AS month, COALESCE(SUM(CASE WHEN ts >= ?1 THEN secs ELSE 0 END), 0) AS day
         FROM (SELECT s.ts AS ts, COALESCE(json_extract(e.detail, '$.seconds'), MIN(?2, MAX(0, (?3 - s.ts) / 1000.0))) AS secs
                 FROM task_events s LEFT JOIN task_events e ON e.id = 'tev_run_' || substr(s.id, 10)
                WHERE s.event = 'container_turn' AND s.ts >= ?4)`,
    ).bind(day, TURN_MAX_SECONDS, now, month).first<{ month: number; day: number }>();
    if (!row || !Number.isFinite(row.month) || !Number.isFinite(row.day)) return null;
    return { monthDollars: row.month * DOLLARS_PER_SECOND, daySeconds: row.day };
  } catch {
    return null;
  }
}

/** True only when the meter was read and is under the cap. */
export const underCap = (s: Spent | null) => s !== null && s.monthDollars < CAP_DOLLARS;

/** One row per key, ever: true for the caller that wrote it. */
async function firstTime(db: D1Database, key: string, taskId: string, now: number): Promise<boolean> {
  const row = await db.prepare(`INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'container_note') ON CONFLICT(id) DO NOTHING`)
    .bind(`tev_${key}`, taskId, now).run();
  return row.meta.changes > 0;
}

/**
 * The two notes, each said once: the month's cap reached (her Updates page that day, no email) and more
 * than four container hours in a day (a card to Simone). `taskId` is the item in hand.
 */
export async function meterNotes(env: Env, taskId: string, s: Spent, now: number) {
  const task = await env.DB.prepare(`SELECT id, lane, title FROM tasks WHERE id = ?`).bind(taskId).first<{ id: string; lane: string; title: string }>();
  if (!task) return;
  const iso = new Date(now).toISOString();
  if (s.monthDollars >= CAP_DOLLARS && (await firstTime(env.DB, `cloud_cap_${iso.slice(0, 7)}`, taskId, now))) {
    await noticeOnce(env, {
      task, fromName: "Simone", kind: "cloud_cap", needsHer: false, subject: "Cloud runs reached this month's limit",
      lines: [`The cloud runner's turns reached $${CAP_DOLLARS} this month, so background work now waits for your Mac.`,
        "What you ask for and urgent work still run in the cloud. Nothing for you to do."],
    });
  }
  if (s.daySeconds > DAY_HOURS_NOTE * 3600 && (await firstTime(env.DB, `cloud_hours_${iso.slice(0, 10)}`, taskId, now))) {
    await noticeOnce(env, {
      task, fromName: "Simone", kind: "cloud_hours", subject: "Cloud runs passed four hours today",
      lines: [`Cloud turns have run ${(s.daySeconds / 3600).toFixed(1)} hours today, more than ${DAY_HOURS_NOTE}. Find what is keeping them busy.`],
    });
  }
}
