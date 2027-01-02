/**
 * Simone's list of jobs whose work is not proven (23 Dec 2026). Code computes it from every Schedule row and what each
 * run recorded (rule: shared/boss/supervision/owed.mjs); no model decides what is on it. One `system_alarms` row per
 * cause holds it until every job in it is proven again, gives it one owner, asks for one repair, and reaches her
 * Today screen after one working day. `watchSimone` is Kendra's tick, so a missing run of Simone's is red without her.
 */
import schedule from "../../../shared/boss/schedule/manifest.json";
import { isPausedBusiness, isPausedRow, pausedBy, statusOf } from "../../../shared/boss/businessMap.mjs";
import {
  causeLines, causeOf, goodRunSince, maxQuietMs, namesOf, outcomeOf, OWED_PREFIX, OWNER, OWNER_NAME, pastOneWorkingDay, pastWorkingDays, PROBLEM, shortDay, unprovenLine,
  type Item, type Outcome, type WorkRun,
} from "../../../shared/boss/supervision/owed.mjs";
import { clearAlarm, fileRefusedReads, raiseAlarm, refileFolded } from "../alarms/kendra";
import type { Env } from "../env";
import { operatingStopped } from "../lib/operatingStop";
import { dayIdInZone } from "../../../shared/boss/timezone";
import { newId } from "../lib/id";
import { OWNER_DUTY_PAUSE_REASON, SIMONE_DUTY_PAUSE_REASON } from "../duties/ownerEdits";
import { checkSimoneRepairs } from "./simoneCards";
import { closeRepair, REPEAT_EVENT, sweepRepairs } from "../repoChange/repairQueue";
import type { RepoChangeRow } from "../repoChange/answer";
import { CLAIM_LEASE_MS } from "../../../shared/boss/repoChange/lane.mjs";

type Row = { id: string; name: string; system?: string; business?: string; brand?: string; slots?: string[]; paused?: unknown; retired?: unknown; trigger?: { duty?: string; repo?: string } };
export type CheckRow = { id: string; coverage: string; state: string; evidence: string; ran?: boolean; work?: { owed: number; done: number; until?: number } };
interface DutyRow {
  id: string; name: string; suspended: number; removed_at: number | null; created_at: number | string | null; reports: number;
  finished_at: number | null; outcome: string | null; reason: string | null; output_count: number | null;
  owed_count: number | null; wait_until: number | null; wait_for: string | null; down_since: number | null;
  suspended_reason?: string | null; paused_since?: number | null;
  output_floor?: number | null; output_metric?: string | null; output_since?: number | null;
}

/** A clock job's latest finished slot (migration 0440): the record of work for a job with no duty row. */
export interface SlotRun {
  job: string; finished_at: number; outcome: string | null; detail: string | null; output_count: number | null;
  owed_count: number | null; owed_why: string | null; wait_until: number | null; wait_for: string | null; down_since: number | null;
  /** 0: no run of this job has ever said what it owed. Its latest run is still judged for failing. */
  reports?: number;
}

export { OWED_PREFIX };
export const SIMONE_ALARM_KEY = "output:simone-daily-check";

// A run started by hand (source "manual") proves nothing about the schedule, so none of the reads below count one.
const DUTIES = `SELECT d.id, d.name, d.suspended, d.suspended_reason, d.removed_at, d.created_at, d.output_floor, d.output_metric, d.output_since,
    (SELECT MIN(v.created_at) FROM duty_versions v WHERE v.duty_id = d.id AND v.suspended = 1 AND v.version >
      COALESCE((SELECT MAX(w.version) FROM duty_versions w WHERE w.duty_id = d.id AND w.suspended = 0), -1)) AS paused_since,
    EXISTS(SELECT 1 FROM duty_runs x WHERE x.duty_id = d.id AND x.source IS NOT 'manual' AND x.owed_count IS NOT NULL) AS reports,
    r.finished_at, r.outcome, r.reason, r.output_count, r.owed_count, r.wait_until, r.wait_for,
    (SELECT MIN(y.finished_at) FROM duty_runs y WHERE y.duty_id = d.id AND y.source IS NOT 'manual' AND y.finished_at >
      COALESCE((SELECT MAX(z.finished_at) FROM duty_runs z WHERE z.duty_id = d.id AND z.source IS NOT 'manual' AND z.outcome = 'ok'), 0)) AS down_since
  FROM standing_duties d LEFT JOIN duty_runs r ON r.id =
    (SELECT id FROM duty_runs WHERE duty_id = d.id AND source IS NOT 'manual' ORDER BY finished_at DESC, id DESC LIMIT 1)`;

// Clock slots of jobs that have printed what they owed, and every job that records its own run. A hand start proves nothing about the schedule, as above.
// SQLite takes the bare columns from the row holding MAX(finished_at).
const CLOCK = (t: string) => `${t}.finished_at IS NOT NULL AND COALESCE(${t}.detail, '') NOT LIKE 'by hand:%'`;
const SLOTS = `SELECT s.job, MAX(s.finished_at) AS finished_at, s.outcome, s.detail, s.output_count, s.owed_count, s.owed_why, s.wait_until, s.wait_for,
    (SELECT MIN(y.finished_at) FROM cloud_job_dispatches y WHERE y.job = s.job AND ${CLOCK("y")} AND y.finished_at >
      COALESCE((SELECT MAX(z.finished_at) FROM cloud_job_dispatches z WHERE z.job = s.job AND ${CLOCK("z")} AND z.outcome = 'ok'), 0)) AS down_since,
    COUNT(s.owed_count) > 0 AS reports
  FROM cloud_job_dispatches s WHERE ${CLOCK("s")} GROUP BY s.job HAVING COUNT(s.owed_count) > 0 OR SUM(s.event = 'own-run') > 0`;

/** West Peek OS rows are West Peek's to supervise (Wren), not Simone's. */
export const supervisedRows = () => (schedule.rows as unknown as Row[]).filter((row) => row.system !== "west-peek-os");

const RANK: Record<Outcome["state"], number> = { off: 5, stopped: 4, unread: 3, waiting: 2, done: 1, nothing_owed: 1, unproven: 0 };

/** A job's outcome from the Worker-job count check in Simone's report, when that check read something. */
function fromCheck(check: CheckRow | undefined, now: number): Outcome | null {
  if (!check) return null;
  // Only reached for a row nothing on record rests: off where it runs, with no reason, person or date.
  if (check.coverage === "paused") return { state: "stopped", code: "PAUSED_UNCHOSEN", proof: "Switched off where it runs (her Mac), but neither the Schedule nor the employee page says it is paused: nobody chose this pause." };
  if (check.work) {
    return outcomeOf({ off: false, reports: true, quiet: null, since: null, now,
      run: { at: now, outcome: "ok", reason: null, done: check.work.done, owed: check.work.owed, waitUntil: check.work.until ?? null, waitFor: "AI plan room" } });
  }
  if (check.state === "missing") return { state: "stopped", code: "FAILED", proof: check.evidence };
  if (check.state === "unknown") return { state: "unread", proof: check.evidence };
  return null;
}

/** Every supervised job with its outcome. Pure over what was read. */
/** Why a row is off on the Schedule or the business map: the words whoever rested it wrote there. */
function rowWhy(row: Row): string {
  for (const own of [row.retired, row.paused]) if (typeof own === "string" && own.trim()) return own.trim();
  const mapped = pausedBy("rows", row.id);
  if (mapped) return mapped.line.replace(/^SKIPPED \[PAUSED_BY_OWNER\] [^:]+: /, "");
  const business = [row.business, row.brand].find((b) => isPausedBusiness(b));
  return business ? `${business} is ${statusOf(business)} (business map).` : "Rested on the Schedule, with no reason written there.";
}

/**
 * An off job says why, who and since when. A pause nobody chose (Simone's after a failed run, or one with no reason
 * recorded) is a fault and is listed as stopped until someone chooses it or resumes the job.
 */
function offOutcome(row: Row, duty: DutyRow | undefined, rested: boolean): Outcome {
  if (rested || !duty) return { state: "off", proof: rowWhy(row) };
  const at = duty.removed_at ?? duty.paused_since;
  const since = at ? ` since ${shortDay(at)}` : ", date not recorded";
  if (duty.removed_at) return { state: "off", proof: `Removed on the employee page${since}.` };
  const reason = duty.suspended_reason?.trim() ?? "";
  if (reason === OWNER_DUTY_PAUSE_REASON) return { state: "off", proof: `Paused by you on the employee page${since}.` };
  if (reason && reason !== SIMONE_DUTY_PAUSE_REASON) return { state: "off", proof: `${reason.replace(/\.$/, "")}${since}.` };
  return { state: "stopped", code: "PAUSED_UNCHOSEN", proof: `${reason || "Paused with no reason recorded"}${since}; nobody chose this pause.` };
}

export function judgeJobs(duties: DutyRow[], checks: CheckRow[], now: number, slots: SlotRun[] = []): Item[] {
  const byDuty = new Map(duties.map((d) => [d.id, d]));
  const bySlot = new Map(slots.map((s) => [s.job, s]));
  type WorkerJob = { schedule?: string; kind?: string; source?: { count?: string }; handled?: { count?: string } };
  const jobs = (schedule as unknown as { workerJobs?: Record<string, WorkerJob> }).workerJobs ?? {};
  // Worker jobs whose items are counted each day: they report their work even on a day with nothing to read.
  const counted_ = new Set(Object.entries(jobs).filter(([, job]) => job.kind !== "plumbing"
    && !["unavailable", "existing"].includes(job.source?.count ?? "") && job.handled?.count !== "unavailable")
    .map(([id, job]) => job.schedule ?? id));
  const byRow = new Map(checks.filter((c) => c.id.startsWith("worker-check:")).map((c) => {
    const job = c.id.slice("worker-check:".length);
    return [jobs[job]?.schedule ?? job, c] as const;
  }));
  // A duty with no Schedule row is judged too: unknown to the list is never fine.
  const listed = new Set((schedule.rows as unknown as Row[]).map((row) => row.trigger?.duty).filter(Boolean));
  const unlisted: Row[] = duties.filter((d) => !listed.has(d.id) && !d.removed_at)
    .map((d) => ({ id: d.id, name: d.name, trigger: { duty: d.id } }));
  return [...supervisedRows(), ...unlisted].map((row) => {
    const duty = row.trigger?.duty ? byDuty.get(row.trigger.duty) : undefined;
    // One record per run: a job with a duty is read from the duty's runs, never from its slot.
    const slot = row.trigger?.duty ? undefined : bySlot.get(row.id);
    const reports = Boolean(duty?.reports || (slot && slot.reports !== 0));
    const run: WorkRun | null = duty?.finished_at ? {
      at: duty.finished_at, outcome: duty.outcome ?? "failed", reason: duty.reason, done: duty.output_count,
      owed: duty.owed_count, waitUntil: duty.wait_until, waitFor: duty.wait_for, downSince: duty.down_since,
    } : slot ? {
      at: slot.finished_at, outcome: slot.outcome ?? "failed", done: slot.output_count,
      // A good slot's detail is GitHub's answer to the start, not the job's words.
      reason: slot.outcome !== "ok" ? slot.detail : slot.owed_why ? `NOTHING OWED because ${slot.owed_why}` : null,
      owed: slot.owed_count, waitUntil: slot.wait_until, waitFor: slot.wait_for, downSince: slot.down_since,
    } : null;
    const rested = isPausedRow(row);
    const off = rested || Boolean(duty && (duty.suspended || duty.removed_at));
    const created = duty?.created_at;
    const since = typeof created === "number" ? created : created ? Date.parse(created) || null : null;
    let outcome = off ? offOutcome(row, duty, rested)
      : outcomeOf({ off, run, reports, quiet: maxQuietMs(row.slots), since, now,
        // Only runs after output_since could print the count (migration 0350), as Kendra judges them.
        floor: run && run.at >= Number(duty?.output_since ?? 0) ? Number(duty?.output_floor ?? 0) : 0, metric: duty?.output_metric });
    const check = byRow.get(row.id);
    const counted = off ? null : fromCheck(check, now);
    if (counted && RANK[counted.state] > RANK[outcome.state]) outcome = counted;
    const other = row.trigger?.repo && row.trigger.repo !== "boss-os";
    const okAt = check?.state === "verified" || check?.ran ? now : run?.outcome === "ok" ? run.at : null;
    const ranAt = run?.outcome === "ok" && Number(run.done) > 0 ? run.at : null;
    return { id: row.id, name: row.name, duty: row.trigger?.duty, group: other ? "repos" as const : "jobs" as const,
      reports: reports || counted_.has(row.id), okAt, ranAt, ...outcome };
  });
}

const alarmKey = (cause: string) => `${OWED_PREFIX}${cause.replace(/[^A-Za-z0-9_.#:@ -]/g, "-")}`.slice(0, 200);

/**
 * `lines` is the whole list (Updates); `note` is what the morning email says: a problem the day it reaches her, a count
 * of the ones already told, and each told one once when it is proven fixed. Never the same line every day.
 * `replaces` ends the older per-job report lines that one of these lines now says.
 */
export interface Supervision { lines: string[]; note: string[]; coverage: string; items: Item[]; replaces: string[]; paused: string[] }

/**
 * May this job leave the line it was on? Proven, switched off or holding a restart time: yes. A job that has never
 * reported work owed cannot prove it, so a good run since it was listed lets it go (never called fixed).
 */
const leaves = (j: Item, listed: number) => j.state === "done" || j.state === "nothing_owed" || j.state === "off"
  || (j.state === "waiting" && j.code !== "PLAN_ROOM")
  || (j.state === "unproven" && goodRunSince(j, listed));

/**
 * The line is closed: the repair IT queued and nobody started is no longer work, so it is not left beside a new one.
 * A line can be linked to a repair another job or fault opened, and its own repair can hold a second fault folded into
 * it (one fault, one repair); closing proves nothing about those, so they stay until a record shows the fault gone.
 */
async function cancelRepair(env: Env, key: string, now: number): Promise<void> {
  const task = await env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ task_id: string | null }>();
  if (!task?.task_id) return;
  const change = await env.DB.prepare(`SELECT * FROM repo_changes WHERE task_id = ?`).bind(task.task_id).first<RepoChangeRow>();
  // One write decides: work that has started (a claim landing now included), a repair another line is linked to and a
  // repair holding a folded fault are never cancelled.
  const gone = await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', finished_at = ?1, error = ?2 WHERE id = ?3 AND status = 'queued'
      AND json_extract(input, '$.alarm_key') = ?4
      AND NOT EXISTS (SELECT 1 FROM system_alarms WHERE task_id = ?3 AND status = 'open' AND alarm_key <> ?4)
      AND NOT EXISTS (SELECT 1 FROM repo_changes WHERE task_id = ?3
        AND (claimed_at > ?5 OR pr_url IS NOT NULL OR pr_number IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM task_events WHERE task_id = ?3 AND event = ?6)`)
    .bind(now, "Cancelled: its line on Simone's list closed before the repair started.", task.task_id, key,
      now - CLAIM_LEASE_MS, REPEAT_EVENT).run();
  if (gone.meta.changes) {
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'cancelled',?)`)
      .bind(newId("tev"), task.task_id, now, JSON.stringify({ reason: "supervision line closed", alarm_key: key })).run();
    // Its queue row goes with it, so the sweep does not report the same closing to her a second time.
    if (change) {
      await closeRepair(env, change, now, { reason: "Its line on Simone's list closed before the repair started.", task: "cancelled" });
    }
  }
}

/** Every job that is off, grouped by why: the reason, and who switched it off and since when, where either is recorded. */
export function pausedLines(items: Item[]): string[] {
  const why = new Map<string, Item[]>();
  for (const i of items) if (i.state === "off") why.set(i.proof, [...(why.get(i.proof) ?? []), i]);
  return [...why].map(([proof, group]) => `PAUSED: ${namesOf(group)}: ${proof}`);
}

/**
 * A producing job at zero, or a pause nobody chose, gets its own email that day (24 Dec 2026): once, and again after
 * two working days if it is still so. A job that produced, or was paused afresh, since the last email starts over.
 * Her Mac's drain lays it out as an alarm (task-notices.mjs `alarmNoticeEmail`).
 */
async function tellHer(env: Env, items: Item[], duties: DutyRow[], now: number): Promise<void> {
  for (const item of items) {
    if (item.code !== "ZERO_OUTPUT" && item.code !== "PAUSED_UNCHOSEN" && !item.zero) continue;
    const paused = item.code === "PAUSED_UNCHOSEN";
    const since = paused
      ? duties.find((d) => d.id === item.duty)?.paused_since
      : (await env.DB.prepare(`SELECT MAX(finished_at) AS at FROM duty_runs WHERE duty_id = ? AND source IS NOT 'manual' AND outcome = 'ok' AND output_count > 0`)
        .bind(item.duty ?? item.id).first<{ at: number | null }>())?.at;
    const last = await env.DB.prepare(`SELECT MAX(created_at) AS at FROM boss_task_notices WHERE task_id = ? AND kind = 'job_failed'`)
      .bind(item.id).first<{ at: number | null }>();
    if (last?.at && last.at > (since ?? 0) && !pastWorkingDays(last.at, now, 2)) continue;
    const repair = await env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ? AND status = 'open'`)
      .bind(alarmKey(causeOf(item)!)).first<{ task_id: string | null }>();
    const who = OWNER_NAME[OWNER[item.group]];
    const name = item.name.replace(/[[\]]/g, "").slice(0, 100);
    const body = [
      `What broke: "${name}": ${item.proof}${paused ? "" : item.zero ? " It made nothing." : " The run gave no reason, so the cause is not known yet."}`,
      `What was lost: ${paused ? "Its work is not being done while it is off." : "Nothing was made on that run."}`,
      `What is being done: Nothing is fixed yet. ${repair?.task_id ? `A repair is open and ${who} has it.` : `${who} has it on the list.`}`,
      `Recommendation: ${!paused ? "Let the repair run, and pause the job only if you no longer want this work"
        : item.duty ? "Turn it back on, on its employee page" : "Ask Claude to switch it back on on your Mac"}`,
    ].join("\n");
    await env.DB.prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Simone','job_failed',?,?,?,1)`,
    ).bind(newId("tnt"), item.id, paused ? `Nobody chose to pause ${name}` : `${name} produced nothing`, body, now).run();
  }
}

/** Work the list: open or keep one alarm per cause, escalate after a working day, close only what may leave. */
const readRuns = async (env: Env) => ({
  duties: (await env.DB.prepare(DUTIES).all<DutyRow>()).results,
  slots: (await env.DB.prepare(SLOTS).all<SlotRun>()).results,
});

/** Every job's state from run records alone, with no Worker count check: for asking whether one fault is gone. */
export async function jobItems(env: Env, now = Date.now()): Promise<Item[]> {
  const { duties, slots } = await readRuns(env);
  return judgeJobs(duties, [], now, slots);
}

export async function superviseJobs(env: Env, checks: CheckRow[], now = Date.now()): Promise<Supervision> {
  const { duties, slots } = await readRuns(env);
  const items = judgeJobs(duties, checks, now, slots);
  const byId = new Map(items.map((i) => [i.id, i]));
  const { results: open } = await env.DB.prepare(
    `SELECT alarm_key, subject_id, first_at, text, hers FROM system_alarms WHERE status = 'open' AND alarm_key LIKE ?`,
  ).bind(`${OWED_PREFIX}%`).all<{ alarm_key: string; subject_id: string | null; first_at: number; text: string; hers: number }>();
  const before = new Map(open.map((a) => [a.alarm_key, a]));
  const causes = new Map(causeLines(items).map((c) => [alarmKey(c.cause), c]));
  const idsOn = (subject: string | null | undefined) => (subject ?? "").split(",").filter((id) => byId.has(id));
  // When each job was first listed, and whether she was told, whatever line it was on then: a new cause is not a new job.
  const known = new Map<string, { first: number; told: boolean }>();
  for (const a of open) {
    for (const id of idsOn(a.subject_id)) {
      const had = known.get(id);
      known.set(id, { first: Math.min(had?.first ?? a.first_at, a.first_at), told: Boolean(had?.told || a.hers) });
    }
  }
  // A duty another open alarm already covers has its repair; two repairs would be two owners.
  const { results: others } = await env.DB.prepare(
    `SELECT subject_id FROM system_alarms WHERE status = 'open' AND alarm_key LIKE 'output:%' AND alarm_key NOT LIKE ?`,
  ).bind(`${OWED_PREFIX}%`).all<{ subject_id: string | null }>();
  const taken = new Set(others.map((a) => a.subject_id));
  const lines: { text: string; hers: boolean; told: boolean }[] = [];
  const fixed: string[] = [];
  // A job that was on a line and may not leave it stays: going quiet is not being fixed.
  const heldOn = (key: string) => idsOn(before.get(key)?.subject_id).filter((id) => !PROBLEM.has(byId.get(id)!.state) && !leaves(byId.get(id)!, known.get(id)!.first));
  const lasts = (key: string) => Number(Boolean(causes.get(key)?.jobs.length || heldOn(key).length));
  // Closed lines first: their unstarted repair is cancelled before a current line asks for one, or it is handed the old one.
  for (const key of [...new Set([...causes.keys(), ...before.keys()])].sort((a, b) => lasts(a) - lasts(b))) {
    const now_ = causes.get(key);
    const was = before.get(key);
    const held = heldOn(key);
    const members = [...new Set([...(now_?.jobs ?? []), ...held])];
    if (!members.length) {
      const left = idsOn(was?.subject_id).map((id) => byId.get(id)!);
      const done = left.filter((j) => j.state === "done" || j.state === "nothing_owed");
      const again = left.filter((j) => j.state === "unproven");
      await clearAlarm(env, key, again.length ? "It ran again; work owed not counted."
        : "No job is left on it: proven, off, waiting with a restart time, or listed under another cause.", now);
      await cancelRepair(env, key, now);
      if (was?.hers && done.length) fixed.push(`FIXED: ${namesOf(done)}.`);
      if (was?.hers && again.length) fixed.push(`RAN AGAIN, work owed not counted: ${namesOf(again)}.`);
      continue;
    }
    const first = Math.min(was?.first_at ?? now, ...members.map((id) => known.get(id)?.first ?? now));
    const hers = pastOneWorkingDay(first, now);
    const more = held.length ? ` ${held.length} more on this line ${held.length === 1 ? "is" : "are"} not proven fixed.` : "";
    const text = now_ ? `${now_.text}${more}` : unprovenLine(members.map((id) => byId.get(id)!));
    // No repair for a wait: there is nothing in the code to change while the plans are out of room.
    const repair = key !== alarmKey("jobs:PLAN_ROOM") && key !== alarmKey("repos:PLAN_ROOM")
      && !members.every((id) => taken.has(byId.get(id)!.duty ?? ""));
    await raiseAlarm(env, { key, kind: "output_floor", text, hers, repair, first_at: first, subject_id: members.join(","), owner: now_?.owner }, now);
    lines.push({ text, hers, told: Boolean(was?.hers) || members.every((id) => known.get(id)?.told) });
  }
  lines.push(...await checkSimoneRepairs(env, now, pastOneWorkingDay));
  // After the lines and their alarms are settled: close repairs whose fault is gone and make repeats one.
  let tidied: string[] = [];
  try {
    const { closed, merged, held } = await sweepRepairs(env, items, now);
    const withdrawn = closed.filter((c) => c.withdrawn).length;
    const open = held.length ? ` Kept open, a folded fault has no later proof: ${[...new Set(held.flatMap((h) => h.open))].join("; ")}.` : "";
    const lost = [...new Set(closed.flatMap((c) => c.folded))];
    const let_go = lost.length ? ` A withdrawn repair also held, not fixed: ${lost.join("; ")}.` : "";
    if (closed.length + merged.length + held.length) {
      tidied = [`REPAIR QUEUE: ${closed.length - withdrawn} closed with proof; ${withdrawn} withdrawn, not fixed; ${merged.length} repeats merged.${open}${let_go}`];
    }
  } catch (error) {
    tidied = [`REPAIR QUEUE: could not be checked today (${error instanceof Error ? error.message : String(error)}); nothing was closed.`];
  }
  try {
    const again = await refileFolded(env, now);
    if (again.length) tidied.push(`REPAIR QUEUE: filed again, still open after the repair that took it in: ${again.join("; ")}.`);
  } catch (error) {
    tidied.push(`REPAIR QUEUE: folded faults could not be checked today (${error instanceof Error ? error.message : String(error)}); none was filed again.`);
  }
  try {
    const refused = await fileRefusedReads(env);
    if (refused.length) tidied.push(`REPAIR QUEUE: filed, the paid Claude API still refuses: ${refused.join("; ")}.`);
  } catch (error) {
    tidied.push(`REPAIR QUEUE: refused paid reads could not be checked today (${error instanceof Error ? error.message : String(error)}); no repair was filed for them.`);
  }
  await tellHer(env, items, duties, now);
  const news = lines.filter((l) => l.hers && !l.told).map((l) => l.text);
  const stillOpen = lines.filter((l) => l.hers && l.told).length + Math.max(0, news.length - 3);
  const live = items.filter((i) => i.state !== "off");
  const reporting = live.filter((i) => i.reports && i.state !== "unproven").length;
  const unproven = live.filter((i) => i.state === "unproven").length;
  const notFine = live.filter((i) => PROBLEM.has(i.state)).length;
  const filed = new Set([...causes.values()].flatMap((c) => c.jobs));
  const jobs = (schedule as unknown as { workerJobs?: Record<string, { schedule?: string }> }).workerJobs ?? {};
  const replaces = checks.filter((c) => c.id.startsWith("worker-check:")).filter((c) => {
    const job = c.id.slice("worker-check:".length);
    return filed.has(jobs[job]?.schedule ?? job);
  }).map((c) => ` — ${c.evidence}`);
  return {
    items,
    replaces,
    paused: pausedLines(items),
    lines: lines.sort((a, b) => Number(b.hers) - Number(a.hers)).map((l) => l.text),
    note: [...news.slice(0, 3), ...(stillOpen ? [`${stillOpen} more open ${stillOpen === 1 ? "problem is" : "problems are"} on Today, with who has each.`] : []), ...fixed, ...tidied],
    coverage: `Work owed and done: ${reporting} of ${live.length} jobs report it; ${unproven} are unproven and ${notFine} are not working.`,
  };
}

/**
 * Kendra's tick: red when Simone's daily run stored no report by `fromHour` Central. It never depends on her run.
 * 11: her run fires 06:00-06:20 and again from 10:00 (the Mac is off 07:00-10:00, install-simone-commands.sh).
 */
export async function watchSimone(env: Env, hour: number, now = Date.now(), fromHour = 11): Promise<"ran" | "early" | "off" | "red"> {
  const day = dayIdInZone(now);
  const stored = await env.DB.prepare(`SELECT json_extract(value, '$.day') AS day FROM settings WHERE key = 'simone_operations'`)
    .first<{ day: string | null }>();
  if (stored?.day === day) {
    await clearAlarm(env, SIMONE_ALARM_KEY, "Today's check ran.", now);
    return "ran";
  }
  if (statusOf("Simone") === "off" || await operatingStopped(env.DB)) return "off";
  // Never stored once = not set up here (a new database), not a skipped run.
  if (hour < fromHour || !stored) return "early";
  const open = await env.DB.prepare(`SELECT 1 AS n FROM system_alarms WHERE alarm_key = ? AND status = 'open'`).bind(SIMONE_ALARM_KEY).first();
  if (open) return "red";
  const alarm = {
    key: SIMONE_ALARM_KEY, kind: "output_floor" as const,
    text: `NOT WORKING: Simone's daily check has not run today (last one ${stored.day}), so nothing is checking whether jobs did their work. Kendra has it.`,
  };
  await raiseAlarm(env, alarm, now);
  await raiseAlarm(env, { ...alarm, hers: true }, now);
  return "red";
}
