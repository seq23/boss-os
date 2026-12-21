/**
 * THE WEEKLY BRIEFING, READ (21 Dec 2026). The page is /?view=weekly. Rows are written only by the duty's delivery
 * (duties/deliverWeekly.ts); nothing here writes. Behind the same session as the rest of /api/boss.
 *
 *   GET /            the newest issue that is not a failure (a failed one is named when nothing else exists), the list of
 *                    issues, and the duty's own state (last run, suspended, next due) so the page can say where a run is.
 *   GET /?day=YYYY-MM-DD   the issue filed under that Monday.
 *
 * A failed read is a 502 the page words, never an empty page: "no issue yet" and "the store did not answer" are different sentences.
 */
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest } from "../lib/http";

export const weeklyBriefing = new Hono<{ Bindings: Env; Variables: Vars }>();
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const WEEKLY_DUTY_ID = "duty_exec_weekly";

/** A JSON column that will not parse is an empty list, never a throw: the page still shows the rest of the issue. */
function list(raw: unknown): any[] {
  if (typeof raw !== "string") return [];
  try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
}
function obj(raw: unknown): any {
  if (typeof raw !== "string") return null;
  try { const v = JSON.parse(raw); return v && typeof v === "object" ? v : null; } catch { return null; }
}

export function shapeIssue(row: any) {
  return {
    id: row.id, for_day: row.for_day, issue_no: row.issue_no,
    window_start: row.window_start, window_end: row.window_end, generated_at: row.generated_at,
    status: row.status, headline: row.headline, summary: row.summary, email_block: row.email_block,
    sections: list(row.sections), gaps: list(row.gaps), sources: list(row.sources),
    grade: obj(row.grade), shortfalls: list(row.shortfalls), written_by: row.written_by, floor: obj(row.floor),
  };
}

weeklyBriefing.get("/", async (c) => {
  const day = c.req.query("day");
  if (day && !DAY_RE.test(day)) throw badRequest("day is YYYY-MM-DD");
  const db = c.env.DB;
  const row = day
    ? await db.prepare(`SELECT * FROM weekly_briefings WHERE for_day = ? LIMIT 1`).bind(day).first<any>()
    : (await db.prepare(`SELECT * FROM weekly_briefings WHERE status != 'failed' ORDER BY for_day DESC LIMIT 1`).first<any>())
      ?? (await db.prepare(`SELECT * FROM weekly_briefings ORDER BY for_day DESC LIMIT 1`).first<any>());
  const issues = await db.prepare(`SELECT for_day, issue_no, status FROM weekly_briefings ORDER BY for_day DESC LIMIT 26`).all<any>();
  const duty = await db.prepare(
    `SELECT d.id, d.suspended, d.last_run_at, d.next_due_at, t.status AS task_status, t.error AS task_error
       FROM standing_duties d LEFT JOIN tasks t ON t.id = d.last_task_id WHERE d.id = ?`,
  ).bind(WEEKLY_DUTY_ID).first<any>();
  return ok(c, { issue: row ? shapeIssue(row) : null, issues: issues.results ?? [], duty: duty ?? null });
});
