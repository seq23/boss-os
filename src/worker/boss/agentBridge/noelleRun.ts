/**
 * Noelle's bridge runs (design 10). Code decides from fixed columns whether the next move on something is hers,
 * files at most two runs a day and one at a time, and holds what each run and each other run of hers may call.
 * A run is recorded here and nowhere else: state, a stop code from a fixed list and our own ids. No title, brief,
 * message or output is ever selected in this file.
 */
import { ENDED, LIMITS, NOELLE_HAND_OUT, NOELLE_STOP_CODES, unclaimedMs } from "../../../shared/boss/agentBridge.mjs";
import { dayIdInZone } from "../../../shared/boss/timezone";
import type { Env } from "../env";
import { ownerCallWaits } from "../growth/noelle";
import { agentOn, agentRow, bridgeOn, BridgeError, isOutside, newId } from "./core";
import { callTool } from "./tools";

const MINUTE = 60_000;
/** A run is 10 minutes. Its tools stop answering after this, and an unended one is closed as lost after the next. */
export const RUN_TOOLS_MS = 15 * MINUTE;
export const RUN_LOST_MS = 30 * MINUTE;
const ITEMS = 20;
const ANSWERED_KEPT = 400;

export interface BridgeItem { kind: string; id: string }
interface Due { key: string; kind: string; id: string; task: string | null; first: boolean; due: number }

/** Everything whose next move is Noelle's, holds and items due today first. */
async function hers(env: Env, now: number): Promise<Due[]> {
  const db = env.DB;
  const open = ENDED.map(() => "?").join(",");
  const [tasks, questions, alerts] = await db.batch<Record<string, string | number | null>>([
    db.prepare(`SELECT id, assignee, delegator, status, approval, due_at, state_at, lease_holder FROM agent_bridge_tasks
        WHERE status NOT IN (${open}) AND (assignee = 'noelle' OR delegator = 'noelle') ORDER BY due_at, id LIMIT 500`).bind(...ENDED),
    db.prepare(`SELECT m.id, m.task_id, t.due_at FROM agent_bridge_messages m JOIN agent_bridge_tasks t ON t.id = m.task_id
        WHERE m.recipient = 'noelle' AND m.kind = 'question' AND m.verdict = 'ok' AND t.status NOT IN (${open}) ORDER BY m.created_at, m.id LIMIT 100`).bind(...ENDED),
    db.prepare(`SELECT id, task_id, raised_at FROM agent_bridge_alerts WHERE state = 'open'
        AND EXISTS (SELECT 1 FROM json_each(sent_to) WHERE value = 'noelle') AND json_extract(answers, '$.noelle') IS NULL ORDER BY raised_at, id LIMIT 100`),
  ]);

  const today = dayIdInZone(now);
  const out: Due[] = [];
  for (const t of tasks!.results) {
    const id = String(t.id), status = String(t.status), due = Number(t.due_at), since = Number(t.state_at);
    const toDo = t.assignee === "noelle", leads = t.delegator === "noelle";
    let kind: string | null = null;
    if (toDo && status === "open" && t.approval === "approved") kind = "to_do";
    else if (toDo && status === "returned") kind = "returned";
    else if (toDo && status === "claimed" && t.lease_holder === "noelle") kind = "in_hand";
    else if (leads && status === "submitted") kind = "to_review";
    else if (leads && status === "held") kind = "hold";
    else if (leads && status === "blocked") kind = "blocked";
    else if (leads && status === "open" && isOutside(String(t.assignee))
      && now - since >= unclaimedMs((await agentRow(db, String(t.assignee))).poll_hours)) kind = "unclaimed";
    // Due today counts for what she leads, and for what she holds only while it is still hers to do.
    const dueToday = dayIdInZone(due) === today && (leads || (toDo && ["to_do", "returned", "in_hand"].includes(kind ?? "")));
    if (dueToday && kind !== "hold") kind = "due_today";
    if (!kind) continue;
    out.push({ key: `${kind}:${id}:${since}`, kind, id, task: id, first: kind === "hold" || dueToday, due });
  }
  for (const q of questions!.results) {
    const task = String(q.task_id);
    out.push({ key: `question:${String(q.id)}`, kind: "question", id: task, task, first: false, due: Number(q.due_at) });
  }
  for (const a of alerts!.results) {
    out.push({ key: `alert:${String(a.id)}`, kind: "alert", id: String(a.id), task: a.task_id ? String(a.task_id) : null, first: false, due: Number(a.raised_at) });
  }
  return out.sort((x, y) => Number(y.first) - Number(x.first) || x.due - y.due || x.key.localeCompare(y.key));
}

export type Claim = { run: null; why: "off" | "owner_call_waits" | "nothing_hers" | "day_spent_or_running" } | { run: { id: string; items: BridgeItem[] } };

/**
 * Files one bridge run, or says why not. Only a run that ended `done` counts as having answered its items: one that
 * stopped leaves them for the next, and an item already answered starts nothing until its state changes.
 */
export async function claimBridgeRun(env: Env, now = Date.now()): Promise<Claim> {
  const db = env.DB;
  if (!(await bridgeOn(db)) || !(await agentOn(env, "noelle"))) return { run: null, why: "off" };
  if (await ownerCallWaits(db)) return { run: null, why: "owner_call_waits" };
  await db.prepare("UPDATE agent_bridge_runs SET state = 'stopped', stop_code = 'RUN_LOST', ended_at = ? WHERE state = 'running' AND claimed_at < ?")
    .bind(now, now - RUN_LOST_MS).run();
  const { results: done } = await db.prepare("SELECT item_keys FROM agent_bridge_runs WHERE state = 'done' ORDER BY claimed_at DESC LIMIT ?")
    .bind(ANSWERED_KEPT).all<{ item_keys: string }>();
  const answered = new Set(done.flatMap((r) => JSON.parse(r.item_keys) as string[]));
  const items = (await hers(env, now)).filter((i) => !answered.has(i.key)).slice(0, ITEMS);
  if (!items.length) return { run: null, why: "nothing_hers" };
  const id = newId("noellerun");
  const day = dayIdInZone(now);
  // One statement, so two ticks at once file one run.
  const took = await db.prepare(`INSERT INTO agent_bridge_runs (id, day, state, item_keys, task_ids, claimed_at)
      SELECT ?, ?, 'running', ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM agent_bridge_runs WHERE state = 'running')
         AND (SELECT COUNT(*) FROM agent_bridge_runs WHERE day = ?) < ?`)
    .bind(id, day, JSON.stringify(items.map((i) => i.key)), JSON.stringify([...new Set(items.flatMap((i) => i.task ?? []))]), now, day, LIMITS.noelleRunsPerDay).run();
  if (!took.meta.changes) return { run: null, why: "day_spent_or_running" };
  return { run: { id, items: items.map((i) => ({ kind: i.kind, id: i.id })) } };
}

/** The end of a bridge run: state and code only. A code off the fixed list is refused, so no run's words are stored. */
export async function endBridgeRun(env: Env, id: string, state: unknown, code: unknown, now = Date.now()): Promise<{ ended: boolean }> {
  const stopped = state === "stopped";
  if (!stopped && state !== "done") throw new BridgeError(400, "bad_state", "state is done or stopped");
  if (stopped && !(NOELLE_STOP_CODES as readonly string[]).includes(String(code))) throw new BridgeError(400, "bad_code", "that stop code is not on the list");
  const done = await env.DB.prepare("UPDATE agent_bridge_runs SET state = ?, stop_code = ?, ended_at = ? WHERE id = ? AND state = 'running'")
    .bind(stopped ? "stopped" : "done", stopped ? String(code) : null, now, id).run();
  return { ended: Boolean(done.meta.changes) };
}

/**
 * Noelle's way into the bridge. A run holding a live bridge-run id may use her bridge tools. Any other run of hers,
 * a call of the owner's included, may only hand work out: those answer with an id and a state, never an agent's words.
 */
export async function noelleBridgeTool(env: Env, runId: string | null, tool: string, input: unknown, now = Date.now()) {
  if (runId === null) {
    if (!(NOELLE_HAND_OUT as readonly string[]).includes(tool)) return { ok: false, code: "ONLY_IN_A_BRIDGE_RUN" } as const;
  } else {
    const live = await env.DB.prepare("SELECT id FROM agent_bridge_runs WHERE id = ? AND state = 'running' AND claimed_at > ?")
      .bind(runId, now - RUN_TOOLS_MS).first();
    if (!live) return { ok: false, code: "NO_BRIDGE_RUN" } as const;
    // Between tasks is where a waiting owner call is let through: no new task is taken while one waits.
    if (tool === "claim_task" && (await ownerCallWaits(env.DB))) {
      return { ok: false, code: "OWNER_CALL_WAITS", why: "finish what is in hand and end the run" } as const;
    }
  }
  try {
    return { ok: true, result: await callTool(env, "noelle", tool, input, now) } as const;
  } catch (e) {
    if (!(e instanceof BridgeError)) throw e;
    return { ok: false, code: `BRIDGE_${e.code.toUpperCase()}`, why: e.message } as const;
  }
}
