// What a bridge task needs from Sequoia, and what her choice does (design 17, "What a yes does").
// Every write is guarded on the row she was shown, so a stale or second tap changes nothing and says why.
import type { Env } from "../env";
import type { ResumeHandler } from "../approvals/resume";
import { AGENT_NAMES, DAY, ENDED } from "../../../shared/boss/agentBridge.mjs";
import { agentOn, auditIf, bridgeOn, BridgeError, refuse, sha256 } from "./core";
import { approvalHash, decide, settle, taskById, type Task } from "./tools";

export type CardKind = "approve" | "hold" | "alert" | "blocked" | "due";
/** What a card stores about itself: the task or alert it is for, and a hash of what it showed. */
export interface Ref { subject: string; kind: CardKind; hash: string }
export interface Alert { id: string; flag: string; task_id: string | null; subject: string | null; line: string | null; raised_at: number }
export interface Need { subject: string; kind: CardKind; task: Task | null; alert: Alert | null }

const WAITS_ON_A_CLOCK = ["triage", "open", "claimed", "returned", "held"];

/** The one thing this task, or this alert with no task, needs from her now. */
export function kindFor(t: Task | null, alert: Alert | null, now: number): CardKind | null {
  if (!t) return alert ? "alert" : null;
  if ((ENDED as readonly string[]).includes(t.status)) return null;
  if (t.status === "triage" && t.approval === "needs_sequoia") return "approve";
  if (t.status === "held" && (t.hold_answer === "disagree" || (t.held_at ?? now) <= now - 2 * DAY)) return "hold";
  if (alert) return "alert";
  if (t.status === "blocked") return "blocked";
  if (t.due_at <= now && WAITS_ON_A_CLOCK.includes(t.status)) return "due";
  return null;
}

export async function cardHash(kind: CardKind, t: Task | null, alert: Alert | null): Promise<string> {
  const words = t ? await approvalHash(t) : "";
  // Who does it, who gave it and whose it is are on every card, so a moved task gets a new one.
  const who = t ? [t.assignee, t.delegator, t.business] : [];
  // Whether "Go ahead" would also be a first yes is on the card, so one cannot turn into the other under her.
  const more = kind === "hold" ? [t!.hold_reason, t!.hold_answer, t!.held_at, goApproves(t!)]
    : kind === "alert" ? [alert!.id]
    : kind === "blocked" ? [t!.blocked_reason, t!.state_at] : [];
  return sha256(JSON.stringify([kind, words, who, ...more]));
}

/** Open flags that were addressed to her. One sent only to the leads is theirs, and makes no card. */
export const openAlerts = async (db: D1Database): Promise<Alert[]> =>
  (await db.prepare(`SELECT id, flag, task_id, subject, line, raised_at FROM agent_bridge_alerts WHERE state = 'open'
      AND EXISTS (SELECT 1 FROM json_each(sent_to) WHERE value = 'sequoia') ORDER BY raised_at, id LIMIT 500`).all<Alert>()).results;

/** A paused task that never had a yes: letting it go on is that yes. */
export const goApproves = (t: Task): boolean => t.prior_status === "triage" && (t.approval === "needs_sequoia" || t.approval === "needs_simone");

/** Every task and lone alert that needs her now, one entry each. */
export async function needs(db: D1Database, now: number): Promise<Need[]> {
  const tasks = (await db.prepare(`SELECT * FROM agent_bridge_tasks WHERE status NOT IN (${ENDED.map(() => "?").join(",")}) ORDER BY due_at, id LIMIT 500`).bind(...ENDED).all<Task>()).results;
  const alerts = await openAlerts(db);
  const out: Need[] = [];
  for (const t of tasks) {
    const alert = alerts.find((a) => a.task_id === t.id) ?? null;
    const kind = kindFor(t, alert, now);
    if (kind) out.push({ subject: t.id, kind, task: t, alert: kind === "alert" ? alert : null });
  }
  for (const a of alerts) if (!a.task_id) out.push({ subject: a.id, kind: "alert", task: null, alert: a });
  return out;
}

/** The need this card was written for, or null once it was edited or settled. */
export async function current(db: D1Database, ref: Ref, now: number): Promise<Need | null> {
  const t = await taskById(db, ref.subject);
  const alerts = await openAlerts(db);
  const alert = alerts.find((a) => (t ? a.task_id === t.id : a.id === ref.subject)) ?? null;
  if (kindFor(t, alert, now) !== ref.kind) return null;
  const need: Need = { subject: ref.subject, kind: ref.kind, task: t, alert: ref.kind === "alert" ? alert : null };
  return (await cardHash(need.kind, need.task, need.alert)) === ref.hash ? need : null;
}

export const STALE = "Nothing changed: this was edited or settled after the card was written.";

const decided = (db: D1Database, subject: string, kind: CardKind, choice: string, now: number) =>
  db.prepare("INSERT INTO agent_bridge_cards (subject_id, kind, created_at, decided_at, decision) VALUES (?, ?, ?, ?, ?) ON CONFLICT(subject_id, kind) DO UPDATE SET decided_at = excluded.decided_at, decision = excluded.decision")
    .bind(subject, kind, now, now, choice);

/** One guarded change to a task, audited as hers. False when the row had already moved. */
async function change(db: D1Database, t: Task, tool: string, now: number, set: string, args: unknown[]): Promise<boolean> {
  const [done] = await db.batch([
    db.prepare(`UPDATE agent_bridge_tasks SET ${set} WHERE id = ? AND status = ? AND state_at = ? AND assignee = ? AND title = ? AND brief = ? AND criteria = ?`)
      .bind(...args, t.id, t.status, t.state_at, t.assignee, t.title, t.brief, t.criteria),
    auditIf(db, { at: now, actor: "sequoia", tool, task_id: t.id, outcome: "ok" }),
  ]);
  return done!.meta.changes > 0;
}

const drop = (db: D1Database, t: Task, now: number) => change(db, t, "card_drop", now,
  "status = 'withdrawn', approval_by = 'sequoia', hold_decided = COALESCE(hold_reason, hold_decided), lease_holder = NULL, lease_expires_at = NULL, state_at = ?, closed_at = ?", [now, now]);

const closeAlert = (db: D1Database, id: string, now: number) =>
  db.prepare("UPDATE agent_bridge_alerts SET state = 'closed', closed_at = ?, closed_why = 'sequoia' WHERE id = ? AND state = 'open'").bind(now, id).run();

/** When a task she has just approved can actually be started: a switch that is off holds it. */
async function startLine(env: Env, t: Task): Promise<string> {
  if (!(await bridgeOn(env.DB))) return "It can start when the bridge is on.";
  if (!(await agentOn(env, t.assignee))) return `It can start when ${(AGENT_NAMES as Record<string, string>)[t.assignee] ?? "that agent"} is on.`;
  return "It can be started now.";
}

/** Closing a flag changes nothing about the task, so the words say where the task stands. */
export const afterFlag = (t: Task): string => t.status === "blocked" ? "the task is still stuck"
  : t.status === "held" ? "the task is still paused"
  : t.status === "held_check" ? "the task is still held back"
  : t.status === "triage" ? "the task is still waiting"
  : "the task carries on";

/** Her tap. `yes` is the first button on the card; false is the last. Returns one sentence about what happened. */
export async function apply(env: Env, ref: Ref, yes: boolean, now: number): Promise<string> {
  const db = env.DB;
  const need = await current(db, ref, now);
  if (!need) return STALE;
  const { task: t, alert, kind } = need;
  const done = async (ok: boolean, choice: string, words: string) => {
    if (!ok) return STALE;
    await decided(db, ref.subject, kind, choice, now).run();
    return words;
  };
  if (kind === "approve") {
    try {
      await decide(env, t!.id, yes, await approvalHash(t!), now, t!.assignee);
    } catch (e) {
      if (e instanceof BridgeError) return STALE;
      throw e;
    }
    return done(true, yes ? "approve" : "no", yes ? `Approved. ${await startLine(env, t!)} Nothing was sent.` : "Refused. Nobody will work on it.");
  }
  if (kind === "alert") {
    if (!t) {
      await closeAlert(db, alert!.id, now);
      return done(true, "noted", "Noted. The flag is closed.");
    }
    if (!yes && !(await drop(db, t, now))) return STALE;
    await closeAlert(db, alert!.id, now);
    return done(true, yes ? "keep" : "drop", yes ? `The flag is closed and ${afterFlag(t)}.` : "Dropped. Nobody will work on it.");
  }
  if (!yes) return done(await drop(db, t!, now), "drop", "Dropped. Nobody will work on it.");
  if (kind === "hold") {
    // Her go-ahead also approves a task that was still waiting for a yes; the words are the ones this card showed.
    const waiting = goApproves(t!);
    const said = waiting ? `Approved, and the pause is lifted. ${await startLine(env, t!)} Nothing was sent.`
      : t!.prior_status === "triage" && t!.approval === "unread" ? "The pause is lifted. It goes back to be checked. Nothing was sent."
      : "The pause is lifted. Nothing was sent.";
    return done(await change(db, t!, "card_go", now,
      `status = ${waiting ? "'open', approval = 'approved', approval_by = 'sequoia', her_tap_needed = 0, approval_at = ?" : "prior_status"},
       prior_status = NULL, held_at = NULL, hold_decided = hold_reason, hold_answer = NULL,
       lease_expires_at = CASE WHEN paused_lease_ms IS NULL THEN NULL ELSE ? + paused_lease_ms END, paused_lease_ms = NULL, state_at = ?`,
      waiting ? [now, now, now] : [now, now]), "go", said);
  }
  if (kind === "blocked") {
    return done(await change(db, t!, "card_retry", now,
      "status = 'open', blocked_reason = NULL, lapses = 0, returns = 0, approval_at = ?, lease_holder = NULL, lease_expires_at = NULL, state_at = ?", [now, now]),
      "retry", "Back on the list to be tried again.");
  }
  return done(await change(db, t!, "card_day", now, "due_at = ?", [now + DAY]), "day", "Due one day from now.");
}

/** She rewrites the words. Saving is her yes to the new words, after the same checks every task gets. */
export async function rewrite(env: Env, ref: Ref, words: { title: string; brief: string; criteria: string }, now: number): Promise<string> {
  const db = env.DB;
  const need = await current(db, ref, now);
  if (!need || (need.kind !== "approve" && need.kind !== "hold")) refuse(409, "changed", STALE);
  const t = need!.task!;
  const held = need!.kind === "hold";
  const saved = await change(db, t, "card_change", now,
    `title = ?, brief = ?, criteria = ?, words_by = 'sequoia', her_tap_needed = 0, status = 'triage', approval = 'unread', crossed = 0, prior_status = NULL, held_at = NULL,
     hold_decided = COALESCE(hold_reason, hold_decided), hold_answer = ${held ? "'change'" : "hold_answer"}, lease_holder = NULL, lease_expires_at = NULL, paused_lease_ms = NULL, state_at = ?`,
    [words.title, words.brief, words.criteria, now]);
  if (!saved) refuse(409, "changed", STALE);
  await decided(db, ref.subject, ref.kind, "change", now).run();
  await settle(env, t.id, now);
  await db.batch([
    db.prepare("UPDATE agent_bridge_tasks SET status = 'open', approval = 'approved', approval_by = 'sequoia', approval_at = ?, state_at = ? WHERE id = ? AND status = 'triage' AND approval IN ('needs_sequoia', 'needs_simone') AND assignee = ? AND title = ? AND brief = ? AND criteria = ?")
      .bind(now, now, t.id, t.assignee, words.title, words.brief, words.criteria),
    auditIf(db, { at: now, actor: "sequoia", tool: "card_approve_words", task_id: t.id, outcome: "ok" }),
  ]);
  const after = (await taskById(db, t.id))!;
  if (after.status === "open") return "Saved and approved. Nothing was sent.";
  if (after.status === "triage") return "Saved. It could not be checked just now, so it is not approved. It will be read again within the hour.";
  if (after.status === "held_check") return "Saved, but not approved: the new words look private, so no outside agent is shown them.";
  if (after.stop_code === "private") return "Saved, but refused: the new words look private, and this request came from an outside agent.";
  if (after.stop_code === "empty") return "Saved, but refused: the new words do not say what is to be done.";
  return "Saved, but refused: the new words ask for something the bridge never does.";
}

/** Approve or reject on any approvals screen lands here; the card's own hash is checked again first. */
export const bridgeCardResume: ResumeHandler = async (env, j, verdict, _note, now) => {
  const row = await env.DB.prepare("SELECT resume_detail FROM judgement_calls WHERE id = ?").bind(j.id).first<{ resume_detail: string | null }>();
  const ref = JSON.parse(row?.resume_detail ?? "{}") as Partial<Ref>;
  return { detail: ref.subject ? await apply(env, ref as Ref, verdict === "approved", now) : STALE };
};
