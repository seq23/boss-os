/**
 * NOTHING IS SENT UNTIL THE REPLIES FROM THE GAP HAVE BEEN READ (24 Dec 2026).
 *
 * The outreach mailbox was removed on purpose, and from 8 Dec the engine could read no reply. An
 * opt-out sent by reply in that time may never have been read. So while `replies_unread_since` is in
 * outreach_settings (migration 0436 puts it there) nothing goes to anyone but the test recipient,
 * whatever mailbox is connected.
 *
 * Connecting a mailbox is not enough on its own: replies from that time went to other inboxes or
 * bounced, so a mailbox cannot show they were all read. The hold ends only by recording it
 * (POST /api/boss/outreach/replies-read-back), which first reads the connected mailbox and refuses if
 * it cannot, or if any reply is still unread.
 */
export const GAP_KEY = "replies_unread_since";
export const READ_BACK_KEY = "replies_read_back";

/** The date replies are unread from, or null. A failed query throws: the caller then sends nothing. */
export async function replyGap(db: D1Database): Promise<string | null> {
  const row = await db.prepare(`SELECT value FROM outreach_settings WHERE key = ?`).bind(GAP_KEY).first<{ value: string }>();
  return row ? row.value : null;
}

const dayMonth = (iso: string): string => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

export const gapRefusal = (since: string): string =>
  `Nothing is sent: replies since ${dayMonth(since)} have not all been read. While no mailbox was connected they went to other inboxes or bounced. ` +
  "Read them, add anyone who asked to stop to the do-not-email list, then record it (POST /api/boss/outreach/replies-read-back).";

export const NO_MAILBOX =
  "No mailbox connected: replies cannot be read and nothing is sent. It is checked again every hour and starts when a mailbox is connected.";

/** Google's answers for a mailbox that is not there (or no longer delegated to us); any other failure is its own error. */
export const mailboxGone = (err: unknown): boolean =>
  /unauthorized_client|invalid_grant[\s\S]*Invalid email or User ID/.test(String((err as Error)?.message ?? err));
