/**
 * ONE EMAIL PER THING SHE NEEDS TO HEAR, COMPOSED IN THREE PARTS (R7, R8, R10, R16 — 6 Oct 2026).
 *
 * Every notice the Worker writes for her about a stopped task goes through `noticeOnce`:
 *
 *   · the body ends with the wait in three parts (`waitDetail`) — what is waiting, why, and the
 *     email reply that clears it — so no notice can leave the clearing step out;
 *   · the subject carries the task's token (`[tsk_…]`), so her reply names the task it answers and
 *     `service/blockReply.ts` takes the door the reply chose, for any employee and any kind;
 *   · ONE row per (task, kind, key): a retry that fails again, or a key still missing on the next
 *     run, never emails her twice (R16: said once, re-raised only on a state change).
 *
 * The Worker cannot send mail from a queue consumer (its only outbound mail is `message.reply()` on
 * a live inbound event), so it writes the row and `scripts/ops/task-notices.mjs` sends it from her Mac.
 */
import type { Env } from "../env";
import { newId } from "../lib/id";
import { taskToken, waitDetail, type BossWaitKind, type BossWaitFill } from "../../../shared/boss/service/waits.mjs";
import { doorFor, needsHer, startedBySystem } from "../../../shared/boss/mail/noticeGate.mjs";

export interface NoticeInput {
  task: { id: string; lane: string; title: string };
  fromName: string;
  kind: string;
  subject: string;
  lines: string[];
  /** The wait in three parts. Omitted only for a DONE notice, where nothing waits on her. */
  wait?: { kind: BossWaitKind; fill?: BossWaitFill } | null;
  secretName?: string | null;
  /**
   * Email or the Updates page (owner, 7 Nov 2026: email only when she must act). Omitted → read from
   * the kind by `needsHer` (noticeGate.mjs). The drain on her Mac reads this field and nothing else.
   */
  needsHer?: boolean;
}

/**
 * The notice body: what happened, then the three parts. Exported so the tests read the same text.
 *
 * A NOTICE WITH NO QUESTION NEVER ASKS FOR A REPLY (owner's inbox, 16 Nov 2026: "Paused until …:
 * Monthly quality read" showed "Decide (1) 1. Reply to this email…" with nothing to decide; the
 * renderer reads a reply line as an ask). The reply line goes only where a reply does something: a
 * wait she can clear (`wait`), or a Done for work she asked for (`replyable`), where her reply is the
 * follow-up. A pause, an update or any other told-only notice carries the facts and nothing else.
 */
export function noticeBody(
  lines: readonly string[], wait: { kind: BossWaitKind; fill?: BossWaitFill } | null | undefined, taskId: string,
  o: { replyable?: boolean } = { replyable: true },
): string {
  const asks = Boolean(wait) || o.replyable === true;
  return [
    ...lines,
    ...(wait ? ["", waitDetail(wait.kind, wait.fill ?? {})] : []),
    ...(asks ? ["", `Reply to this email and your answer goes straight back to this job. ${taskId}`] : []),
  ].join("\n");
}

/**
 * Write it once. Returns the notice id, or null when an identical one (task, kind, key) already exists. A STOP AFTER A
 * RE-RUN IS A NEW STOP (27 Dec 2026): a kind Simone must clear is written again once the card has started since, or
 * nothing holds the second stop when she is away.
 */
export async function noticeOnce(env: Env, n: NoticeInput): Promise<string | null> {
  const already = await env.DB
    .prepare(`SELECT created_at, needs_her FROM boss_task_notices WHERE task_id = ? AND kind = ? AND COALESCE(secret_name, '') = ?
      ORDER BY created_at DESC LIMIT 1`)
    .bind(n.task.id, n.kind, n.secretName ?? "")
    .first<{ created_at: number; needs_her: number }>();
  if (already) {
    // A row on the page only (a duty that waits and retries by itself) stays one row however often it waits.
    if (doorFor({ kind: n.kind, needs_her: already.needs_her, tried: null }) !== "simone") return null;
    const ranSince = await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE id = ?1 AND COALESCE(
      (SELECT MAX(ts) FROM task_events WHERE task_id = tasks.id AND event = 'started'), tasks.started_at, 0) > ?2`)
      .bind(n.task.id, already.created_at).first();
    if (!ranSince) return null;
  }
  const id = newId("tnt");
  const token = taskToken(n.task.id);
  // A repair Boss OS opened itself never waits on her (noticeGate.mjs needsHer `repair`).
  const row = await env.DB.prepare(`SELECT input FROM tasks WHERE id = ?`).bind(n.task.id).first<{ input: string | null }>().catch(() => null);
  let repair = false;
  let input: Record<string, unknown> = {};
  // A dated waiting-on check-in can need her own account (the Friday unsubscribe taps): not a repair here.
  try { input = (JSON.parse(row?.input ?? "{}") ?? {}) as Record<string, unknown>; repair = input?.origin === "repair" && input?.repair_kind !== "waiting_on"; } catch { repair = false; }
  /*
   * WHO STARTED IT DECIDES A PAUSE (owner's inbox, 16 Nov 2026: "Paused until …: Monthly quality read"
   * emailed her from Kendra; the duty's run waits for a seat and retries by itself). `needsHer` emails a
   * `stop:` only for work she asked for, but this call never told it who started the task, so every
   * pause read as hers. The task's own input (and, before the duty stamp, the duty's last run) says.
   */
  let systemStarted = false;
  if (n.needsHer === undefined && !repair) {
    const dutyRun = input.duty_id == null
      ? Boolean(await env.DB.prepare(`SELECT 1 AS one FROM standing_duties WHERE last_task_id = ? LIMIT 1`).bind(n.task.id).first().catch(() => null))
      : false;
    systemStarted = startedBySystem(input, { dutyRun });
  }
  const her = repair ? needsHer({ kind: n.kind, repair }) : (n.needsHer ?? needsHer({ kind: n.kind, systemStarted }));
  const subject = n.subject.includes(token) ? n.subject : `${n.subject.slice(0, 160)} ${token}`;
  await env.DB
    .prepare(
      `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, secret_name, needs_her)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(id, n.task.id, n.task.lane, n.fromName, n.kind, subject, noticeBody(n.lines, n.wait, n.task.id, { replyable: /^done(#|$)/.test(n.kind) }), Date.now(), n.secretName ?? null,
      her ? 1 : 0)
    .run();
  return id;
}

/** How long a duty may go without a finished run before she is told, once (owner, 13 Nov 2026: 2 days running). */
export const DUTY_NOT_RUNNING_MS = 24 * 3600_000;

/**
 * THE ONE ALARM FOR A DUTY THAT HAS NOT RUN 2 DAYS RUNNING. Called by queue/consumer.ts each time a duty's own
 * run waits or stops. It reads the duty's runs by their title (every run a duty makes carries its `task_title`): the
 * oldest run since the last finished one. Once that is a day old the duty has missed two days running,
 * and ONE notice is written for it (kind `duty_not_running`, keyed on the duty, not the attempt); none
 * again until a run finishes. Her Mac's drain lays it out as an alarm (task-notices.mjs
 * `dutyAlarmEmail`). Returns the notice id, or null when it is not time or she was already told.
 */
export async function dutyNotRunning(
  env: Env, duty: { id: string; name: string; task_title: string }, o: { now?: number; backAt?: string | null } = {},
): Promise<string | null> {
  const now = o.now ?? Date.now();
  const good = await env.DB.prepare(`SELECT MAX(COALESCE(finished_at, created_at)) AS at FROM tasks WHERE title = ? AND status IN ('done','awaiting_approval')`).bind(duty.task_title).first<{ at: number | null }>();
  const since = Number(good?.at ?? 0);
  const first = await env.DB.prepare(`SELECT MIN(created_at) AS at FROM tasks WHERE title = ? AND status NOT IN ('done','awaiting_approval','cancelled') AND created_at > ?`)
    .bind(duty.task_title, since).first<{ at: number | null }>();
  if (!first?.at || now - Number(first.at) < DUTY_NOT_RUNNING_MS) return null;
  const told = await env.DB.prepare(`SELECT id FROM boss_task_notices WHERE task_id = ? AND kind = 'duty_not_running' AND created_at > ? LIMIT 1`).bind(duty.id, since).first<{ id: string }>();
  if (told) return null;
  const name = String(duty.name || duty.task_title);
  const id = newId("tnt");
  const body = [
    `What broke: "${name}" has not run for 2 days. ${o.backAt ? "The AI it may use is out of usage." : "It stopped each time it was tried."}`,
    "What was lost: Nothing. The job is kept, and nothing was sent to anyone.",
    o.backAt
      ? `What is being done: It is set to start again by itself when the usage is back, ${o.backAt}.`
      : "What is being done: Danielle is finding out why and fixing it. It runs again when that is done.",
  ].join("\n");
  await env.DB.prepare(
    `INSERT INTO boss_task_notices (id, task_id, lane, from_name, kind, subject, body, created_at, needs_her) VALUES (?,?,'ops','Kendra','duty_not_running',?,?,?,1)`,
  ).bind(id, duty.id, `Not running for 2 days: ${name.slice(0, 120)}`, body, now).run();
  return id;
}
