/**
 * Noelle's bridge runs (design 10). Code decides from fixed columns whether the next move on something is hers,
 * files at most two runs a day and one at a time, and holds what each run and each other run of hers may call.
 * A run is recorded here and nowhere else: state, a stop code from a fixed list and our own ids. No title, brief,
 * message or output is ever selected in this file.
 */
import { DAY, ENDED, LIMITS, NOELLE_HAND_OUT, NOELLE_STOP_CODES, READ_ONLY_TOOLS, unclaimedMs } from "../../../shared/boss/agentBridge.mjs";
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
/** Tries before an item is no longer handed to her and is named to Simone and Sequoia instead. */
export const TRIES = 3;
/** A run that ended these ways had its go at what it held. A seat, a pause or a setup fault is not one. */
const COUNTED = ["NOTHING_DONE", "SESSION_FAILED", "RUN_LOST"];

export interface BridgeItem { kind: string; id: string }
interface Due { key: string; kind: string; id: string; task: string | null; first: boolean; due: number; since: number }

/** Everything whose next move is Noelle's, holds and items due today first. */
async function hers(env: Env, now: number): Promise<Due[]> {
  const db = env.DB;
  const open = ENDED.map(() => "?").join(",");
  const [tasks, questions, alerts] = await db.batch<Record<string, string | number | null>>([
    db.prepare(`SELECT id, assignee, delegator, status, approval, due_at, state_at, lease_holder FROM agent_bridge_tasks
        WHERE status NOT IN (${open}) AND (assignee = 'noelle' OR delegator = 'noelle') ORDER BY due_at, id LIMIT 500`).bind(...ENDED),
    db.prepare(`SELECT m.id, m.task_id, m.created_at, t.due_at FROM agent_bridge_messages m JOIN agent_bridge_tasks t ON t.id = m.task_id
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
    out.push({ key: `${kind}:${id}:${since}`, kind, id, task: id, first: kind === "hold" || dueToday, due, since });
  }
  for (const q of questions!.results) {
    const task = String(q.task_id);
    out.push({ key: `question:${String(q.id)}:${task}`, kind: "question", id: task, task, first: false, due: Number(q.due_at), since: Number(q.created_at) });
  }
  for (const a of alerts!.results) {
    out.push({ key: `alert:${String(a.id)}`, kind: "alert", id: String(a.id), task: a.task_id ? String(a.task_id) : null, first: false, due: Number(a.raised_at), since: Number(a.raised_at) });
  }
  return out.sort((x, y) => Number(y.first) - Number(x.first) || x.due - y.due || x.key.localeCompare(y.key));
}

/**
 * What is still hers: everything due less what a run has acted on, split into what a run may still take and what has
 * had its tries. Only an action answers an item: a run that ends, however it ends, answers nothing by ending.
 */
async function waiting(env: Env, now: number): Promise<{ open: Due[]; givenUp: Due[] }> {
  const due = await hers(env, now);
  const keys = JSON.stringify(due.map((i) => i.key));
  const [acted, tried] = await env.DB.batch<{ key: string; n: number }>([
    env.DB.prepare("SELECT DISTINCT a.value AS key FROM agent_bridge_runs r, json_each(r.acted) a WHERE a.value IN (SELECT value FROM json_each(?))").bind(keys),
    env.DB.prepare(`SELECT k.value AS key, COUNT(*) AS n FROM agent_bridge_runs r, json_each(r.item_keys) k
        WHERE (r.state = 'done' OR r.stop_code IN (${COUNTED.map(() => "?").join(",")}))
          AND k.value IN (SELECT value FROM json_each(?)) GROUP BY k.value`).bind(...COUNTED, keys),
  ]);
  const answered = new Set(acted!.results.map((r) => r.key));
  const spent = new Set(tried!.results.filter((r) => Number(r.n) >= TRIES).map((r) => r.key));
  const left = due.filter((i) => !answered.has(i.key));
  return { open: left.filter((i) => !spent.has(i.key)), givenUp: left.filter((i) => spent.has(i.key)) };
}

export interface RunTrouble { givenUp: BridgeItem[]; stopped: { code: string; at: number } | null; idle: number }

/** What Simone's check reads about Noelle's bridge runs: our own ids, kinds and fixed codes. Nothing while she is off. */
export async function noelleRunTrouble(env: Env, now: number): Promise<RunTrouble> {
  if (!(await bridgeOn(env.DB)) || !(await agentOn(env, "noelle"))) return { givenUp: [], stopped: null, idle: 0 };
  const { open, givenUp } = await waiting(env, now);
  const last = await env.DB.prepare("SELECT state, stop_code, ended_at FROM agent_bridge_runs WHERE state <> 'running' ORDER BY claimed_at DESC, rowid DESC LIMIT 1")
    .first<{ state: string; stop_code: string | null; ended_at: number }>();
  const recent = await env.DB.prepare("SELECT 1 AS x FROM agent_bridge_runs WHERE claimed_at > ? LIMIT 1").bind(now - DAY).first();
  return {
    givenUp: givenUp.map((i) => ({ kind: i.kind, id: i.id })),
    stopped: last?.state === "stopped" && last.ended_at > now - DAY ? { code: String(last.stop_code), at: last.ended_at } : null,
    idle: recent ? 0 : open.filter((i) => i.since <= now - DAY).length,
  };
}

export type Claim = { run: null; why: "off" | "owner_call_waits" | "nothing_hers" | "day_spent_or_running" } | { run: { id: string; items: BridgeItem[] } };

/**
 * Files one bridge run, or says why not. An item a run acted on starts nothing until its state changes; one it did not
 * act on comes back, up to TRIES runs, and is then named instead.
 */
export async function claimBridgeRun(env: Env, now = Date.now()): Promise<Claim> {
  const db = env.DB;
  if (!(await bridgeOn(db)) || !(await agentOn(env, "noelle"))) return { run: null, why: "off" };
  if (await ownerCallWaits(db)) return { run: null, why: "owner_call_waits" };
  await db.prepare("UPDATE agent_bridge_runs SET state = 'stopped', stop_code = 'RUN_LOST', ended_at = ? WHERE state = 'running' AND claimed_at < ?")
    .bind(now, now - RUN_LOST_MS).run();
  const items = (await waiting(env, now)).open.slice(0, ITEMS);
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
  // A run that says done and acted on nothing it was handed did not do its work, and is named as that.
  const done = await env.DB.prepare(`UPDATE agent_bridge_runs SET
      state = CASE WHEN ?1 = 'done' AND acted = '[]' THEN 'stopped' ELSE ?1 END,
      stop_code = CASE WHEN ?1 = 'done' AND acted = '[]' THEN 'NOTHING_DONE' ELSE ?2 END,
      ended_at = ?3 WHERE id = ?4 AND state = 'running'`)
    .bind(stopped ? "stopped" : "done", stopped ? String(code) : null, now, id).run();
  return { ended: Boolean(done.meta.changes) };
}

/**
 * Marks the items of this run that a call which went through named. A question is answered by writing to an outside
 * agent about its task or by handing the task on; an alert only by answering that alert; anything else by any change
 * of hers that named it.
 */
async function actedOn(db: D1Database, runId: string, tool: string, input: unknown): Promise<void> {
  const a = input as { id?: string; task_id?: string; parent_id?: string; alert_id?: string; to?: string };
  const row = await db.prepare("SELECT item_keys FROM agent_bridge_runs WHERE id = ?").bind(runId).first<{ item_keys: string }>();
  const named = new Set([a.id, a.task_id, a.parent_id].filter(Boolean));
  const hit = (JSON.parse(row?.item_keys ?? "[]") as string[]).filter((key) => {
    const [kind, first, task] = key.split(":");
    if (kind === "alert") return a.alert_id === first;
    if (kind === "question") return named.has(task) && (tool === "reassign_task" || (tool === "send_message" && isOutside(String(a.to))));
    return named.has(first);
  });
  if (!hit.length) return;
  // One statement, so two calls at once both stay recorded.
  await db.prepare(`UPDATE agent_bridge_runs SET acted = (SELECT json_group_array(value) FROM
      (SELECT value FROM json_each(agent_bridge_runs.acted) UNION SELECT value FROM json_each(?1))) WHERE id = ?2`)
    .bind(JSON.stringify(hit), runId).run();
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
    const result = await callTool(env, "noelle", tool, input, now);
    if (runId !== null && !(READ_ONLY_TOOLS as readonly string[]).includes(tool)) await actedOn(env.DB, runId, tool, input);
    return { ok: true, result } as const;
  } catch (e) {
    if (!(e instanceof BridgeError)) throw e;
    return { ok: false, code: `BRIDGE_${e.code.toUpperCase()}`, why: e.message } as const;
  }
}
