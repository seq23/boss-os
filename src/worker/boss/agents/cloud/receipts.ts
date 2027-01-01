/**
 * A RECEIPT FOR AN OUTSIDE SEND, kept in Boss OS and never on the machine that sends: a cloud container's
 * disk is gone at the end of its turn, so a ledger there cannot tell a retry anything. Written before the
 * send and read by every retry. A send that may have left is never sent again.
 *
 * `item` is what is being done (one post, one message), `action` what is done to it. Rows sit in `settings`,
 * so no migration. A read or write that fails throws, and the caller sends nothing.
 */
const keyOf = (item: string, action: string) => `receipt:${action}:${item}`;

export type Claim = "yours" | "sent" | "unconfirmed";

/** "yours": send now. "sent": it went. "unconfirmed": an earlier try may have sent it, so do not. */
export async function claimReceipt(db: D1Database, item: string, action: string, now: number): Promise<Claim> {
  const taken = await db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, 'sending', ?) ON CONFLICT(key) DO NOTHING`)
    .bind(keyOf(item, action), now).run();
  if (taken.meta.changes > 0) return "yours";
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(keyOf(item, action)).first<{ value: string }>();
  return row?.value === "sent" ? "sent" : "unconfirmed";
}

export async function closeReceipt(db: D1Database, item: string, action: string, now: number): Promise<void> {
  await db.prepare(`UPDATE settings SET value = 'sent', updated_at = ? WHERE key = ?`).bind(now, keyOf(item, action)).run();
}

/** Only for a send KNOWN not to have left. A receipt marked sent stays. */
export async function dropReceipt(db: D1Database, item: string, action: string): Promise<void> {
  await db.prepare(`DELETE FROM settings WHERE key = ? AND value = 'sending'`).bind(keyOf(item, action)).run();
}

/**
 * A form she had Simone send, claimed by the run about to press it. True only for that run: a retry of the same item
 * (a new lease) reads another run's receipt and does not press again.
 */
export async function claimSend(db: D1Database, item: string, lease: number, now: number): Promise<boolean> {
  const value = `sending:${lease}`;
  const key = keyOf(item, "browse_send");
  await db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING`).bind(key, value, now).run();
  return (await db.prepare(`SELECT value FROM settings WHERE key = ?`).bind(key).first<{ value: string }>())?.value === value;
}
