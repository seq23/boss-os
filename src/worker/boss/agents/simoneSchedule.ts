/**
 * SIMONE BOOKS HER OWN NEXT LOOK (the owner's "i wanna maksure simone nad noelle have the same capabilities"; West Peek OS's
 * chiefs have had `schedule_work` since July). A booking files a later turn on her work list at a Central time.
 *
 * IT CANNOT LOOP, AND THE SERVER SAYS SO, NOT THE PROMPT:
 *  - a booked turn (`scheduled` on its input) can never book or resume anything, so no turn schedules its successor;
 *  - at most SCHEDULE_ACTIVE_MAX jobs run, SCHEDULE_ADDS_PER_DAY are booked a day, and SCHEDULE_TURNS_PER_DAY booked
 *    turns are filed a Central day (over that a due job waits; it is not dropped);
 *  - one job holds at most one waiting turn;
 *  - a repeat ends after SCHEDULE_REPEAT_DAYS, a one-off cannot be further off than SCHEDULE_ONCE_DAYS;
 *  - what the owner paused only the owner resumes, and the same words under a new key stay refused.
 *
 * A booked turn IS a daily-run turn (source `simone_daily`): the same short tool list, sealed mail and calendar, no
 * helper, browser or send, never an email to the owner, and it is ranked with the daily run, after every other kind of work.
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { operatingStopped } from "../lib/operatingStop";
import { readJsonObject } from "../router/types";
import { carriesSecretLine, containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { dayIdInZone, inOwnerZone, zonedTime } from "../../../shared/boss/timezone";
import { fileSimoneMessage, simoneDayStart } from "./simone";
import { SIMONE } from "./simoneAuthority";

export const SCHEDULE_ACTIVE_MAX = 10;
export const SCHEDULE_ADDS_PER_DAY = 6;
export const SCHEDULE_TURNS_PER_DAY = 4;
export const SCHEDULE_REPEAT_DAYS = 30;
export const SCHEDULE_ONCE_DAYS = 60;

const DAY = 86_400_000;
type Every = "once" | "day" | "week" | "month";

export interface ScheduleRow {
  job_key: string;
  words: string;
  reason: string;
  every: Every;
  at: string;
  weekday: number | null;
  day: number | null;
  next_at: number;
  ends_at: number;
  status: "ACTIVE" | "PAUSED" | "RETIRED";
  status_why: string;
  paused_by: "owner" | "simone" | null;
}

/** The first time after `after` that a repeat falls, on the Central clock (a change day keeps the wall time). Pure. */
export function nextAt(spec: { every: Exclude<Every, "once">; at: string; weekday?: number | null; day?: number | null }, after: number): number {
  const [y, m, d] = dayIdInZone(after).split("-").map(Number) as [number, number, number];
  const [hour, minute] = spec.at.split(":").map(Number) as [number, number];
  const on = (year: number, month: number, day: number) => zonedTime(year, month, day, hour, undefined, minute);
  if (spec.every === "month") {
    const here = on(y, m, spec.day ?? 1);
    return here > after ? here : on(y, m + 1, spec.day ?? 1);
  }
  for (let i = 0; i <= 7; i += 1) {
    if (spec.every === "week" && new Date(Date.UTC(y, m - 1, d + i)).getUTCDay() !== spec.weekday) continue;
    const t = on(y, m, d + i);
    if (t > after) return t;
  }
  return on(y, m, d + 7); // unreachable for a valid spec
}

const whole = (value: unknown, lo: number, hi: number): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= lo && value <= hi ? value : null;

function firstAt(args: Record<string, unknown>, every: Every, at: string, weekday: number | null, day: number | null, now: number) {
  if (every !== "once") return nextAt({ every, at, weekday, day }, now);
  if (args.on === undefined) return nextAt({ every: "day", at }, now);
  const found = typeof args.on === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(args.on) : null;
  if (!found) return null;
  const [y, m, d] = [Number(found[1]), Number(found[2]), Number(found[3])];
  if (new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) !== args.on) return null;
  const [hour, minute] = at.split(":").map(Number) as [number, number];
  return zonedTime(y, m, d, hour, undefined, minute);
}

const shown = (row: ScheduleRow) => ({
  job_key: row.job_key, words: row.words, reason: row.reason, every: row.every, at: row.at,
  ...(row.every === "week" ? { weekday: row.weekday } : {}), ...(row.every === "month" ? { day: row.day } : {}),
  status: row.status, status_why: row.status_why, paused_by: row.paused_by,
  next_central: row.status === "ACTIVE" ? inOwnerZone(row.next_at) : null,
});

export interface ScheduleCaller {
  taskId: string;
  /** The turn answers words the owner gave (her page, her tell, her own email), so a pause or resume is the owner's. */
  owner: boolean;
  /** This turn was itself booked: it may read and pause, never book or resume. */
  booked: boolean;
}

/** One shape, so it sits in `simoneTool`'s union beside the answers that carry a `note`. */
export interface ScheduleAnswer {
  ok: boolean;
  code?: string;
  receipt?: string;
  already?: boolean;
  job?: ReturnType<typeof shown>;
  jobs?: ReturnType<typeof shown>[];
  note?: undefined;
}

export async function scheduleWork(env: Env, task: unknown, caller: ScheduleCaller, now = Date.now()): Promise<ScheduleAnswer> {
  const args = typeof task === "string" && task.length <= 2000 ? readJsonObject(task) : null;
  const op = args?.op;
  if (!args || (op !== "list" && op !== "add" && op !== "pause" && op !== "resume")) return { ok: false, code: "SCHEDULE_OP_REQUIRED" } as const;
  const db = env.DB;
  if (op === "list") {
    const rows = await db.prepare(`SELECT * FROM simone_schedule WHERE status != 'RETIRED' ORDER BY next_at LIMIT 50`).all<ScheduleRow>();
    return { ok: true, receipt: "schedule_work:list", jobs: rows.results.map(shown) } as const;
  }
  if (caller.booked && op !== "pause") return { ok: false, code: "BOOKED_TURN_CANNOT_BOOK" } as const;
  const byKey = (key: string) => db.prepare(`SELECT * FROM simone_schedule WHERE job_key = ?`).bind(key).first<ScheduleRow>();
  const active = async () => (await db.prepare(`SELECT COUNT(*) AS n FROM simone_schedule WHERE status = 'ACTIVE'`).first<{ n: number }>())!.n;
  const why = typeof args.reason === "string" ? args.reason.trim().slice(0, 300) : "";

  if (op === "add") {
    const words = typeof args.words === "string" ? args.words.trim() : "";
    if (words.length < 10 || words.length > 500) return { ok: false, code: "SCHEDULE_WORDS_10_TO_500" } as const;
    if (!why) return { ok: false, code: "SCHEDULE_REASON_REQUIRED" } as const;
    if (containsCredential(`${words}\n${why}`, env) || carriesSecretLine(`${words}\n${why}`)) return { ok: false, code: "CREDENTIAL_NOT_KEPT" } as const;
    const every = args.every;
    if (every !== "once" && every !== "day" && every !== "week" && every !== "month") return { ok: false, code: "SCHEDULE_EVERY_REQUIRED" } as const;
    const at = typeof args.at === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(args.at) ? args.at : null;
    if (!at) return { ok: false, code: "SCHEDULE_AT_HH_MM" } as const;
    const weekday = every === "week" ? whole(args.weekday, 0, 6) : null;
    if (every === "week" && weekday === null) return { ok: false, code: "SCHEDULE_WEEKDAY_0_TO_6" } as const;
    const day = every === "month" ? whole(args.day, 1, 28) : null;
    if (every === "month" && day === null) return { ok: false, code: "SCHEDULE_DAY_1_TO_28" } as const;
    const next = firstAt(args, every, at, weekday, day, now);
    if (next === null) return { ok: false, code: "SCHEDULE_ON_YYYY_MM_DD" } as const;
    if (next <= now || next > now + SCHEDULE_ONCE_DAYS * DAY) return { ok: false, code: "SCHEDULE_TIME_OUT_OF_RANGE" } as const;
    const asked = typeof args.job_key === "string" ? args.job_key : "";
    if (asked && !/^[a-z0-9][a-z0-9-]{2,59}$/.test(asked)) return { ok: false, code: "SCHEDULE_JOB_KEY_INVALID" } as const;
    const key = asked || `job-${(await sha256Hex([words.toLowerCase(), every, at, weekday, day, args.on ?? ""].join("|"))).slice(0, 16)}`;
    // A paused job stays paused: not under its own key, and not re-booked word for word under a new one.
    const paused = await db.prepare(`SELECT * FROM simone_schedule WHERE status = 'PAUSED' AND (job_key = ? OR lower(words) = lower(?)) LIMIT 1`)
      .bind(key, words).first<ScheduleRow>();
    if (paused) return { ok: false, code: "JOB_IS_PAUSED", job: shown(paused) } as const;
    const held = await byKey(key);
    if (held?.status === "ACTIVE") return { ok: true, receipt: held.job_key, already: true, job: shown(held) } as const;
    if (await active() >= SCHEDULE_ACTIVE_MAX) return { ok: false, code: "SCHEDULE_FULL" } as const;
    const today = await db.prepare(`SELECT COUNT(*) AS n FROM simone_schedule WHERE booked_at >= ?`).bind(simoneDayStart(now)).first<{ n: number }>();
    if (today!.n >= SCHEDULE_ADDS_PER_DAY) return { ok: false, code: "SCHEDULE_DAY_CAP" } as const;
    const ends = every === "once" ? next : now + SCHEDULE_REPEAT_DAYS * DAY;
    await db.prepare(`INSERT INTO simone_schedule (job_key, words, reason, every, at, weekday, day, next_at, ends_at, status, booked_by, booked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)
      ON CONFLICT(job_key) DO UPDATE SET words = excluded.words, reason = excluded.reason, every = excluded.every, at = excluded.at,
        weekday = excluded.weekday, day = excluded.day, next_at = excluded.next_at, ends_at = excluded.ends_at, status = 'ACTIVE',
        status_why = '', paused_by = NULL, booked_by = excluded.booked_by, booked_at = excluded.booked_at
      WHERE simone_schedule.status = 'RETIRED'`)
      .bind(key, words, why, every, at, weekday, day, next, ends, caller.taskId, now).run();
    return { ok: true, receipt: key, job: shown((await byKey(key))!) } as const;
  }

  const row = typeof args.job_key === "string" ? await byKey(args.job_key) : null;
  if (!row) return { ok: false, code: "SCHEDULE_JOB_NOT_FOUND" } as const;
  if (row.status === "RETIRED") return { ok: false, code: "JOB_IS_RETIRED" } as const;
  if (op === "pause") {
    if (!why) return { ok: false, code: "SCHEDULE_REASON_REQUIRED" } as const;
    // The owner's pause is never downgraded to Simone's by a later Simone pause.
    const by = caller.owner || row.paused_by === "owner" ? "owner" : "simone";
    await db.batch([
      db.prepare(`UPDATE simone_schedule SET status = 'PAUSED', status_why = ?, paused_by = ? WHERE job_key = ?`).bind(why, by, row.job_key),
      db.prepare(`UPDATE tasks SET status = 'cancelled' WHERE employee_id = ? AND status = 'queued'
        AND CASE WHEN json_valid(input) THEN json_extract(input, '$.scheduled') END = ?`).bind(SIMONE, row.job_key),
    ]);
    return { ok: true, receipt: row.job_key, job: shown((await byKey(row.job_key))!) } as const;
  }
  if (row.status === "ACTIVE") return { ok: true, receipt: row.job_key, already: true, job: shown(row) } as const;
  if (row.paused_by === "owner" && !caller.owner) return { ok: false, code: "OWNER_PAUSED_IT" } as const;
  const next = row.every === "once" ? row.next_at : nextAt({ ...row, every: row.every }, now);
  if (next <= now || (row.every !== "once" && next > row.ends_at)) {
    await db.prepare(`UPDATE simone_schedule SET status = 'RETIRED', status_why = 'Its time had passed.' WHERE job_key = ?`).bind(row.job_key).run();
    return { ok: false, code: "JOB_HAS_ENDED" } as const;
  }
  if (await active() >= SCHEDULE_ACTIVE_MAX) return { ok: false, code: "SCHEDULE_FULL" } as const;
  await db.prepare(`UPDATE simone_schedule SET status = 'ACTIVE', status_why = '', paused_by = NULL, next_at = ? WHERE job_key = ?`)
    .bind(next, row.job_key).run();
  return { ok: true, receipt: row.job_key, job: shown((await byKey(row.job_key))!) } as const;
}

const followUpBody = (row: ScheduleRow) => [
  `A follow-up you booked (job ${row.job_key}). Do only this: ${row.words}`,
  `Why you booked it: ${row.reason}`,
  `If that reason is gone, pause it: schedule_work {"op":"pause","job_key":"${row.job_key}","reason":"..."}. This turn cannot book or resume anything.`,
].join("\n");

/** Files the turns that have come due. The five-minute tick runs it; nothing is filed while the owner's stop holds. */
export async function fileDueSimoneSchedule(env: Env, now = Date.now()) {
  const filed: string[] = [];
  if (await operatingStopped(env.DB)) return filed;
  const db = env.DB;
  const due = await db.prepare(`SELECT * FROM simone_schedule WHERE status = 'ACTIVE' AND next_at <= ? ORDER BY next_at, job_key LIMIT 20`)
    .bind(now).all<ScheduleRow>();
  const today = await db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE employee_id = ? AND created_at >= ?
    AND CASE WHEN json_valid(input) THEN json_extract(input, '$.scheduled') END IS NOT NULL`)
    .bind(SIMONE, simoneDayStart(now)).first<{ n: number }>();
  let room = SCHEDULE_TURNS_PER_DAY - today!.n;
  const retire = (key: string, why: string) =>
    db.prepare(`UPDATE simone_schedule SET status = 'RETIRED', status_why = ? WHERE job_key = ? AND status = 'ACTIVE'`).bind(why, key).run();
  for (const row of due.results) {
    if (row.every !== "once" && now > row.ends_at) {
      await retire(row.job_key, `Ended after ${SCHEDULE_REPEAT_DAYS} days.`);
      continue;
    }
    const waiting = await db.prepare(`SELECT 1 AS x FROM tasks WHERE employee_id = ? AND status IN ('queued', 'running')
      AND CASE WHEN json_valid(input) THEN json_extract(input, '$.scheduled') END = ?`).bind(SIMONE, row.job_key).first();
    if (waiting || room <= 0) continue;
    const id = await fileSimoneMessage(env, {
      source: "simone_daily", unit: "follow-up", scheduled: row.job_key,
      subject: `Simone’s follow-up: ${row.words.slice(0, 100)}`, body: followUpBody(row),
    }, `sched:${row.job_key}:${row.next_at}`, now);
    filed.push(id);
    room -= 1;
    if (row.every === "once") {
      await retire(row.job_key, "Ran once.");
      continue;
    }
    const next = nextAt({ ...row, every: row.every }, now);
    await db.prepare(`UPDATE simone_schedule SET next_at = ?, last_filed_at = ? WHERE job_key = ?`).bind(next, now, row.job_key).run();
    if (next > row.ends_at) await retire(row.job_key, `Ended after ${SCHEDULE_REPEAT_DAYS} days.`);
  }
  return filed;
}
