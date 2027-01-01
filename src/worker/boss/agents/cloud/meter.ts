/**
 * What the cloud turns cost: one 'container_turn' row when a turn starts and one 'container_run' row when
 * it ends (task_events, no new table). Dollars are Cloudflare's list price with no included usage taken
 * off, so the figure runs high, never low. The figure counts inside the one monthly Cloudflare budget.
 * Anything that cannot be read is "unknown", never "under": no turn starts.
 */
import type { Env } from "../../env";
import { noticeOnce } from "../../service/notices";
import { cloudflareOverage, MAIN_READING_FRESH_MS } from "../../router/modelLedger";
import { CLOUDFLARE_OVERAGE_CAP_CENTS } from "../../../../shared/models/ledger.mjs";

// standard-1: 1/2 vCPU, 4 GiB memory, 8 GB disk. Per-second list prices read 1 Jan 2027 at
// developers.cloudflare.com/containers/pricing/
export const DOLLARS_PER_SECOND = 4 * 0.0000025 + 0.5 * 0.00002 + 8 * 0.00000007;
export const DAY_HOURS_NOTE = 4;
/** A turn with no end row never counts for more than the runner's own hour. */
const TURN_MAX_SECONDS = 3600;

export async function startRun(db: D1Database, turn: string, taskId: string, agent: string, now: number) {
  await db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?, ?, ?, 'container_turn', ?) ON CONFLICT(id) DO NOTHING`)
    .bind(`tev_turn_${turn}`, taskId, now, JSON.stringify({ agent })).run();
}

/** Once per turn. `ran` false: the container never started, so it cost nothing. `answered`: the turn did its work. */
export async function endRun(db: D1Database, turn: string, now: number, ran = true, answered = false) {
  await db.prepare(
    `INSERT INTO task_events (id, task_id, ts, event, detail)
     SELECT ?1, task_id, ?2, 'container_run', json_object('seconds', s, 'dollars', s * ?3, 'answered', ?7)
       FROM (SELECT task_id, CASE WHEN ?4 = 1 THEN MIN(?5, MAX(0, (?2 - ts) / 1000.0)) ELSE 0 END AS s FROM task_events WHERE id = ?6)
      WHERE true ON CONFLICT(id) DO NOTHING`,
  ).bind(`tev_run_${turn}`, now, DOLLARS_PER_SECOND, ran ? 1 : 0, TURN_MAX_SECONDS, `tev_turn_${turn}`, ran && answered ? 1 : 0).run();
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

/**
 * Why no turn may start, or null when one may. Cloudflare's use past the plan (Workers AI, as read) plus
 * these containers is held under the one monthly limit. The figure is read on her Mac daily, so a Mac
 * away more than two days also keeps the container shut.
 */
export async function budgetRefusal(db: D1Database, now: number): Promise<string | null> {
  const s = await spent(db, now);
  if (!s) return "the container meter could not be read";
  try {
    const o = await cloudflareOverage(db, now);
    if (o.mainReadAt === null || now - o.mainReadAt > MAIN_READING_FRESH_MS) return "Cloudflare use has not been read in the last 2 days";
    const cents = o.totalCents + Math.ceil(s.monthDollars * 100);
    if (cents >= CLOUDFLARE_OVERAGE_CAP_CENTS) {
      return `Cloudflare use past the plan is $${(cents / 100).toFixed(2)} this month, at the $${(CLOUDFLARE_OVERAGE_CAP_CENTS / 100).toFixed(2)} limit`;
    }
    return null;
  } catch {
    return "Cloudflare use could not be read";
  }
}

/** One row per key, ever: true for the caller that wrote it. */
async function firstTime(db: D1Database, key: string, taskId: string, now: number): Promise<boolean> {
  const row = await db.prepare(`INSERT INTO task_events (id, task_id, ts, event) VALUES (?, ?, ?, 'container_note') ON CONFLICT(id) DO NOTHING`)
    .bind(`tev_${key}`, taskId, now).run();
  return row.meta.changes > 0;
}

/** Said once a day: more than four container hours (a card to Simone). `taskId` is the item in hand. */
export async function meterNotes(env: Env, taskId: string, s: Spent, now: number) {
  if (s.daySeconds <= DAY_HOURS_NOTE * 3600) return;
  const task = await env.DB.prepare(`SELECT id, lane, title FROM tasks WHERE id = ?`).bind(taskId).first<{ id: string; lane: string; title: string }>();
  if (!task || !(await firstTime(env.DB, `cloud_hours_${new Date(now).toISOString().slice(0, 10)}`, taskId, now))) return;
  await noticeOnce(env, {
    task, fromName: "Simone", kind: "cloud_hours", subject: "Cloud runs passed four hours today",
    lines: [`Cloud turns have run ${(s.daySeconds / 3600).toFixed(1)} hours today, more than ${DAY_HOURS_NOTE}. Find what is keeping them busy.`],
  });
}
