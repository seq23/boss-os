import { Hono } from "hono";
import { recordHumanVerdict } from "../router/experience";
import type { Env, Vars } from "../env";
import { newId } from "../lib/id";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { AppError, ok, badRequest, notFound, conflict } from "../lib/http";
import { isBridgeApproval, requireTap, TAP_HEADER } from "../agentBridge/passkey";
import { getNumber } from "../lib/settings";
import { isLane } from "../../../shared/boss/lanes";
import { executeDecision, type ApprovalRow } from "../approvals/execute";
import { decideApproval, type Decision } from "../approvals/decide";
import { pendingApprovals } from "../approvals/pending";
import { overruledGuess, overruledAxes } from "../tasks/admit";
import { classify } from "../intake/classify";
import { openedBySystem, startedBySystem } from "../../../shared/boss/mail/noticeGate.mjs";

export const approvals = new Hono<{ Bindings: Env; Variables: Vars }>();

const DECISIONS = ["approved", "rejected", "deferred"] as const;

/**
 * The dockets, and — for the pending case — the one number every surface reads.
 *
 * `X-Pending-Total` rather than a changed body shape: the response has been a bare array since it
 * was written and three callers destructure it as one. The header carries the total the badge and
 * the Today card need without a migration of every reader, and `approvals/pending.ts` guarantees it
 * was counted over the same query the rows came from. See that file for what went wrong without it.
 */
approvals.get("/", async (c) => {
  const status = c.req.query("status") ?? "pending";
  const lane = c.req.query("lane");

  if (status === "pending") {
    const { rows, total, truncated } = await pendingApprovals(c.env.DB, lane && isLane(lane) ? lane : null);
    c.header("X-Pending-Total", String(total));
    c.header("X-Pending-Truncated", truncated ? "1" : "0");
    return ok(c, rows);
  }

  const params: unknown[] = [status];
  let sql = `SELECT * FROM approvals WHERE status = ?`;
  if (lane && isLane(lane)) { sql += ` AND lane = ?`; params.push(lane); }
  sql += ` ORDER BY CASE risk WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, requested_at DESC LIMIT 100`;
  const rows = await c.env.DB.prepare(sql).bind(...params).all();
  return ok(c, rows.results ?? []);
});

/**
 * THINGS SHE HAS BEEN TOLD, WHICH ARE NOT THINGS SHE MUST ANSWER.
 *
 * Confirmed on production, 9 September 2026: `kind = 'notice'` had eight rows and every one of them
 * was `approved`. An employee said "I emailed you the LP outcomes" and the Inbox put Approve /
 * Reject / Later under it. She pressed Approve eight times to make a sentence go away.
 *
 * REGISTERED BEFORE `/:id` ON PURPOSE. Hono matches in order, so a parameterised route declared
 * first would swallow this path and answer "no approval with that id" — a 404 that reads like a bug
 * in the client.
 *
 * It reads `pendingApprovals` like everything else, so the notices here and the decisions on the
 * list can never be two different readings of the table.
 */
approvals.get("/notices", async (c) => {
  const { notices } = await pendingApprovals(c.env.DB);
  return ok(c, notices);
});

// === Inbox overhaul ===
//
// One reason for many dockets. Her words, 19 September 2026: "I need to be able to reject all
// things at once with an overarching reason why — right now I had 13 messages to reject." Confirmed
// on production: eleven of the thirteen carry the decision note "same".
//
// A batch is one act with one reason. It is NOT one decision: the client still calls
// `POST /:id/decide` once per docket with the batch id, so every item passes the same governance
// check, writes the same event, and its own record reads as a decision about it — with the whole
// sentence, not "same". Progress is therefore visible per item ("7 of 13 rejected") and a failure
// on one docket fails one docket.

/** How short a shared reason may be. "same" is four characters; the defect is the reason. */
export const MIN_BATCH_REASON_CHARS = 12;

approvals.post("/batches", async (c) => {
  const body = await c.req.json<any>().catch(() => null);
  const decision = String(body?.decision ?? "");
  const reason = String(body?.reason ?? "").trim();
  const count = Number(body?.count);

  /*
   * REJECTED ONLY. Approving is judging work she has looked at; thirteen letters approved as one act
   * are thirteen letters she may not have read, and "Silence is never approval" (canon D7) is the
   * rule this would erode. Rejecting with a reason sends nothing and loses nothing but a card.
   */
  if (decision !== "rejected") {
    throw badRequest(
      "Only a rejection can be given to many dockets at once",
      "Approving is a judgement about work you have read, one docket at a time. Reject the ones you do not want, then approve the rest individually.",
    );
  }
  if (reason.length < MIN_BATCH_REASON_CHARS) {
    throw badRequest(
      `The shared reason needs at least ${MIN_BATCH_REASON_CHARS} characters`,
      "It is written onto every record; \"same\" tells the person redoing the work nothing.",
    );
  }
  if (!Number.isInteger(count) || count < 1 || count > 200) {
    throw badRequest("A batch names how many dockets it covers", "Send count between 1 and 200.");
  }

  const id = newId("apb");
  const now = Date.now();
  await c.env.DB
    .prepare(
      `INSERT INTO approval_batches (id, decision, reason, requested_count, created_at, updated_at)
       VALUES (?,?,?,?,?,?)`,
    )
    .bind(id, decision, reason, count, now, now)
    .run();
  await audit(c.env.DB, {
    actor: "boss", lane: "ops", entityType: "approval_batch", entityId: id,
    action: "opened", detail: { decision, count, reason },
  });
  return ok(c, { id, decision, reason, requested_count: count, done_count: 0, failed_count: 0 }, 201);
});

/** The batch and its items, so a record can show "one of 13, with this reason". */
approvals.get("/batches/:id", async (c) => {
  const id = c.req.param("id");
  const batch = await c.env.DB.prepare(`SELECT * FROM approval_batches WHERE id = ?`).bind(id).first<any>();
  if (!batch) throw notFound("No batch with that id");
  const items = await c.env.DB
    .prepare(`SELECT id, title, status, decided_at, decision_note FROM approvals WHERE batch_id = ? ORDER BY decided_at`)
    .bind(id)
    .all();
  return ok(c, { batch, items: items.results ?? [] });
});

/** Full docket: the approval, its event trail, and whatever it will act on. */
approvals.get("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await c.env.DB.prepare(`SELECT * FROM approvals WHERE id = ?`).bind(id).first<any>();
  if (!row) throw notFound("No approval with that id");

  const events = await c.env.DB
    .prepare(`SELECT * FROM approval_events WHERE approval_id = ? ORDER BY ts`)
    .bind(id).all();

  return ok(c, {
    approval: row,
    events: events.results ?? [],
    origin: await loadOrigin(c.env, row),
  });
});

/** Resolves what an approval is actually about, so the detail screen can show it. */
async function loadOrigin(env: Env, approval: any): Promise<unknown> {
  const payload = (() => {
    try { return approval.payload ? JSON.parse(approval.payload) : {}; } catch { return {}; }
  })();

  switch (approval.kind) {
    case "task_output":
    case "spend": {
      const taskId = payload.task_id ?? approval.origin_id;
      if (!taskId) return null;
      const task = await env.DB.prepare(`SELECT * FROM tasks WHERE id = ?`).bind(taskId).first();
      const evidence = await env.DB
        .prepare(`SELECT * FROM evidence_packets WHERE task_id = ? ORDER BY ts DESC LIMIT 1`)
        .bind(taskId).first();
      return { type: "task", task, evidence };
    }
    case "memory_promotion": {
      const itemId = payload.item_id ?? approval.origin_id;
      if (!itemId) return null;
      return {
        type: "memory",
        item: await env.DB.prepare(`SELECT * FROM memory_items WHERE id = ?`).bind(itemId).first(),
        to_tier: payload.to_tier ?? null,
      };
    }
    case "trade": {
      const orderId = payload.order_id ?? approval.origin_id;
      if (!orderId) return null;
      return {
        type: "order",
        order: await env.DB.prepare(`SELECT * FROM trading_orders WHERE id = ?`).bind(orderId).first(),
      };
    }
    case "backend_run": {
      const runId = payload.run_id ?? approval.origin_id;
      if (!runId) return null;
      const run = await env.DB.prepare(`SELECT * FROM backend_runs WHERE id = ?`).bind(runId).first<any>();
      if (!run) return null;
      // The evidence is the point of the card: she is approving a proposal, and the proposal is
      // what the run says it did. An approval that cannot show its evidence is a rubber stamp.
      const evidence = await env.DB
        .prepare(`SELECT * FROM evidence_packets WHERE task_id = ? ORDER BY ts DESC LIMIT 1`)
        .bind(run.task_id).first();
      return { type: "backend_run", run, evidence };
    }
    case "agent_creation": {
      const proposalId = payload.proposal_id ?? approval.origin_id;
      if (!proposalId) return null;
      return {
        type: "agent_proposal",
        proposal: await env.DB.prepare(`SELECT * FROM agent_proposals WHERE id = ?`).bind(proposalId).first(),
      };
    }
    default:
      return null;
  }
}

approvals.post("/", async (c) => {
  const body = await c.req.json<any>();
  if (!body?.title) throw badRequest("An approval needs a title", "Send { title, lane, kind }.");
  const lane = isLane(body.lane) ? body.lane : "ops";
  const id = newId("apr");
  const now = Date.now();
  const defaultExpiry = await getNumber(c.env.DB, "approval_expiry_default_ms", 7 * 24 * 60 * 60 * 1000);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO approvals (id, lane, title, summary, kind, origin_type, origin_id, risk,
                              payload, status, requested_at, expires_at)
       VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?)`,
    ).bind(
      id, lane, body.title, body.summary ?? null, body.kind ?? "manual",
      body.origin_type ?? null, body.origin_id ?? null, body.risk ?? "low",
      body.payload ? JSON.stringify(body.payload) : null, now,
      body.expires_at ?? now + defaultExpiry,
    ),
    c.env.DB.prepare(
      `INSERT INTO approval_events (id, approval_id, ts, event, detail) VALUES (?,?,?,'raised',NULL)`,
    ).bind(newId("ape"), id, now),
  ]);

  await audit(c.env.DB, { actor: "system", lane, entityType: "approval", entityId: id, action: "raised" });
  const row = await c.env.DB.prepare(`SELECT * FROM approvals WHERE id = ?`).bind(id).first();
  return ok(c, row, 201);
});

/**
 * Decide, then execute.
 *
 * The decision row is written first so an execution failure can never lose the
 * fact that the Boss decided. Execution status is reported back separately, so
 * the UI can say "approved, but the order was refused" instead of pretending.
 */
approvals.post("/:id/decide", async (c) => {
  const id = c.req.param("id");
  const parsed = await c.req.json<{ decision: string; note?: string; batch_id?: string }>();
  const { decision, batch_id } = parsed;
  let note = parsed.note;
  if (!DECISIONS.includes(decision as (typeof DECISIONS)[number])) {
    throw badRequest("Decision must be approved, rejected, or deferred");
  }
  if (note !== undefined && note !== null && typeof note !== "string") {
    throw badRequest("A decision note must be text");
  }

  /*
   * ONE OF MANY. A batch id ties this decision to the act that carried the shared reason. The
   * batch's decision must match — a batch opened to reject cannot be used to approve — and the
   * reason is copied onto THIS record, so the docket reads the whole sentence on its own.
   */
  let batch: { id: string; decision: string; reason: string } | null = null;
  if (batch_id !== undefined && batch_id !== null) {
    if (typeof batch_id !== "string") throw badRequest("A batch id must be text");
    batch = await c.env.DB
      .prepare(`SELECT id, decision, reason FROM approval_batches WHERE id = ?`)
      .bind(batch_id)
      .first<{ id: string; decision: string; reason: string }>();
    if (!batch) throw notFound("No batch with that id");
    if (batch.decision !== decision) {
      throw conflict(`That batch was opened to ${batch.decision === "rejected" ? "reject" : batch.decision}`, "A batch carries one decision. Open another for a different one.");
    }
    if (!note || !note.trim()) note = batch.reason;
  }

  /*
   * THE DECISION ITSELF LIVES IN `approvals/decide.ts`, so the mail door — her `approved` on a
   * duty draft's thread — takes exactly this path with no HTTP call from the Worker to itself.
   * The route validates the body and the batch; `decideApproval` does the rest.
   */
  // A yes on bridge work needs the passcode session and a tap bound to this exact request.
  let tapped = false;
  if (decision === "approved" && (await isBridgeApproval(c.env.DB, id))) {
    if (c.get("session")?.by !== "passcode") {
      throw new AppError(403, "Sign in with your passcode to do this", "Lock Boss OS and unlock it with your passcode. A job key can only read here.");
    }
    await requireTap(c.env, c.req.header(TAP_HEADER), { method: "POST", path: c.req.path, body: parsed }, Date.now());
    tapped = true;
  }
  const { approval: row, execution } = await decideApproval(c.env, { id, decision: decision as Decision, note: note ?? null, batch, decidedBy: "boss", tapped });
  return ok(c, { approval: row, execution, batch_id: batch?.id ?? null });
});

/** A docket the batch could not decide — refused by name — is counted on the act, not lost. */
approvals.post("/batches/:id/failed", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<any>().catch(() => null);
  const res = await c.env.DB
    .prepare(`UPDATE approval_batches SET failed_count = failed_count + 1, updated_at = ? WHERE id = ?`)
    .bind(Date.now(), id)
    .run();
  if (!res.meta.changes) throw notFound("No batch with that id");
  await audit(c.env.DB, {
    actor: "boss", lane: "ops", entityType: "approval_batch", entityId: id,
    action: "item_failed", detail: { approval_id: body?.approval_id ?? null, error: body?.error ?? null },
  });
  return ok(c, { id });
});

/**
 * Expiry sweep. Anything still pending past `expires_at` expires, and its origin
 * is terminated the same way a rejection would terminate it — an expired
 * approval that leaves a task stuck awaiting_approval is a lie about the state.
 */
export async function runExpirySweep(env: Env): Promise<{ expired: number; executed: number; failed: number }> {
  const now = Date.now();
  const due = await env.DB
    .prepare(
      `SELECT * FROM approvals
        WHERE status IN ('pending','deferred') AND expires_at IS NOT NULL AND expires_at <= ?
        ORDER BY expires_at LIMIT 200`,
    )
    .bind(now)
    .all<ApprovalRow>();

  let expired = 0, executed = 0, failed = 0;

  for (const approval of due.results ?? []) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE approvals SET status = 'expired', decided_at = ?, decided_by = 'system' WHERE id = ?`,
      ).bind(now, approval.id),
      env.DB.prepare(
        `INSERT INTO approval_events (id, approval_id, ts, event, detail) VALUES (?,?,?,'expired',?)`,
      ).bind(newId("ape"), approval.id, now, JSON.stringify({ reason: "Passed its expiry without a decision" })),
    ]);
    expired++;

    await audit(env.DB, {
      actor: "system", lane: approval.lane, entityType: "approval", entityId: approval.id,
      action: "expired",
    });

    const result = await executeDecision(env, approval, "expired", "Expired without a decision");
    if (result.status === "executed") executed++;
    else if (result.status === "failed") failed++;
  }

  if (expired) {
    await logEvent(env.DB, {
      level: "info", scope: "cron", event: "expiry_sweep", detail: { expired, executed, failed },
    });
  }
  /*
   * AN ANSWER ALREADY GIVEN THAT RELEASED NOTHING IS CARRIED OUT NOW (13 Nov 2026). A task still
   * held on an approval she has answered is one the executor skipped (a kind with no handler at the
   * time). Her decision is applied as she gave it, once: the task leaves `awaiting_approval`, so the
   * next sweep finds nothing.
   */
  const stuck = await env.DB
    .prepare(
      `SELECT a.* FROM approvals a JOIN tasks t ON t.approval_id = a.id
        WHERE t.status = 'awaiting_approval' AND a.status IN ('approved','rejected','expired')
          AND a.execution_status = 'not_applicable' ORDER BY a.decided_at LIMIT 50`,
    )
    .all<ApprovalRow>();
  for (const approval of stuck.results ?? []) {
    const result = await executeDecision(env, approval, approval.status as "approved" | "rejected" | "expired", null);
    if (result.status === "executed") executed++;
    else if (result.status === "failed") failed++;
  }
  /*
   * A HOLD ON INTAKE'S OWN GUESS, RAISED BEFORE ADMIT STOPPED RAISING IT, IS RELEASED (15 Nov 2026).
   * The monthly quality read sat `awaiting_approval` on intake's "Intake assigned this USER_ONLY"
   * docket, which is never shown to her (your-day.mjs `intakeHeldDutyRun`): nothing released it, and
   * at expiry it would have been cancelled. Work Boss OS started takes the employee's own default
   * (owner, 2 and 13 Nov 2026), and a run that never ran has nothing to accept, so the default is to
   * run it: the system decides the docket and the approved path requeues it (`handleHeldTask`).
   * `overruledGuess` (tasks/admit.ts) is the same reading admit uses, so money, sends in her name,
   * legal, invitations and the trading lane keep their approvals. The row's kind, assignment, risk
   * and sensitivity become what admit writes now; model access is tighten-only (`overruledAxes`).
   */
  // Read from the held TASKS (not a count of what waits on her: that is approvals/pending.ts).
  const guessed = await env.DB
    .prepare(
      `SELECT a.*, t.title AS task_title, t.input AS task_input, t.lane AS task_lane,
              t.sensitivity AS task_sensitivity, t.model_access AS task_model_access,
              (SELECT detail FROM task_events e WHERE e.task_id = t.id AND e.event = 'intake' ORDER BY e.ts DESC LIMIT 1) AS intake_detail
         FROM tasks t JOIN approvals a ON a.id = t.approval_id
        WHERE t.status = 'awaiting_approval' AND t.lane != 'trading' AND a.kind = 'manual'
          AND a.status = 'pending' AND json_extract(a.payload, '$.assignment') = 'USER_ONLY'
        ORDER BY a.requested_at LIMIT 50`,
    )
    .all<ApprovalRow & { task_title: string; task_input: string | null; task_lane: string; task_sensitivity: string | null; task_model_access: string | null; intake_detail: string | null }>();
  for (const row of guessed.results ?? []) {
    let input: Record<string, unknown> = {};
    try { input = row.task_input ? (JSON.parse(row.task_input) as Record<string, unknown>) : {}; } catch { input = {}; }
    let first: { intakeKind?: string; matched?: string[] } = {};
    try { first = row.intake_detail ? JSON.parse(row.intake_detail) : {}; } catch { first = {}; }
    // A kind someone DECLARED as trading is a fact about the work, never a guess to overrule.
    const declaredKind = first.intakeKind === "trading" && (first.matched ?? []).includes("explicit_kind") ? "trading" : null;
    if (!overruledGuess({ lane: row.task_lane, assignment: "USER_ONLY", input, declaredKind })) continue;

    const redone = classify({
      title: row.task_title, prompt: typeof input.prompt === "string" ? input.prompt : null, lane: row.task_lane,
      intakeKind: input.duty_id != null ? "recurring_duty" : "one_off",
      // A sensitivity someone DECLARED is a fact, kept through classify; the guessed one is re-read.
      sensitivity: (first.matched ?? []).includes("explicit_sensitivity") ? row.task_sensitivity : undefined,
    });
    const axes = overruledAxes({ modelAccess: row.task_model_access }, redone);
    const note = `Boss OS started this itself and intake held it on a word in its own text (${first.intakeKind ?? "unknown"}, USER_ONLY). Her standing default for such work is to run it.`;
    const decidedAt = Date.now();
    const claimed = await env.DB
      .prepare(`UPDATE approvals SET status = 'approved', decided_at = ?, decided_by = 'system', decision_note = ? WHERE id = ? AND status = 'pending'`)
      .bind(decidedAt, note, row.id)
      .run();
    if (!claimed.meta.changes) continue;
    const taskId = (() => { try { return (JSON.parse(row.payload ?? "{}") as { task_id?: string }).task_id ?? row.origin_id; } catch { return row.origin_id; } })();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO approval_events (id, approval_id, ts, event, detail) VALUES (?,?,?,'approved',?)`)
        .bind(newId("ape"), row.id, decidedAt, JSON.stringify({ by: "system", reason: note })),
      env.DB.prepare(`UPDATE tasks SET intake_kind = ?, execution_assignment = ?, risk = ?, sensitivity = ?, model_access = ? WHERE id = ? AND status = 'awaiting_approval'`)
        .bind(redone.intakeKind, redone.executionAssignment, redone.risk, axes.sensitivity, axes.modelAccess, taskId),
      env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'intake_overruled',?)`)
        .bind(newId("tev"), taskId, decidedAt, JSON.stringify({ reason: note, was: { intakeKind: first.intakeKind ?? null, assignment: "USER_ONLY", sensitivity: row.task_sensitivity }, now: { intakeKind: redone.intakeKind, assignment: redone.executionAssignment, risk: redone.risk, ...axes } })),
    ]);
    await audit(env.DB, {
      actor: "system", lane: row.lane, entityType: "approval", entityId: row.id,
      action: "decided", detail: { decision: "approved", reason: note },
    });
    const result = await executeDecision(env, { ...row, status: "approved" } as ApprovalRow, "approved", note);
    if (result.status === "executed") executed++;
    else if (result.status === "failed") failed++;
  }
  /*
   * AN OVERRULED GUESS STILL CARRYING ITS `restricted` IS RE-READ (16 Nov 2026). Before the block above
   * wrote sensitivity, a released duty's run kept the trading guess's `restricted`, and every seat
   * refused it for a sensitive-routing card nothing raises (NAMED STOP [WAITING_FOR_CLAUDE] hourly,
   * the monthly quality read). Only rows that already carry an `intake_overruled` event, outside the
   * trading lane, with no sensitivity declared at intake; model access stays tighten-only.
   */
  const stillGuessed = await env.DB
    .prepare(
      `SELECT t.id, t.title, t.input, t.lane, t.model_access,
              (SELECT detail FROM task_events e WHERE e.task_id = t.id AND e.event = 'intake' ORDER BY e.ts DESC LIMIT 1) AS intake_detail
         FROM tasks t
        WHERE t.status IN ('queued','running') AND t.lane != 'trading' AND t.sensitivity = 'restricted'
          AND EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.event = 'intake_overruled')
        ORDER BY t.created_at LIMIT 50`,
    )
    .all<{ id: string; title: string; input: string | null; lane: string; model_access: string | null; intake_detail: string | null }>();
  for (const t of stillGuessed.results ?? []) {
    let input: Record<string, unknown> = {};
    try { input = t.input ? (JSON.parse(t.input) as Record<string, unknown>) : {}; } catch { input = {}; }
    let first: { matched?: string[] } = {};
    try { first = t.intake_detail ? JSON.parse(t.intake_detail) : {}; } catch { first = {}; }
    if ((first.matched ?? []).includes("explicit_sensitivity")) continue;
    if (!startedBySystem(input)) continue;
    const redone = classify({
      title: t.title, prompt: typeof input.prompt === "string" ? input.prompt : null, lane: t.lane,
      intakeKind: input.duty_id != null ? "recurring_duty" : "one_off",
    });
    const axes = overruledAxes({ modelAccess: t.model_access }, redone);
    if (axes.sensitivity === "restricted") continue;
    const at = Date.now();
    await env.DB.batch([
      env.DB.prepare(`UPDATE tasks SET sensitivity = ?, model_access = ? WHERE id = ? AND sensitivity = 'restricted'`)
        .bind(axes.sensitivity, axes.modelAccess, t.id),
      env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'intake_overruled',?)`)
        .bind(newId("tev"), t.id, at, JSON.stringify({ reason: "The overruled guess's restricted label is re-read and the current Boss OS model label is applied.", was: { sensitivity: "restricted", modelAccess: t.model_access }, now: axes })),
    ]);
  }
  /*
   * A FINISHED RESULT HELD FOR A YES THAT WAS NEVER HERS IS ACCEPTED (16 Nov 2026). Danielle's dated
   * Search Console check-ins (waiting-on) reached her as "Monday: 4 decisions", each card "No: nothing
   * happens". Approving a task_output applies nothing but "done" (approvals/execute.ts), so the system
   * decides it; the consumer no longer raises these (`mayNotAskHer`). Her own asks keep theirs.
   */
  // Read from the held TASKS (not a count of what waits on her: that is approvals/pending.ts).
  const held = await env.DB
    .prepare(
      `SELECT a.*, t.input AS task_input
         FROM tasks t JOIN approvals a ON a.id = t.approval_id
        WHERE t.status = 'awaiting_approval' AND t.lane != 'trading' AND a.kind = 'task_output'
          AND a.status = 'pending'
        ORDER BY a.requested_at LIMIT 50`,
    )
    .all<ApprovalRow & { task_input: string | null }>();
  for (const row of held.results ?? []) {
    if (!openedBySystem(row.task_input ?? "{}")) continue;
    const note = "Boss OS opened this itself (a dated check-in, a repair or a duty's run): its result is accepted where it lands, never a decision for her.";
    const decidedAt = Date.now();
    const claimed = await env.DB
      .prepare(`UPDATE approvals SET status = 'approved', decided_at = ?, decided_by = 'system', decision_note = ? WHERE id = ? AND status = 'pending'`)
      .bind(decidedAt, note, row.id)
      .run();
    if (!claimed.meta.changes) continue;
    await env.DB.prepare(`INSERT INTO approval_events (id, approval_id, ts, event, detail) VALUES (?,?,?,'approved',?)`)
      .bind(newId("ape"), row.id, decidedAt, JSON.stringify({ by: "system", reason: note })).run();
    await audit(env.DB, { actor: "system", lane: row.lane, entityType: "approval", entityId: row.id, action: "decided", detail: { decision: "approved", reason: note } });
    const result = await executeDecision(env, { ...row, status: "approved" } as ApprovalRow, "approved", note);
    if (result.status === "executed") executed++;
    else if (result.status === "failed") failed++;
  }
  return { expired, executed, failed };
}

approvals.post("/sweep/expire", async (c) => {
  const result = await runExpirySweep(c.env);
  return ok(c, result);
});
