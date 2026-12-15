/**
 * ONE NOTE PER OUTAGE (her follow-up list, 15 Dec 2026). When no lane of the first_read chain can read her mail, every
 * email is still filed with Simone (it queues and is answered when a lane is back), but she is told ONCE, not once per
 * email. The first held email claims the outage row and carries the note; the rest stay quiet until any email is read
 * again (the outage is over and the row is cleared) or a day passes (a new note, so a long outage is never silent).
 * A store that fails answers "tell her": a duplicate note is cheaper than a silent outage.
 */
const KEY = "first_read_outage";
export const OUTAGE_NOTE_AFTER_MS = 24 * 3_600_000;

/** True when THIS email must carry the outage note. Atomic: two held emails at once cannot both claim it. */
export async function claimOutageNote(db: D1Database, now: number): Promise<boolean> {
  try {
    const claim = await db.prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, 'held', ?)
       ON CONFLICT(key) DO UPDATE SET value = 'held', updated_at = excluded.updated_at
       WHERE settings.updated_at <= ?`,
    ).bind(KEY, now, now - OUTAGE_NOTE_AFTER_MS).run();
    return (claim.meta?.changes ?? 1) > 0;
  } catch {
    return true;
  }
}

/** A first read just worked: the outage is over, so the next one gets its own note. */
export async function clearOutage(db: D1Database): Promise<void> {
  await db.prepare(`DELETE FROM settings WHERE key = ?`).bind(KEY).run().catch(() => undefined);
}
