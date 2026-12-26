/**
 * A launchd job's own run record. It goes in the same table as a Worker job's (runRecord.ts), one row per job per
 * Central day. Nothing here trusts the caller: the job is the Schedule row that lists the label, and a number that
 * is not a sound count is stored as unknown, never as 0.
 */
import { stampDutyRun, type StampedDuty } from "../duties/stamp";
import { macRow } from "../../../shared/boss/supervision/macRun.mjs";
import { OWED_UNREAD } from "../../../shared/boss/supervision/owed.mjs";
import { writeDutyRun, writeRun } from "./runRecord";

const count = (v: unknown, least = 0): number | null => (typeof v === "number" && Number.isInteger(v) && v >= least && v <= 999_999_999 ? v : null);
const words = (v: unknown, most: number): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, most) : undefined);
// A restart time is epoch milliseconds, far past the count cap. One more than 8 days out would hide the work left.
const restart = (v: unknown, now: number): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= now + 8 * 86_400_000 ? v : null);

export type MacRecorded = { recorded: boolean; job: string };

/** A string is why the report was refused. A write that fails throws, so the sender hears it was not kept. */
export async function recordMacRun(db: D1Database, body: unknown, now = Date.now()): Promise<MacRecorded | string> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const row = macRow(typeof b.label === "string" ? b.label : "");
  if (!row) return "no Mac job in the Schedule has that launchd label";
  // A job with a duty reports on the duty's run, and a second record would be two for one run. A row marked
  // "run_record": "mac" says its script writes no duty run itself, so this report IS the duty's run (25 Dec 2026:
  // the marketplace job's count was sent here and dropped).
  if (row.trigger?.duty && row.run_record !== "mac") return { recorded: false, job: row.id };
  const exit = count(b.exit_code);
  if (exit === null) return "the run's exit code is missing";
  const owed = count(b.owed_count, OWED_UNREAD);
  const said = {
    owed: owed ?? undefined,
    done: count(b.output_count),
    why: words(b.owed_why, 160),
    failed: exit === 0 ? undefined : words(b.why, 300) ?? `the job exited ${exit}`,
    waitUntil: restart(b.wait_until, now),
    waitFor: words(b.wait_for, 120) ?? null,
  };
  if (row.trigger?.duty) {
    await writeDutyRun(db, { ...said, duty: row.trigger.duty, localJob: b.label as string, source: "launchd", metric: row.output?.metric ?? null }, now);
    // The duty's clock moves as it does for a run the job reports itself, or the duty reads as never run.
    const duty = await db.prepare(`SELECT id, local_hour, local_minute, timezone, cadence, weekday, weekdays, next_due_at FROM standing_duties WHERE id = ?`)
      .bind(row.trigger.duty).first<StampedDuty>();
    if (duty) await stampDutyRun(db, duty, said.failed ? "failed" : "ok", said.failed ?? null, now);
  } else await writeRun(db, row.id, said, now);
  return { recorded: true, job: row.id };
}
