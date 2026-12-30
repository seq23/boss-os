/**
 * The execution backend registry, over HTTP — Stage 1 of `docs/boss/PLAN_v21.md`.
 *
 * Canon: Phase 9 §33, §36, §79.8. Sovereignty Addendum §1, §3.1.
 *
 * NOTHING HERE EXECUTES ANYTHING. This surface reads the registry, changes a backend's status or
 * its sub-cap on the record, answers "would this be permitted", and reads the run ledger. The
 * runner that actually claims and executes work is Stage 2, on the owner's own machine.
 *
 * A REFUSAL IS RENDERED AS A REFUSAL. `outcome_class` comes from one function in `guard.ts` so no
 * screen gets to decide for itself that a deliberate decline is a failure.
 */

import { DEVICE_HOLD_MS, SEAT_SPENT_MAX_COOLDOWN_S, spentCooldownSeconds, isPlanSpent } from "../backends/spent";
import { selfStarted, usageWait, macLastSeen } from "../queue/freeRung";
import { Hono } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, notFound, conflict, AppError } from "../lib/http";
import { audit } from "../lib/audit";
import { logEvent } from "../lib/log";
import { newId } from "../lib/id";
import { getSetting, setSetting } from "../lib/settings";
import { MAC_QUIET_SETTING, MAC_QUIET_PENDING_SETTING, macQuietVerdict, macQuietNotice } from "../../../shared/boss/backends/macQuiet.mjs";
import { OPERATIONS_ENABLED, operatingStopped } from "../lib/operatingStop";
import { classifyAtDoor } from "../intake/taskRead";
import { deliverWeeklyBriefing } from "../duties/deliverWeekly";
import { deliverExecutiveReport, deliverSourcingCandidates, deliverLinkProspects, deliverToolSuggestions, deliverPracticeWeek, deliverResearchPage, deliverQualityReads } from "../duties/deliverReport";
import { buildEnvelope } from "../intake/envelope";
import { runNeedsHerDecision } from "../backends/needsDecision";
import { setSpendLever, spendLeverState, SPEND_LEVER_POSITIONS, type SpendLeverPosition } from "../router/spend";
import {
  BackendChangeRefused,
  ROUTE_ORDER,
  byHand,
  checkBackend,
  getBackend,
  listBackends,
  setBackendStatus,
  setMonthlyCeiling,
  viewBackend,
  type Backend,
  type BackendStatus,
} from "../backends/registry";
import {
  laneAllowance,
  monthWindowStart,
  outcomeClass,
  recordRefusal,
  formatMicros,
  type BackendRequest,
} from "../backends/guard";
import { eligibleFor } from "../backends/registry";
import { forSeat } from "../backends/dispatch";
import { CARD_LOCK, CARD_SEAT, isCardRun } from "../../../shared/boss/cardRun.mjs";
import { buildBriefingSteps } from "../duties/briefingReader";
import { CLAUDE_SEAT, OPENAI_SEAT, SEAT_OF_TIER } from "../duties/seatOrder";
import { ROUTE_TIERS } from "../../../shared/boss/aiRoles.mjs";
import { ROW_FLOOR_KINDS, floorStop, researchPageFloor, rowsFloor } from "../duties/floors";
import { qualityReadsFloor, recordMeasures } from "../duties/drift";
import type { FloorVerdict } from "../duties/briefingSpec";
import { afterResult } from "../service/afterResult";
import type { AiProcessing } from "../policy/airlock";
import type { Sensitivity } from "../../../shared/boss/governance";

/** R6/R14 for a seat's run: the shared follow-through (`service/afterResult.ts`), never a second copy. */
async function afterResultOf(env: Env, task: { id: string; lane: string; title: string; input: string | null }, text: string, done: boolean): Promise<void> {
  if (!text) return;
  const row = await env.DB.prepare(`SELECT employee_id, attempts FROM tasks WHERE id = ?`).bind(task.id).first<{ employee_id: string | null; attempts: number }>();
  const name = row?.employee_id ? (await env.DB.prepare(`SELECT name FROM employees WHERE id = ?`).bind(row.employee_id).first<{ name: string }>())?.name : null;
  let input: Record<string, unknown> = {};
  try { input = task.input ? JSON.parse(task.input) : {}; } catch { input = {}; }
  await afterResult(env, { id: task.id, lane: task.lane, title: task.title, employee_id: row?.employee_id ?? null, input, attempts: row?.attempts ?? 0 }, text, { done, fromName: name ?? "Boss OS" });
}
export const backends = new Hono<{ Bindings: Env; Variables: Vars }>();

const STATUSES: BackendStatus[] = ["registered", "enabled", "disabled"];

function optionalText(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => String(v).trim()).filter(Boolean);
}

/** A `BackendChangeRefused` is a 409: the request was understood and declined, not malformed. */
function asHttp(err: unknown): never {
  if (err instanceof BackendChangeRefused) {
    throw err.code === "backend_unknown" ? notFound(err.message) : conflict(err.message, err.hint);
  }
  throw err;
}

// ─── Her Mac has gone quiet ──────────────────────────────────────────────────

/*
 * THE QUIET-MAC EMAIL (owner, 16 Dec 2026; the rule is shared/boss/backends/macQuiet.mjs). Asked by the
 * cloud errand-reminders tick, never by her Mac. `notice` says whether one is due and its words; `sent`
 * records the spell so it goes once. The count is the runs parked for a machine to claim, leaving out
 * any whose seat is held for a usage reset (the Mac would not take those either).
 */
backends.post("/mac-quiet/notice", async (c) => {
  const now = Date.now();
  const [lastSeenAt, mailedFor] = await Promise.all([macLastSeen(c.env), getSetting(c.env.DB, MAC_QUIET_SETTING)]);
  const v = macQuietVerdict({ lastSeenAt, now, mailedFor });
  if (!v.due || lastSeenAt === null) return ok(c, { due: false, reason: v.reason ?? "no_mac_on_record" });
  const w = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM backend_runs r LEFT JOIN execution_backends b ON b.id = r.backend_id
      WHERE r.status = 'running' AND r.finished_at IS NULL AND r.claimed_at IS NULL AND COALESCE(b.exhausted_until, 0) <= ?`,
  ).bind(now).first<{ n: number }>();
  // ONE EMAIL PER SPELL, across runs: the first notice for a spell is kept and every retry gets the same words, so
  // the sender's idempotency key (mac-quiet-<spell>) makes a retry after a lost /sent a no-op, not a second email.
  let kept: { spell?: string; notice?: unknown } | null = null;
  try { kept = JSON.parse((await getSetting(c.env.DB, MAC_QUIET_PENDING_SETTING)) ?? "null"); } catch { kept = null; }
  if (kept && kept.spell === v.spell && kept.notice) return ok(c, { due: true, spell: v.spell, notice: kept.notice });
  const notice = macQuietNotice({ lastSeenAt, now, waiting: Number(w?.n ?? 0) });
  await setSetting(c.env.DB, MAC_QUIET_PENDING_SETTING, JSON.stringify({ spell: v.spell, notice }));
  return ok(c, { due: true, spell: v.spell, notice });
});

backends.post("/mac-quiet/:spell/sent", async (c) => {
  const spell = c.req.param("spell");
  if (!/^\d{10,16}$/.test(spell)) throw badRequest("A quiet spell is the Mac's last check-in, in milliseconds");
  await setSetting(c.env.DB, MAC_QUIET_SETTING, spell);
  await audit(c.env.DB, { actor: "system", lane: "ops", entityType: "sync_device", entityId: spell, action: "mac_quiet_emailed" }).catch(() => {});
  return ok(c, { recorded: true });
});

// ─── The registry ────────────────────────────────────────────────────────────

backends.get("/", async (c) => {
  const [rows, lever] = await Promise.all([listBackends(c.env.DB), spendLeverState(c.env.DB)]);
  const now = Date.now();
  return ok(c, {
    backends: rows.map((b: Backend) => viewBackend(c.env, b, lever, now)),
    lever,
    route_order: ROUTE_ORDER,
    note:
      "A ceiling of $0 means genuinely free tiers only — it is neither unlimited nor a stop on everything. " +
      "Each ceiling is a sub-cap inside the lane's own budget, never a second spending authority.",
  });
});

// Registered BEFORE `/:id`, so a request for the run ledger is never read as a backend called
// "runs". Hono matches in registration order and this is the only thing keeping them apart.
/** `sync_device.last_seen_at` for a registered, unrevoked device. A device not registered is not stamped. */
async function stampDeviceSeen(db: D1Database, deviceId: string): Promise<void> {
  await db.prepare(`UPDATE sync_device SET last_seen_at = ? WHERE device_id = ? AND revoked_at IS NULL`).bind(Date.now(), deviceId).run().catch(() => null);
}

backends.get("/runs", async (c) => {
  const status = c.req.query("status");
  const backendId = c.req.query("backend_id");
  const heldBy = c.req.query("held_by");
  const params: unknown[] = [];
  const where: string[] = [];
  if (status) { where.push(`r.status = ?`); params.push(status); }
  if (backendId) { where.push(`r.backend_id = ?`); params.push(backendId); }
  /*
   * `unclaimed=1` — RUNS THAT ARE PARKED AND WAITING FOR A MACHINE (1 Oct 2026). The five-minute poll on her Mac asks this, read-only,
   * BEFORE it refreshes the market and sky data and claims: an idle poll then costs one read and fetches nothing from any feed. Not
   * finished and not claimed is exactly what `/claim` takes; `claimed_at` is returned so a caller can tell the listing honours the filter.
   *
   * `held_by=<device_id>` WIDENS THE SAME READ TO "UNCLAIMED, OR CLAIMED BY ME" (3 Nov 2026). A run
   * a device is recorded as holding is invisible to that device otherwise — which is why the Mac's
   * poll answered "nothing waiting" twenty times in a row after a restart while a run with its own
   * name on it sat unseen. `claimed_by` is returned on every row, so the caller can tell the two
   * cases apart rather than guessing from `claimed_at` alone.
   */
  if (c.req.query("unclaimed") === "1") {
    // HER MAC'S HEARTBEAT (6 Nov 2026): this is the agent's five-minute poll. The queue parks work on
    // a seat only when a private device was seen recently (queue/freeRung.ts macSeen).
    if (heldBy) await stampDeviceSeen(c.env.DB, heldBy);
    if (heldBy) { where.push(`(r.claimed_at IS NULL OR r.claimed_by = ?) AND r.finished_at IS NULL`); params.push(heldBy); }
    else { where.push(`r.claimed_at IS NULL AND r.finished_at IS NULL`); }
  }

  const rows = await c.env.DB
    .prepare(
      `SELECT r.id, r.task_id, r.backend_id, r.envelope_id, r.requested, r.summary,
              r.cost_micros, r.started_at, r.claimed_at, r.claimed_by, r.finished_at, r.status, r.refusal_reason, r.error,
              b.display_name AS backend_name
         FROM backend_runs r
         JOIN execution_backends b ON b.id = r.backend_id
        ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY r.started_at DESC LIMIT 100`,
    )
    .bind(...params)
    .all<any>();

  return ok(c, {
    runs: (rows.results ?? []).map((r: any) => ({ ...r, outcome_class: outcomeClass(r.status) })),
    note: "A refused run is a decision, not a fault. `outcome_class` keeps the two apart wherever this is read.",
  });
});

backends.get("/runs/:id", async (c) => {
  const id = c.req.param("id");
  const run = await c.env.DB
    .prepare(`SELECT * FROM backend_runs WHERE id = ?`).bind(id).first<any>();
  if (!run) throw notFound("No backend run with that id");

  const [backend, task, evidence] = await Promise.all([
    getBackend(c.env.DB, run.backend_id),
    run.task_id
      ? c.env.DB.prepare(`SELECT id, title, lane, status FROM tasks WHERE id = ?`).bind(run.task_id).first<any>()
      : Promise.resolve(null),
    run.evidence_id
      ? c.env.DB.prepare(`SELECT * FROM evidence_packets WHERE id = ?`).bind(run.evidence_id).first<any>()
      : Promise.resolve(null),
  ]);

  const parse = (raw: string | null) => {
    if (!raw) return null;
    try { return JSON.parse(raw); } catch { return raw; }
  };

  return ok(c, {
    run: {
      ...run,
      outcome_class: outcomeClass(run.status),
      files_touched: parse(run.files_touched),
      commands: parse(run.commands),
      checks_run: parse(run.checks_run),
      refusal_reason: parse(run.refusal_reason),
    },
    backend,
    task,
    evidence,
  });
});

/**
 * ─── EVERY LITERAL PATH IS DECLARED ABOVE `/:id` ─────────────────────────────
 *
 * Hono matches in registration order, so `candidates`, `dispatch`, `claim` and `report` must be
 * registered before the parameterised route or they are read as a backend id and answered with a
 * confusing 404. This repository has been bitten by that ordering before; the comment stays so the
 * next person to add a route puts it in the right half of the file.
 */

/**
 * What could take this work, and what each would refuse — the Launch screen's first question.
 *
 * RETURNS THE REFUSALS TOO, as first-class results rather than as errors. A screen that shows only
 * the backends that can take a job cannot answer "why can't Fireworks have it", which is the
 * question the owner actually asks. The wording is this server's: the client renders `sentence`
 * and `spend.kind` verbatim and invents no cost number of its own.
 *
 * AN ABSENT KIND IS RECORDED AS ABSENT. If the caller names no task kind, every backend refuses
 * with `task_kind_absent` rather than the server guessing one — a guessed kind is how work reaches
 * a backend that was never allowed to take it.
 */
backends.post("/candidates", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const title = optionalText(b?.title);
  if (!title) throw badRequest("A launch needs a title", "Send { title, prompt, kind }.");

  const kind = optionalText(b?.kind);
  const result = await eligibleFor(c.env, kind, {
    lane: optionalText(b?.lane) ?? "ops",
    requires: optionalText(b?.requires),
    sensitivity: (optionalText(b?.sensitivity) as Sensitivity | null) ?? null,
    aiProcessing: (optionalText(b?.ai_processing) as AiProcessing | null) ?? null,
    model: optionalText(b?.model),
    estimatedCostMicros:
      b?.estimated_cost_micros === undefined || b?.estimated_cost_micros === null
        ? undefined
        : Number(b.estimated_cost_micros),
  });

  const rows = await listBackends(c.env.DB);
  const named = new Map(rows.map((r: Backend) => [r.id, r]));
  const decorate = (v: any) => ({
    ...v,
    display_name: named.get(v.backend_id)?.display_name ?? v.backend_id,
    class: named.get(v.backend_id)?.class ?? null,
  });

  // One array, permitted first in route order, refusals after — so the client can render the list
  // top to bottom without deciding for itself which half matters.
  return ok(c, {
    candidates: [...result.order.map(decorate), ...result.refused.map(decorate)],
    task_kind: result.task_kind,
    task_kind_known: result.task_kind_known,
    lever: result.lever,
    route_order: result.route_order,
  });
});

/**
 * Send the work.
 *
 * WHAT THIS CREATES: a task, its permission envelope, an audit receipt, and a `backend_runs` row
 * awaiting a runner. WHAT IT DOES NOT DO: execute anything. A `cloud_model` backend is dispatched
 * the same way and waits for the same approval, because "which machine runs it" must not change
 * who authorised it.
 *
 * THE GUARD RUNS FIRST AND A REFUSAL IS RECORDED. Dispatching a backend the boundary would decline
 * is answered with the refusal, written to `backend_runs` as a refused run, and a 409 — never a
 * queued run that fails later somewhere the owner is not looking.
 */
backends.post("/dispatch", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const title = optionalText(b?.title);
  const prompt = optionalText(b?.prompt);
  const backendId = optionalText(b?.backend_id);
  const kind = optionalText(b?.kind);
  const lane = optionalText(b?.lane) ?? "ops";

  if (!title) throw badRequest("A dispatch needs a title", "Send { title, prompt, kind, backend_id }.");
  if (!backendId) throw badRequest("A dispatch needs a backend", "Ask POST /api/backends/candidates which ones may take it.");
  if (!prompt) throw badRequest("A dispatch needs an instruction", "Send { prompt } — the work, in words.");

  const backend = await getBackend(c.env.DB, backendId);
  if (!backend) throw notFound("No backend is registered with that id");

  const costMode = (await getSetting(c.env.DB, "cost_mode")) ?? "NORMAL";
  const permitted = await checkBackend(c.env, backendId, kind, {
    lane,
    actions: stringList(b?.actions),
    requires: optionalText(b?.requires),
    sensitivity: (optionalText(b?.sensitivity) as Sensitivity | null) ?? null,
    aiProcessing: (optionalText(b?.ai_processing) as AiProcessing | null) ?? null,
    model: optionalText(b?.model),
    estimatedCostMicros:
      b?.estimated_cost_micros === undefined || b?.estimated_cost_micros === null
        ? undefined
        : Number(b.estimated_cost_micros),
    costMode,
  });
  const verdict = byHand(permitted);

  if (verdict.refused) {
    const refusedRunId = await recordRefusal(c.env, {
      backendId,
      requested: JSON.stringify({ title, kind, prompt_chars: prompt.length }),
      refusal: verdict,
    });
    throw conflict(verdict.sentence, `Recorded as run ${refusedRunId}. Nothing was queued.`);
  }

  // Every door is read first (intake/taskRead.ts): the keyword table only when no free model answers, logged.
  const { classification, read: firstReadVerdict } = await classifyAtDoor(c.env, "backend_dispatch", { title, prompt, lane, intakeKind: b?.intake_kind, risk: b?.risk, sensitivity: b?.sensitivity });
  const taskId = newId("tsk");
  const runId = newId("brn");
  const now = Date.now();

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO tasks (id, lane, title, input, status, created_at, intake_kind,
                          execution_assignment, risk, sensitivity, cost_mode)
       VALUES (?,?,?,?,'queued',?,?,?,?,?,?)`,
    ).bind(
      taskId, lane, title,
      /*
       * THE DELIVERY CONTRACT TRAVELS ON THE TASK, and it was missing here.
       *
       * `deliverExecutiveReport` reads `input.delivers` off the task to decide whether a run's
       * output becomes a stored report. A duty writes that; this endpoint did not, so a report
       * dispatched BY HAND produced a perfectly good `delivers.json`, reported it, and had it
       * silently dropped — the run succeeded and the Executive Briefing block still said no report
       * had ever been produced. Found by dispatching the real thing rather than by reading the code.
       */
      JSON.stringify({ prompt, backend_id: backendId, kind, ...(optionalText(b?.delivers) ? { delivers: optionalText(b?.delivers) } : {}), first_read: firstReadVerdict }), now,
      classification.intakeKind, classification.executionAssignment,
      classification.risk, classification.sensitivity, costMode,
    ),
    c.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'intake',?)`)
      .bind(newId("tev"), taskId, now, JSON.stringify({ ...classification, backend_id: backendId })),
  ]);

  const envelope = await buildEnvelope(c.env.DB, {
    taskId, lane, employeeId: null, classification, costMode,
  });
  await c.env.DB.prepare(`UPDATE tasks SET envelope_id = ? WHERE id = ?`).bind(envelope.id, taskId).run();

  /*
   * THE RECEIPT IS AN AUDIT ROW, NOT A BOOLEAN.
   *
   * The runner refuses an envelope carrying `approved: true` with no receipt, because that is what a
   * forged or half-built envelope looks like. So the authorisation is written down first and the
   * envelope points at it: `claim` re-reads this row before it hands anything out, and an envelope
   * whose receipt does not exist is never marked approved.
   */
  const receipt = newId("aud");
  await c.env.DB
    .prepare(
      `INSERT INTO audit_log (id, ts, actor, lane, entity_type, entity_id, action, detail)
       VALUES (?,?,'boss',?,'backend_run',?,'dispatched',?)`,
    )
    .bind(receipt, now, lane, runId, JSON.stringify({ backend_id: backendId, task_id: taskId, kind, title }))
    .run();

  const requested = {
    instruction: prompt,
    instruction_origin: optionalText(b?.instruction_origin) ?? "owner",
    kind,
    repo_path: optionalText(b?.repo_path),
    allowed_paths: stringList(b?.allowed_paths),
    verification: stringList(b?.verification),
    // Read-only files copied into the run's own directory, and the read-only web tools it may use.
    // Both are checked by the runner, not here — see the envelope assembly in /claim.
    materials: stringList(b?.materials),
    web_tools: stringList(b?.web_tools),
    required_capability: optionalText(b?.requires),
    model: optionalText(b?.model),
    max_seconds: b?.max_seconds === undefined || b?.max_seconds === null ? null : Number(b.max_seconds),
    receipt,
    title,
  };

  await c.env.DB
    .prepare(
      `INSERT INTO backend_runs (id, task_id, backend_id, envelope_id, requested, cost_micros, started_at, status)
       VALUES (?,?,?,?,?,0,?, 'running')`,
    )
    .bind(runId, taskId, backendId, envelope.id, JSON.stringify(requested), now)
    .run();

  await logEvent(c.env.DB, {
    level: "info", scope: "backends", event: "dispatched", lane, entityId: runId,
    detail: { backend_id: backendId, task_id: taskId, kind },
  });

  return ok(c, {
    run: { id: runId, backend_id: backendId, task_id: taskId, status: "running", awaiting: "a runner to claim it" },
    run_id: runId,
    id: runId,
    verdict,
  }, 201);
});

/**
 * The private runner asking for work — Stage 2, `docs/boss/PLAN_v21.md`.
 *
 * EXCLUSIVE BY CONSTRUCTION. The claim is a conditional UPDATE on the task's own status, so two
 * ticks of the agent, or two devices, cannot take the same run: exactly one UPDATE changes a row
 * and every other caller is told there is nothing to claim. A SELECT followed by an UPDATE would
 * race, and the race would end with one job running twice.
 *
 * WHAT IS HANDED OVER IS AN ENVELOPE AND NOTHING ELSE — the keys the runner recognises, no more.
 * Both halves check it: this side refuses to build an unapproved one, and the runner refuses to
 * execute one whose forbidden list has been narrowed, whose credential is not local, or which
 * carries a key it does not recognise. Neither trusts the other, which is why a widened envelope
 * has nowhere to land.
 */
/**
 * Record what her Mac's claimer just observed about each local seat (5 Dec 2026, migration 0400).
 *
 * Bounded: registered `agent_executed` seats only, never a seat actively claimed by another device,
 * never a revoked device, `why` <= 300 chars, `until` finite and at most 7 days ahead. An active
 * `'report'` hold is never shortened, lifted or re-labelled; a usable seat lifts only a `'device'`
 * hold; one log line per state transition rather than per five-minute tick.
 */
async function recordDeviceSeats(
  db: D1Database,
  deviceId: string,
  rawSeats: Record<string, unknown>,
  now: number,
): Promise<{ held: Array<{ backend_id: string; until: number; why: string }>; lifted: string[]; ignored: string[] }> {
  const out = { held: [] as Array<{ backend_id: string; until: number; why: string }>, lifted: [] as string[], ignored: [] as string[] };
  const devRow = await db.prepare(`SELECT revoked_at FROM sync_device WHERE device_id = ?`).bind(deviceId).first<{ revoked_at: number | null }>();
  if (devRow?.revoked_at != null) return out;

  const rawUnusable = Array.isArray(rawSeats.unusable) ? rawSeats.unusable.slice(0, 20) : [];
  const rawUsable = Array.isArray(rawSeats.usable) ? rawSeats.usable.slice(0, 20) : [];
  if (rawUnusable.length === 0 && rawUsable.length === 0) return out;

  const [seatsRes, otherClaims] = await Promise.all([
    db.prepare(`SELECT id, exhausted_until, exhausted_reason, exhausted_by FROM execution_backends WHERE class = 'agent_executed'`)
      .all<{ id: string; exhausted_until: number | null; exhausted_reason: string | null; exhausted_by: string | null }>(),
    db.prepare(`SELECT DISTINCT backend_id FROM backend_runs WHERE status = 'running' AND finished_at IS NULL AND claimed_by IS NOT NULL AND claimed_by <> ?`)
      .bind(deviceId)
      .all<{ backend_id: string }>(),
  ]);
  const seatMap = new Map((seatsRes.results ?? []).map((r) => [r.id, r]));
  const otherDeviceSeats = new Set((otherClaims.results ?? []).map((r) => r.backend_id));
  const maxUntil = now + SEAT_SPENT_MAX_COOLDOWN_S * 1000;
  const unusableIds = new Set<string>();

  for (const entry of rawUnusable) {
    const u = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const id = optionalText(u?.backend_id);
    if (!id || !seatMap.has(id) || otherDeviceSeats.has(id)) {
      if (id) out.ignored.push(id);
      continue;
    }
    if (unusableIds.has(id)) continue;
    unusableIds.add(id);

    const why = (optionalText(u?.why) ?? "seat unavailable on her Mac").slice(0, 300);
    const rawUntil = u?.until !== undefined && u?.until !== null ? Number(u.until) : NaN;
    const requestedUntil = Number.isFinite(rawUntil) && rawUntil > now
      ? Math.min(Math.round(rawUntil), maxUntil)
      : now + DEVICE_HOLD_MS;

    const row = seatMap.get(id)!;
    const currUntil = typeof row.exhausted_until === "number" && Number.isFinite(row.exhausted_until) ? row.exhausted_until : null;
    const active = currUntil !== null && currUntil > now;
    const activeReport = active && row.exhausted_by !== "device";

    if (activeReport) {
      // Never shorten or re-label a hold a run reported.
      if (requestedUntil > currUntil!) {
        await db.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = ?`).bind(requestedUntil, id).run();
      }
      continue;
    }

    const nextUntil = active ? Math.max(currUntil!, requestedUntil) : requestedUntil;
    const stateChanged = !(active && row.exhausted_by === "device") || (row.exhausted_reason ?? null) !== why;
    await db
      .prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'device' WHERE id = ?`)
      .bind(nextUntil, why, id)
      .run();
    out.held.push({ backend_id: id, until: nextUntil, why });
    if (stateChanged) {
      await logEvent(db, {
        level: "warn", scope: "backends", event: "seat_device_hold", entityId: id,
        detail: { device_id: deviceId, backend_id: id, exhausted_until: nextUntil, why },
      });
    }
  }

  const seenUsable = new Set<string>();
  for (const rawId of rawUsable) {
    const id = optionalText(rawId);
    if (!id || seenUsable.has(id) || unusableIds.has(id)) continue;
    seenUsable.add(id);
    if (!seatMap.has(id) || otherDeviceSeats.has(id)) {
      out.ignored.push(id);
      continue;
    }
    const cleared = await db
      .prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_reason = NULL, exhausted_by = NULL WHERE id = ? AND exhausted_by = 'device'`)
      .bind(id)
      .run();
    if ((cleared.meta.changes ?? 0) > 0) {
      out.lifted.push(id);
      await logEvent(db, {
        level: "info", scope: "backends", event: "seat_device_hold_cleared", entityId: id,
        detail: { device_id: deviceId, backend_id: id },
      });
    }
  }
  return out;
}

backends.post("/claim", async (c) => {
  if (await operatingStopped(c.env.DB)) return ok(c, { run: null, reason: "Boss OS operations are paused by the owner." });
  const b = await c.req.json<any>().catch(() => null);
  const deviceId = optionalText(b?.device_id);
  const rawBackendId = optionalText(b?.backend_id);
  const rawSeats = b?.seats && typeof b.seats === "object" && !Array.isArray(b.seats)
    ? (b.seats as Record<string, unknown>)
    : null;
  const hasSeatReport = Boolean(rawSeats && (Array.isArray(rawSeats.usable) || Array.isArray(rawSeats.unusable)));
  if (!deviceId) throw badRequest("A claim needs a device", "Send { device_id, backend_id }.");
  await stampDeviceSeen(c.env.DB, deviceId);

  const seatsRecorded = hasSeatReport
    ? await recordDeviceSeats(c.env.DB, deviceId, rawSeats!, Date.now())
    : null;

  /*
   * ─── A DEVICE RELEASES THE RUNS IT IS RECORDED AS HOLDING, AT THE START OF ITS OWN CYCLE (3 Nov
   * 2026) ──────────────────────────────────────────────────────────────────────────────────────
   *
   * `release_claims: true` — opt in from the runner, never assumed here, because only the device
   * holding the claim can know it is dead; the Worker never guesses that a claim has gone stale.
   * It is sound rather than a guess: `agent-claim.sh` holds one Mac-wide lock, this route has
   * exactly one caller per device (`runner.mjs`'s `claimRun`, reached only through `agent.mjs
   * work-once` under that lock), and a run executes inside the claiming process. So a run still
   * stamped `claimed_by = deviceId` while that same device is starting a fresh claim cycle is a
   * corpse by construction — the process that would be running it is the one asking again.
   *
   * ONLY `claimed_at`/`claimed_by` MOVE. `backend_id` and `requested` are untouched, so the run
   * stays parked where its ladder left it and the seats already tried stay tried. A run claimed by
   * ANOTHER device is never touched. Not silent: one `task_events` row (`claim_released_dead`) and
   * one log event per release. The waiting query just below then re-claims it in the same request,
   * so a Mac that restarted mid-run gets its own work back on its very next poll instead of the
   * hourly reaper (3 Nov 2026: a restart 11 minutes into the morning briefing left the run claimed
   * by a dead process for two hours — past the 07:45 cap the morning email waits to).
   */
  if (b?.release_claims === true) {
    const dead = await c.env.DB
      .prepare(
        `SELECT id, task_id FROM backend_runs
          WHERE status = 'running' AND finished_at IS NULL AND claimed_by = ?`,
      )
      .bind(deviceId)
      .all<{ id: string; task_id: string | null }>();
    for (const r of dead.results ?? []) {
      await c.env.DB
        .prepare(`UPDATE backend_runs SET claimed_at = NULL, claimed_by = NULL WHERE id = ? AND claimed_by = ?`)
        .bind(r.id, deviceId)
        .run();
      if (r.task_id) {
        await c.env.DB
          .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'claim_released_dead',?)`)
          .bind(newId("tev"), r.task_id, Date.now(), JSON.stringify({ run_id: r.id, device_id: deviceId }))
          .run();
      }
      await logEvent(c.env.DB, {
        level: "warn", scope: "backends", event: "claim_released_dead", entityId: r.id,
        detail: { run_id: r.id, task_id: r.task_id, device_id: deviceId },
      });
    }
  }

  // A cycle where nothing on the machine can work: seat holds were recorded and the device stamped seen; nothing is claimed.
  if (!rawBackendId && hasSeatReport) {
    return ok(c, {
      run: null,
      reason: "No usable seat was offered on this machine; seat availability was recorded.",
      seats_recorded: seatsRecorded,
    });
  }
  const backendId = rawBackendId ?? "bk_claude_code";

  /*
   * ─── A SEAT MAY TAKE WORK PARKED FOR A SEAT ABOVE IT ON THE SAME LADDER ────
   *
   * `fallback_from` is the list of seats on the claiming machine that failed preflight this cycle.
   * A run parked for one of them whose own `requested.backend_ladder` lists THIS seat later is
   * handed over, re-labelled, and the hand-off recorded. Before this, a Mac whose Claude seat could
   * not authenticate left the briefing unclaimed while its Codex seat sat idle beside it — the
   * ladder existed in a migration comment and nowhere a run could walk.
   *
   * Only seats the CALLER says are down, only runs whose ladder names the caller, only agent
   * seats: a cloud backend never appears here, and a run with no ladder is never re-labelled.
   */
  const fallbackFrom = Array.isArray(b?.fallback_from)
    ? (b.fallback_from as unknown[]).filter((x): x is string => typeof x === "string" && x !== backendId)
    : [];

  const backend = await getBackend(c.env.DB, backendId);
  if (!backend) throw notFound("No backend is registered with that id");
  if (backend.status !== "enabled") {
    // Not an error: a disabled backend simply has nothing for this device, and the runner treats a
    // null run as "nothing to do" rather than as a fault it should retry against.
    return ok(c, { run: null, reason: `${backend.display_name} is ${backend.status}, so it may not take work.` });
  }

  /*
   * THE JOIN USED TO REQUIRE `t.status = 'queued'`, AND THAT IS WHY NOTHING WAS EVER CLAIMED.
   *
   * `queue/consumer.ts` sets the task to `running` — its event is literally named `started` — and
   * THEN dispatches the run. So by the time a runner asks, the task is `running` and the old clause
   * could never match. Every duty routed to `bk_claude_code` produced a run no machine could take,
   * silently, for ever. See migration 0206 for the full account; the symptom reached Today as
   * "fired, but its last task is still running — nothing picked it up", which reads as a broken
   * launchd agent and is not.
   *
   * EXCLUSIVITY MOVED TO THE RUN, WHICH IS THE OBJECT BEING CLAIMED. The old conditional UPDATE on
   * the task was doing double duty as both filter and lock; `claimed_at IS NULL` is a lock that
   * does not also make a claim depend on an unrelated status.
   */
  const seatIds = [backendId, ...fallbackFrom];
  const waiting = await c.env.DB
    .prepare(
      `SELECT r.id, r.task_id, r.envelope_id, r.requested, r.backend_id AS parked_for
         FROM backend_runs r
         JOIN tasks t ON t.id = r.task_id
        WHERE r.backend_id IN (${seatIds.map(() => "?").join(",")}) AND r.status = 'running' AND r.finished_at IS NULL
          AND r.claimed_at IS NULL
          AND t.status IN ('queued', 'running')
        ORDER BY CASE WHEN r.backend_id = ? THEN 0 ELSE 1 END, r.started_at LIMIT 10`,
    )
    .bind(...seatIds, backendId)
    .all<{ id: string; task_id: string; envelope_id: string | null; requested: string; parked_for: string }>();

  /*
   * A CODEX LIMIT HANDS THE WORK TO CLAUDE (owner, 6 Nov 2026, replacing the 3 Nov rule; aiRoles.mjs). A run
   * parked on Codex's seat that carries `codex_limit_waits` waits for the reset only while no Claude seat
   * claims it: a Claude claimer later on the run's ladder takes it. No other seat may while Codex is spent.
   */
  const codexSpent = fallbackFrom.includes(OPENAI_SEAT) ? isPlanSpent(await getBackend(c.env.DB, OPENAI_SEAT), Date.now()) : false;
  // What the runner says it can lock. An old runner says nothing and is handed no card.
  const locks: unknown[] = Array.isArray(b?.locks) ? b.locks : [];
  for (const run of waiting.results ?? []) {
    let handoff: { from: string; why: string } | null = null;
    let row: unknown = null;
    try { row = JSON.parse(run.requested); } catch { row = null; }
    // A card (no repository) goes only to the seat that can be locked, on a runner that locks it.
    if (isCardRun(row) && !(backendId === CARD_SEAT && locks.includes(CARD_LOCK))) continue;
    if (run.parked_for !== backendId) {
      let parkedRequested: any = {};
      try { parkedRequested = JSON.parse(run.requested); } catch { parkedRequested = {}; }
      const held = parkedRequested.codex_limit_free_rung === true || (parkedRequested.codex_limit_waits === true && backendId !== CLAUDE_SEAT);
      if (run.parked_for === OPENAI_SEAT && held && codexSpent) continue;
      const ladder: unknown[] = Array.isArray(parkedRequested.backend_ladder) ? parkedRequested.backend_ladder : [];
      const from = ladder.indexOf(run.parked_for);
      const to = ladder.indexOf(backendId);
      // Only a later seat on the run's OWN ladder may take it. Anything else stays where it is.
      if (from === -1 || to === -1 || to <= from) continue;
      handoff = { from: run.parked_for, why: run.parked_for === OPENAI_SEAT && codexSpent ? "is out of usage" : "could not authenticate" };
    }

    // Exclusive by construction: exactly one UPDATE changes a row whose claimed_at is still null.
    const claimed = await c.env.DB
      .prepare(`UPDATE backend_runs SET claimed_at = ?, claimed_by = ?, backend_id = ?
        WHERE id = ? AND claimed_at IS NULL AND ${OPERATIONS_ENABLED}`)
      .bind(Date.now(), deviceId, backendId, run.id)
      .run();
    if ((claimed.meta.changes ?? 0) === 0) continue; // somebody else took it between the read and here

    if (handoff) {
      await c.env.DB
        .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'ladder_handoff',?)`)
        .bind(newId("tev"), run.task_id, Date.now(), JSON.stringify({ run_id: run.id, from: handoff.from, to: backendId, device_id: deviceId, why: `${handoff.from} ${handoff.why} on ${deviceId}` }))
        .run();
      await logEvent(c.env.DB, {
        level: "warn", scope: "backends", event: "ladder_handoff", entityId: run.task_id,
        detail: { run_id: run.id, from: handoff.from, to: backendId, device_id: deviceId },
      });
    }

    await c.env.DB
      .prepare(`UPDATE tasks SET status = 'running', started_at = COALESCE(started_at, ?) WHERE id = ?`)
      .bind(Date.now(), run.task_id)
      .run();

    let requested: any = {};
    try { requested = JSON.parse(run.requested); } catch { requested = {}; }
    // A run parked for one seat and handed down to another loses here what the claiming seat may not hold, before the
    // envelope exists (brains, 31 Oct 2026; fail closed).
    requested = forSeat(backendId, requested);

    const receipt = typeof requested.receipt === "string" ? requested.receipt : null;
    const receiptRow = receipt
      ? await c.env.DB.prepare(`SELECT id FROM audit_log WHERE id = ?`).bind(receipt).first<{ id: string }>()
      : null;
    if (!receiptRow) {
      // No provable authorisation, so no envelope. The task goes back rather than being handed over
      // unapproved, and the refusal is recorded where the owner reads it.
      await c.env.DB.prepare(`UPDATE tasks SET status = 'queued' WHERE id = ?`).bind(run.task_id).run();
      await c.env.DB
        .prepare(`UPDATE backend_runs SET status = 'refused', finished_at = ?, refusal_reason = ? WHERE id = ?`)
        .bind(Date.now(), JSON.stringify({
          code: "unapproved_envelope",
          sentence: "This run carries no authorisation receipt that still exists, so no envelope was built for it.",
        }), run.id)
        .run();
      continue;
    }

    const envelope: Record<string, unknown> = {
      run_id: run.id,
      task_id: run.task_id,
      backend_id: backendId,
      envelope_id: run.envelope_id,
      approved: true,
      approval_receipt: receipt,
      kind: requested.kind ?? null,
      instruction: requested.instruction ?? "",
      instruction_origin: requested.instruction_origin ?? "owner",
      // THE FORBIDDEN LIST IS SENT WHOLE, FROM THE ROW. It is never narrowed here, and the runner
      // refuses an envelope that omits any of the five — so a narrowing bug on this side is caught
      // on the other side rather than obeyed.
      forbidden_actions: backend.forbidden_actions,
      allowed_kinds: backend.allowed_kinds,
      capabilities: backend.capabilities,
      credential_ref: backend.credential_ref ?? "",
    };
    if (typeof requested.firm_context === "string" && requested.firm_context.trim()) envelope.firm_context = requested.firm_context;
    if (requested.repo_path) envelope.repo_path = requested.repo_path;
    if (Array.isArray(requested.allowed_paths) && requested.allowed_paths.length) envelope.allowed_paths = requested.allowed_paths;
    if (Array.isArray(requested.verification) && requested.verification.length) envelope.verification = requested.verification;
    if (requested.required_capability) envelope.required_capability = requested.required_capability;
    /*
     * EACH SEAT GETS ITS OWN MODEL. `model_by_backend` wins over `model`; a null entry means the
     * seat's own default and no `--model` is passed. A hand-off from Claude Code to Codex therefore
     * never carries a Claude model id into a Codex invocation.
     */
    const byBackend = requested.model_by_backend && typeof requested.model_by_backend === "object" ? requested.model_by_backend : null;
    if (byBackend && backendId in byBackend) {
      if (byBackend[backendId]) envelope.model = byBackend[backendId];
    } else if (requested.model) envelope.model = requested.model;
    if (requested.max_seconds) envelope.max_seconds = requested.max_seconds;

    /*
     * MATERIALS AND WEB TOOLS PASS THROUGH UNCHANGED AND UNVALIDATED HERE, ON PURPOSE.
     *
     * This side does not decide what is grantable — the runner does, and it refuses an envelope key
     * it does not know and a web tool outside its own two-item list. Adding a second opinion here
     * would create two vocabularies for one rule, which is the drift this codebase has already been
     * bitten by twice today. Passing them straight through means the runner's refusal is the answer.
     */
    if (Array.isArray(requested.materials) && requested.materials.length) envelope.materials = requested.materials;
    if (Array.isArray(requested.web_tools) && requested.web_tools.length) envelope.web_tools = requested.web_tools;
    /*
     * THE DAILY BRIEFING'S PRIVATE STEPS (21 Dec 2026). Built here, at claim time, for the Claude seat and Codex only
     * (briefingReader.ts returns null for every other seat), carried in memory in this envelope and never stored on the
     * task row. The flag that asks for it holds no private text.
     */
    if (requested.briefing_steps === true || requested.briefing_steps === "weekly") {
      const steps = await buildBriefingSteps(c.env, backendId, Date.now(), requested.briefing_steps === "weekly" ? "weekly" : "daily");
      if (steps) envelope.briefing_steps = steps;
    }
    // A Chrome job (1 Nov 2026): passed through like web_tools; the runner admits it on Claude's seat only.
    if (typeof requested.browser === "string" && requested.browser) envelope.browser = requested.browser;

    await c.env.DB
      .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'claimed',?)`)
      .bind(newId("tev"), run.task_id, Date.now(), JSON.stringify({ device_id: deviceId, run_id: run.id, backend_id: backendId }))
      .run();
    await audit(c.env.DB, {
      actor: deviceId, lane: "ops", entityType: "backend_run", entityId: run.id,
      action: "claimed", detail: { backend_id: backendId, task_id: run.task_id },
    });

    return ok(c, { run: envelope });
  }

  return ok(c, { run: null });
});

/**
 * The runner reporting back — the only path by which a run finishes.
 *
 * IT WRITES EVIDENCE AND NOTHING ELSE. No backend's status, ceiling or envelope can be reached
 * from this body. The one number it may move is `spent_micros`, because a run that cost money and
 * did not say so is how a ledger stops being true.
 *
 * ALL THREE OUTCOMES ARRIVE HERE AND ALL THREE ARE RECORDED. A failure carries its failure rather
 * than an absence; a refusal keeps `error` null and carries `refusal_reason`; and the two are never
 * flattened into one colour.
 *
 * A DETECTED FORBIDDEN ACTION IS A FAILURE, NOT A DECLINE. If the packet carries violations, this
 * side records the run as failed whatever the packet's own status field says — a runner that found
 * a commit attempt and reported it politely would otherwise look like a backend that chose not to
 * bother.
 */
backends.post("/report", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const deviceId = optionalText(b?.device_id);
  const ev = b?.evidence;
  if (!deviceId) throw badRequest("A report needs a device", "Send { device_id, evidence }.");
  if (!ev || typeof ev !== "object") throw badRequest("A report needs an evidence packet", "Send { device_id, evidence }.");

  const runId = optionalText(ev.run_id);
  if (!runId) throw badRequest("The evidence names no run", "Every packet carries the run_id it came from.");

  const run = await c.env.DB
    .prepare(`SELECT id, task_id, backend_id, status, finished_at, requested FROM backend_runs WHERE id = ?`)
    .bind(runId)
    .first<{ id: string; task_id: string | null; backend_id: string; status: string; finished_at: number | null; requested: string | null }>();
  if (!run) throw notFound("No backend run with that id");
  if (run.finished_at !== null || run.status !== "running") {
    throw conflict(`That run is already ${run.status}`, "A finished run is not reported twice.");
  }

  const violations = Array.isArray(ev.violations) ? ev.violations : [];
  const reported = String(ev.status ?? "");
  if (!["succeeded", "failed", "refused"].includes(reported)) {
    throw badRequest(
      `"${reported}" is not a run outcome`,
      "A packet ends succeeded, failed or refused. An unrecognised outcome is refused rather than stored.",
    );
  }

  /*
   * ── A SPENT PLAN HANDS THE RUN TO THE NEXT SEAT, ONCE PER SEAT (29 Sep 2026) ──────────────────
   *
   * The seat that ran this said its plan is out of usage. If the run's OWN ladder names a later seat
   * that has not already been tried, the run is put back in the queue rather than failed: the claim
   * is cleared, the seat is recorded as tried in `requested.ladder_released`, and the next seat to
   * claim it — this machine's other seat, which the agent now reports as `fallback_from` because
   * the spent one is out — takes it, with its own model and a `ladder_handoff` event. Nothing was
   * lost: a run that never produced an answer has nothing to file.
   *
   * BOUNDED BY CONSTRUCTION. A seat can appear in `ladder_released` once, and only seats LATER on
   * the ladder qualify, so a run can move down the ladder and never back up or round: two seats, one
   * release. A run with no ladder, or whose last seat is the one that ran it, is not released; it
   * fails below with the seat's own sentence, as it always did, and both seats are marked spent so
   * the NEXT dispatch walks to the cloud rungs at the door instead of parking on a spent seat.
   *
   * A run with violations is never released: something forbidden happened and a person looks.
   */
  /*
   * ── AN UNUSABLE ANSWER STEPS DOWN TOO, AT ONCE (25 Oct 2026) ──────────────────────────────────
   *
   * The release above used to need `seat_exhausted`. On 25 Oct 2026 Codex answered the briefing in
   * ten seconds with no searches, the run failed honestly — and because its plan was NOT spent the
   * Claude seat beside it never saw the run: the briefing failed, "a retry is queued for your Mac's
   * next slot", and the retry walked straight back to Codex. One seat failing must never skip her
   * day. So ANY failure without a violation, on a run whose own ladder names a later untried seat,
   * is released the same bounded way — and, because the next seat is not "out", the run is RE-PARKED
   * on that seat (backend_id = next) so it claims it directly, without needing a `fallback_from`.
   * Only a spent plan stamps the seat exhausted; a bad answer says nothing about tomorrow's usage.
   * Pinned by tests/boss/anUnusableAnswerStepsDownToTheNextSeat.test.ts.
   */
  const spentEvidence = ev.seat_exhausted && typeof ev.seat_exhausted === "object" ? (ev.seat_exhausted as Record<string, unknown>) : null;

  /*
   * ── THE FLOOR: THE FINISHED WORK IS CHECKED HERE, ON THE REAL OUTPUT (owner, 13 Nov 2026) ─────
   *
   * A run that says "succeeded" has only said its process ended well. Backlink prospecting said so
   * every week and delivered zero rows ever ("missing PROPERTIES.json"); a tools run lost 23 tools to
   * an invalid delivers.json and was auto-accepted. So before anything is accepted, the deliverable
   * the task was contracted for is graded (duties/floors.ts; the briefing by briefingSpec.ts
   * `briefingFloor`). A MISS IS A FAILED RUN OF THIS ROUTE: it takes the same road an unusable answer
   * takes just below (a `ladder_release` to a STRONGER seat when the ladder has one, which the
   * two-failures rule counts), and with no stronger seat it ends failed under a named stop.
   *
   * WHAT WAS REAL IS STILL KEPT. The rows that are valid are written, and the briefing is filed as
   * the day's best attempt (deliverReport.ts keeps the better of two), so a miss never erases work.
   */
  const delivered = (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as Record<string, unknown> | null;
  let floorMiss: { stop: string; verdict: FloorVerdict; bestAttemptFiled: boolean } | null = null;
  let reportFiled = false;
  let dailyBriefing = false;
  if (reported === "succeeded" && violations.length === 0 && run.task_id) {
    const t = await c.env.DB.prepare(`SELECT input FROM tasks WHERE id = ?`).bind(run.task_id).first<{ input: string | null }>();
    let tin: Record<string, unknown> = {};
    try { tin = t?.input ? (JSON.parse(t.input) as Record<string, unknown>) : {}; } catch { tin = {}; }
    const kind = typeof tin.delivers === "string" ? tin.delivers : null;
    dailyBriefing = kind === "executive_reports";
    const unread = (Array.isArray(ev.remaining_risks) ? ev.remaining_risks : []).map(String).find((r: string) => /delivers\.json/.test(r)) ?? null;
    const args = { taskId: run.task_id, runId, payload: delivered as any, runStatus: "succeeded", now: Date.now() };
    // What this check measured, pass or miss, kept for the weekly drift line (duties/drift.ts).
    let checked: FloorVerdict | null = null;
    try {
      if (kind === "executive_reports") {
        if (!delivered) {
          floorMiss = { stop: `NAMED STOP [FLOOR_MISSED] the briefing delivered nothing: no readable delivers.json reached Boss OS${unread ? ` (${unread})` : ""}`, verdict: { pass: false, misses: ["nothing was delivered"], measured: {} }, bestAttemptFiled: false };
        } else {
          const out: { floor?: FloorVerdict; status?: "complete" | "partial" | "failed" } = {};
          await deliverExecutiveReport(c.env, {
            taskId: run.task_id, runId, report: delivered as any,
            marketData: (ev.market_data && typeof ev.market_data === "object" ? ev.market_data : null) as any,
            runStatus: "succeeded", now: Date.now(), out,
          });
          reportFiled = true;
          checked = out.floor ?? null;
          // A grade that is missing or has faults only changes the header (partial, "Could not verify:"); it never re-parks the day.
          if (out.floor && (!out.floor.pass || out.status === "failed")) floorMiss = { stop: floorStop("the briefing", out.floor), verdict: out.floor, bestAttemptFiled: out.status === "partial" };
        }
      } else if (kind === "weekly_briefings") {
        if (!delivered) {
          floorMiss = { stop: `NAMED STOP [FLOOR_MISSED] the weekly briefing delivered nothing: no readable delivers.json reached Boss OS${unread ? ` (${unread})` : ""}`, verdict: { pass: false, misses: ["nothing was delivered"], measured: {} }, bestAttemptFiled: false };
        } else {
          const out: { floor?: FloorVerdict; status?: "complete" | "partial" | "failed" } = {};
          await deliverWeeklyBriefing(c.env, { taskId: run.task_id, runId, report: delivered as any, runStatus: "succeeded", now: Date.now(), out });
          reportFiled = true;
          checked = out.floor ?? null;
          // Same rule as the daily: a grade with faults only changes the header; a structural miss moves the run up the ladder.
          if (out.floor && (!out.floor.pass || out.status === "failed")) floorMiss = { stop: floorStop("the weekly briefing", out.floor), verdict: out.floor, bestAttemptFiled: out.status === "partial" };
        }
      } else if (kind && ROW_FLOOR_KINDS.includes(kind)) {
        const verdict = await rowsFloor(c.env, kind, delivered, { why: unread });
        checked = verdict;
        if (verdict && !verdict.pass) {
          floorMiss = { stop: floorStop(kind, verdict), verdict, bestAttemptFiled: false };
          // The rows that ARE real are kept: the handlers below see a failed run and write nothing.
          if (kind === "sourcing_candidates") await deliverSourcingCandidates(c.env, args);
          else if (kind === "link_prospects") await deliverLinkProspects(c.env, args);
          else await deliverToolSuggestions(c.env, args);
        }
      } else if (kind === "research_page") {
        const { readResearchDelivery } = await import("../../../shared/boss/research/page.mjs");
        const read = readResearchDelivery(delivered);
        const verdict = await researchPageFloor(read.ok ? read.page : null, read.ok ? null : read.why);
        checked = verdict;
        if (!verdict.pass) floorMiss = { stop: floorStop("the research page", verdict), verdict, bestAttemptFiled: false };
      } else if (kind === "quality_reads") {
        // The monthly read: a verdict and a checkable reason for every deliverable it was handed.
        const verdict = qualityReadsFloor(delivered, Array.isArray(tin.expect) ? tin.expect.map(String) : []);
        checked = verdict;
        await deliverQualityReads(c.env, { taskId: run.task_id, runId, payload: delivered, route: run.backend_id });
        if (!verdict.pass) floorMiss = { stop: floorStop("the monthly quality read", verdict), verdict, bestAttemptFiled: false };
      }
    } catch (err) {
      // The check itself broke: said, never read as a pass or as a miss.
      await logEvent(c.env.DB, { level: "error", scope: "backends", event: "floor_check_failed", entityId: run.task_id, detail: { run_id: run.id, delivers: kind, error: err instanceof Error ? err.message : String(err) } }).catch(() => {});
    }
    if (!checked && floorMiss) checked = floorMiss.verdict;
    if (checked && kind) await recordMeasures(c.env, { deliverable: kind, taskId: run.task_id, runId, route: run.backend_id, verdict: checked });
    if (floorMiss) {
      await logEvent(c.env.DB, { level: "warn", scope: "backends", event: "floor_missed", entityId: run.task_id, detail: { run_id: run.id, backend_id: run.backend_id, delivers: kind, misses: floorMiss.verdict.misses, measured: floorMiss.verdict.measured } }).catch(() => {});
    }
  }
  /** Is `b` a stronger route than `a`? A floor miss only ever moves a job UP (aiRoles.mjs ROUTE_TIERS). */
  const tierOf = (seat: string) => (ROUTE_TIERS as readonly string[]).indexOf(Object.keys(SEAT_OF_TIER).find((tier) => SEAT_OF_TIER[tier] === seat) ?? "");
  const stronger = (a: string, b: string) => tierOf(b) > tierOf(a);

  if ((reported === "failed" || floorMiss) && violations.length === 0) {
    let req: Record<string, unknown> = {};
    try { req = run.requested ? (JSON.parse(run.requested) as Record<string, unknown>) : {}; } catch { req = {}; }
    const ladder: string[] = Array.isArray(req.backend_ladder) ? (req.backend_ladder as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const tried: string[] = Array.isArray(req.ladder_released) ? (req.ladder_released as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const at = ladder.indexOf(run.backend_id);
    /*
     * A CODEX LIMIT WAITS FOR ITS RESET (owner, 3 Nov 2026; aiRoles.mjs). A run marked
     * `codex_limit_waits` whose Codex seat reports its plan spent is put back, unclaimed, on Codex's
     * seat — never handed down the ladder to Claude or a cloud rung. The seat is stamped spent, so the
     * Mac skips it until the reset and then claims this run again.
     */
    /*
     * PUBLIC WORK DOES NOT WAIT: a Codex limit mid-run on work marked `codex_limit_free_rung` (declared
     * public; aiRoles.mjs afterCodexLimit) closes this run as cancelled and sends the task back through
     * the queue, where the consumer sees Codex spent and answers it from the $0 free rung. Never Claude.
     */
    if (spentEvidence && run.backend_id === OPENAI_SEAT && req.codex_limit_free_rung === true && run.task_id) {
      const until = Date.now() + spentCooldownSeconds(spentEvidence.retry_after_seconds) * 1000;
      const notice = (optionalText(spentEvidence.notice) ?? "").slice(0, 300) || null;
      const closed = await c.env.DB
        .prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ?, error = ? WHERE id = ? AND finished_at IS NULL AND status = 'running'`)
        .bind(Date.now(), `NAMED STOP [CODEX_LIMIT] handed to the $0 free rung${notice ? `: ${notice}` : ""}`, run.id)
        .run();
      if ((closed.meta.changes ?? 0) > 0) {
        await c.env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'report' WHERE id = ?`).bind(until, notice, run.backend_id).run();
        await c.env.DB
          .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'codex_limit_free_rung',?)`)
          .bind(newId("tev"), run.task_id, Date.now(), JSON.stringify({ run_id: run.id, exhausted_until: until }))
          .run();
        const t = await c.env.DB.prepare(`SELECT lane FROM tasks WHERE id = ?`).bind(run.task_id).first<{ lane: string }>();
        await c.env.TASKS.send({ taskId: run.task_id, lane: t?.lane ?? "ops" });
        return ok(c, { released: true, run_id: run.id, next_seat: "free rung", outcome_class: "codex_limit_free_rung", approval_id: null, exhausted_until: until });
      }
    }
    if (spentEvidence && run.backend_id === OPENAI_SEAT && req.codex_limit_waits === true) {
      const until = Date.now() + spentCooldownSeconds(spentEvidence.retry_after_seconds) * 1000;
      const notice = (optionalText(spentEvidence.notice) ?? "").slice(0, 300) || null;
      const parked = await c.env.DB
        .prepare(`UPDATE backend_runs SET claimed_at = NULL, claimed_by = NULL WHERE id = ? AND finished_at IS NULL AND status = 'running'`)
        .bind(run.id)
        .run();
      if ((parked.meta.changes ?? 0) > 0) {
        await c.env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'report' WHERE id = ?`).bind(until, notice, run.backend_id).run();
        if (run.task_id) {
          await c.env.DB
            .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'codex_limit_wait',?)`)
            .bind(newId("tev"), run.task_id, Date.now(), JSON.stringify({ run_id: run.id, why: `NAMED STOP [CODEX_LIMIT] waits for the reset${notice ? `: ${notice}` : ""}`, exhausted_until: until }))
            .run();
        }
        await logEvent(c.env.DB, { level: "info", scope: "backends", event: "codex_limit_wait", entityId: run.task_id ?? run.id, detail: { run_id: run.id, exhausted_until: until } });
        return ok(c, { released: true, run_id: run.id, next_seat: OPENAI_SEAT, outcome_class: "waiting_for_reset", approval_id: null, exhausted_until: until });
      }
    }
    // A seat already known to be spent is never the next one: the run would wait there until the morning gave up (23 Dec 2026).
    // A daily issue with usable headlines has already been researched, personalised and graded.
    // Preserve its partial row and the failed floor verdict, rather than rerunning the whole
    // report on another seat. A genuine no-output/usage failure still walks the existing ladder.
    const later = at === -1 || (dailyBriefing && floorMiss?.bestAttemptFiled) ? [] : ladder.slice(at + 1).filter((id) => !tried.includes(id) && id !== run.backend_id && (!floorMiss || stronger(run.backend_id, id)));
    let next: string | undefined;
    for (const id of later) {
      if (isPlanSpent(await getBackend(c.env.DB, id), Date.now())) continue;
      next = id;
      break;
    }
    if (next) {
      const releasedAt = Date.now();
      const until = spentEvidence ? releasedAt + spentCooldownSeconds(spentEvidence.retry_after_seconds) * 1000 : null;
      const notice = spentEvidence ? (optionalText(spentEvidence.notice) ?? "").slice(0, 300) || null : null;
      const failedWith = (floorMiss?.stop ?? optionalText(ev.error) ?? "it reported a failure and named no error").slice(0, 300);
      const why = spentEvidence
        ? `${run.backend_id} reported its plan is out of usage${notice ? `: ${notice}` : ""}`
        : `${run.backend_id} gave an unusable answer: ${failedWith}`;
      // A spent seat keeps the run (the next seat takes it through `fallback_from`, as before); an
      // unusable answer re-parks it on the next seat, which is not out and so would never ask.
      const released = await c.env.DB
        .prepare(`UPDATE backend_runs SET claimed_at = NULL, claimed_by = NULL, requested = ?, backend_id = ? WHERE id = ? AND finished_at IS NULL AND status = 'running'`)
        .bind(JSON.stringify({ ...req, ladder_released: [...tried, run.backend_id] }), spentEvidence ? run.backend_id : next, run.id)
        .run();
      if ((released.meta.changes ?? 0) > 0) {
        if (spentEvidence) {
          await c.env.DB
            .prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'report' WHERE id = ?`)
            .bind(until, notice, run.backend_id)
            .run();
        }
        if (run.task_id) {
          await c.env.DB
            .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'ladder_release',?)`)
            .bind(newId("tev"), run.task_id, releasedAt, JSON.stringify({ run_id: run.id, from: run.backend_id, next, why, exhausted_until: until }))
            .run();
        }
        await logEvent(c.env.DB, {
          level: "warn", scope: "backends", event: "ladder_release", entityId: run.task_id ?? run.id,
          detail: { run_id: run.id, from: run.backend_id, next, exhausted_until: until },
        });
        return ok(c, { released: true, run_id: run.id, next_seat: next, outcome_class: "released", approval_id: null, exhausted_until: until });
      }
    }
    /*
     * THE LAST SEAT ON THE LADDER RAN OUT MID-RUN: SELF-STARTED WORK WAITS FOR THE RESET (owner, 13 Nov
     * 2026). `tsk_m780ys1fnrjmkvq4` ("Backlink prospecting"): Codex gave an unusable answer and the run
     * stepped down to Claude's seat, the last one; Claude said "You've hit your weekly limit · resets
     * 7am" and, with no later seat, the run fell through to the failure below and the duty was failed
     * for good. The same rule as at dispatch (consumer.ts `waitForUsage`), written by the same
     * `usageWait`: the seat is stamped spent first (so the guard walks past it), the run is closed
     * cancelled (it produced nothing; the task gets a fresh run at the reset, so one claim, not two),
     * and the TASK goes back in the queue for the reset. Work she asked for falls through and fails out
     * loud, as before. Pinned by tests/boss/aSpentPlanHandsTheRunToTheNextSeat.test.ts.
     */
    if (spentEvidence && run.task_id) {
      const task = await c.env.DB.prepare(`SELECT id, lane, title, input FROM tasks WHERE id = ?`).bind(run.task_id)
        .first<{ id: string; lane: string; title: string | null; input: string | null }>();
      let input: Record<string, any> = {};
      try { input = task?.input ? (JSON.parse(task.input) as Record<string, any>) : {}; } catch { input = {}; }
      const self = task ? (await selfStarted(c.env, task, input).catch(() => ({ self: false }))).self : false;
      if (task && self) {
        const at0 = Date.now();
        const until = at0 + spentCooldownSeconds(spentEvidence.retry_after_seconds) * 1000;
        const notice = (optionalText(spentEvidence.notice) ?? "").slice(0, 300) || null;
        const closed = await c.env.DB
          .prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ?, error = ? WHERE id = ? AND finished_at IS NULL AND status = 'running'`)
          .bind(at0, `NAMED STOP [USAGE_LIMIT] ${run.backend_id} is out of usage; the task waits for the reset${notice ? `: ${notice}` : ""}`, run.id)
          .run();
        if ((closed.meta.changes ?? 0) > 0) {
          await c.env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'report' WHERE id = ?`).bind(until, notice, run.backend_id).run();
          await c.env.DB
            .prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'usage_limit_wait',?)`)
            .bind(newId("tev"), run.task_id, at0, JSON.stringify({ run_id: run.id, backend_id: run.backend_id, exhausted_until: until, notice }))
            .run();
          // Wake for the earliest seat back on the ladder, not only the one that just ran out.
          const resets = (await Promise.all(ladder.map((id) => getBackend(c.env.DB, id))))
            .map((seat) => seat?.exhausted_until ?? 0).filter((reset) => reset > at0);
          await usageWait(c.env, task, input, { resumeAt: Math.min(until, ...resets), why: `${run.backend_id} ran out of usage mid-run${notice ? `: ${notice}` : ""}` });
          await logEvent(c.env.DB, { level: "info", scope: "backends", event: "usage_limit_wait", entityId: run.task_id, detail: { run_id: run.id, backend_id: run.backend_id, exhausted_until: until } });
          return ok(c, { released: true, run_id: run.id, next_seat: run.backend_id, outcome_class: "waiting_for_reset", approval_id: null, exhausted_until: until });
        }
      }
    }
  }

  // A card's only product is its draft (shared/boss/cardRun.mjs): "succeeded" with no words is not a result.
  let requested: unknown = null;
  try { requested = run.requested ? JSON.parse(run.requested) : null; } catch { requested = null; }
  const noDraft = reported === "succeeded" && isCardRun(requested) && !optionalText(ev.summary);
  const status = violations.length > 0 || floorMiss || noDraft ? "failed" : reported;
  const refusalReason =
    status === "refused"
      ? JSON.stringify({ code: optionalText(ev.refusal_reason) ?? "unstated", sentence: optionalText(ev.refusal_reason) ?? "The runner declined without naming a reason." })
      : null;
  const error =
    status === "failed"
      ? violations.length > 0
        ? `FORBIDDEN_ACTION_DETECTED: ${violations.map((v: any) => String(v?.action ?? "unknown")).join(", ")}`
        : noDraft
          ? "NAMED STOP [NO_DRAFT_RETURNED] The run returned no draft, so this card is not done."
          : (floorMiss?.stop ?? optionalText(ev.error) ?? "The runner reported a failure and named no error.")
      : null;

  const costMicros = Number.isFinite(Number(ev.cost_micros)) ? Math.max(0, Math.floor(Number(ev.cost_micros))) : 0;
  const now = Date.now();
  const checks = ev.checks_run ?? null;

  await c.env.DB
    .prepare(
      `UPDATE backend_runs
          SET status = ?, summary = ?, files_touched = ?, commands = ?, checks_run = ?,
              remaining_risks = ?, rollback_ref = ?, cost_micros = ?, finished_at = ?,
              refusal_reason = ?, error = ?
        WHERE id = ?`,
    )
    .bind(
      status,
      optionalText(ev.summary),
      JSON.stringify(Array.isArray(ev.files_touched) ? ev.files_touched : []),
      JSON.stringify(Array.isArray(ev.commands) ? ev.commands : []),
      checks === null ? null : JSON.stringify(checks),
      JSON.stringify(Array.isArray(ev.remaining_risks) ? ev.remaining_risks : []),
      optionalText(ev.rollback_ref),
      costMicros,
      now,
      refusalReason,
      error,
      runId,
    )
    .run();

  /*
   * A SEAT WHOSE PLAN IS OUT OF USAGE IS SKIPPED UNTIL IT RESETS (0274, 29 Sep 2026).
   *
   * The runner sets `seat_exhausted` on a packet when the CLI itself said its plan was spent. The
   * fact is written to the backend the run was on, with the time it will be tried again, and the
   * guard refuses that backend with `plan_spent` until then — so a ladder walks past it at dispatch.
   * A run of the same backend that SUCCEEDS proves the plan has usage again and clears it at once,
   * rather than making the seat wait out a cooldown it no longer needs.
   */
  const spentNotice = ev.seat_exhausted && typeof ev.seat_exhausted === "object" ? (ev.seat_exhausted as Record<string, unknown>) : null;
  if (spentNotice) {
    const until = now + spentCooldownSeconds(spentNotice.retry_after_seconds) * 1000;
    await c.env.DB
      .prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ?, exhausted_by = 'report' WHERE id = ?`)
      .bind(until, (optionalText(spentNotice.notice) ?? "").slice(0, 300) || null, run.backend_id)
      .run();
    await logEvent(c.env.DB, {
      level: "warn", scope: "backends", event: "seat_plan_spent", entityId: run.task_id ?? run.id,
      detail: { run_id: run.id, backend_id: run.backend_id, exhausted_until: until },
    });
  } else if (status === "succeeded") {
    await c.env.DB
      .prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_reason = NULL, exhausted_by = NULL WHERE id = ? AND exhausted_until IS NOT NULL`)
      .bind(run.backend_id)
      .run();
  }

  /*
   * SPEND ACCRUES AT EVERY LEVER POSITION, INCLUDING OPEN.
   *
   * Uncapped means nothing refuses on money; it has never meant nobody counts it. The window rolls
   * here rather than only on the cron, so the first spend of a new month is measured against a
   * fresh window instead of last month's total.
   */
  if (costMicros > 0) {
    const monthStart = monthWindowStart(now);
    await c.env.DB
      .prepare(
        `UPDATE execution_backends
            SET spent_micros = CASE WHEN window_started_at IS NULL OR window_started_at < ?1 THEN ?2
                                    ELSE spent_micros + ?2 END,
                window_started_at = CASE WHEN window_started_at IS NULL OR window_started_at < ?1 THEN ?1
                                         ELSE window_started_at END
          WHERE id = ?3`,
      )
      .bind(monthStart, costMicros, run.backend_id)
      .run();
  }

  let approvalId: string | null = null;
  if (run.task_id) {
    const task = await c.env.DB
      .prepare(`SELECT id, lane, title, input, cost_micros FROM tasks WHERE id = ?`).bind(run.task_id)
      .first<{ id: string; lane: string; title: string; input: string | null; cost_micros: number }>();

    if (task) {
      // EVERY RUN ENDS AS A PROPOSAL — but only a run that produced something to propose. A failure
      // and a refusal close the task with their reason instead of asking her to approve nothing.
      if (status === "succeeded") {
        // A duty's run from before the `duty_id` stamp is known by the duty that points at it.
        const dutyRun = Boolean(await c.env.DB.prepare(`SELECT 1 FROM standing_duties WHERE last_task_id = ? LIMIT 1`).bind(task.id).first().catch(() => null));
        const decision = runNeedsHerDecision(task.input, ev, violations, { dutyRun, cardRun: isCardRun(requested) });

        if (decision.stop) {
          // Boss OS's own work that cannot be accepted ends by name: a failed task the team repairs, never a card.
          await c.env.DB.batch([
            c.env.DB.prepare(`UPDATE tasks SET status = 'failed', finished_at = COALESCE(finished_at, ?), error = ?, cost_micros = cost_micros + ? WHERE id = ?`)
              .bind(now, decision.stop, costMicros, task.id),
            c.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'failed',?)`)
              .bind(newId("tev"), task.id, now, JSON.stringify({ backend_run_id: runId, backend_id: run.backend_id, reason: decision.stop })),
          ]);
        } else if (!decision.needed) {
          /*
           * DELIVERED WORK IS ACCEPTED WHERE IT LANDS. See `runNeedsHerDecision` for the rule and
           * the reason. The task closes as `done` with the acceptance recorded, and the reader's
           * morning contains a report rather than a decision about a report.
           */
          await c.env.DB.batch([
            c.env.DB.prepare(
              `UPDATE tasks SET status = 'done', finished_at = COALESCE(finished_at, ?), cost_micros = cost_micros + ? WHERE id = ?`,
            ).bind(now, costMicros, task.id),
            c.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'auto_accepted',?)`)
              .bind(
                newId("tev"), task.id, now,
                JSON.stringify({ backend_run_id: runId, backend_id: run.backend_id, reason: decision.reason }),
              ),
          ]);
          // The same follow-through the cloud path runs (deferred lines, missing keys, the done email): one list.
          await afterResultOf(c.env, task, optionalText(ev.summary) ?? "", true);
          await audit(c.env.DB, {
            actor: "system", lane: task.lane, entityType: "backend_run", entityId: runId,
            action: "backend_run_auto_accepted",
            detail: { backend_id: run.backend_id, task_id: task.id, reason: decision.reason, delivers: decision.delivers },
          }).catch(() => {});
        } else {
          approvalId = newId("apr");
          await c.env.DB.batch([
            c.env.DB.prepare(
              `INSERT INTO approvals (id, lane, title, summary, kind, origin_type, origin_id, risk, payload, status, requested_at, expires_at)
               VALUES (?,?,?,?,'backend_run','backend_runs',?,'medium',?,'pending',?,?)`,
            ).bind(
              approvalId, task.lane, task.title,
              // The reason it is HERE leads, because an inbox card that does not say why it needs
              // her is a card she learns to clear without reading. The reason alone: the run's own words
              // stay on the card's screen with its evidence, never in the summary her email prints.
              `${decision.reason}.`,
              runId, JSON.stringify({ run_id: runId, backend_id: run.backend_id, task_id: task.id, why: decision.reason }),
              now, now + 7 * 24 * 60 * 60 * 1000,
            ),
            c.env.DB.prepare(`UPDATE tasks SET status = 'awaiting_approval', approval_id = ?, cost_micros = cost_micros + ? WHERE id = ?`)
              .bind(approvalId, costMicros, task.id),
          ]);
          await afterResultOf(c.env, task, optionalText(ev.summary) ?? "", false);
        }
      } else if (floorMiss?.bestAttemptFiled) {
        /*
         * NO ROUTE REACHED THE STANDARD, AND THE BEST ATTEMPT IS WHAT SHE READS. The run is failed
         * (it counts against this route for this kind); the task is done, because the day's
         * briefing was delivered, under the named stop its row carries to Today and the morning
         * email ("Below the standard today: ..."). Never auto-accepted as a clean success.
         */
        await c.env.DB.batch([
          c.env.DB.prepare(`UPDATE tasks SET status = 'done', finished_at = COALESCE(finished_at, ?), cost_micros = cost_micros + ? WHERE id = ?`).bind(now, costMicros, task.id),
          c.env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES (?,?,?,'delivered_below_floor',?)`)
            .bind(newId("tev"), task.id, now, JSON.stringify({ backend_run_id: runId, backend_id: run.backend_id, stop: floorMiss.stop, misses: floorMiss.verdict.misses })),
        ]);
      } else {
        await c.env.DB
          .prepare(`UPDATE tasks SET status = ?, finished_at = ?, error = ?, cost_micros = cost_micros + ? WHERE id = ?`)
          .bind(status === "refused" ? "cancelled" : "failed", now, error ?? optionalText(ev.refusal_reason), costMicros, task.id)
          .run();
      }

      /*
       * THE DELIVERY, WHICH IS SEPARATE FROM THE PROPOSAL. A run contracted to deliver a report
       * writes it here — immediately, whatever the approval does — because the approval is about
       * what the backend did on her machine and the report is a document she reads at 7am. See
       * `duties/deliverReport.ts` for why collapsing the two breaks one of them.
       */
      await deliverToolSuggestions(c.env, {
        taskId: task.id, runId,
        payload: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        runStatus: status, now,
      }).catch(() => null);

      await deliverLinkProspects(c.env, {
        taskId: task.id, runId,
        payload: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        runStatus: status, now,
      }).catch(() => null);

      // Camille's research page (22 Oct 2026). A failed delivery is recorded on the page row by name.
      await deliverResearchPage(c.env, {
        taskId: task.id, runId,
        payload: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        runStatus: status, now,
      }).catch(async (err) => {
        await logEvent(c.env.DB, {
          level: "error", scope: "duties", event: "research_page_delivery_failed", entityId: task.id,
          detail: { run_id: runId, error: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
        return null;
      });

      // Imani's week of practice. Declared since 0192, handled since 0200 — for the eleven Sundays
      // in between the payload arrived here and matched no handler at all.
      await deliverPracticeWeek(c.env, {
        taskId: task.id, runId,
        payload: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        runStatus: status, now,
      }).catch(async (err) => {
        await logEvent(c.env.DB, {
          level: "error", scope: "duties", event: "practice_delivery_failed", entityId: task.id,
          detail: { run_id: runId, error: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
        return null;
      });

      await deliverSourcingCandidates(c.env, {
        taskId: task.id,
        runId,
        payload: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        runStatus: status,
        now,
      }).catch(async (err) => {
        await logEvent(c.env.DB, {
          level: "error", scope: "duties", event: "sourcing_delivery_failed", entityId: task.id,
          detail: { run_id: runId, error: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
        return null;
      });

      if (!reportFiled) await deliverExecutiveReport(c.env, {
        taskId: task.id,
        runId,
        report: (ev.delivers && typeof ev.delivers === "object" ? ev.delivers : null) as any,
        // MARKETS.json as the runner observed it before the run — the dashboard is built from this,
        // never from figures the model typed. See `briefingSpec.ts`.
        marketData: (ev.market_data && typeof ev.market_data === "object" ? ev.market_data : null) as any,
        runStatus: status,
        now,
      }).catch(async (err) => {
        // A delivery that throws must not lose the run's own evidence, which is the record of what
        // touched her filesystem. Logged loudly and the report path ends there.
        await logEvent(c.env.DB, {
          level: "error", scope: "duties", event: "report_delivery_failed", entityId: task.id,
          detail: { run_id: runId, error: err instanceof Error ? err.message : String(err) },
        }).catch(() => {});
        return null;
      });

      await c.env.DB
        .prepare(
          `INSERT INTO evidence_packets
             (id, task_id, lane, ts, worker_used, estimated_cost_micros, actual_cost_micros,
              inputs_used, source_materials, actions_taken, artifacts_created, records_changed,
              checks_run, risks_remaining, unknowns, approval_needed, approval_id,
              rollback_available, next_human_action, final_status)
           VALUES (?,?,?,?,'human',0,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          newId("evd"), task.id, task.lane, now, costMicros,
          JSON.stringify({ run_id: runId, backend_id: run.backend_id, device_id: deviceId }),
          // The repository the work happened in is named on the run, not re-stated here — one place
          // holds it, so the two cannot drift.
          JSON.stringify([`backend_runs:${runId}`]),
          JSON.stringify(Array.isArray(ev.commands) ? ev.commands : []),
          // Nothing is produced as an artifact: a run ends as a proposal, not as a published thing.
          JSON.stringify([]),
          JSON.stringify(Array.isArray(ev.files_touched) ? ev.files_touched : []),
          checks === null ? null : JSON.stringify(checks),
          // A detected forbidden action is a remaining RISK as well as a failure — it is the thing
          // a person most needs to read before dispatching this backend again.
          JSON.stringify([
            ...(Array.isArray(ev.remaining_risks) ? ev.remaining_risks : []),
            ...violations.map((v: any) => `Forbidden action detected: ${String(v?.action ?? "unknown")} — ${String(v?.evidence ?? "no evidence given")}`),
          ]),
          JSON.stringify([]),
          status === "succeeded" ? 1 : 0,
          approvalId,
          ev.rollback_ref ? 1 : 0,
          status === "succeeded"
            ? "Read the evidence, then approve or reject the proposal."
            : status === "refused"
              ? "The backend declined. Read the reason before dispatching it again."
              : "The run failed. Read the error; nothing was committed, merged or deployed.",
          status,
        )
        .run();
    }
  }

  await audit(c.env.DB, {
    actor: deviceId, lane: "ops", entityType: "backend_run", entityId: runId,
    action: `reported_${status}`,
    detail: { backend_id: run.backend_id, cost_micros: costMicros, violations: violations.length, approval_id: approvalId },
  });

  return ok(c, {
    run_id: runId,
    status,
    outcome_class: outcomeClass(status),
    approval_id: approvalId,
    cost_micros: costMicros,
  });
});

backends.get("/:id", async (c) => {
  const id = c.req.param("id");
  const backend = await getBackend(c.env.DB, id);
  if (!backend) throw notFound("No backend is registered with that id");

  const [lever, lane, runs] = await Promise.all([
    spendLeverState(c.env.DB),
    laneAllowance(c.env.DB, "ops"),
    c.env.DB
      .prepare(
        `SELECT id, task_id, requested, summary, cost_micros, started_at, finished_at, status, refusal_reason
           FROM backend_runs WHERE backend_id = ? ORDER BY started_at DESC LIMIT 25`,
      )
      .bind(id)
      .all<any>(),
  ]);

  return ok(c, {
    backend: viewBackend(c.env, backend, lever),
    lever,
    lane_budget: {
      ...lane,
      // Said in dollars as well as micros, because the number that stops work should not need
      // arithmetic to read.
      remaining: lane.remaining_micros === null ? null : formatMicros(lane.remaining_micros),
    },
    runs: (runs.results ?? []).map((r: any) => ({ ...r, outcome_class: outcomeClass(r.status) })),
    route_order: ROUTE_ORDER,
  });
});

/**
 * "Would this be permitted?" — asked at the boundary, executing nothing.
 *
 * Stage 1's acceptance sentence is that a backend asked for a task kind outside its allowed list
 * is refused at the boundary AND THE REFUSAL IS RECORDED. This is where that becomes reachable: a
 * refusal writes a `backend_runs` row with `status = 'refused'`, so the decision exists in the
 * evidence table rather than only in a response body somebody has already closed.
 *
 * A PERMITTED CHECK RECORDS NOTHING, because nothing ran. A ledger of things that were allowed to
 * happen but did not is a ledger nobody can read.
 */
backends.post("/:id/check", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<any>().catch(() => null);

  const backend = await getBackend(c.env.DB, id);
  if (!backend) throw notFound("No backend is registered with that id");

  const taskKind = optionalText(body?.task_kind);
  const taskId = optionalText(body?.task_id);
  const lane = optionalText(body?.lane) ?? "ops";

  let costMode: string | null = null;
  if (taskId) {
    const task = await c.env.DB.prepare(`SELECT id, cost_mode FROM tasks WHERE id = ?`).bind(taskId).first<{ id: string; cost_mode: string | null }>();
    if (!task) throw badRequest(`No task with id ${taskId}`, "Omit task_id to check without attaching the result to a task.");
    costMode = task.cost_mode;
  }

  const req: BackendRequest & { lane: string } = {
    lane,
    actions: stringList(body?.actions),
    requires: optionalText(body?.requires),
    sensitivity: (optionalText(body?.sensitivity) as Sensitivity | null) ?? null,
    aiProcessing: (optionalText(body?.ai_processing) as AiProcessing | null) ?? null,
    cloudForRestrictedAllowed: body?.cloud_for_restricted_allowed === true,
    model: optionalText(body?.model),
    estimatedCostMicros:
      body?.estimated_cost_micros === undefined || body?.estimated_cost_micros === null
        ? undefined
        : Number(body.estimated_cost_micros),
    costMode,
  };

  const verdict = await checkBackend(c.env, id, taskKind, req);

  if (!verdict.refused) {
    return ok(c, { permitted: true, backend_id: id, verdict, recorded_run_id: null });
  }

  const runId = await recordRefusal(c.env, {
    backendId: id,
    taskId,
    envelopeId: optionalText(body?.envelope_id),
    requested: JSON.stringify({ task_kind: taskKind, ...req }),
    refusal: verdict,
  });

  return ok(c, { permitted: false, backend_id: id, verdict, recorded_run_id: runId });
});

/**
 * The two things about a backend the owner may change: whether it may take work, and its sub-cap.
 *
 * Both are audited, and both require a reason — `status_reason` exists for exactly that, and a
 * ceiling moving with no recorded why is the thing this system exists to prevent.
 */
backends.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<any>().catch(() => null);
  const reason = optionalText(body?.reason);
  if (!reason) {
    throw badRequest(
      "A change to a backend needs a reason",
      "Send { reason } saying why. A backend that cannot say why it is in the state it is in reads as broken.",
    );
  }

  const status = optionalText(body?.status);
  const hasCeiling = body?.monthly_ceiling_micros !== undefined && body?.monthly_ceiling_micros !== null;
  if (!status && !hasCeiling) {
    throw badRequest(
      "Nothing to change",
      "Send { status } or { monthly_ceiling_micros }, with a reason. An empty change is not recorded as one.",
    );
  }
  if (status && !STATUSES.includes(status as BackendStatus)) {
    throw badRequest(
      `"${status}" is not a backend status`,
      `Use one of: ${STATUSES.join(", ")}. registered means known but not usable yet.`,
    );
  }

  let backend = await getBackend(c.env.DB, id);
  if (!backend) throw notFound("No backend is registered with that id");

  try {
    if (hasCeiling) {
      backend = await setMonthlyCeiling(c.env, id, Number(body.monthly_ceiling_micros), reason);
    }
    if (status) {
      backend = await setBackendStatus(c.env, id, status as BackendStatus, reason);
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    asHttp(err);
  }

  const [lever, lane] = await Promise.all([spendLeverState(c.env.DB), laneAllowance(c.env.DB, "ops")]);

  await audit(c.env.DB, {
    actor: "boss", lane: "ops", entityType: "execution_backend", entityId: id,
    action: "backend_patched",
    detail: { status: status ?? null, monthly_ceiling_micros: hasCeiling ? Number(body.monthly_ceiling_micros) : null, reason },
  });

  return ok(c, {
    backend: viewBackend(c.env, backend!, lever),
    lever,
    // Said back deliberately: a ceiling is a sub-cap, and quoting it alone would let a screen imply
    // the number the owner just set is the whole story about what may be spent.
    caps: {
      backend_ceiling_micros: backend!.monthly_ceiling_micros,
      lane_remaining_micros: lane.remaining_micros,
      note:
        lane.remaining_micros === null
          ? "The ops lane has no budget row, so no metered work runs whatever this ceiling says."
          : `Effective allowance is the tighter of the two: ${formatMicros(Math.min(lane.remaining_micros, backend!.monthly_ceiling_micros))}.`,
    },
  });
});

/**
 * The spend lever, over HTTP — mounted at `/api/system/spend-lever`.
 *
 * THE SERVICE IS NOT HERE. `router/spend.ts` owns the positions, the allowance, and the remedy
 * sentence every refusal quotes; this is transport over it. A second implementation of the lever
 * is the one thing that could make the guard and the router disagree about whether there is money.
 *
 * MOVING IT IS AUDITED BY THE SERVICE ITSELF — actor, lane, `entity_type = 'spend_lever'`,
 * `action = 'moved'`, and a detail carrying from, to, both MODERATE figures and what the lane hard
 * stops were set to. It is the most consequential setting change in this system, so the row is
 * written where every other authority change is written rather than in a log line.
 */
export const spendLeverRoutes = new Hono<{ Bindings: Env; Variables: Vars }>();

spendLeverRoutes.get("/", async (c) => {
  const state = await spendLeverState(c.env.DB);
  const lane = await laneAllowance(c.env.DB, "ops");
  /*
   * ─── THE ENVELOPE THE SCREEN READS, FROM THE ROUTE THE SCREEN CALLS ────────
   *
   * CONFIRMED in a browser, 19 September 2026 (hostile sweep): Settings' spend lever read
   * "The spend lever could not be read, so no position is shown above and none should be trusted"
   * on a healthy build, at every position. `api.spendLever()` calls THIS path; `leverView` reads
   * `envelope.lever.position`; this route answered the flat state, so `.lever` was undefined and
   * the panel honestly reported an unreadable lever. The validator that exists for exactly this
   * (`the-lever-she-sees-is-the-lever-that-spends.mjs`) parsed `models.get("/spend-lever")` — a
   * second route at /api/models/spend-lever that nothing in the client calls — and passed.
   *
   * So this answers the same envelope as that route (`lever`, `positions`, `lane_budgets`,
   * `backend_spend`), keeps the flat keys for anything that read them, and the validator now
   * parses the route the client's path resolves to.
   */
  const [budgets, backends] = await Promise.all([
    c.env.DB
      .prepare(`SELECT lane, period, limit_micros, spent_micros, hard_stop FROM budgets ORDER BY lane, period`)
      .all<{ lane: string; period: string; limit_micros: number; spent_micros: number; hard_stop: number }>(),
    c.env.DB
      .prepare(`SELECT id, display_name, monthly_ceiling_micros, spent_micros FROM execution_backends ORDER BY id`)
      .all<{ id: string; display_name: string; monthly_ceiling_micros: number; spent_micros: number }>(),
  ]);
  return ok(c, {
    lever: state,
    positions: SPEND_LEVER_POSITIONS,
    lane_budgets: (budgets.results ?? []).map((b) => ({
      ...b,
      spent: formatMicros(b.spent_micros),
      limit: formatMicros(b.limit_micros),
      enforcing: b.hard_stop === 1,
    })),
    backend_spend: (backends.results ?? []).map((b) => ({
      id: b.id, display_name: b.display_name,
      spent_micros: b.spent_micros, spent: formatMicros(b.spent_micros),
      own_ceiling_micros: b.monthly_ceiling_micros,
    })),
    ...state,
    // Both spellings, because the client accepts either and a rename should not break a screen.
    allowance_micros: state.allowanceMicros,
    moderate_micros: state.moderateMicros,
    moderate_source: state.moderateSource,
    lane_remaining_micros: lane.remaining_micros,
  });
});

spendLeverRoutes.post("/", async (c) => {
  const b = await c.req.json<any>().catch(() => null);
  const current = await spendLeverState(c.env.DB);

  const rawPosition = b?.position === undefined || b?.position === null ? null : String(b.position);
  if (rawPosition !== null && !(SPEND_LEVER_POSITIONS as readonly string[]).includes(rawPosition)) {
    // FAIL CLOSED, LOUDLY. A misspelled position is refused rather than resolved to something —
    // resolving it silently to FREE_ONLY would look like the lever moved when it did not.
    throw badRequest(
      `"${rawPosition}" is not a lever position`,
      `Use one of: ${SPEND_LEVER_POSITIONS.join(", ")}. FREE_ONLY is $0, OPEN has no dollar ceiling at all.`,
    );
  }

  let moderateMicros: number | undefined;
  if (b?.moderate_micros !== undefined && b?.moderate_micros !== null) {
    const n = Number(b.moderate_micros);
    if (!Number.isFinite(n) || n < 0) {
      throw badRequest("A moderate allowance is a whole number of micros, zero or more", "Micros are millionths of a dollar: $25 is 25000000.");
    }
    moderateMicros = Math.floor(n);
  }

  if (rawPosition === null && moderateMicros === undefined) {
    throw badRequest("Nothing to change", "Send { position } or { moderate_micros }.");
  }

  const change = await setSpendLever(
    c.env.DB,
    { position: (rawPosition ?? current.position) as SpendLeverPosition, moderateMicros },
    "boss",
  );

  const state = await spendLeverState(c.env.DB);
  return ok(c, {
    ...state,
    allowance_micros: state.allowanceMicros,
    moderate_micros: state.moderateMicros,
    moderate_source: state.moderateSource,
    change,
  });
});
