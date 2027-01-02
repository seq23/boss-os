/**
 * What the cloud turns cost: one 'container_turn' row when a turn starts and one 'container_run' row when
 * it ends (task_events, no new table). Dollars are Cloudflare's list price with no included usage taken
 * off, so the figure runs high, never low. It is added to the one month total of Cloudflare charges.
 * Anything that cannot be read is "unknown", never "under": no turn starts.
 */
import type { Env } from "../../env";
import { noticeOnce } from "../../service/notices";
import { cloudflareMonth, mayOptionalCloudflareWorkRun } from "../../router/modelLedger";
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

export interface Spent { dollarsSince: number; daySeconds: number }

/**
 * Dollars of the turns that ended at or after `since`, and this UTC day's seconds. A still-open turn is counted
 * up to now. Null: not known.
 */
export async function spent(db: D1Database, now: number, since: number = now): Promise<Spent | null> {
  const at = new Date(now);
  const day = Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate());
  try {
    const row = await db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN ended >= ?4 THEN secs ELSE 0 END), 0) AS since, COALESCE(SUM(CASE WHEN ts >= ?1 THEN secs ELSE 0 END), 0) AS day
         FROM (SELECT s.ts AS ts, COALESCE(e.ts, s.ts + ?2 * 1000) AS ended,
                      COALESCE(json_extract(e.detail, '$.seconds'), MIN(?2, MAX(0, (?3 - s.ts) / 1000.0))) AS secs
                 FROM task_events s LEFT JOIN task_events e ON e.id = 'tev_run_' || substr(s.id, 10)
                WHERE s.event = 'container_turn' AND s.ts >= MIN(?1, ?4 - ?2 * 1000))`,
    ).bind(day, TURN_MAX_SECONDS, now, since).first<{ since: number; day: number }>();
    if (!row || !Number.isFinite(row.since) || !Number.isFinite(row.day)) return null;
    return { dollarsSince: row.since * DOLLARS_PER_SECOND, daySeconds: row.day };
  } catch {
    return null;
  }
}

/**
 * Why no turn may start, or null when one may. The month's figure and the limit are the same ones every other
 * optional Cloudflare work asks (every per-use charge, her $30 a month with the plan inside it), so there is one
 * meter. The Worker reads that figure (router/cloudflareRead.ts), and her Mac's daily risk-watch does too; the
 * container turns that ended since it was read are added here.
 */
export async function budgetRefusal(db: D1Database, now: number): Promise<string | null> {
  const month = await mayOptionalCloudflareWorkRun(db, now);
  if (!month.run) return month.why;
  try {
    const read = await cloudflareMonth(db, now);
    const since = read ? await spent(db, now, read.readAt) : null;
    if (!read || !since) return "the container meter could not be read";
    const cents = Math.max(read.usedCents, read.projectedCents) + Math.ceil(since.dollarsSince * 100);
    if (cents >= CLOUDFLARE_OVERAGE_CAP_CENTS) {
      return `Cloudflare is at or heading past the budget: $${(cents / 100).toFixed(2)} of per-use charges against $${(CLOUDFLARE_OVERAGE_CAP_CENTS / 100).toFixed(2)} this bill month, these cloud turns included`;
    }
    return null;
  } catch {
    return "the month's Cloudflare total could not be read";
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
