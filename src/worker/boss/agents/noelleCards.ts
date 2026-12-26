/**
 * Noelle's card verbs (full-agents tail_powers): the tail's powers on her own growth cards, and no others.
 * Her runs read the open web, so the desk is fixed here and nothing she sends widens it. Every write is additive
 * and logged with her as actor; none deletes. No assign: her business has one desk (emp_growth), and her words
 * never reach another seat's instructions. Her broker sends the machine token; her control state is re-read here.
 */
import type { Env } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { audit } from "../lib/audit";
import { getSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";
import { readJsonObject } from "../router/types";
import { admitTask } from "../tasks/admit";
import { raiseAlarm } from "../alarms/kendra";
import { SIMONE } from "./simone";
import { DEAD_RUN_MS, LAST_START, MAY_RERUN, REPAIR_WATCH_PREFIX, TOUCHABLE, closeRuns, recordedRuling } from "./simoneCards";
import { CALL_SOURCES } from "../growth/noelle";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";

export const NOELLE_DESK = "emp_growth";
export const NOELLE_CARD_TOOLS = ["list_cards", "open_card", "reopen_card", "replan_card", "close_card", "stop_run",
  "restart_run", "overrule_card", "file_repair"] as const;
type CardTool = (typeof NOELLE_CARD_TOOLS)[number];

/** Verbs that can start a model run, and the events they write: at most this many a day. */
export const NOELLE_DAILY_STARTS = 10;
const STARTS: readonly CardTool[] = ["open_card", "reopen_card", "restart_run", "overrule_card", "file_repair"];
const START_EVENTS = "'opened', 'requeued', 'overruled', 'repair_filed'";

const BOUNDS = { id: 160, reason: 300, brief: 3000, title: 160, ruling: 2000 } as const;
type Field = keyof typeof BOUNDS;
const NEEDS: Record<CardTool, Field[]> = {
  list_cards: [],
  open_card: ["title", "brief", "reason"],
  reopen_card: ["id", "reason"],
  replan_card: ["id", "brief", "reason"],
  close_card: ["id", "reason"],
  stop_run: ["id", "reason"],
  restart_run: ["id", "reason"],
  overrule_card: ["id", "ruling", "reason"],
  file_repair: ["id", "reason"],
};

/**
 * Her own desk, never one of the owner's calls to her (those are replied to or released, not worked here).
 * A function, not a constant: growth/noelle.ts reaches this file back through its imports, so CALL_SOURCES is not yet
 * set while this module loads.
 */
const hers = () => `${TOUCHABLE} AND employee_id = '${NOELLE_DESK}'
  AND COALESCE(CASE WHEN json_valid(tasks.input) THEN json_extract(tasks.input, '$.source') END, '')
    NOT IN (${CALL_SOURCES.map((s) => `'${s}'`).join(", ")})`;
const BY_NOELLE = ["Closed by Noelle:", "Stopped by Noelle:"];

type Card = {
  id: string; lane: string; status: string; attempts: number; error: string | null; finished_at: number | null;
  input: string | null; output: string | null; last_start: number;
};
type Ctx = { env: Env; run: string; verb: CardTool; reason: string; now: number; rulingBrain?: string };

const refuse = (code: string) => ({ ok: false, code }) as const;

async function record(ctx: Ctx, taskId: string, event: string, detail: Record<string, unknown>) {
  const full = { by: "Noelle", run: ctx.run, verb: ctx.verb, reason: ctx.reason, ...detail,
    ...(ctx.rulingBrain ? { ruling_brain: ctx.rulingBrain } : {}) };
  await ctx.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
    .bind(newId("tev"), taskId, ctx.now, event, JSON.stringify(full)).run();
  await audit(ctx.env.DB, { actor: "Noelle", lane: "ops", entityType: "task", entityId: taskId, action: `card.${ctx.verb}`,
    detail: { run: ctx.run, reason: ctx.reason } });
}

/** One compare-and-set write: the card as it was read, still hers to touch. */
async function change(ctx: Ctx, card: Card, set: string, setBinds: unknown[], guard = "1", guardBinds: unknown[] = []) {
  return Boolean(await ctx.env.DB.prepare(`UPDATE tasks SET ${set} WHERE id = ? AND status = ? AND attempts = ?
      AND error IS ? AND finished_at IS ? AND input IS ? AND ${hers()} AND (${guard}) RETURNING id`)
    .bind(...setBinds, card.id, card.status, card.attempts, card.error, card.finished_at, card.input, ...guardBinds).first());
}

/** Put a changed card back on the queue; a queue that is down puts it back exactly as it was. */
async function sendAgain(ctx: Ctx, card: Card, event: string) {
  try {
    await ctx.env.TASKS.send({ taskId: card.id, lane: card.lane });
  } catch {
    await ctx.env.DB.prepare(`UPDATE tasks SET status = ?, error = ?, finished_at = ?, input = ?
        WHERE id = ? AND status = 'queued' AND attempts = ?`)
      .bind(card.status, card.error, card.finished_at, card.input, card.id, card.attempts).run();
    return refuse("QUEUE_UNAVAILABLE");
  }
  await record(ctx, card.id, event, { from: { status: card.status, error: card.error, finished_at: card.finished_at,
    output: card.output?.slice(0, 100_000) ?? null } });
  return { ok: true, receipt: card.id, status: "queued" } as const;
}

function withNote(card: Card, note: string) {
  const before = card.input === null ? {} : readJsonObject(card.input);
  return before ? { input: JSON.stringify({ ...before, noelle_note: note }), had: before.noelle_note ?? null } : null;
}

/** A card her boss put on her desk or wrote a note on: she may work it, never end it. */
function fromSimone(card: Card) {
  const input = card.input === null ? null : readJsonObject(card.input);
  return input?.source === "simone" || typeof input?.simone_note === "string";
}

/** `request` is her broker's body, so nothing in it is trusted: {run, tool, task: {...}}. */
export async function noelleCardTool(env: Env, request: unknown, now: number) {
  // Kept from running while she is paused or stopped, whatever her Mac believes; an unread state is stopped.
  if (await operatingStopped(env.DB)) return refuse("NOELLE_NOT_RUNNING");
  if (readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)).state !== "run") return refuse("NOELLE_NOT_RUNNING");
  const body = (request && typeof request === "object" ? request : {}) as { run?: unknown; tool?: unknown; task?: unknown };
  if (typeof body.run !== "string" || !/^noelle-[A-Za-z0-9._-]{1,80}$/.test(body.run)) return refuse("CARD_RUN_REQUIRED");
  if (!(NOELLE_CARD_TOOLS as readonly unknown[]).includes(body.tool)) return refuse("TOOL_NOT_ALLOWED");
  const verb = body.tool as CardTool;
  const args = body.task && typeof body.task === "object" && !Array.isArray(body.task) ? body.task as Record<string, unknown> : null;
  if (!args) return refuse("CARD_ARGUMENTS_REQUIRED");
  const needs = NEEDS[verb];
  if (Object.keys(args).some((k) => !(needs as string[]).includes(k))) return refuse("CARD_ARGUMENTS_UNKNOWN");
  const text: Partial<Record<Field, string>> = {};
  for (const field of needs) {
    const value = args[field];
    if (typeof value !== "string" || !value.trim() || value.length > BOUNDS[field]) return refuse(`CARD_${field.toUpperCase()}_REQUIRED`);
    if (containsCredential(value, env)) return refuse("CARD_HOLDS_A_SECRET");
    text[field] = value.trim();
  }
  if (verb === "list_cards") return listCards(env);
  const ctx: Ctx = { env, run: body.run, verb, reason: text.reason!, now };

  if (STARTS.includes(verb)) {
    const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM task_events WHERE ts > ? AND event IN (${START_EVENTS})
      AND CASE WHEN json_valid(detail) THEN json_extract(detail, '$.by') END = 'Noelle'`).bind(now - 86_400_000).first<{ n: number }>();
    if (!used || used.n >= NOELLE_DAILY_STARTS) return refuse("CARD_DAILY_CAP");
  }
  if (verb === "open_card") return openCard(ctx, text.title!, text.brief!);

  const card = await env.DB.prepare(`SELECT id, lane, status, attempts, error, finished_at, input, output,
    ${LAST_START} AS last_start FROM tasks WHERE id = ? AND ${hers()}`).bind(text.id).first<Card>();
  if (!card) return refuse("CARD_NOT_FOUND");
  const is = (...statuses: string[]) => statuses.includes(card.status);
  const endedByHer = card.status === "cancelled" && BY_NOELLE.some((p) => card.error?.startsWith(p));

  switch (verb) {
    case "replan_card": {
      if (!is("queued", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      const noted = withNote(card, text.brief!);
      if (!noted || !await change(ctx, card, "input = ?", [noted.input])) return refuse("CARD_NOT_ELIGIBLE");
      await record(ctx, card.id, "replanned", { note: text.brief, note_before: noted.had });
      return { ok: true, receipt: card.id, status: card.status } as const;
    }
    case "close_card":
    case "stop_run": {
      const stop = verb === "stop_run";
      if (!(stop ? is("queued", "running") : is("queued", "failed"))) return refuse("CARD_NOT_ELIGIBLE");
      if (fromSimone(card)) return refuse("CARD_IS_FROM_SIMONE");
      const why = `${stop ? "Stopped" : "Closed"} by Noelle: ${ctx.reason}`;
      // A live cloud run cannot be interrupted and would write over the stop, so only a Mac run or a dead one stops.
      const guard = `status <> 'running' OR EXISTS (SELECT 1 FROM backend_runs WHERE task_id = tasks.id AND finished_at IS NULL)
        OR ${LAST_START} <= ?`;
      if (!await change(ctx, card, "status = 'cancelled', error = ?, finished_at = ?", [why, now], guard, [now - DEAD_RUN_MS]))
        return refuse(card.status === "running" ? "CARD_STILL_RUNNING" : "CARD_NOT_ELIGIBLE");
      await closeRuns(env, card.id, why, now);
      await record(ctx, card.id, stop ? "stopped" : "closed", { from: { status: card.status, error: card.error } });
      return { ok: true, receipt: card.id, status: "cancelled" } as const;
    }
    case "reopen_card": {
      if (!(is("failed", "done") || endedByHer)) return refuse("CARD_NOT_ELIGIBLE");
      if (!await change(ctx, card, "status = 'queued', error = NULL, finished_at = NULL", [], MAY_RERUN))
        return refuse("CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "requeued");
    }
    case "restart_run": {
      if (!(is("running") || (card.status === "cancelled" && card.error?.startsWith("Stopped by Noelle:")))) return refuse("CARD_NOT_ELIGIBLE");
      if (!await change(ctx, card, "status = 'queued', error = NULL, finished_at = NULL", [],
        `${MAY_RERUN} AND (status <> 'running' OR ${LAST_START} <= ?)`, [now - DEAD_RUN_MS]))
        return refuse(card.status === "running" && card.last_start > now - DEAD_RUN_MS ? "CARD_STILL_RUNNING" : "CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "requeued");
    }
    case "overrule_card": {
      if (!is("done", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      // Simone's check, not a copy: the text must be a ruling a brain's Settled decisions hold.
      const recorded = await recordedRuling(env, text.ruling!);
      if (!recorded.ok) return recorded;
      ctx.rulingBrain = recorded.slug;
      const noted = withNote(card, `The last result was overruled. Ruling: ${text.ruling}`);
      if (!noted || !await change(ctx, card, "status = 'queued', error = NULL, finished_at = NULL, input = ?", [noted.input], MAY_RERUN))
        return refuse("CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "overruled");
    }
    case "file_repair": {
      if (!is("done", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      return fileRepair(ctx, card);
    }
    default:
      return refuse("TOOL_NOT_ALLOWED");
  }
}

async function listCards(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id, status, attempts, substr(title, 1, 160) AS title,
      substr(COALESCE(error, ''), 1, 200) AS error FROM tasks WHERE ${hers()} ORDER BY created_at DESC LIMIT 30`).all();
  return { ok: true, cards: results } as const;
}

async function openCard(ctx: Ctx, title: string, brief: string) {
  const { env } = ctx;
  const op = await sha256Hex(JSON.stringify([ctx.run, title, brief]));
  const had = await env.DB.prepare(`SELECT id, status FROM tasks WHERE CASE WHEN json_valid(input) THEN json_extract(input, '$.noelle_op') END = ?`)
    .bind(op).first<{ id: string; status: string }>();
  if (had) return { ok: true, receipt: had.id, status: had.status } as const;
  const admitted = await admitTask(env, { title, lane: "ops", employee_id: NOELLE_DESK,
    input: { source: "noelle", noelle_run: ctx.run, noelle_op: op, prompt: brief } });
  if (!admitted.created || !admitted.task_id) return { ok: false, code: "CARD_NOT_ADMITTED", reason: admitted.reason ?? null } as const;
  await record(ctx, admitted.task_id, "opened", { to: NOELLE_DESK });
  return { ok: true, receipt: admitted.task_id, status: admitted.queued ? "queued" : "awaiting_approval" } as const;
}

/**
 * The same watch Simone's repairs use, so her daily check proves it (checkSimoneRepairs). The alarm's words are
 * the server's: a repair runs on the code seat, and nothing Noelle read on the web may reach it as an instruction.
 */
async function fileRepair(ctx: Ctx, card: Card) {
  const key = `${REPAIR_WATCH_PREFIX}${card.id}`;
  await raiseAlarm(ctx.env, { key, kind: "output_floor", subject_id: card.id, hers: false, owner: SIMONE, repair: true,
    text: `Noelle filed a repair for her growth card ${card.id} (${card.status}). Read the card's recorded error.` }, ctx.now);
  const row = await ctx.env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ task_id: string | null }>();
  await record(ctx, card.id, "repair_filed", { watch: key, repair: row?.task_id ?? null });
  return { ok: true, receipt: key, repair: row?.task_id ?? null,
    note: row?.task_id ? "The repair is filed. The watch stays open until a later run of this card succeeds."
      : "The watch is open but no repair card was admitted yet; the daily check tries again." } as const;
}
