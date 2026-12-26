/**
 * WHAT A RUN INSIDE THE WORKER OWED AND DID (25 Dec 2026). A GitHub job reports this on its clock slot and a duty
 * on its duty run; a job the Worker runs itself wrote nothing, so the daily check could only say "shows no work".
 * It goes in the same clock table those slots use: one row per job per Central day, the latest run of the day.
 * Writing it never fails the job: a record that could not be written is logged, and the job then reads as not
 * having reported, never as owing nothing.
 */
import { CENTRAL, dayOf } from "../../../shared/boss/schedule/clock.mjs";
import { OWED_UNREAD } from "../../../shared/boss/supervision/owed.mjs";
import { newId } from "../lib/id";

export interface RunRecord {
  /** null: the run tried to read the work owed and could not. */
  owed: number | null;
  done: number;
  /** Why nothing was owed. Kept only when `owed` is 0. */
  why?: string;
  /** Why the run did not finish its work. */
  failed?: string;
  waitUntil?: number | null;
  waitFor?: string | null;
}

/** An idle run later the same day does not erase the work the day's earlier run did in full. */
const KEEP = `excluded.owed_count = 0 AND excluded.outcome = 'ok' AND cloud_job_dispatches.outcome = 'ok'
  AND cloud_job_dispatches.owed_count > 0 AND cloud_job_dispatches.output_count >= cloud_job_dispatches.owed_count`;

/** As RunRecord, and for a run that said nothing about its work: `owed` undefined, `done` unknown. Stored as empty, never 0. */
export type SaidRun = Omit<RunRecord, "owed" | "done"> & { owed: number | null | undefined; done: number | null };

export async function recordRun(db: D1Database, job: string, r: RunRecord, now = Date.now()): Promise<void> {
  try {
    await writeRun(db, job, r, now);
  } catch (err) {
    console.error(`boss run record for ${job} was not written`, err);
  }
}

/** The write itself. It throws, for a caller that must tell its sender the record was not kept. */
export async function writeRun(db: D1Database, job: string, r: SaidRun, now = Date.now()): Promise<void> {
  const owed = r.owed === undefined ? null : r.owed === null ? OWED_UNREAD : r.owed;
  await db.prepare(
    `INSERT INTO cloud_job_dispatches (key, job, event, due_at, claimed_at, dispatched_at, started_at, finished_at, status, attempts,
       outcome, detail, owed_count, output_count, owed_why, wait_until, wait_for)
     VALUES (?1, ?2, 'own-run', ?3, ?3, ?3, ?3, ?3, 'accepted', 1, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
     ON CONFLICT(key) DO UPDATE SET finished_at = excluded.finished_at, outcome = excluded.outcome, detail = excluded.detail,
       owed_count = CASE WHEN ${KEEP} THEN cloud_job_dispatches.owed_count ELSE excluded.owed_count END,
       output_count = CASE WHEN ${KEEP} THEN cloud_job_dispatches.output_count ELSE excluded.output_count END,
       owed_why = CASE WHEN ${KEEP} THEN NULL ELSE excluded.owed_why END,
       wait_until = excluded.wait_until, wait_for = excluded.wait_for`,
  ).bind(
    `${job}:own:${dayOf(now, CENTRAL)}`, job, now,
    r.failed || r.owed === null ? "failed" : "ok", r.failed?.slice(0, 300) ?? null, owed, r.done,
    owed === 0 ? r.why?.slice(0, 160) ?? null : null, r.waitUntil ?? null, r.waitFor?.slice(0, 120) ?? null,
  ).run();
}

/**
 * The same record for a duty whose job the Worker runs: a duty run, which is where the daily check reads duties.
 * A run she started by hand says so, and the daily check does not judge the duty by it.
 */
export async function recordDutyRun(db: D1Database, r: RunRecord & { duty: string; job: string; metric: string; manual?: boolean }, now = Date.now()): Promise<void> {
  try {
    await writeDutyRun(db, { ...r, localJob: `worker:${r.job}`, source: r.manual ? "manual" : "worker" }, now);
  } catch (err) {
    console.error(`boss duty run record for ${r.duty} was not written`, err);
  }
}

/** The duty-run write itself. It throws, and keeps `writeRun`'s meanings: an unsaid `owed` or `done` stays empty. */
export async function writeDutyRun(db: D1Database, r: SaidRun & { duty: string; localJob: string; source: "worker" | "manual" | "launchd"; metric: string | null }, now = Date.now()): Promise<void> {
  const at = Date.now();
  const reason = r.failed?.slice(0, 300) ?? (r.owed === 0 && r.why ? `NOTHING OWED because ${r.why.slice(0, 160)}` : null);
  await db.prepare(
    `INSERT INTO duty_runs (id, duty_id, local_job, started_at, finished_at, outcome, reason, source, created_at, output_count, output_metric, owed_count,
       wait_until, wait_for)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).bind(newId("dr"), r.duty, r.localJob, now, at, r.failed || r.owed === null ? "failed" : "ok", reason, r.source, at,
    r.done, r.done === null ? null : r.metric, r.owed === undefined ? null : r.owed === null ? OWED_UNREAD : r.owed,
    r.waitUntil ?? null, r.waitFor?.slice(0, 120) ?? null).run();
}

/**
 * The hourly tick's lanes, counted. Each lane still has its own waitUntil and its own catch; the catch names the
 * lane here, and once all have finished the tick records how many it started and how many did not fail.
 */
export function hourlyLanes(ctx: Pick<ExecutionContext, "waitUntil">) {
  const running: Promise<unknown>[] = [];
  const broke: string[] = [];
  return {
    waitUntil(work: Promise<unknown>) {
      running.push(work);
      ctx.waitUntil(work);
    },
    failed: (what: string) => (err: unknown) => {
      broke.push(what);
      console.error(`boss ${what} failed`, err);
    },
    end(db: D1Database, now: number) {
      ctx.waitUntil(Promise.allSettled(running).then(() => recordRun(db, "boss-os-wrangler-toml", {
        owed: running.length,
        done: running.length - broke.length,
        ...(broke.length && { failed: `these hourly lanes failed: ${broke.join(", ")}` }),
      }, now)));
    },
  };
}
