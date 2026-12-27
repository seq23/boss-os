/**
 * The door her Mac drains, so a task that ended badly can reach her by email.
 *
 * ─── Why this exists at all ─────────────────────────────────────────────────
 *
 * Boss OS is a Cloudflare Worker and its only outbound mail capability is `message.reply()` on a
 * live inbound Email Routing event. A queue consumer finishing a task has no inbound message to
 * reply to, which is why nothing here has ever sent a completion email for a generic ops one-off —
 * `#danielle` repo changes and the KDP watch both get one only because both run on her Mac, where
 * `scripts/ops/notify.mjs` and its Resend key are.
 *
 * So the Worker writes the message down (migration 0273) and `scripts/ops/task-notices.mjs` sends
 * it from the Mac through the ONE roster module every employee email already goes through. This
 * file is the two ends of that: what is waiting, and what happened when it was tried.
 *
 * ─── THE OUTCOME IS RECORDED FROM THE SENDER'S ANSWER, NEVER OPTIMISTICALLY ─
 *
 * `/sent` is posted only after Resend accepted, and `/failed` carries the refusal. A drain that
 * marked rows sent before sending would turn "she was never told" back into a silence, which is the
 * exact shape of the bug this whole change closes one level up.
 */

import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, notFound } from "../lib/http";
import { logEvent } from "../lib/log";
import { newId } from "../lib/id";
import { UPDATES_DAYS, doorFor, updateRow, updatesSummary, updatesLine } from "../../../shared/boss/mail/noticeGate.mjs";
import { notesLine } from "../../../shared/boss/mail/ownerLayout.mjs";
import { about, fill, hasPlaceholder, namesFor, withoutNames } from "../agents/mailNames";

export const taskNotices = new Hono<{ Bindings: Env; Variables: Vars }>();

type NoticeRow = {
  id: string; task_id: string; lane: string; from_name: string; kind: string;
  subject: string; body: string; created_at: number; sent_at: number | null;
  attempts: number; holds: number; error: string | null;
};

/**
 * WHAT IS WAITING TO BE SENT, oldest first.
 *
 * `attempts` is capped here rather than in the drain: a notice whose address is wrong would
 * otherwise be retried six times a day forever, and the honest end of that is a row that stops
 * being offered and keeps its last refusal for anyone who asks why she was not told.
 */
export const MAX_SEND_ATTEMPTS = 5;

/**
 * A HELD NOTICE KEEPS ITS PLACE (repair, 6 Nov 2026). The plain-email gate on her Mac holds the same
 * words every run until the code that wrote them is fixed, and a fix job is opened for it. A hold is
 * therefore not a failed send: it is counted in `holds`, never `attempts`, so a finished report is
 * still offered once its sender is repaired. It has its own ceiling, so a hold never loops forever,
 * and both ceilings are named in `/pending` (rule 0).
 */
export const MAX_HOLDS = 10;

/**
 * `page` is her Updates list: it is not an email, so no mail gate applies and the title is filled too. A mail row
 * that names something also carries `plain`, the copy with no outside words, which the Mac sends if the gate would
 * not pass the named one; and `merge_key`, so two jobs whose plain subjects read alike stay two emails.
 */
async function named<T>(db: D1Database, rows: T[], page = false): Promise<T[]> {
  type Said = { subject?: unknown; body?: unknown };
  const names = await namesFor(db, rows.flatMap((r) => [(r as Said).subject, (r as Said).body]));
  return rows.map((row) => {
    const { subject, body } = row as Said;
    if (page) return { ...row, subject: fill(subject, names), body: fill(body, names) };
    const sent = { ...row, subject: withoutNames(subject), body: [fill(body, names), ...about(subject, body, names)].join("\n") };
    if (!hasPlaceholder(`${subject}\n${body}`)) return sent;
    return { ...sent, plain: { body: withoutNames(body) }, merge_key: String(subject ?? "").replace(/\[\[|\]\]/g, "") };
  });
}

taskNotices.get("/pending", async (c) => {
  const rows = await c.env.DB
    .prepare(
      `SELECT * FROM boss_task_notices
        WHERE sent_at IS NULL AND attempts < ? AND holds < ? AND needs_her = 1
        ORDER BY created_at LIMIT 500`,
    )
    .bind(MAX_SEND_ATTEMPTS, MAX_HOLDS)
    .all<NoticeRow & { tried?: string | null }>();
  // SIMONE FIRST: the one place these emails leave. A stop she has not tried and written off stays here, unsent.
  const waiting = (rows.results ?? []).filter((r) => doorFor(r) === "simone").length;
  const offered = (rows.results ?? []).filter((r) => doorFor(r) !== "simone").slice(0, 20);
  const stuck = await c.env.DB
    .prepare(
      `SELECT COALESCE(SUM(attempts >= ?1 OR holds >= ?2), 0) AS n,
              COALESCE(SUM(holds >= ?2), 0) AS held_out,
              COALESCE(SUM(holds > 0 AND holds < ?2 AND attempts < ?1), 0) AS held
         FROM boss_task_notices WHERE sent_at IS NULL AND needs_her = 1`,
    )
    .bind(MAX_SEND_ATTEMPTS, MAX_HOLDS)
    .first<{ n: number; held_out: number; held: number }>();
  return ok(c, {
    // Names go in here, on the way to her; the stored row keeps the placeholder.
    items: await named(c.env.DB, offered),
    held_for_simone: waiting,
    // Named rather than hidden: a notice nobody will retry is a thing she was not told.
    gave_up: stuck?.n ?? 0,
    // Of those, how many stopped on the hold ceiling; and how many are held now but still offered.
    gave_up_held: stuck?.held_out ?? 0,
    held: stuck?.held ?? 0,
    max_attempts: MAX_SEND_ATTEMPTS,
    max_holds: MAX_HOLDS,
  });
});

taskNotices.post("/:id/sent", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM boss_task_notices WHERE id = ?`).bind(id).first<NoticeRow>();
  if (!row) throw notFound("No such notice");
  if (row.sent_at) return ok(c, { id, sent_at: row.sent_at, already: true });

  const body = await c.req.json<{ from?: string }>().catch(() => ({} as { from?: string }));
  const now = Date.now();
  await c.env.DB.batch([
    c.env.DB.prepare(`UPDATE boss_task_notices SET sent_at = ?, attempts = attempts + 1, error = NULL WHERE id = ? AND sent_at IS NULL`)
      .bind(now, id),
    ...(row.kind === "simone_result" ? [c.env.DB.prepare(
      `UPDATE boss_inbound_mail SET reply_state = 'sent', replied_at = ?, reply_error = NULL
       WHERE task_id = ? AND outcome = 'SIMONE_QUEUED' AND authorised = 1`,
    ).bind(now, row.task_id)] : []),
  ]);
  await logEvent(c.env.DB, {
    level: "info", scope: "queue", event: "task_notice_sent", lane: row.lane, entityId: row.task_id,
    detail: { notice_id: id, kind: row.kind, from: body?.from ?? row.from_name },
  });
  return ok(c, { id, sent_at: now });
});

taskNotices.post("/:id/failed", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM boss_task_notices WHERE id = ?`).bind(id).first<NoticeRow>();
  if (!row) throw notFound("No such notice");

  const body = await c.req.json<{ error?: string; held?: boolean }>().catch(() => ({} as { error?: string; held?: boolean }));
  const error = typeof body?.error === "string" && body.error.trim() ? body.error.trim().slice(0, 500) : null;
  if (!error) throw badRequest("A failed send must say why", "Post { error: \"<what the sender refused with>\" }.");

  if (body?.held === true) {
    // The gate held it and opened a fix job: the words are wrong, not the send. Keep its place.
    await c.env.DB
      .prepare(`UPDATE boss_task_notices SET holds = holds + 1, error = ? WHERE id = ?`)
      .bind(error, id)
      .run();
    const holds = (row.holds ?? 0) + 1;
    await logEvent(c.env.DB, {
      level: "warn", scope: "queue", event: "task_notice_held", lane: row.lane, entityId: row.task_id,
      detail: { notice_id: id, kind: row.kind, holds, error },
    });
    return ok(c, { id, held: true, holds, attempts: row.attempts, gave_up: holds >= MAX_HOLDS });
  }

  await c.env.DB
    .prepare(`UPDATE boss_task_notices SET attempts = attempts + 1, error = ? WHERE id = ?`)
    .bind(error, id)
    .run();
  await logEvent(c.env.DB, {
    level: "error", scope: "queue", event: "task_notice_send_failed", lane: row.lane, entityId: row.task_id,
    detail: { notice_id: id, kind: row.kind, attempts: row.attempts + 1, error },
  });
  return ok(c, { id, attempts: row.attempts + 1, gave_up: row.attempts + 1 >= MAX_SEND_ATTEMPTS });
});

// ─── The Updates page (owner, 7 Nov 2026: email only when she must act) ─────────────────────────

/**
 * GET /updates — every notice that does not need her (needs_her = 0) from the last UPDATES_DAYS days,
 * newest first, shaped for the page, with the ONE count the morning email also reads (`summary`,
 * `line`): the page and the email cannot disagree. `?summary=1` returns the count alone.
 */
export async function readUpdates(db: D1Database, now = Date.now()) {
  const { results } = await db
    .prepare(`SELECT id, task_id, from_name, kind, subject, body, created_at, read_at FROM boss_task_notices
               WHERE needs_her = 0 AND created_at >= ? ORDER BY created_at DESC LIMIT 200`)
    .bind(now - UPDATES_DAYS * 86_400_000)
    .all<Record<string, unknown>>();
  const rows = (await named(db, results ?? [], true)).map((r) => updateRow(r));
  const summary = updatesSummary(rows);
  /*
   * THE WEEK'S NOTES (owner, 7 Nov 2026: "a weekly count of Notes shows when a new layout is
   * needed"). Emails to her that fit no layout went out as a Note; one line here counts them. A
   * failed read says so, never 0 (rule 0).
   */
  const notes = await db.prepare(`SELECT COUNT(*) AS n FROM boss_sent_mail WHERE layout = 'note' AND delivery_state = 'sent' AND sent_at >= ?`)
    .bind(now - UPDATES_DAYS * 86_400_000).first<{ n: number }>()
    .then((r) => ({ count: Number(r?.n ?? 0), line: notesLine(Number(r?.n ?? 0), UPDATES_DAYS) }))
    .catch(() => ({ count: null, line: "The count of plain notes this week did not load." }));
  return { rows, summary, line: updatesLine(summary), days: UPDATES_DAYS, notes };
}

taskNotices.get("/updates", async (c) => {
  const u = await readUpdates(c.env.DB);
  if (c.req.query("summary")) return ok(c, { summary: u.summary, line: u.line, days: u.days });
  return ok(c, u);
});

/** POST /:id/read { read?: boolean } — her tick on the page (false un-ticks). Only a page row. */
taskNotices.post("/:id/read", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ read?: boolean }>().catch(() => ({} as { read?: boolean }));
  const at = body?.read === false ? null : Date.now();
  const r = await c.env.DB.prepare(`UPDATE boss_task_notices SET read_at = ? WHERE id = ? AND needs_her = 0`).bind(at, id).run();
  if (!(r.meta.changes ?? 0)) throw notFound("No such update");
  return ok(c, { id, read_at: at });
});

/**
 * POST /update { key, from_name, subject, body } — a Mac job's "just so you know" line (the daily
 * disk check) as a page row, never an email. One row per key: the same key again is a no-op.
 */
const UPDATE_SENDERS = new Set(["Simone", "Kendra", "Danielle", "Camille", "Monique"]);
taskNotices.post("/update", async (c) => {
  const b = await c.req.json<{ key?: string; from_name?: string; subject?: string; body?: string }>().catch(() => ({} as Record<string, string>));
  const key = String(b?.key ?? "").trim();
  const from = String(b?.from_name ?? "").trim();
  const subject = String(b?.subject ?? "").trim();
  const text = String(b?.body ?? "").trim();
  if (!/^[a-z0-9][a-z0-9:._-]{2,80}$/.test(key) || !UPDATE_SENDERS.has(from) || !subject || subject.length > 160 || !text || text.length > 2000) {
    throw badRequest("An update needs key, from_name, subject and body", "key: a-z 0-9 : . _ - ; from_name: an employee's first name; subject ≤160; body ≤2000.");
  }
  const already = await c.env.DB.prepare(`SELECT id FROM boss_task_notices WHERE task_id = ? AND kind = 'update' LIMIT 1`).bind(key).first<{ id: string }>();
  if (already) return ok(c, { id: already.id, already: true });
  const id = newId("tnt");
  await c.env.DB
    .prepare(`INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops',?,'update',?,?,?,0)`)
    .bind(id, key, from, subject, text, Date.now())
    .run();
  return ok(c, { id }, 201);
});
