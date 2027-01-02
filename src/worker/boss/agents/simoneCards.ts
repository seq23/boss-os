/**
 * The boss's card verbs (her ruling: a full agent works the queue like the tail does).
 * Every verb is an additive, logged write with Simone as actor. None deletes; the values a
 * verb replaces are kept in the card's own event. The caller (simoneTool) has already proved
 * the run is a trusted one; every write below also re-proves the run is still live.
 */
import type { Env } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { audit, auditOfPrevious } from "../lib/audit";
import { readJsonObject } from "../router/types";
import { admitTask } from "../tasks/admit";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { SIMONE_MANAGED_SEATS } from "./simoneAuthority";
import { heldNotices, LAST_START, putToHer, toldBefore, triesSoFar } from "./stuckWork";
import { STUCK_TRIES } from "../../../shared/boss/simoneStuck.mjs";
import { logEvent } from "../lib/log";
import { alsoHolds, closeAlertCard, recordRef } from "../alarms/alertCards";
import { ALERT_KINDS, alertKind } from "../../../shared/boss/alertRing.mjs";
import { SIMONE } from "./simone";
import { handOffCard } from "../routes/tasks";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { allBrains } from "../brains/store";
import { sectionBody } from "../../../shared/boss/brains/brain.mjs";
import { restartRepoCard } from "../repoChange/agentRestart";
import { laterRunProves, REPAIR_WATCH_PREFIX } from "../repoChange/repairQueue";
import { claimIsLive, CLAIM_LEASE_MS } from "../../../shared/boss/repoChange/lane.mjs";

export const SIMONE_CARD_TOOLS = ["open_card", "assign_card", "reopen_card", "replan_card", "close_card",
  "stop_run", "restart_run", "overrule_card", "file_repair", "mark_cleared", "cannot_clear"] as const;
type CardTool = (typeof SIMONE_CARD_TOOLS)[number];
export const isSimoneCardTool = (tool: string): tool is CardTool => (SIMONE_CARD_TOOLS as readonly string[]).includes(tool);

export { REPAIR_WATCH_PREFIX };
/** A Worker queue consumer is killed at about 15 minutes, so a run older than this is dead. */
export const DEAD_RUN_MS = 20 * 60_000;
const BY_SIMONE = ["Closed by Simone:", "Stopped by Simone:"];

const BOUNDS = { id: 160, reason: 300, brief: 3000, title: 160, seat: 80, ruling: 2000, needs: 20 } as const;
type Field = keyof typeof BOUNDS;
const SHAPES: Record<CardTool, { needs: Field[]; may?: Field[] }> = {
  open_card: { needs: ["title", "seat", "brief", "reason"] },
  assign_card: { needs: ["id", "seat", "reason"] },
  reopen_card: { needs: ["id", "reason"] },
  replan_card: { needs: ["id", "brief", "reason"], may: ["seat"] },
  close_card: { needs: ["id", "reason"] },
  stop_run: { needs: ["id", "reason"] },
  restart_run: { needs: ["id", "reason"] },
  overrule_card: { needs: ["id", "ruling", "reason"], may: ["seat"] },
  file_repair: { needs: ["id", "reason"] },
  mark_cleared: { needs: ["id", "reason"] },
  cannot_clear: { needs: ["id", "needs", "brief", "reason"] },
};

/** The only things that may be put to her. `cannot_fix` is Simone's own dead end, and needs a try on record. */
const NEEDS = ["money", "sign_in", "legal", "her_decision", "cannot_fix"];

/** Her team's ops work that is neither held nor taken over. */
const MANAGED_CARD = `lane = 'ops' AND (employee_id IS NULL OR employee_id IN (${SIMONE_MANAGED_SEATS}))
  AND approval_id IS NULL AND status <> 'awaiting_approval'
  AND COALESCE(execution_assignment, '') NOT IN ('USER_ONLY', 'DEFER', 'DELETE')
  AND (tasks.input IS NULL OR CASE WHEN json_valid(tasks.input)
    THEN NOT COALESCE(json_extract(tasks.input, '$.held_by_her'), 0) AND NOT COALESCE(json_extract(tasks.input, '$.taken_over'), 0)
    ELSE 0 END)`;

/** Ordinary card verbs leave repo changes to their own lane. */
export const TOUCHABLE = `${MANAGED_CARD} AND NOT EXISTS (SELECT 1 FROM repo_changes WHERE task_id = tasks.id)`;

/** What may run again without a person: the same bar retry_team_task holds. */
export const MAY_RERUN = `risk = 'low' AND audience = 'internal' AND execution_assignment = 'AI_EXECUTE_WITH_NOTICE'
  AND envelope_id IS NOT NULL AND attempts < 3
  AND intake_kind IN ('research', 'one_off', 'recurring_duty', 'scheduled_check')
  AND NOT EXISTS (SELECT 1 FROM backend_runs WHERE task_id = tasks.id AND finished_at IS NULL)`;

/** Simone's own bar: MAY_RERUN, or a failed internal draft, which sends nothing however risky its subject. */
export const SIMONE_MAY_RERUN = `((${MAY_RERUN}) OR (status = 'failed' AND audience = 'internal' AND execution_assignment = 'AI_DRAFT'
  AND attempts < 3 AND NOT EXISTS (SELECT 1 FROM backend_runs WHERE task_id = tasks.id AND finished_at IS NULL)))`;

export { LAST_START };

type Card = {
  id: string; lane: string; title: string; status: string; employee_id: string | null; attempts: number;
  error: string | null; finished_at: number | null; input: string | null; output: string | null; last_start: number;
};
type Ctx = { env: Env; runId: string; run: string; lease: unknown[]; verb: CardTool; reason: string; now: number; rulingBrain?: string };

const refuse = (code: string) => ({ ok: false, code }) as const;

async function record(ctx: Ctx, taskId: string, event: string, detail: Record<string, unknown>) {
  const full = { by: "Simone", run: ctx.runId, verb: ctx.verb, reason: ctx.reason, ...detail };
  await ctx.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,?,?)`)
    .bind(newId("tev"), taskId, ctx.now, event, JSON.stringify(full)).run();
  await audit(ctx.env.DB, { actor: "Simone", lane: "ops", entityType: "task", entityId: taskId, action: `card.${ctx.verb}`,
    detail: { run: ctx.runId, reason: ctx.reason } });
}

/** The card as it was read, still touchable, and Simone's run still live. */
function asRead(ctx: Ctx, card: Card, guard: string, guardBinds: unknown[]) {
  return { sql: `status = ? AND attempts = ? AND error IS ? AND finished_at IS ? AND input IS ?
      AND ${TOUCHABLE} AND (${guard}) AND EXISTS (SELECT 1 FROM tasks WHERE ${ctx.run})`,
    binds: [card.status, card.attempts, card.error, card.finished_at, card.input, ...guardBinds, ...ctx.lease] };
}

/** One compare-and-set write. A card that also changes desk goes through the audited handoff, in the same statement. */
async function change(ctx: Ctx, card: Card, desk: string | null, set: string, setBinds: unknown[],
  guard = "1", guardBinds: unknown[] = []): Promise<boolean> {
  const where = asRead(ctx, card, guard, guardBinds);
  if (desk !== card.employee_id) {
    return handOffCard(ctx.env.DB, { id: card.id, lane: card.lane, from: card.employee_id, to: desk, actor: "Simone",
      reason: ctx.reason, now: ctx.now, by: { by: "Simone", run: ctx.runId, verb: ctx.verb },
      also: set ? { set, binds: setBinds } : undefined, where });
  }
  return Boolean(await ctx.env.DB.prepare(`UPDATE tasks SET ${set} WHERE id = ? AND ${where.sql} RETURNING id`)
    .bind(...setBinds, card.id, ...where.binds).first());
}

async function seatFor(env: Env, seat: string) {
  return env.DB.prepare(`SELECT id FROM employees WHERE id = ? AND id <> ? AND lane = 'ops' AND status = 'active'
    AND lifecycle IN ('active', 'provisional')`).bind(seat, SIMONE).first<{ id: string }>();
}

/** The card's input with her chief of staff's note on it; the runner reads the note into the prompt. */
function withNote(card: Card, note: string) {
  const before = card.input === null ? {} : readJsonObject(card.input);
  return before ? { input: JSON.stringify({ ...before, simone_note: note }), had: before.simone_note ?? null } : null;
}

const plain = (s: string) => s.replace(/[*`]|__/g, "").replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'")
  .replace(/\s+/g, " ").trim().toLowerCase();

/**
 * An overrule quotes a ruling she recorded (her ask 25 Dec 2026): whole sentences or clauses copied from one line of a
 * live brain's Settled decisions, so a cut quote cannot drop its "never". This compares text only: it proves the
 * ruling is on record, not that it applies to this card. Brains that cannot be read refuse; they never pass.
 */
export async function recordedRuling(env: Env, ruling: string) {
  const want = plain(ruling).replace(/\.+$/, "");
  if (want.length < 20 || want.split(" ").length < 4) return refuse("RULING_TOO_SHORT");
  let records: { slug: string; lines: string[] }[];
  try {
    records = (await allBrains(env)).map((b) => ({ slug: b.slug,
      lines: (sectionBody(b.body_md, "Settled decisions") ?? "").split("\n").filter((l) => l.trim()) }));
  } catch {
    return refuse("RULINGS_UNREADABLE");
  }
  if (!records.some((r) => r.lines.length)) return refuse("RULINGS_UNREADABLE");
  for (const { slug, lines } of records) {
    for (const raw of lines) {
      const line = plain(raw).replace(/^[-+] /, "");
      for (let at = line.indexOf(want); at >= 0; at = line.indexOf(want, at + 1)) {
        const opens = at === 0 || /([.;:!?(\u2014"] |["(])$/.test(line.slice(0, at));
        if (opens && /^($|[.;!?)"]| \u2014| \()/.test(line.slice(at + want.length))) return { ok: true, slug } as const;
      }
    }
  }
  return refuse("RULING_NOT_RECORDED");
}

export const closeRuns = (env: Env, taskId: string, why: string, now: number) =>
  env.DB.prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ?, error = ? WHERE task_id = ? AND finished_at IS NULL`)
    .bind(now, why, taskId).run();

/** Put a changed card back on the queue; a queue that is down puts it back exactly as it was. */
async function sendAgain(ctx: Ctx, card: Card, event: string, desk = card.employee_id) {
  try {
    await ctx.env.TASKS.send({ taskId: card.id, lane: card.lane });
  } catch {
    const set = "status = ?, error = ?, finished_at = ?, input = ?";
    const binds = [card.status, card.error, card.finished_at, card.input];
    const where = { sql: "status = 'queued' AND attempts = ?", binds: [card.attempts] };
    if (desk !== card.employee_id) {
      await handOffCard(ctx.env.DB, { id: card.id, lane: card.lane, from: desk, to: card.employee_id, actor: "Simone",
        reason: "The queue was down, so the handoff was put back.", now: ctx.now,
        by: { by: "Simone", run: ctx.runId, verb: ctx.verb }, also: { set, binds }, where });
    } else {
      await ctx.env.DB.prepare(`UPDATE tasks SET ${set} WHERE id = ? AND ${where.sql}`)
        .bind(...binds, card.id, ...where.binds).run();
    }
    return refuse("QUEUE_UNAVAILABLE");
  }
  await record(ctx, card.id, event, { from: { status: card.status, employee_id: card.employee_id, error: card.error,
    finished_at: card.finished_at, output: card.output?.slice(0, 100_000) ?? null },
    ...(ctx.rulingBrain ? { ruling_brain: ctx.rulingBrain } : {}) });
  return { ok: true, receipt: card.id, status: "queued" } as const;
}

export async function simoneCardTool(env: Env, request: { id: string; tool: string; task?: unknown },
  live: { run: string; lease: unknown[] }, now: number) {
  if (!isSimoneCardTool(request.tool)) return refuse("TOOL_NOT_ALLOWED");
  const verb = request.tool;
  const shape = SHAPES[verb];
  const args = typeof request.task === "string" && request.task.length <= 8000 ? readJsonObject(request.task) : null;
  if (!args) return refuse("CARD_ARGUMENTS_REQUIRED");
  const allowed: string[] = [...shape.needs, ...(shape.may ?? [])];
  if (Object.keys(args).some((k) => !allowed.includes(k))) return refuse("CARD_ARGUMENTS_UNKNOWN");
  const text: Partial<Record<Field, string>> = {};
  for (const field of allowed as Field[]) {
    const value = args[field];
    if (value === undefined && !shape.needs.includes(field)) continue;
    if (typeof value !== "string" || !value.trim() || value.length > BOUNDS[field]) return refuse(`CARD_${field.toUpperCase()}_REQUIRED`);
    if (containsCredential(value, env)) return refuse("CARD_HOLDS_A_SECRET");
    text[field] = value.trim();
  }
  const ctx: Ctx = { env, runId: request.id, run: live.run, lease: live.lease, verb, reason: text.reason!, now };

  if (verb === "open_card") return openCard(ctx, text.title!, text.seat!, text.brief!);
  if (verb === "mark_cleared") return markCleared(ctx, text.id!);
  if (verb === "cannot_clear") return cannotClear(ctx, text.id!, text.needs!, text.brief!, text.reason!);

  if (verb === "file_repair" && text.id!.startsWith("alc_")) return fileAlertRepair(ctx, text.id!);

  const card = await env.DB.prepare(`SELECT id, lane, title, status, employee_id, attempts, error, finished_at, input, output,
    ${LAST_START} AS last_start FROM tasks WHERE id = ?`).bind(text.id).first<Card>();
  if (!card) return refuse("CARD_NOT_FOUND");
  if (verb === "file_repair") return fileRepair(ctx, card);

  const seat = text.seat === undefined ? null : await seatFor(env, text.seat);
  if (text.seat !== undefined && !seat) return refuse("SEAT_NOT_AVAILABLE");
  if (seat?.id === "emp_repo") return refuse("USE_FILE_REPAIR");
  const is = (...statuses: string[]) => statuses.includes(card.status);
  const endedByHer = card.status === "cancelled" && BY_SIMONE.some((p) => card.error?.startsWith(p));

  switch (verb) {
    case "assign_card": {
      if (!is("queued", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      if (seat!.id === card.employee_id) return refuse("CARD_ALREADY_THERE");
      if (!await change(ctx, card, seat!.id, "", [])) return refuse("CARD_NOT_ELIGIBLE");
      await audit(env.DB, { actor: "Simone", lane: "ops", entityType: "task", entityId: card.id, action: "card.assign_card",
        detail: { run: ctx.runId, reason: ctx.reason } });
      return { ok: true, receipt: card.id } as const;
    }
    case "replan_card": {
      if (!is("queued", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      const noted = withNote(card, text.brief!);
      if (!noted || !await change(ctx, card, seat?.id ?? card.employee_id, "input = ?", [noted.input]))
        return refuse("CARD_NOT_ELIGIBLE");
      await record(ctx, card.id, "replanned", { note: text.brief, note_before: noted.had,
        from: card.employee_id, to: seat?.id ?? card.employee_id });
      return { ok: true, receipt: card.id, status: card.status } as const;
    }
    case "close_card":
    case "stop_run": {
      const stop = verb === "stop_run";
      if (!(stop ? is("queued", "running") : is("queued", "failed"))) return refuse("CARD_NOT_ELIGIBLE");
      if (!stop && is("queued")) {
        const withdrawn = await withdrawQueuedRepair(ctx, card);
        if (withdrawn) return withdrawn;
      }
      const why = `${stop ? "Stopped" : "Closed"} by Simone: ${ctx.reason}`;
      // A live cloud run cannot be interrupted and would write over the stop, so only a Mac run or a dead one stops.
      const guard = `status <> 'running' OR EXISTS (SELECT 1 FROM backend_runs WHERE task_id = tasks.id AND finished_at IS NULL)
        OR ${LAST_START} <= ?`;
      if (!await change(ctx, card, card.employee_id, "status = 'cancelled', error = ?, finished_at = ?", [why, now],
        guard, [now - DEAD_RUN_MS]))
        return refuse(card.status === "running" ? "CARD_STILL_RUNNING" : "CARD_NOT_ELIGIBLE");
      await closeRuns(env, card.id, why, now);
      await record(ctx, card.id, stop ? "stopped" : "closed", { from: { status: card.status, error: card.error } });
      return { ok: true, receipt: card.id, status: "cancelled" } as const;
    }
    case "reopen_card": {
      // A stopped repo change runs again through the owner's own retry, behind its own walls.
      const restarted = await restartRepoCard(env, card.id, { by: "Simone", reason: ctx.reason, now, live: { sql: ctx.run, binds: ctx.lease } });
      if (restarted) {
        if (restarted.ok) await record(ctx, card.id, "requeued", { repo_resumed_at: restarted.phase });
        return restarted;
      }
      if (!(is("failed", "done") || endedByHer)) return refuse("CARD_NOT_ELIGIBLE");
      if (!await change(ctx, card, card.employee_id, "status = 'queued', error = NULL, finished_at = NULL", [], SIMONE_MAY_RERUN))
        return refuse("CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "requeued");
    }
    case "restart_run": {
      if (!(is("running") || (card.status === "cancelled" && card.error?.startsWith("Stopped by Simone:")))) return refuse("CARD_NOT_ELIGIBLE");
      if (!await change(ctx, card, card.employee_id, "status = 'queued', error = NULL, finished_at = NULL", [],
        `${SIMONE_MAY_RERUN} AND (status <> 'running' OR ${LAST_START} <= ?)`, [now - DEAD_RUN_MS]))
        return refuse(card.status === "running" && card.last_start > now - DEAD_RUN_MS ? "CARD_STILL_RUNNING" : "CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "requeued");
    }
    case "overrule_card": {
      if (!is("done", "failed")) return refuse("CARD_NOT_ELIGIBLE");
      const recorded = await recordedRuling(env, text.ruling!);
      if (!recorded.ok) return recorded;
      ctx.rulingBrain = recorded.slug;
      const noted = withNote(card, `The last result was overruled. Ruling: ${text.ruling}`);
      const desk = seat?.id ?? card.employee_id;
      if (!noted || !await change(ctx, card, desk, "status = 'queued', error = NULL, finished_at = NULL, input = ?",
        [noted.input], SIMONE_MAY_RERUN)) return refuse("CARD_NOT_ELIGIBLE");
      return sendAgain(ctx, card, "overruled", desk);
    }
  }
}

/** Withdraw a queued auto-opened repair and release its expired claim in the same write as the card event. */
async function withdrawQueuedRepair(ctx: Ctx, card: Card) {
  const { DB: db } = ctx.env;
  const repair = await db.prepare(`SELECT id, claimed_at FROM repo_changes
    WHERE task_id = ? AND origin = 'repair' AND phase IN ('plan', 'build')
      AND held_at IS NULL AND pr_url IS NULL AND pr_number IS NULL`)
    .bind(card.id).first<{ id: string; claimed_at: number | null }>();
  if (!repair) return null;
  if (claimIsLive(repair, ctx.now)) return refuse("CARD_STILL_RUNNING");

  const why = `Closed by Simone: ${ctx.reason}`;
  // Recheck the runner claim and Simone's run inside the batch. A claim that won the race leaves no writes.
  const [closed] = await db.batch([
    db.prepare(`UPDATE tasks SET status = 'cancelled', error = ?, finished_at = ?
      WHERE id = ? AND status = 'queued' AND ${MANAGED_CARD}
        AND EXISTS (SELECT 1 FROM tasks WHERE ${ctx.run})
        AND EXISTS (SELECT 1 FROM repo_changes WHERE id = ? AND task_id = tasks.id
          AND origin = 'repair' AND phase IN ('plan', 'build') AND held_at IS NULL
          AND pr_url IS NULL AND pr_number IS NULL AND (claimed_at IS NULL OR claimed_at <= ?))`)
      .bind(why, ctx.now, card.id, ...ctx.lease, repair.id, ctx.now - CLAIM_LEASE_MS),
    db.prepare(`UPDATE repo_changes SET phase = 'done', done_at = ?, superseded_at = ?, superseded_reason = ?,
      claimed_at = NULL, claimed_by = NULL, claimed_phase = NULL, updated_at = ?
      WHERE id = ? AND changes() = 1`).bind(ctx.now, ctx.now, why, ctx.now, repair.id),
    db.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail)
      SELECT ?, ?, ?, 'closed', ? WHERE changes() = 1`).bind(newId("tev"), card.id, ctx.now, JSON.stringify({
        by: "Simone", run: ctx.runId, verb: ctx.verb, reason: ctx.reason, repo_change_id: repair.id,
        from: { status: card.status, error: card.error },
      })),
    auditOfPrevious(db, { actor: "Simone", lane: "ops", entityType: "task", entityId: card.id,
      action: "card.close_card", detail: { run: ctx.runId, reason: ctx.reason } }, "rows", { onlyIfChanged: true }),
  ]);
  return closed?.meta.changes ? { ok: true, receipt: card.id, status: "cancelled" } as const : refuse("CARD_NOT_ELIGIBLE");
}

async function openCard(ctx: Ctx, title: string, seatId: string, brief: string) {
  const { env } = ctx;
  const seat = await seatFor(env, seatId);
  if (!seat) return refuse("SEAT_NOT_AVAILABLE");
  if (seat.id === "emp_repo") return refuse("USE_FILE_REPAIR");
  const op = await sha256Hex(JSON.stringify([ctx.runId, title, seatId, brief]));
  const had = await env.DB.prepare(`SELECT id, status FROM tasks WHERE CASE WHEN json_valid(input) THEN json_extract(input, '$.simone_op') END = ?`)
    .bind(op).first<{ id: string; status: string }>();
  if (had) return { ok: true, receipt: had.id, status: had.status } as const;
  // A FAILED CARD IS FIXED, NOT COPIED (her words 27 Dec 2026): no card is opened over a failed one of the same
  // name from the last week. A stopped-work turn holds no open_card at all (simoneStuck.mjs).
  const twin = await env.DB.prepare(`SELECT id FROM tasks WHERE status = 'failed' AND title = ? AND finished_at > ?`)
    .bind(title, ctx.now - 7 * 86_400_000).first<{ id: string }>();
  if (twin) return { ok: false, code: "USE_REOPEN_CARD", reason: twin.id } as const;
  const admitted = await admitTask(env, { title, lane: "ops", employee_id: seat.id,
    input: { source: "simone", simone_run: ctx.runId, simone_op: op, prompt: brief } });
  if (!admitted.created || !admitted.task_id) return { ok: false, code: "CARD_NOT_ADMITTED", reason: admitted.reason ?? null } as const;
  await record(ctx, admitted.task_id, "opened", { to: seat.id });
  return { ok: true, receipt: admitted.task_id, status: admitted.queued ? "queued" : "awaiting_approval" } as const;
}

/** Settled, so its held notices never leave. A card still failed is not settled, whatever is said of it. */
async function markCleared(ctx: Ctx, id: string) {
  const { env } = ctx;
  // An alert card (alarms/alertCards.ts) is settled by its own id; it holds no notice.
  if (id.startsWith("alc_")) {
    if (!(await closeAlertCard(env, id, "Simone", ctx.reason, ctx.now, true))) {
      if (!(await openAlert(env, id))) return refuse("NOTHING_HELD");
      return { ok: false, code: "NEW_ALERTS_ADDED", reason: "Alerts on this card have not been shown to you yet. It comes back to you with them: check those, then clear it." } as const;
    }
    await logEvent(env.DB, { level: "info", scope: "queue", event: "alert_cleared", lane: "ops", entityId: id,
      detail: { by: "Simone", run: ctx.runId, reason: ctx.reason } });
    return { ok: true, receipt: id } as const;
  }
  const card = await env.DB.prepare(`SELECT status FROM tasks WHERE id = ?`).bind(id).first<{ status: string }>();
  if (card && (card.status === "failed" || card.status === "queued" || card.status === "running")) return refuse("CARD_NOT_SETTLED_YET");
  const held = (await heldNotices(env)).filter((n) => n.task_id === id);
  if (!held.length) return refuse("NOTHING_HELD");
  for (const n of held) {
    await env.DB.prepare(`UPDATE boss_task_notices SET sent_at = ? WHERE id = ? AND sent_at IS NULL`).bind(ctx.now, n.id).run();
  }
  await logEvent(env.DB, { level: "info", scope: "queue", event: "stuck_cleared", lane: "ops", entityId: id,
    detail: { by: "Simone", run: ctx.runId, reason: ctx.reason } });
  return { ok: true, receipt: id } as const;
}

/**
 * THE ONE EMAIL (her words 27 Dec 2026: "it should only reach me if simone cant fixi t"). Writes what Simone tried and
 * what is needed onto the job's held notice, which lets it through the gate; once per STOP. A second email needs the
 * first delivered, answered by her (a reply or a re-run of her own), and the card run again since. A matter with no
 * card has no reply to read: it needs a new notice written after the one she was sent.
 */
async function cannotClear(ctx: Ctx, id: string, needs: string, need: string, tried: string) {
  const { env } = ctx;
  if (!NEEDS.includes(needs)) return refuse("CARD_NEEDS_UNKNOWN");
  if (id.startsWith("alc_")) return alertNeedsHer(ctx, id, needs, need, tried);
  const card = await env.DB.prepare(`SELECT title, lane, status FROM tasks WHERE id = ?`).bind(id)
    .first<{ title: string; lane: string; status: string }>();
  const held = (await heldNotices(env)).filter((n) => n.task_id === id);
  const told = await toldBefore(env, id, !!card, held);
  if (told?.blocked) return refuse("ALREADY_TOLD");
  if (!held.length && card?.status !== "failed") return refuse("CARD_NOT_STUCK");
  if (needs === "cannot_fix") {
    if (card) {
      // Tried THIS stop: an attempt on the one she already heard about does not count for the next.
      const attempt = await env.DB.prepare(`SELECT 1 AS x FROM task_events WHERE task_id = ? AND ts > ?
        AND CASE WHEN json_valid(detail) THEN json_extract(detail, '$.by') END = 'Simone'`).bind(id, told?.at ?? 0).first();
      if (!attempt) return refuse("TRY_IT_FIRST");
    }
    // She hears only after the last try. What only she can do is not held back.
    const tries = await triesSoFar(env, id, ctx.runId);
    if (tries != null && tries < STUCK_TRIES) return refuse("TRIES_LEFT");
  }
  const line = (s: string) => s.replace(/\s+/g, " ").trim();
  await putToHer(env, { id, card, held, needs, need: line(need), tried: line(tried), run: ctx.runId, her: true, now: ctx.now });
  await logEvent(env.DB, { level: "warn", scope: "queue", event: "stuck_put_to_her", lane: card?.lane ?? "ops", entityId: id,
    detail: { by: "Simone", run: ctx.runId, needs } });
  return { ok: true, receipt: id, note: "She is emailed once, with what you tried and what is needed." } as const;
}

const openAlert = (env: Env, id: string) => env.DB.prepare(`SELECT kind, sender, dedupe, subject, test, lines FROM alert_cards WHERE id = ? AND closed_at IS NULL`)
  .bind(id).first<{ kind: string; sender: string; dedupe: string; subject: string; test: number; lines: string }>();

/** What only she can do about an alert. The card stays open until it is really settled. */
async function alertNeedsHer(ctx: Ctx, id: string, needs: string, need: string, tried: string) {
  const { env } = ctx;
  if (needs === "cannot_fix") return refuse("CARD_NEEDS_UNKNOWN");
  const row = await openAlert(env, id);
  if (!row) return refuse("NOTHING_HELD");
  const held = (await heldNotices(env)).filter((n) => n.task_id === id);
  if ((await toldBefore(env, id, false, held))?.blocked) return refuse("ALREADY_TOLD");
  const line = (s: string) => s.replace(/\s+/g, " ").trim();
  const ref = recordRef(row.dedupe, row.subject, !!row.test);
  // What happened, without the instruction to Simone that follows it in the routing table.
  const happened = ALERT_KINDS[alertKind(row.kind)]!.what.split(/(?<=[.!?])\s+/)[0]!.replace(/[.!?]$/, "");
  const title = `${row.test ? "TEST " : ""}${happened}${ref ? ` (ref ${ref})` : ""}`;
  await putToHer(env, { id, card: { title, lane: "ops" }, held, needs, need: line(need), tried: line(tried),
    run: ctx.runId, her: true, now: ctx.now });
  await logEvent(env.DB, { level: "warn", scope: "queue", event: "stuck_put_to_her", lane: "ops", entityId: id, detail: { by: "Simone", run: ctx.runId, needs } });
  return { ok: true, receipt: id, note: "She is emailed once, with what you tried and what is needed. The alert stays open." } as const;
}

async function fileAlertRepair(ctx: Ctx, id: string) {
  const row = await openAlert(ctx.env, id);
  if (!row) return refuse("NOTHING_HELD");
  const key = `task:alert:${id}`;
  // The words are the kind's own, the sender's name and the record's ref, never the alert's subject, and a sender is
  // named only when it is shaped like a name or address: a repair brief is built from this text.
  const ref = recordRef(row.dedupe, row.subject, !!row.test);
  const from = /^[A-Za-z0-9_.@-]+$/.test(row.sender ?? "") ? row.sender : "a job";
  await raiseAlarm(ctx.env, { key, kind: "output_floor", text: `${ALERT_KINDS[alertKind(row.kind)]!.what} (from ${from}${ref ? `, ref ${ref}` : ""}${alsoHolds(row.lines)}): ${ctx.reason}`,
    subject_id: id, hers: false, owner: SIMONE, repair: true }, ctx.now);
  const filed = await ctx.env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ task_id: string | null }>();
  await logEvent(ctx.env.DB, { level: "info", scope: "queue", event: "alert_repair_filed", lane: "ops", entityId: id, detail: { by: "Simone", run: ctx.runId, repair: filed?.task_id ?? null } });
  return { ok: true, receipt: key, repair: filed?.task_id ?? null,
    note: filed?.task_id ? "The repair is filed. Mark the alert cleared once a record shows it is fixed."
      : "The watch is open but no repair card was admitted yet; the daily check tries again." } as const;
}

async function fileRepair(ctx: Ctx, card: Card) {
  if (card.lane !== "ops") return refuse("CARD_NOT_ELIGIBLE");
  const key = `${REPAIR_WATCH_PREFIX}${card.id}`;
  await raiseAlarm(ctx.env, { key, kind: "output_floor", text: `${card.title}: ${ctx.reason}`, subject_id: card.id,
    hers: false, owner: SIMONE, repair: true }, ctx.now);
  const row = await ctx.env.DB.prepare(`SELECT task_id FROM system_alarms WHERE alarm_key = ?`).bind(key).first<{ task_id: string | null }>();
  await record(ctx, card.id, "repair_filed", { watch: key, repair: row?.task_id ?? null });
  return { ok: true, receipt: key, repair: row?.task_id ?? null,
    note: row?.task_id ? "The repair is filed. The watch stays open until a later run of this card succeeds."
      : "The watch is open but no repair card was admitted yet; the daily check tries again." } as const;
}

/**
 * Simone's daily check on the repairs she filed (called by superviseJobs). A repair closes only
 * when a later run proves it; until then it is raised again, and reaches her after a working day.
 */
export async function checkSimoneRepairs(env: Env, now: number, overdue: (first: number, now: number) => boolean) {
  const { results } = await env.DB.prepare(`SELECT a.alarm_key, a.subject_id, a.first_at, a.text, a.hers, t.status, t.finished_at,
      CASE WHEN json_valid(t.input) THEN json_extract(t.input, '$.duty_id') END AS duty_id
    FROM system_alarms a LEFT JOIN tasks t ON t.id = a.subject_id
    WHERE a.status = 'open' AND a.alarm_key LIKE ?`).bind(`${REPAIR_WATCH_PREFIX}%`)
    .all<{ alarm_key: string; subject_id: string | null; first_at: number; text: string; hers: number;
      status: string | null; finished_at: number | null; duty_id: string | null }>();
  const lines: Array<{ text: string; hers: boolean; told: boolean }> = [];
  for (const a of results) {
    if (await laterRunProves(env.DB, a, a.first_at)) {
      await clearAlarm(env, a.alarm_key, "A later run succeeded.", now);
      continue;
    }
    const hers = overdue(a.first_at, now);
    await raiseAlarm(env, { key: a.alarm_key, kind: "output_floor", text: a.text, subject_id: a.subject_id ?? undefined,
      hers, owner: SIMONE, repair: true }, now);
    lines.push({ text: a.text, hers, told: Boolean(a.hers) });
  }
  return lines;
}
