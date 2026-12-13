import { freeDailyCap, freeMonthlyCap } from "../backends/guard";
import { CENTRAL, dayOf, instantAt, wallClock } from "../../../shared/boss/schedule/clock.mjs";

/**
 * A FREE SEARCH SERVICE'S DAILY ALLOWANCE, CLAIMED BEFORE THE CALL (owner, 5 Nov 2026: Brave Search
 * "capped at 20 searches a day"). The cap is read from `FREE_ROUTES` (backends/guard.ts), never from
 * a row or a request. One atomic upsert takes a slot only while `used` is under the cap, so two
 * researches at once cannot both take the twentieth. The day is Central, her day.
 */
export function centralDay(now: number): string {
  return dayOf(now);
}

export const GROUNDED_SERVICE = "svc_gemini_grounded";
export const GOOGLE_SEARCH_ZONE = "America/Los_Angeles";

/** Remember the provider's refusal for the day of the request, without taking another slot. */
export async function markFreeSearchRefused(db: D1Database, service: string, now: number): Promise<void> {
  await db.prepare(
    `INSERT INTO free_search_quota_days (service, day, used, updated_at, refused_at) VALUES (?1, ?2, 0, ?3, ?3)
     ON CONFLICT (service, day) DO UPDATE SET refused_at = MAX(COALESCE(refused_at, ?3), ?3), updated_at = MAX(updated_at, ?3)`,
  ).bind(service, centralDay(now), now).run();
}

export async function claimFreeSearch(
  db: D1Database,
  service: string,
  now: number = Date.now(),
): Promise<{ ok: true; used: number; cap: number } | { ok: false; used: number; cap: number; monthly?: boolean; refused?: boolean }> {
  const cap = freeDailyCap(service);
  const day = centralDay(now);
  if (cap <= 0) return { ok: false, used: 0, cap: 0 };
  // A monthly ceiling too (Brave: 900 a calendar month, Central). Checked before the day's slot.
  const month = freeMonthlyCap(service);
  if (month !== null) {
    const m = await db
      .prepare(`SELECT COALESCE(SUM(used), 0) AS used FROM free_search_quota_days WHERE service = ?1 AND day LIKE ?2`)
      .bind(service, `${day.slice(0, 7)}-%`)
      .first<{ used: number }>();
    const usedMonth = Number(m?.used ?? 0);
    if (usedMonth >= month) return { ok: false, used: usedMonth, cap: month, monthly: true };
  }
  // Google's allowance resets at Pacific midnight, while the slot ledger stays Central.
  const zone = service === GROUNDED_SERVICE ? GOOGLE_SEARCH_ZONE : CENTRAL;
  const clock = wallClock(now, zone);
  const windowStart = instantAt(zone, clock.y, clock.m, clock.d, 0, 0);
  const refused = `SELECT 1 FROM free_search_quota_days
    WHERE service = ?1 AND day BETWEEN ?3 AND ?2 AND refused_at >= ?4`;
  const res = await db
    .prepare(
      `INSERT INTO free_search_quota_days (service, day, used, updated_at) SELECT ?1, ?2, 1, ?5 WHERE NOT EXISTS (${refused})
       ON CONFLICT (service, day) DO UPDATE SET used = used + 1, updated_at = ?5 WHERE used < ?6`,
    )
    .bind(service, day, centralDay(windowStart), windowStart, now, cap)
    .run();
  const row = await db
    .prepare(`SELECT COALESCE((SELECT used FROM free_search_quota_days WHERE service = ?1 AND day = ?2), 0) AS used,
                     EXISTS (${refused}) AS refused`)
    .bind(service, day, centralDay(windowStart), windowStart)
    .first<{ used: number; refused: number }>();
  const used = row?.used ?? 0;
  if (res.meta.changes) return { ok: true, used, cap };
  return { ok: false, used, cap, ...(row?.refused ? { refused: true } : {}) };
}
