/**
 * THE QUEUE OF AUTO-OPENED REPAIRS HOLDS ONLY FAULTS THAT ARE STILL REAL (27 Dec 2026). A repair is offered
 * only when it may build today, a live failure comes first, one whose fault a later record shows fixed is
 * closed with that proof, and two repairs of one thing become one. Only rows of origin "repair" are touched:
 * work she asked for keeps its place and is never closed here. Nothing is deleted. Every rule reads run
 * records and ids, never the words of a failure; what cannot be read stays queued. A repair that took in another
 * fault closes only when each one is proven fixed by a record from after it failed.
 */
import type { Env } from "../env";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { claimIsLive, CLAIM_LEASE_MS } from "../../../shared/boss/repoChange/lane.mjs";
import { CENTRAL, dayOf, instantAt, wallClock } from "../../../shared/boss/schedule/clock.mjs";
import { proofVerdict } from "../../../shared/boss/openLoops/openLoops.mjs";
import { jobFamily } from "../../../shared/boss/mail/morningMemory.mjs";
import { goodRunSince, OWED_PREFIX, type Item } from "../../../shared/boss/supervision/owed.mjs";
import { appToken } from "../cron/githubApp";
import { prComments, type Fetch } from "../lib/prComments";
import { audit } from "../lib/audit";
import { taskEvent, type RepoChangeRow } from "./answer";

/** The owner's cadence: Monday and Thursday Central, three builds a day. Raising it takes her yes. */
export const REPAIR_BUILDS_A_DAY = 3;
/** A repair no record shows failing now ranks as failing from this long after it was filed, so none is passed over for good. */
export const UNKNOWN_RANKS_AFTER_MS = 14 * 86_400_000;
/** At most this many repairs are closed or merged in one daily run. */
export const REPAIR_SWEEP_CAP = 20;
export const REPAIR_RESERVED_EVENT = "repo_change_repair_build_reserved";
export const REPAIR_WATCH_PREFIX = "task:repair:";
const MERGED_EVENT = "repo_change_merged_into";
/** On the kept repair's task: another fault was folded into it, at admission or by the sweep. */
export const REPEAT_EVENT = "repo_change_repeat_merged";
/** On the kept repair's task: the folded faults still open when the sweep last said so. */
const HELD_EVENT = "repo_change_held_for_folded";

type Input = Record<string, unknown>;
type Task = { id: string; title: string; status: string; finished_at: number | null; error: string | null; input: Input };
type Alarm = { alarm_key: string; status: string; first_at: number; last_at: number; subject_id: string | null };

const str = (v: unknown) => (typeof v === "string" && v ? v : null);
const inputOf = (raw: string | null | undefined): Input => {
  try { const v = JSON.parse(raw ?? "{}"); return v && typeof v === "object" ? v as Input : {}; } catch { return {}; }
};
const idsIn = (subject: string | null) => (subject ?? "").split(",").filter(Boolean);
/** The last resort, where nothing names the thing: the same kind, title and request. A generic title covers different jobs, and their prompts say which. */
const titleSubject = (title: string, input: Input) =>
  `title:${JSON.stringify([input.repair_kind, input.repair_source, jobFamily(title), str(input.prompt)?.trim()])}`;
const DUTY_OF_JOB = new Map((schedule as unknown as { rows: { id: string; trigger?: { duty?: string } }[] }).rows
  .flatMap((r) => (r.trigger?.duty ? [[r.id, r.trigger.duty] as const] : [])));

/** The failed task a repair is about. Rows filed before the field existed carry the id in the prompt code wrote. */
const failingTaskId = (input: Input) => str(input.failed_task_id)
  ?? (input.repair_kind === "failed_task" ? /^seq23\/boss-os — the task (tsk_[a-z0-9]+) \(/.exec(str(input.prompt) ?? "")?.[1] ?? null : null);

/** The PR a live-outcome repair is about ("seq23/repo#n"). */
const livePr = (input: Input) => {
  if (input.repair_source !== "live_outcome") return null;
  const m = /github\.com\/(seq23\/[\w.-]+)\/pull\/(\d+)/.exec(str(input.prompt) ?? "");
  return m ? `${m[1]}#${m[2]}` : null;
};

/** The records that can show a fault fixed. */
type Ref = { alarm_key: string | null; failed_task_id: string | null; pr: string | null };
const faultRef = (input: Input): Ref => ({ alarm_key: str(input.alarm_key), failed_task_id: failingTaskId(input), pr: livePr(input) });
/** A fault folded into a repair, kept on the fold record with when it failed: its proof has to be newer than that. */
type Fold = Ref & { title: string; failed_at: number };

async function foldsOf(db: D1Database, taskId: string): Promise<Fold[]> {
  const { results } = await db.prepare(`SELECT detail FROM task_events WHERE task_id = ? AND event = ? ORDER BY ts, id`)
    .bind(taskId, REPEAT_EVENT).all<{ detail: string | null }>();
  return results.map((r) => {
    const d = inputOf(r.detail);
    // A record that cannot be read is a fault nothing can prove.
    return { title: str(d.title) ?? "a fault with no record", failed_at: typeof d.failed_at === "number" ? d.failed_at : Number.MAX_SAFE_INTEGER,
      alarm_key: str(d.alarm_key), failed_task_id: str(d.failed_task_id), pr: str(d.pr) };
  });
}

/** The repair a merged repair was folded into. */
const mergedInto = async (db: D1Database, taskId: string) => (await db.prepare(
  `SELECT json_extract(detail, '$.into') AS into_id FROM task_events WHERE task_id = ? AND event = ? ORDER BY ts DESC LIMIT 1`,
).bind(taskId, MERGED_EVENT).first<{ into_id: string }>())?.into_id ?? null;

// ─── Today's build slots ────────────────────────────────────────────────────

/** How many repair builds may still start now, and why none when none may. A claimed build that has not reserved yet holds one. */
export async function repairSlots(db: D1Database, now: number): Promise<{ left: number; why: string | null; day: string }> {
  const { y, m, d, dow } = wallClock(now);
  const day = dayOf(now);
  if (dow !== 1 && dow !== 4) return { left: 0, why: `Auto-opened repair builds run Monday and Thursday Central only (today is ${day}).`, day };
  const used = await db.prepare(`SELECT
      (SELECT COUNT(*) FROM task_events WHERE event = ?1 AND ts >= ?2 AND ts < ?3) +
      (SELECT COUNT(*) FROM repo_changes r WHERE r.origin = 'repair' AND r.phase = 'build' AND r.claimed_phase = 'build' AND r.claimed_at > ?4
        AND NOT EXISTS (SELECT 1 FROM task_events e WHERE e.id = 'repair-build:' || r.id || ':' || r.claimed_at)) AS n`)
    .bind(REPAIR_RESERVED_EVENT, instantAt(CENTRAL, y, m, d), instantAt(CENTRAL, y, m, d + 1), now - CLAIM_LEASE_MS)
    .first<{ n: number }>();
  const left = Math.max(0, REPAIR_BUILDS_A_DAY - (used?.n ?? REPAIR_BUILDS_A_DAY));
  return { left, why: left ? null : `Today's three repair build slots are used (${day}, Central).`, day };
}

// ─── Records ────────────────────────────────────────────────────────────────

/** Tasks, repair rows and alarms, each read once; `prime` reads a whole queue's in three queries. */
function lookup(db: D1Database) {
  const tasks = new Map<string, Task | null>();
  const changes = new Map<string, RepoChangeRow | null>();
  const alarms = new Map<string, Alarm | null>();
  const toTask = (r: Omit<Task, "input"> & { input: string | null }): Task => ({ ...r, input: inputOf(r.input) });
  const TASK = `SELECT id, title, status, finished_at, error, input FROM tasks`;
  const ALARM = `SELECT alarm_key, status, first_at, last_at, subject_id FROM system_alarms`;
  const IN = `IN (SELECT value FROM json_each(?))`;
  return {
    async task(id: string) {
      if (!tasks.has(id)) {
        const r = await db.prepare(`${TASK} WHERE id = ?`).bind(id).first<Omit<Task, "input"> & { input: string | null }>();
        tasks.set(id, r ? toTask(r) : null);
      }
      return tasks.get(id) ?? null;
    },
    async change(taskId: string) {
      if (!changes.has(taskId)) changes.set(taskId, await db.prepare(`SELECT * FROM repo_changes WHERE task_id = ?`).bind(taskId).first<RepoChangeRow>());
      return changes.get(taskId) ?? null;
    },
    async alarm(key: string) {
      if (!alarms.has(key)) alarms.set(key, await db.prepare(`${ALARM} WHERE alarm_key = ?`).bind(key).first<Alarm>());
      return alarms.get(key) ?? null;
    },
    async prime(inputs: Input[]) {
      const keys = inputs.flatMap((i) => str(i.alarm_key) ?? []);
      const ids = [...inputs.flatMap((i) => failingTaskId(i) ?? []),
        ...keys.filter((k) => k.startsWith(REPAIR_WATCH_PREFIX)).map((k) => k.slice(REPAIR_WATCH_PREFIX.length))];
      const [t, c, a] = await Promise.all([
        db.prepare(`${TASK} WHERE id ${IN}`).bind(JSON.stringify(ids)).all<Omit<Task, "input"> & { input: string | null }>(),
        db.prepare(`SELECT * FROM repo_changes WHERE task_id ${IN}`).bind(JSON.stringify(ids)).all<RepoChangeRow>(),
        db.prepare(`${ALARM} WHERE alarm_key ${IN}`).bind(JSON.stringify(keys)).all<Alarm>(),
      ]);
      for (const id of ids) { tasks.set(id, null); changes.set(id, null); }
      for (const k of keys) alarms.set(k, null);
      for (const r of t.results) tasks.set(r.id, toTask(r));
      for (const r of c.results) changes.set(r.task_id, r);
      for (const r of a.results) alarms.set(r.alarm_key, r);
    },
  };
}
type Lookup = ReturnType<typeof lookup>;

type OpenRepair = RepoChangeRow & { title: string; task_input: string | null; task_status: string };
const openRepairs = async (db: D1Database) => (await db.prepare(
  `SELECT rc.*, t.title, t.input AS task_input, t.status AS task_status FROM repo_changes rc JOIN tasks t ON t.id = rc.task_id
   WHERE rc.origin = 'repair' AND rc.phase NOT IN ('done','failed') ORDER BY rc.created_at, rc.id`,
).all<OpenRepair>()).results;

// ─── Is the fault still there? ──────────────────────────────────────────────

/**
 * The proof Simone's watch takes: the task itself done since, or its duty's own good run that made something.
 * Neither counts once the duty has failed again after it.
 */
export async function laterRunProves(db: D1Database, job: { status: string | null; finished_at: number | null; duty_id: string | null }, since: number) {
  const done = job.status === "done" ? job.finished_at ?? 0 : 0;
  const runs = job.duty_id ? await db.prepare(`SELECT MAX(CASE WHEN outcome = 'ok' AND output_count > 0 THEN finished_at END) AS good,
      MAX(CASE WHEN outcome = 'failed' THEN finished_at END) AS bad FROM duty_runs WHERE duty_id = ? AND finished_at > ?`)
    .bind(job.duty_id, since).first<{ good: number | null; bad: number | null }>() : null;
  const proof = Math.max(done, runs?.good ?? 0);
  return proof > since && proof > (runs?.bad ?? 0);
}

/** The jobs by the id an alarm names: the Schedule row's (`output:owed:`) or the duty's (`output:duty_…`). */
export const itemsByName = (items: Item[]) => new Map(items.flatMap((i): [string, Item][] => [[i.id, i], [i.duty ?? i.id, i]]));

/** A repair's proof is work done since: never "nothing owed", and never a run that made nothing. */
async function workedSince(db: D1Database, job: Item, since: number) {
  if (!goodRunSince(job, since)) return false;
  // `okAt` can be the time today's report was read: the proof is a run's own time.
  return job.duty ? laterRunProves(db, { status: null, finished_at: null, duty_id: job.duty }, since) : job.state === "done" && (job.ranAt ?? 0) > since;
}

export type Fault = { fixed: true; proof: string; withdrawn?: boolean; folds?: number; folded?: string[] } | { fixed: false; why: string; open?: string[] };
export interface FaultRead { items: Map<string, Item>; now: number; fetchImpl?: Fetch; look?: Lookup; token?: Promise<string | null> }
const keep = (why: string): Fault => ({ fixed: false, why });
const fixed = (proof: string): Fault => ({ fixed: true, proof });

/** Has the thing this repair is about been shown fixed? Anything unreadable, unknown or already started keeps it queued. */
export async function faultFixed(env: Env, row: RepoChangeRow, read: FaultRead, depth = 0): Promise<Fault> {
  if (row.origin !== "repair") return keep("not an auto-opened repair");
  if (!["plan", "build"].includes(row.phase) || row.pr_url || row.pr_number) return keep("work has already started on it");
  try {
    const look = (read.look ??= lookup(env.DB));
    const task = await look.task(row.task_id);
    if (!task) return keep("its task could not be read");
    if (task.status === "cancelled") {
      const folded = [...new Set((await foldsOf(env.DB, row.task_id)).map((f) => f.title))];
      return { fixed: true, withdrawn: true, folded,
        proof: `Its task was withdrawn: ${task.error ?? "cancelled"}${folded.length ? `. It also held, not fixed: ${folded.join("; ")}` : ""}` };
    }
    return await everyFault(env, row, task, read, look, depth);
  } catch (error) {
    return keep(`could not check: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The repair's own fault and every one folded into it, each proven from after it happened. */
async function everyFault(env: Env, row: RepoChangeRow, task: Task, read: FaultRead, look: Lookup, depth: number): Promise<Fault> {
  const folds = await foldsOf(env.DB, row.task_id);
  let since = row.created_at;
  const others: Fold[] = [];
  for (const fold of folds) {
    const of = fold.failed_task_id;
    // A fault about this repair itself is proven by this repair's own fault, from after the later of the two.
    if (of && (of === row.task_id || await mergedInto(env.DB, of) === row.id)) since = Math.max(since, fold.failed_at);
    else others.push(fold);
  }
  const own = await oneFault(env, { ...row, created_at: since }, faultRef(task.input), read, look, depth);
  if (!own.fixed) return own;
  const open: string[] = [];
  for (const fold of others) {
    if (!(await oneFault(env, { ...row, created_at: fold.failed_at }, fold, read, look, depth)).fixed) open.push(fold.title);
  }
  if (open.length) return { fixed: false, why: `folded into it and still open: ${open.join(", ")}`, open };
  return { ...own, folds: folds.length };
}

/** One fault, proven by a record newer than `row.created_at`. */
async function oneFault(env: Env, row: RepoChangeRow, ref: Ref, read: FaultRead, look: Lookup, depth: number): Promise<Fault> {
  if (ref.alarm_key) return alarmFault(env, row, ref.alarm_key, read, look);
  if (ref.failed_task_id) return failedTaskFault(env, row, ref.failed_task_id, read, look, depth);
  if (ref.pr) return liveFault(env, row, ref.pr, read);
  return keep("no record can show this one fixed");
}

/** A repair Kendra opened for an alarm: the alarm must have closed AND the job it named must have run well since. */
async function alarmFault(env: Env, row: RepoChangeRow, key: string, read: FaultRead, look: Lookup): Promise<Fault> {
  const alarm = await look.alarm(key);
  if (!alarm) return keep("its alarm could not be read");
  if (alarm.status !== "closed") return keep("its alarm is still open");
  // From after the last time it was seen, not only the first.
  const since = Math.max(row.created_at, alarm.first_at, alarm.last_at);
  if (key.startsWith(REPAIR_WATCH_PREFIX)) {
    const t = await look.task(key.slice(REPAIR_WATCH_PREFIX.length));
    // Closed by a person as done another way is not a run of it.
    const status = t && (await look.change(t.id))?.superseded_reason ? null : t?.status ?? null;
    if (t && await laterRunProves(env.DB, { status, finished_at: t.finished_at, duty_id: str(t.input.duty_id) }, since)) {
      return fixed(`A later run succeeded: ${t.title}.`);
    }
    return keep("no later good run of the card it watched");
  }
  const ids = key.startsWith(OWED_PREFIX) ? idsIn(alarm.subject_id) : key.startsWith("output:duty_") ? [key.slice("output:".length)] : [];
  if (!ids.length) return keep("no record can show this one fixed");
  const jobs: Item[] = [];
  const waiting: string[] = [];
  for (const id of ids) {
    const job = read.items.get(id);
    if (job && await workedSince(env.DB, job, since)) jobs.push(job);
    else waiting.push(job?.name ?? id);
  }
  if (waiting.length) return keep(`no run since that did work from ${waiting.join(", ")}`);
  return fixed(`Did work since the repair was filed: ${jobs.map((j) => `${j.name} (${j.proof})`).join("; ")}`);
}

/** "Find why X failed": X must have succeeded since, or, when X was itself a repair, that one's fault must be gone. */
async function failedTaskFault(env: Env, row: RepoChangeRow, failing: string, read: FaultRead, look: Lookup, depth: number): Promise<Fault> {
  if (depth > 3) return keep("too many links to follow");
  const t = await look.task(failing);
  if (!t) return keep("the task it was about could not be read");
  // If it has failed again since, the proof has to be newer than that.
  const since = Math.max(row.created_at, t.status === "failed" ? t.finished_at ?? 0 : 0);
  const change = await look.change(failing);
  if (change?.origin === "repair") {
    const into = await mergedInto(env.DB, failing);
    const next = into ? await env.DB.prepare(`SELECT * FROM repo_changes WHERE id = ?`).bind(into).first<RepoChangeRow>() : change;
    if (!next || next.id === row.id) return keep("the repair it was about could not be followed");
    const floor = { ...next, created_at: Math.max(next.created_at, since) };
    if (next.phase === "done") {
      const done = await look.task(next.task_id);
      if (done?.status !== "done") return keep("the repair it was about was closed without finishing");
      const finished = fixed(`The repair it was about is finished (${next.id}).`);
      // Built and landed since is the proof. One closed on a record or by hand is proven again, from after this failure.
      if (!next.superseded_reason) return (done.finished_at ?? 0) > since ? finished : keep("the repair it was about finished before this failed");
      const again = await everyFault(env, floor, done, read, look, depth + 1);
      return again.fixed ? finished : again;
    }
    const it = await faultFixed(env, floor, read, depth + 1);
    return it.fixed && !it.withdrawn ? it : keep("the repair it was about is still open");
  }
  const status = change?.superseded_reason ? null : t.status;
  if (await laterRunProves(env.DB, { status, finished_at: t.finished_at, duty_id: str(t.input.duty_id) }, since)) {
    return fixed(`The task it was about has succeeded since: ${t.title}.`);
  }
  return keep("the task it was about has not succeeded since");
}

/** A repair of a failed live check: the same check must have passed on that PR since. */
async function liveFault(env: Env, row: RepoChangeRow, pr: string, read: FaultRead): Promise<Fault> {
  const fetchImpl = read.fetchImpl ?? fetch;
  const token = await (read.token ??= appToken(env, read.now, fetchImpl).then((a) => a.token).catch(() => null));
  let comments = await prComments(pr, token ?? env.GITHUB_SEQ23_PAT, fetchImpl);
  // The app is installed on boss-os only: a refused read of another repo is tried once more with the PAT.
  if (!comments && token && env.GITHUB_SEQ23_PAT) comments = await prComments(pr, env.GITHUB_SEQ23_PAT, fetchImpl);
  if (!comments) return keep(`could not check: GitHub did not give every comment of ${pr}`);
  const v = proofVerdict(comments, pr);
  if (v?.verdict === "PASS" && v.at > row.created_at) return fixed(`The live check of ${pr} passed ${dayOf(v.at)}: ${v.seen} — ${v.url}`);
  return keep(v ? `the live check of ${pr} last said ${v.verdict}` : `no passing live check of ${pr} yet`);
}

// ─── One thing, one repair ──────────────────────────────────────────────────

async function subjectOf(look: Lookup, it: { title: string; input: Input }, depth = 0): Promise<string> {
  const { input } = it;
  const pr = livePr(input);
  if (pr) return `pr:${pr}`;
  const key = str(input.alarm_key);
  if (key) {
    if (key.startsWith(REPAIR_WATCH_PREFIX)) {
      const watched = await look.task(key.slice(REPAIR_WATCH_PREFIX.length));
      return watched && depth < 3 ? subjectOfFailing(look, watched, depth + 1) : `alarm:${key}`;
    }
    if (key.startsWith("output:duty_")) return `duty:${key.slice("output:".length)}`;
    if (key.startsWith(OWED_PREFIX)) {
      const ids = idsIn((await look.alarm(key))?.subject_id ?? null);
      const [only] = ids;
      if (only && ids.length === 1) {
        const duty = DUTY_OF_JOB.get(only) ?? (only.startsWith("duty_") ? only : null);
        return duty ? `duty:${duty}` : `job:${only}`;
      }
    }
    return `alarm:${key}`;
  }
  const failing = failingTaskId(input);
  if (failing && depth < 3) {
    const t = await look.task(failing);
    if (t) return subjectOfFailing(look, t, depth + 1);
  }
  if (str(input.loop_id)) return `loop:${input.loop_id}`;
  if (input.repair_kind === "invitations_mailbox_unread") return "invitations_mailbox_unread";
  return titleSubject(it.title, input);
}

async function subjectOfFailing(look: Lookup, t: Task, depth: number): Promise<string> {
  if ((await look.change(t.id))?.origin === "repair") return subjectOf(look, t, depth);
  const duty = str(t.input.duty_id);
  if (duty) return `duty:${duty}`;
  // With no duty and no request to tell two apart, a shared title is not one thing.
  return str(t.input.prompt) ? titleSubject(t.title, t.input) : `task:${t.id}`;
}

/** What each stopped card is about: two with the same answer are one failure. An unreadable card stands alone. */
export async function faultSubjects(db: D1Database, ids: string[]): Promise<Map<string, string>> {
  const look = lookup(db);
  const out = new Map<string, string>();
  for (const id of ids) {
    const t = await look.task(id);
    out.set(id, t ? await subjectOfFailing(look, t, 0) : `task:${id}`);
  }
  return out;
}

/** A repair of this card, its own or one that folded it in, merged and seen live after `since`. */
async function repairedSince(db: D1Database, id: string, since: number): Promise<string | null> {
  const r = await db.prepare(`SELECT rc.id, rc.merge_sha FROM repo_changes rc JOIN tasks t ON t.id = rc.task_id
    WHERE rc.origin = 'repair' AND rc.phase = 'done' AND rc.superseded_reason IS NULL
      AND rc.merge_sha IS NOT NULL AND rc.live_proof_json IS NOT NULL AND t.status = 'done' AND t.finished_at > ?2
      AND (CASE WHEN json_valid(t.input) THEN json_extract(t.input, '$.failed_task_id') END = ?1
        OR EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = rc.task_id AND e.event = ?3
          AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.failed_task_id') END = ?1))
    ORDER BY t.finished_at DESC LIMIT 1`).bind(id, since, REPEAT_EVENT).first<{ id: string; merge_sha: string }>();
  return r ? `repair ${r.id} merged ${r.merge_sha.slice(0, 8)} and was seen live` : null;
}

/**
 * Has the stopped work this card is about been fixed and seen working since `since`, when it last stopped?
 * Reads only. Anything unreadable or unknown is not proof.
 */
export async function stoppedJobProof(env: Env, id: string, since: number, read: FaultRead): Promise<string | null> {
  try {
    const look = (read.look ??= lookup(env.DB));
    const task = await look.task(id);
    if (task?.status !== "failed") return null;
    const row = await look.change(id);
    if (row?.origin === "repair") {
      const f = await everyFault(env, { ...row, created_at: Math.max(row.created_at, since) }, task, read, look, 0);
      return f.fixed && !f.withdrawn ? f.proof : null;
    }
    const duty = str(task.input.duty_id);
    if (duty && await laterRunProves(env.DB, { status: null, finished_at: null, duty_id: duty }, since)) {
      return `its job has had a good run since (${duty})`;
    }
    return await repairedSince(env.DB, id, since);
  } catch {
    return null;
  }
}

/** The task of an open repair of the same thing, so a repeat is never filed. */
export async function openRepeat(db: D1Database, it: { title: string; input: Input }): Promise<string | null> {
  const rows = (await openRepairs(db)).filter((r) => r.task_status !== "cancelled");
  const look = lookup(db);
  await look.prime([it.input, ...rows.map((r) => inputOf(r.task_input))]);
  const wanted = await subjectOf(look, it);
  for (const r of rows) {
    if (await subjectOf(look, { title: r.title, input: inputOf(r.task_input) }) === wanted) return r.task_id;
  }
  return null;
}

/**
 * Records on the kept repair that it now holds this fault too. False when the repair closed meanwhile, and the fault
 * is filed as its own. Read after the write: a close that ran first shows here, one that runs later sees the fold.
 */
export async function foldRepeat(env: Env, kept: string, it: { title: string; input: Input }, now: number): Promise<boolean> {
  const ref = faultRef(it.input);
  const failing = ref.failed_task_id ? await env.DB.prepare(`SELECT title, status, finished_at FROM tasks WHERE id = ?`)
    .bind(ref.failed_task_id).first<{ title: string; status: string; finished_at: number | null }>() : null;
  await taskEvent(env, kept, REPEAT_EVENT, { at: "admission", ...ref, title: failing?.title ?? it.title,
    failed_at: (failing?.status === "failed" ? failing.finished_at : null) ?? now });
  return Boolean(await env.DB.prepare(`SELECT 1 AS n FROM repo_changes rc JOIN tasks t ON t.id = rc.task_id
    WHERE rc.task_id = ? AND rc.phase NOT IN ('done','failed') AND t.status <> 'cancelled'`).bind(kept).first());
}

// ─── Order ──────────────────────────────────────────────────────────────────

/** Among the repairs' own places: what is still failing first, the longest failing first. Her rows never move. */
export async function orderRepairs<T extends RepoChangeRow>(db: D1Database, rows: T[]): Promise<T[]> {
  const repairs = rows.filter((r) => r.origin === "repair");
  if (repairs.length < 2) return rows;
  const list = async <R>(sql: string, values: string[]) => (await db.prepare(sql).bind(JSON.stringify(values)).all<R>()).results;
  const inputs = new Map((await list<{ id: string; input: string | null }>(
    `SELECT id, input FROM tasks WHERE id IN (SELECT value FROM json_each(?))`, repairs.map((r) => r.task_id))).map((t) => [t.id, inputOf(t.input)]));
  const all = [...inputs.values()];
  const open = new Map((await list<Alarm>(
    `SELECT alarm_key, status, first_at, subject_id FROM system_alarms WHERE status = 'open' AND alarm_key IN (SELECT value FROM json_each(?))`,
    all.flatMap((i) => str(i.alarm_key) ?? []))).map((a) => [a.alarm_key, a.first_at]));
  const failed = new Map((await list<{ id: string; finished_at: number | null }>(
    `SELECT id, finished_at FROM tasks WHERE status = 'failed' AND id IN (SELECT value FROM json_each(?))`,
    all.flatMap((i) => failingTaskId(i) ?? []))).map((t) => [t.id, t.finished_at]));
  const failingSince = (r: T) => {
    const input = inputs.get(r.task_id) ?? {};
    const failing = failingTaskId(input);
    return open.get(str(input.alarm_key) ?? "") ?? (livePr(input) ? r.created_at : null) ?? (failing ? failed.get(failing) ?? null : null);
  };
  const sorted = repairs.map((row) => ({ row, since: failingSince(row) ?? row.created_at + UNKNOWN_RANKS_AFTER_MS }))
    .sort((a, b) => a.since - b.since)
    .map((x) => x.row);
  let next = 0;
  return rows.map((r) => (r.origin === "repair" ? sorted[next++]! : r));
}

// ─── Closing ────────────────────────────────────────────────────────────────

/**
 * Close one repair that has no PR, only if nobody has claimed it since it was read and, where `folds` is given, no
 * fault has been folded into it since its faults were proven. The task and its history stay.
 */
export async function closeRepair(env: Env, row: RepoChangeRow, now: number, o: { reason: string; task: "done" | "cancelled"; folds?: number }): Promise<boolean> {
  const closed = await env.DB.prepare(`UPDATE repo_changes SET phase = 'done', done_at = ?1, superseded_at = ?1, superseded_reason = ?2,
      claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?1
    WHERE id = ?3 AND origin = 'repair' AND phase IN ('plan','build') AND pr_url IS NULL AND pr_number IS NULL AND COALESCE(claimed_at, 0) = ?4
      AND (?5 IS NULL OR (SELECT COUNT(*) FROM task_events e WHERE e.task_id = repo_changes.task_id AND e.event = ?6) = ?5)`)
    .bind(now, o.reason, row.id, row.claimed_at ?? 0, o.folds ?? null, REPEAT_EVENT).run();
  if (!closed.meta.changes) return false;
  await env.DB.prepare(`UPDATE tasks SET status = ?, finished_at = ?, error = ? WHERE id = ? AND status NOT IN ('done','cancelled')`)
    .bind(o.task, now, o.task === "done" ? null : o.reason, row.task_id).run();
  await taskEvent(env, row.task_id, "repo_change_superseded", { repo_change_id: row.id, reason: o.reason });
  await audit(env.DB, { actor: "system", lane: "ops", entityType: "repo_change", entityId: row.id, action: "superseded", detail: { reason: o.reason } });
  return true;
}

export interface Sweep {
  closed: { id: string; proof: string; withdrawn: boolean; folded: string[] }[]; merged: { id: string; into: string }[];
  /** Kept open for a folded fault, listed when that set is new. */
  held: { id: string; open: string[] }[];
}

/** The daily tidy: close what a record shows fixed, then make each thing's repeats one. At most REPAIR_SWEEP_CAP in all. */
export async function sweepRepairs(env: Env, items: Item[], now: number, fetchImpl: Fetch = fetch): Promise<Sweep> {
  const rows = await openRepairs(env.DB);
  const look = lookup(env.DB);
  await look.prime(rows.map((r) => inputOf(r.task_input)));
  const read: FaultRead = { items: itemsByName(items), now, fetchImpl, look };
  const free = (r: OpenRepair) => ["plan", "build"].includes(r.phase) && !r.pr_url && !r.pr_number && !claimIsLive(r, now);
  const out: Sweep = { closed: [], merged: [], held: [] };
  const room = () => out.closed.length + out.merged.length < REPAIR_SWEEP_CAP;
  const gone = new Set<string>();
  for (const r of rows) {
    if (!room()) break;
    if (!free(r)) continue;
    const fault = await faultFixed(env, r, read);
    if (!fault.fixed) {
      if (!fault.open) continue;
      const said = await env.DB.prepare(`SELECT detail FROM task_events WHERE task_id = ? AND event = ? ORDER BY ts DESC, rowid DESC LIMIT 1`)
        .bind(r.task_id, HELD_EVENT).first<{ detail: string }>();
      if (said?.detail !== JSON.stringify({ open: fault.open })) {
        await taskEvent(env, r.task_id, HELD_EVENT, { open: fault.open });
        out.held.push({ id: r.id, open: fault.open });
      }
      continue;
    }
    if (await closeRepair(env, r, now, { reason: fault.proof, task: fault.withdrawn ? "cancelled" : "done", folds: fault.folds })) {
      out.closed.push({ id: r.id, proof: fault.proof, withdrawn: Boolean(fault.withdrawn), folded: fault.folded ?? [] });
      gone.add(r.id);
    }
  }

  const groups = new Map<string, OpenRepair[]>();
  for (const r of rows) {
    if (gone.has(r.id) || r.task_status === "cancelled") continue;
    const subject = await subjectOf(look, { title: r.title, input: inputOf(r.task_input) });
    groups.set(subject, [...(groups.get(subject) ?? []), r]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const kept = group.find((r) => !free(r)) ?? group[0]!;
    for (const r of group) {
      if (r === kept || !free(r) || !room()) continue;
      // Cancelled, never "done": nothing was fixed, and Simone's watch must not read it as proof.
      if (!await closeRepair(env, r, now, { reason: `Same work as ${kept.id} (${kept.task_id}); kept there.`, task: "cancelled" })) continue;
      await taskEvent(env, r.task_id, MERGED_EVENT, { into: kept.id, into_task: kept.task_id });
      const input = inputOf(r.task_input);
      // What it held goes with it, read after its close so a fold that raced the close is carried too.
      for (const fold of [{ ...faultRef(input), title: r.title, failed_at: r.created_at }, ...await foldsOf(env.DB, r.task_id)]) {
        await taskEvent(env, kept.task_id, REPEAT_EVENT, { from: r.id, from_task: r.task_id, ...fold });
      }
      await env.DB.prepare(`UPDATE system_alarms SET task_id = ? WHERE task_id = ?`).bind(kept.task_id, r.task_id).run();
      await env.DB.prepare(`UPDATE system_alarms SET subject_id = ? WHERE status = 'open' AND alarm_key LIKE ? AND subject_id = ?`)
        .bind(kept.task_id, `${REPAIR_WATCH_PREFIX}%`, r.task_id).run();
      out.merged.push({ id: r.id, into: kept.id });
    }
  }
  return out;
}
