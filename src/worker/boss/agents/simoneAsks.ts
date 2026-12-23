/**
 * SIMONE PHASE 5 — FOLLOW-THROUGH LEDGER (unified asks + daily chaser + dated one-off reminders).
 *
 * Every ask Simone accepts (or one-off dated reminder Sequoia sets, e.g. "remind me on the 12th")
 * lives in `simone_asks` so nothing gets dropped. Due open asks are chased daily and dated reminders
 * fire once on their target date/time in Central time (America/Chicago).
 */
import { newId } from "../lib/id";
import { CENTRAL, dayOf, instantAt } from "../../../shared/boss/schedule/clock.mjs";

export const DAILY_CHASE_MS = 24 * 3_600_000;
const DEFAULT_REMINDER_HOUR_CT = 9;
const OFFSET_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?(?:Z|[+-]\d{2}:\d{2})$/;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export interface SimoneAskRow {
  id: string;
  subject: string;
  summary: string;
  status: "open" | "done" | "cancelled";
  proof: string | null;
  next_chase_at: number | null;
  remind_at: number | null;
  kind: "ask" | "reminder";
  last_chased_at: number | null;
  created_at: number;
  updated_at: number;
  /** 1 = noted from something said by voice and not confirmed (migration 0429). */
  unconfirmed_voice: number;
}

/** Kept on what a spoken ask records, so a mis-heard name or number is never read later as confirmed. */
const BY_VOICE_SUBJECT = "By voice, unconfirmed: ";
const BY_VOICE = "(Said by voice, not yet confirmed.)";
/** The subject of her answer mail for a spoken message (agents/simone.ts fileVoiceAsk). */
export const BY_VOICE_ANSWER_SUBJECT = "By voice: ";

/** A reply to, or a forward of, one of our own mails about something said by voice: its subject is our stamp. Pure. */
export function repliesToSpokenMail(subject: string): boolean {
  if (!/^\s*(re|fwd?|fw)\s*:/i.test(subject)) return false;
  const rest = subject.replace(/^\s*((re|fwd?|fw)\s*:\s*)+/i, "").replace(/^(following up|reminder):\s*/i, "");
  return rest.startsWith(BY_VOICE_SUBJECT) || rest.startsWith(BY_VOICE_ANSWER_SUBJECT);
}

export interface FollowupNotice {
  id: string;
  kind: "ask" | "reminder";
  subject: string;
  happened: string;
  details: string[];
}

/**
 * Parse an ISO timestamp with offset, a numeric epoch ms, or a YYYY-MM-DD date string
 * (interpreted as 9:00 AM Central time, America/Chicago). Returns null if invalid.
 */
export function parseCentralTimestamp(value: unknown, defaultHour = DEFAULT_REMINDER_HOUR_CT): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (OFFSET_TS.test(trimmed)) {
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  if (DATE_ONLY.test(trimmed)) {
    const [y, m, d] = trimmed.split("-").map(Number) as [number, number, number];
    const check = Date.parse(trimmed);
    if (!Number.isFinite(check) || dayOf(check, "UTC") !== trimmed) return null;
    try {
      const ms = instantAt(CENTRAL, y, m, d, defaultHour, 0);
      return Number.isFinite(ms) ? ms : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function logAsk(
  db: D1Database,
  input: { subject: string; summary: string; next_chase_at?: unknown; kind?: "ask" | "reminder"; remind_at?: unknown; byVoice?: boolean },
  now = Date.now(),
): Promise<{ ok: true; ask: SimoneAskRow } | { ok: false; code: string; reason: string }> {
  let subject = typeof input.subject === "string" ? input.subject.trim() : "";
  let summary = typeof input.summary === "string" ? input.summary.trim() : "";
  const kind = input.kind === "reminder" ? "reminder" : "ask";
  if (!subject || subject.length > 200) return { ok: false, code: "ASK_SUBJECT_REQUIRED", reason: "A short subject (1-200 chars) is required." };
  if (!summary || summary.length > 2000) return { ok: false, code: "ASK_SUMMARY_REQUIRED", reason: "A summary (1-2000 chars) is required." };

  let remindAt: number | null = null;
  let nextChaseAt: number | null = null;

  if (kind === "reminder") {
    remindAt = parseCentralTimestamp(input.remind_at);
    if (remindAt === null) return { ok: false, code: "REMIND_TIME_REQUIRED", reason: "Provide remind_at as YYYY-MM-DD (Central time) or an ISO timestamp with offset." };
  } else {
    if (input.next_chase_at !== undefined && input.next_chase_at !== null) {
      nextChaseAt = parseCentralTimestamp(input.next_chase_at);
      if (nextChaseAt === null) return { ok: false, code: "CHASE_TIME_INVALID", reason: "next_chase_at must be YYYY-MM-DD or an ISO timestamp with offset." };
    } else {
      nextChaseAt = now + DAILY_CHASE_MS;
    }
  }

  const unconfirmed = input.byVoice ? 1 : 0;
  if (unconfirmed) {
    subject = `${BY_VOICE_SUBJECT}${subject}`.slice(0, 200);
    summary = `${BY_VOICE} ${summary}`.slice(0, 2000);
  }

  const id = newId("ask");
  await db.prepare(
    `INSERT INTO simone_asks (id, subject, summary, status, proof, next_chase_at, remind_at, kind, last_chased_at, created_at, updated_at, unconfirmed_voice)
     VALUES (?, ?, ?, 'open', NULL, ?, ?, ?, NULL, ?, ?, ?)`,
  ).bind(id, subject, summary, nextChaseAt, remindAt, kind, now, now, unconfirmed).run();

  const ask: SimoneAskRow = {
    id, subject, summary, status: "open", proof: null, next_chase_at: nextChaseAt, remind_at: remindAt,
    kind, last_chased_at: null, created_at: now, updated_at: now, unconfirmed_voice: unconfirmed,
  };
  return { ok: true, ask };
}

export async function setReminder(
  db: D1Database,
  input: { subject: string; summary?: string; remind_at: unknown; byVoice?: boolean },
  now = Date.now(),
): Promise<{ ok: true; ask: SimoneAskRow } | { ok: false; code: string; reason: string }> {
  const subject = typeof input.subject === "string" ? input.subject.trim() : "";
  const summary = typeof input.summary === "string" && input.summary.trim() ? input.summary.trim() : subject;
  return logAsk(db, { subject, summary, kind: "reminder", remind_at: input.remind_at, byVoice: input.byVoice }, now);
}

/**
 * Open asks and reminders. What was said by voice and not confirmed is LEFT OUT unless the caller asks for it, and
 * only a voice run does: a phone on a desk or a copied Siri key must never put words in front of a run that can use
 * the shell on her Mac or land changes, today or at tomorrow's daily wake.
 */
export async function listOpenAsks(
  db: D1Database,
  opts: { kind?: "ask" | "reminder"; limit?: number; withVoice?: boolean } = {},
): Promise<SimoneAskRow[]> {
  const limit = Math.min(100, Math.max(1, Number(opts.limit) || 50));
  const kind = opts.kind === "ask" || opts.kind === "reminder" ? opts.kind : null;
  const { results } = await db.prepare(
    `SELECT * FROM simone_asks WHERE status = 'open' AND (?1 IS NULL OR kind = ?1) AND (?2 = 1 OR unconfirmed_voice = 0)
     ORDER BY COALESCE(remind_at, next_chase_at, created_at) ASC LIMIT ?3`,
  ).bind(kind, opts.withVoice ? 1 : 0, limit).all<SimoneAskRow>();
  return results ?? [];
}

/** For her screen: what was noted from voice and is still open, newest first, so none of it is lost from sight. */
export async function listVoiceNoted(db: D1Database) {
  const { results } = await db.prepare(
    `SELECT id, kind, subject, summary, remind_at, created_at FROM simone_asks
     WHERE status = 'open' AND unconfirmed_voice = 1 ORDER BY created_at DESC, id LIMIT 50`,
  ).all<Pick<SimoneAskRow, "id" | "kind" | "subject" | "summary" | "remind_at" | "created_at">>();
  return results ?? [];
}

/**
 * Her Confirm or Close on a note said by voice (signed-in screen only). One guarded write: only an open, unconfirmed
 * note changes, so a second tap, or a note already settled elsewhere, changes nothing and says where it stands.
 * Confirm takes the stamps off and, for an ask, starts the daily follow-up again. It starts no work.
 */
export async function settleVoiceNote(
  db: D1Database,
  input: { id: string; action: "confirm" | "close" },
  now = Date.now(),
): Promise<{ ok: true; state: "confirmed" | "closed"; changed: boolean } | { ok: false; code: "ASK_NOT_FOUND" }> {
  const read = () => db.prepare(`SELECT * FROM simone_asks WHERE id = ?`).bind(input.id).first<SimoneAskRow>();
  const row = await read();
  if (!row) return { ok: false, code: "ASK_NOT_FOUND" };
  const unstamp = (text: string, stamp: string) => (text.startsWith(stamp) ? text.slice(stamp.length).trimStart() : text);
  const write = input.action === "confirm"
    ? db.prepare(
      `UPDATE simone_asks SET unconfirmed_voice = 0, subject = ?, summary = ?,
         next_chase_at = CASE WHEN kind = 'ask' THEN ? ELSE next_chase_at END, updated_at = ?
       WHERE id = ? AND status = 'open' AND unconfirmed_voice = 1`,
    ).bind(unstamp(row.subject, BY_VOICE_SUBJECT), unstamp(row.summary, BY_VOICE), now + DAILY_CHASE_MS, now, input.id)
    : db.prepare(
      `UPDATE simone_asks SET status = 'cancelled', updated_at = ?
       WHERE id = ? AND status = 'open' AND unconfirmed_voice = 1`,
    ).bind(now, input.id);
  const changed = (await write.run()).meta.changes === 1;
  if (changed) return { ok: true, state: input.action === "confirm" ? "confirmed" : "closed", changed };
  const current = await read();
  if (!current) return { ok: false, code: "ASK_NOT_FOUND" };
  return { ok: true, state: current.status === "open" ? "confirmed" : "closed", changed };
}

export async function completeAsk(
  db: D1Database,
  input: { id: string; proof?: string | null; status?: "done" | "cancelled" },
  now = Date.now(),
): Promise<{ ok: true; ask: SimoneAskRow } | { ok: false; code: string }> {
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!id || id.length > 160) return { ok: false, code: "ASK_ID_REQUIRED" };
  const status = input.status === "cancelled" ? "cancelled" : "done";
  const proof = typeof input.proof === "string" && input.proof.trim() ? input.proof.trim().slice(0, 2000) : null;
  const updated = await db.prepare(
    `UPDATE simone_asks SET status = ?, proof = COALESCE(?, proof), updated_at = ?
     WHERE id = ? AND status = 'open' RETURNING *`,
  ).bind(status, proof, now, id).first<SimoneAskRow>();
  if (!updated) {
    const existing = await db.prepare(`SELECT * FROM simone_asks WHERE id = ?`).bind(id).first<SimoneAskRow>();
    if (!existing) return { ok: false, code: "ASK_NOT_FOUND" };
    return { ok: true, ask: existing };
  }
  return { ok: true, ask: updated };
}

function formatCentralDate(ms: number): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: CENTRAL, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(new Date(ms));
}

/** Format a due ask or dated reminder as a clean plain-English notice for Sequoia. */
export function followupNotice(row: SimoneAskRow): FollowupNotice {
  if (row.kind === "reminder") {
    const when = row.remind_at ? formatCentralDate(row.remind_at) : "today";
    return {
      id: row.id,
      kind: "reminder",
      subject: `Reminder: ${row.subject}`,
      happened: `Here is the reminder you asked me to send for ${when} (Central time).`,
      details: [
        row.summary,
        "Reply if you'd like me to take care of anything on this or set another reminder.",
      ],
    };
  }
  if (row.unconfirmed_voice) {
    return {
      id: row.id,
      kind: "ask",
      subject: `Following up: ${row.subject}`,
      happened: "I noted this from something said by voice. It is not confirmed, and nothing more has been done with it.",
      details: [row.summary, "I will not chase it again. It stays listed under Tell Simone, where you can tap Confirm or Close."],
    };
  }
  return {
    id: row.id,
    kind: "ask",
    subject: `Following up: ${row.subject}`,
    happened: `Checking in on an open item I'm tracking for you: ${row.subject}.`,
    details: [
      `Where it stands: ${row.summary}`,
      "Reply with an update, or tell me to close it out.",
    ],
  };
}

/** Return all open asks due for a daily chase and all one-off reminders due now. */
export async function dueFollowups(db: D1Database, now = Date.now()): Promise<FollowupNotice[]> {
  const { results } = await db.prepare(
    `SELECT * FROM simone_asks
     WHERE status = 'open'
       AND ((kind = 'reminder' AND remind_at IS NOT NULL AND remind_at <= ?)
         OR (kind = 'ask' AND next_chase_at IS NOT NULL AND next_chase_at <= ?))
     ORDER BY COALESCE(remind_at, next_chase_at, created_at) ASC LIMIT 50`,
  ).bind(now, now).all<SimoneAskRow>();
  return (results ?? []).map(followupNotice);
}

/** Record that a due follow-up was sent: reminders close out; open asks advance to tomorrow. */
export async function markFollowupChased(db: D1Database, id: string, now = Date.now()): Promise<boolean> {
  const row = await db.prepare(`SELECT id, kind, status, unconfirmed_voice FROM simone_asks WHERE id = ?`).bind(id)
    .first<Pick<SimoneAskRow, "id" | "kind" | "status" | "unconfirmed_voice">>();
  if (!row || row.status !== "open") return false;
  if (row.kind === "reminder") {
    const r = await db.prepare(
      `UPDATE simone_asks SET status = 'done', last_chased_at = ?, updated_at = ? WHERE id = ? AND status = 'open'`,
    ).bind(now, now, id).run();
    return Boolean(r.meta.changes);
  }
  // A spoken note is chased once: no run is handed it, so a reply could not close it and the chase would never end.
  const nextChase = row.unconfirmed_voice ? null : now + DAILY_CHASE_MS;
  const r = await db.prepare(
    `UPDATE simone_asks SET last_chased_at = ?, next_chase_at = ?, updated_at = ? WHERE id = ? AND status = 'open'`,
  ).bind(now, nextChase, now, id).run();
  return Boolean(r.meta.changes);
}
