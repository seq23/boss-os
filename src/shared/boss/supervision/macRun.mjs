/**
 * The rules both ends of a Mac job's run record use: which Schedule row a launchd label belongs to, and what one
 * run's piece of the log says. Shared so the sender on the Mac and the Worker cannot disagree.
 */
import schedule from "../schedule/manifest.json" with { type: "json" };
import { OWED_UNREAD, workLines } from "./owed.mjs";

export const macRow = (label, rows = schedule.rows) =>
  rows.find((r) => r.system === "mac" && (r.trigger?.launchd ?? []).includes(label)) ?? null;

/** Does the Mac run record count for this row? A job with a duty reports on its duty's run, unless its row says
 * `"run_record": "mac"`: its script writes no duty run, so this record is that run. */
export const reportsAsMacRun = (row) => !row.trigger?.duty || row.run_record === "mac";

/**
 * What one run owed and did, from the lines it added to its log. `text` null = the log could not be read.
 * One `OWED` line is read; several are unread, never a guess; none says nothing (owed_count null).
 */
export function macWork(text, exit) {
  if (text === null) return { owed_count: OWED_UNREAD, output_count: null, why: exit === 0 ? null : `the job exited ${exit}` };
  const said = text.match(/^OWED (?:\d{1,9}|unknown) \S.*$/gm) ?? [];
  const work = workLines(text);
  if (said.length > 1) { work.owed_count = OWED_UNREAD; delete work.owed_why; }
  const output = [...text.matchAll(/^OUTPUT (\d{1,9}) \S/gm)].pop();
  const stop = (text.match(/^.*NAMED STOP.*$/gm) ?? []).pop();
  return { ...work, output_count: output ? Number(output[1]) : null,
    why: exit === 0 ? null : (stop?.trim().slice(0, 300) ?? `the job exited ${exit}`) };
}
