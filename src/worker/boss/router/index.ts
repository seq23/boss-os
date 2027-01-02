import type { Env } from "../env";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { getBool, getSetting } from "../lib/settings";
import { AppError } from "../lib/http";
import { costPolicy, DEFAULT_MODEL_ACCESS } from "../../../shared/boss/governance";
import { CLAUDE_SEAT, OPENAI_SEAT } from "../duties/seatOrder";
import { orderCandidates, vendorFamily } from "../../../shared/boss/router/candidateOrder.mjs";
import { planLaneOf, planPosition } from "../../../shared/boss/router/planOrder.mjs";
import { normalizeKind } from "../../../shared/models/chains.mjs";
import { ATTEMPT_DEADLINE_MS, CHAIN_BUDGET_MS, nextAttemptDeadlineMs, RESEARCH_ATTEMPT_DEADLINE_MS } from "./deadlines";
import { ProviderCallError, WEB_SEARCH_CALL_MICROS, type ChatMessage } from "./types";
import { evaluateModel, estimateCostMicros, type ModelRow, type RouteStage } from "./policy";
import { rollBudgetWindows, laneBudgetState, employeeBudgetState } from "./budget";
import { WIRING_BY_PROVIDER, adapterCredential, backendKindFor } from "./backends";
import { formatMicros, spendLeverState } from "./spend";
import { checkBackend } from "../backends/registry";
import { laneAllowance, monthWindowStart, routeIsBilled, type Refusal } from "../backends/guard";
import { blankNumbers } from "../../../shared/boss/mail/blankNumbers.mjs";
import {
  MAX_ATTEMPTS_PER_BACKEND, breakerState, recordFailure, recordSuccess, trip,
} from "./breaker";
import { isPrivateModelRoute } from "./modelAccess";
import { maskMessages, type MaskedMessages } from "./maskMessages";
import { bypassFor, predictSpend, type BypassRow } from "./bypass";
import {
  GRADIENT_HARD_STOP_MICROS, gradientEffect, gradientState, isProtectedWork,
} from "./gradient";
import { experienceFor, mayBePreferredForProtectedWork, rank as experienceRank, recordOutcome, freeMemory, groundingOutToday, groundingRefused, modelIsRetired, retireModel } from "./experience";
import { getNumber } from "../lib/settings";
import { hasConfidential, stripConfidential } from "../../../shared/boss/brains/brain.mjs";
import { readJobPolicy, type JobPolicy } from "../../../shared/boss/router/jobPolicy.mjs";

/** The job's model list, or null (no job named, no row, or the table unreadable: then nothing extra filters). */
export async function loadJobPolicy(db: D1Database, jobKey: string | null | undefined): Promise<JobPolicy | null> {
  if (!jobKey) return null;
  const row = await db.prepare(`SELECT * FROM model_job_policies WHERE job_key = ?`).bind(jobKey).first<any>().catch(() => null);
  return readJobPolicy(row);
}

/**
 * Refusal codes from the backend guard that mean "money", as opposed to "not
 * permitted" or "not available".
 *
 * They are separated because they end differently: a money refusal is held for a
 * spend decision a human can make, and the queue consumer already turns a
 * `BudgetExceeded` into exactly that card. A capability refusal is terminal and
 * must not masquerade as one.
 */
/**
 * How many FREE routes one run may try after the paid ones. Bounded, not unlimited.
 *
 * RAISED FROM 2 TO 10 BY 0256, and the number is derived rather than picked. The free half of the
 * ladder is EIGHT rungs — four free reasoning lanes on OpenRouter, the two Workers AI models and
 * the two older OpenRouter free models — and at 2 the walk stopped after the second, which made
 * six of the eight unreachable on any single run. Registering lanes that a hop limit forbids
 * anything from reaching is the "exists but nothing invokes it" defect, and it would have been
 * invisible: nothing goes red when a ladder quietly stops two rungs down.
 *
 * TEN, NOT EIGHT, AND THE FIRST DRAFT OF THIS SAID SIX. `validate:ladder` counted the free rungs
 * against this constant and failed the build, which is the guard doing exactly its job — the
 * comment claimed headroom the arithmetic did not have. The rule the validator enforces is that
 * this limit must COVER every free rung, so it is recomputed from the ladder rather than guessed
 * at, and two spare rungs keep it from being silently load-bearing the next time a free lane is
 * added.
 *
 * IT IS STILL A LIMIT, AND A FREE ATTEMPT STILL SPENDS NOTHING. What it spends is latency and the
 * caller's patience, which is why the bound exists at all; the breaker removes a lane that keeps
 * failing long before this number is reached.
 */
export const MAX_FREE_HOPS = 10;


const BUDGET_REFUSAL_CODES = new Set([
  "lever_free_only",
  "zero_ceiling_not_free_tier",
  "budget_ceiling_breached",
  "lane_budget_exhausted",
  "lane_budget_absent",
  "cost_estimate_absent",
  "spend_window_absent",
]);

export class BudgetExceeded extends Error {
  constructor(
    public lane: string,
    public period: string,
    message?: string,
    /** One sentence naming what a person can change. Never a code. */
    public remedy?: string,
  ) {
    super(message ?? `The ${lane} lane has spent its ${period} budget`);
  }
}

/**
 * The router refused to run. `approvable` means a human could unblock it by
 * approving a sensitive-routing card rather than by changing configuration.
 */
/**
 * A POLICY REFUSAL, AND THEREFORE A 409 — not a 500.
 *
 * It carried a message and a hint from the start, and nothing turned them into a response: every
 * routing refusal that reached an HTTP route surfaced as a bare 500 with the hint dropped, AND was
 * written to `system_events` as `unhandled_error`, which put refusals the system made ON PURPOSE
 * into the log a person reads to find out what broke.
 *
 * Extending AppError is what fixes both at once, because `errorBody` already knows what to do with
 * one. 409 is the honest code: a refusal by policy will fail identically forever, so it is a
 * conflict with the request, never a fault on this side. `outcome` and `approvable` are untouched —
 * the queue consumer branches on them and still does.
 */
export class RoutingBlocked extends AppError {
  /*
   * A HINT IS NOT OPTIONAL ON A REFUSAL, even though AppError allows it to be. Every caller here
   * already passes one, the queue consumer reads it as a string to build the card it shows her,
   * and a policy refusal with nothing to do about it is the thing this repository calls a red
   * light with no remedy. `declare` narrows the inherited field without redefining it.
   */
  declare hint: string;

  constructor(
    message: string,
    public outcome: string,
    hint: string,
    public approvable = false,
  ) {
    super(409, message, hint);
  }
}

/**
 * Every eligible model was actually called and every call failed.
 *
 * Distinct from RoutingBlocked on purpose: a provider outage deserves a queue
 * retry, whereas a policy refusal will fail identically forever and must not be
 * retried. Collapsing the two would either burn retries on a misconfiguration or
 * drop work that a retry would have completed.
 */
export class ProviderFailure extends Error {
  constructor(message: string, public hint: string) {
    super(message);
  }
}

interface RouteRow {
  route_id: string;
  max_output_tokens: number;
  temperature: number;
  primary_model_id: string;
  fallback_model_id: string | null;
}

export interface RouteRequest {
  routeId: string;
  lane: string;
  messages: ChatMessage[];
  taskId?: string | null;
  employeeId?: string | null;
  intakeKind?: string | null;
  risk?: string;
  sensitivity?: string;
  /** Compatibility with callers carrying older work-card metadata. */
  modelAccess?: string | null;
  costMode?: string | null;
  /** Hard ceiling from the task's permission envelope. 0 means lane budget only. */
  budgetMicros?: number;
  cloudForRestrictedAllowed?: boolean;
  /**
   * CONFINE THIS RUN TO ONE PROVIDER, because something outside the router promised it would be.
   *
   * The morning coaching consent names a backend — "consent to Claude Code on her own Mac is not
   * consent to OpenRouter" — and without this the promise had no mechanism behind it: the route
   * would screen every eligible model and could have answered her on a provider she never
   * approved. It only failed to because the unapproved one happened to have no key, which is luck,
   * not a guard.
   *
   * It NARROWS and never widens. Every other stage still runs on whatever survives, so this cannot
   * promote a model past privacy, capability, risk or budget — it can only take candidates away.
   */
  onlyProviderId?: string | null;
  /** Confine a measured trial to the exact candidate whose output was reviewed. */
  onlyModelId?: string;
  /**
   * THIS WORK NEEDS A STRONG MODEL: when money is being spent on it, try the Claude family first,
   * then OpenAI, then the rest. Free routes still come first and the spend lever still decides
   * whether any paid route may run at all — this only orders the paid survivors.
   */
  preferStrongVendors?: boolean;
  /**
   * THIS RUN MUST BE ABLE TO OPEN THE WEB. Confines it to OpenAI, whose Responses API has a search
   * tool (see `openai.ts`), and calls it that way. Metered like any other paid route: the spend
   * lever, the ceilings and the per-run cap all still decide whether it runs.
   */
  webSearch?: boolean;
  /** Overrides the route's output limit. A briefing is far longer than the route's default reply. */
  maxOutputTokens?: number;
  /**
   * $0 ONLY. Every candidate that is not free is passed over, whatever the spend lever says. For
   * routine work (Today's food row) that must never cost money.
   */
  freeOnly?: boolean;
  /**
   * WHICH JOB THIS IS, for its model list (`model_job_policies`, 4 Nov 2026): "meeting_prep",
   * "lp_reply", "summarise"… A run without one, or whose job has no row, routes exactly as before.
   */
  jobKey?: string | null;
  /**
   * THE JOB'S OWN CHECK ON AN ANSWER (13 Nov 2026): a sentence saying why it cannot stand (malformed,
   * no sources where sources are required), or null. A FREE answer that fails it counts
   * as that model failing this kind of job: it is recorded, and the walk moves to the next candidate
   * instead of landing a bad answer. A paid answer is never discarded here; its caller checks it.
   */
  accept?: (text: string) => string | null;
  /**
   * THE KIND OF WORK (model plan, src/shared/models/chains.json): the continuity candidates are tried in
   * that kind's lane order. Default 3, reading and sorting; an unknown kind is refused before any call.
   */
  kind?: string | number;
}

export interface RouteResult {
  text: string;
  costMicros: number;
  modelId: string;
  /**
   * WHAT THE SCREEN SHOWS. When the run degraded this string carries the label,
   * because the label must reach the screen through code paths this stage does
   * not own: the queue consumer stores `{ text, model: modelName }` on the task
   * and the approval card is built from it. Putting the honest words in the one
   * provenance field every surface already renders is what stops a cheaper model
   * quietly doing worse work without anybody being told.
   */
  modelName: string;
  /** The same name without the label, for anywhere that wants it plain. */
  modelDisplayName: string;
  /**
   * WHICH PROVIDER ACTUALLY ANSWERED. Callers that confined a run with `onlyProviderId` need to be
   * able to CHECK that, rather than assume it held — a promise verified against the result is worth
   * more than the same promise inferred from the fact that a reply came back.
   */
  providerId: string;
  /** The pages a search-enabled answer cited, as the provider reported them. */
  sources?: { title: string; url: string }[];
  /** Which stretch of `text` each source backs, when the provider said (Gemini grounding). */
  supports?: { start: number; end: number; sources: number[] }[];
  usedFallback: boolean;
  decisionId: string;
  backendId: string | null;
  backendName: string | null;
  /** True whenever something other than the route's primary model ran. */
  degraded: boolean;
  degradedReason: string | null;
  /** A full sentence for a person. Null on a normal run. */
  notice: string | null;
  freeTier: boolean;
}

async function loadModel(db: D1Database, modelId: string): Promise<ModelRow | null> {
  return db
    .prepare(
      `SELECT m.id, m.slug, m.provider_id, m.display_name, m.in_micros_1k, m.out_micros_1k,
              m.enabled, m.privacy_class, m.capability_tier, m.benchmark_status,
              m.approved_task_kinds, m.forbidden_task_kinds, m.max_risk, m.data_use,
              m.reasoning, m.ladder_rung,
              p.base_url, p.api_key_var
         FROM models m JOIN providers p ON p.id = m.provider_id
        WHERE m.id = ? AND p.enabled = 1`,
    )
    .bind(modelId)
    .first<ModelRow>();
}

/**
 * Every other model that could carry this work — the continuity tier.
 *
 * These are consulted only after the route's OWN models have been refused or
 * have failed, and they are sorted cheapest-first among themselves. That is
 * where cost preference lives, and it is the LAST stage: it orders survivors,
 * it never promotes a candidate past privacy, capability, availability or
 * budget, and it never replaces an approved route default. Becoming a default is
 * a promotion, and a promotion needs benchmark evidence and an approved card.
 */
async function loadContinuityModels(db: D1Database, exclude: string[]): Promise<ModelRow[]> {
  const res = await db
    .prepare(
      `SELECT m.id, m.slug, m.provider_id, m.display_name, m.in_micros_1k, m.out_micros_1k,
              m.enabled, m.privacy_class, m.capability_tier, m.benchmark_status,
              m.approved_task_kinds, m.forbidden_task_kinds, m.max_risk, m.data_use,
              m.reasoning, m.ladder_rung,
              p.base_url, p.api_key_var
         FROM models m JOIN providers p ON p.id = m.provider_id
        WHERE m.enabled = 1 AND p.enabled = 1`,
    )
    .all<ModelRow>();
  const skip = new Set(exclude);
  return (res.results ?? []).filter((m) => !skip.has(m.id) && WIRING_BY_PROVIDER.has(m.provider_id));
}

/**
 * WORK NO MODEL IS CLEARED FOR GOES TO HER OWN SEATS (27 Dec 2026).
 *
 * Every model on file is cleared to medium risk at most, so high-risk work reached the router, was
 * refused at "capability" and reached the owner as "try again or drop it". A seat has no risk ceiling.
 * Both doors ask this one question: `tasks/admit.ts` when the task is made and
 * `queue/consumer.ts` before it runs. No cap is raised: a model is judged by the same
 * `evaluateModel` the router uses, and where a rule (not a gap) refuses, the rule is named.
 */
export type NoSeatRule = "shutdown" | "routing_card" | "free_only" | "free_job_list";
export type Clearance = { lane: "router" } | { lane: "seat"; seats: string[] } | { lane: "rule"; rule: NoSeatRule };

export async function clearanceFor(db: D1Database, work: {
  risk: string | null; sensitivity: string | null; intakeKind: string | null; costMode: string;
  jobKey: string | null; cloudForRestrictedAllowed: boolean;
}): Promise<Clearance> {
  const policy = costPolicy(work.costMode);
  if (!policy.autonomousSpendAllowed) return { lane: "rule", rule: "shutdown" };
  const ctx = {
    policy,
    risk: (work.risk ?? "low") as "low" | "medium" | "high",
    sensitivity: (work.sensitivity ?? "private") as "public" | "internal" | "private" | "restricted",
    intakeKind: work.intakeKind,
    requireBenchmarkHighRisk: await getBool(db, "require_benchmark_high_risk", true),
    cloudForRestrictedAllowed: work.cloudForRestrictedAllowed,
    jobPolicy: await loadJobPolicy(db, work.jobKey),
    isBilled: (m: ModelRow) => {
      const b = WIRING_BY_PROVIDER.get(m.provider_id)?.backendId;
      return b ? routeIsBilled(b, m.slug) : true;
    },
  };
  if ((await loadContinuityModels(db, [])).some((m) => evaluateModel(m, ctx).eligible)) return { lane: "router" };
  // Restricted content asks for her routing card first; the card's approval brings it back here.
  if (ctx.sensitivity === "restricted" && !work.cloudForRestrictedAllowed) return { lane: "rule", rule: "routing_card" };
  if (work.costMode === "FREE_ONLY") return { lane: "rule", rule: "free_only" };
  if (ctx.jobPolicy && !ctx.jobPolicy.paid_allowed) return { lane: "rule", rule: "free_job_list" };
  return { lane: "seat", seats: [CLAUDE_SEAT, OPENAI_SEAT] };
}

async function recordDecision(
  db: D1Database,
  row: {
    lane: string; taskId?: string | null; employeeId?: string | null; intakeKind?: string | null;
    risk?: string | null; sensitivity?: string | null; costMode?: string | null;
    /**
     * WHICH LABEL WAS IN FORCE FOR THIS DECISION.
     *
     * Null on the exits that happen BEFORE the scan runs — a spent budget, a route that does not
     * exist — and that is honest rather than a gap: no label was in force yet. Every decision
     * downstream of the scan carries the real one, so a run that refused four of six candidates
     * can be read back without re-deriving anything.
     */
    modelAccess?: string | null;
    routeId?: string | null; chosenModelId?: string | null; outcome: string; reason: string;
    candidates: unknown;
  },
): Promise<string> {
  const id = newId("rtd");
  await db
    .prepare(
      `INSERT INTO routing_decisions
         (id, ts, lane, task_id, employee_id, intake_kind, risk, sensitivity, cost_mode,
          model_access, route_id, chosen_model_id, outcome, reason, candidates)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      id, Date.now(), row.lane, row.taskId ?? null, row.employeeId ?? null,
      row.intakeKind ?? null, row.risk ?? null, row.sensitivity ?? null, row.costMode ?? null,
      row.modelAccess ?? null, row.routeId ?? null, row.chosenModelId ?? null, row.outcome, row.reason,
      JSON.stringify(row.candidates),
    )
    .run();
  return id;
}

export async function recordUsage(
  db: D1Database,
  row: {
    lane: string; routeId: string | null; modelId: string | null; employeeId?: string | null;
    taskId?: string | null; inTokens: number; outTokens: number; costMicros: number;
    status: string; detail?: string | null; backendId?: string | null;
    /**
     * WHICH DECISION PAID FOR THIS, when it was not the budget.
     *
     * Null for almost everything, which is the point: a month's total reads as "the budget, plus
     * these three decisions" rather than as an unexplained overrun. Spend under a bypass is still
     * spend and still moves every counter — the stamp says whose authority it was, never that it
     * did not count.
     */
    bypassId?: string | null;
  },
) {
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO usage_ledger (id, ts, lane, route_id, model_id, employee_id, task_id,
                                   in_tokens, out_tokens, cost_micros, status, detail, bypass_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        newId("usg"), Date.now(), row.lane, row.routeId, row.modelId,
        row.employeeId ?? null, row.taskId ?? null, row.inTokens, row.outTokens,
        row.costMicros, row.status, row.detail ?? null, row.bypassId ?? null,
      ),
  ];

  // Only real spend moves a budget. A blocked or errored call costs nothing and
  // must not eat the day's allowance.
  //
  // SPEND ACCRUES AT EVERY LEVER POSITION, INCLUDING OPEN. Nothing refuses on
  // these numbers while the lever is open, but they are still the only record of
  // what the month cost, and a number nobody is checking is still a number she
  // needs to be able to read.
  if (row.costMicros > 0) {
    statements.push(
      db.prepare(`UPDATE budgets SET spent_micros = spent_micros + ? WHERE lane = ?`).bind(row.costMicros, row.lane),
    );
    if (row.employeeId) {
      statements.push(
        db
          .prepare(`UPDATE employees SET spent_micros_day = spent_micros_day + ? WHERE id = ?`)
          .bind(row.costMicros, row.employeeId),
      );
    }
    if (row.backendId) {
      // THE SPEND AND ITS WINDOW ARE WRITTEN TOGETHER, ALWAYS.
      //
      // The guard refuses a backend that has recorded spend and no window it
      // belongs to — correctly, because a figure with no month cannot be checked
      // against a monthly ceiling. Accruing without stamping the window would
      // therefore have taken the backend out of service on its first successful
      // call, which is the sort of self-inflicted outage that only shows up in
      // production. A lapsed window is replaced rather than added to.
      const monthStart = monthWindowStart(Date.now());
      statements.push(
        db
          .prepare(
            `UPDATE execution_backends
                SET spent_micros = CASE WHEN window_started_at IS NULL OR window_started_at < ?
                                        THEN ? ELSE spent_micros + ? END,
                    window_started_at = CASE WHEN window_started_at IS NULL OR window_started_at < ?
                                        THEN ? ELSE window_started_at END
              WHERE id = ?`,
          )
          .bind(monthStart, row.costMicros, row.costMicros, monthStart, monthStart, row.backendId),
      );
    }
  }

  await db.batch(statements);
}

interface CandidateNote {
  model_id: string;
  backend_id: string | null;
  tier: "route" | "continuity";
  stage: RouteStage | "call";
  verdict: string;
  reason: string;
  estimate_micros?: number;
  free?: boolean;
}

/**
 * Route a completion.
 *
 * THE ORDER IS THE ADDENDUM'S, §3.1, AND IS NOT NEGOTIABLE:
 *   permission and data sensitivity → required capability → availability →
 *   approved budget → then cost preference.
 *
 * Cost is last and only ORDERS the continuity tier. It cannot resurrect a
 * candidate an earlier stage refused, which is what "a cheaper route may never
 * bypass a privacy rule or a quality gate" means in code. Restricted material
 * therefore has no automatic escape to cloud when a preferred route fails: the
 * privacy stage refuses every cloud candidate the same way, and the run ends in
 * `ask_human` rather than in a quiet downgrade.
 *
 * Every exit — including every refusal — writes a `routing_decisions` row.
 */
export async function routeCompletion(env: Env, rawOpts: RouteRequest): Promise<RouteResult> {
  /*
   * ─── PRIVATE SPANS NEVER LEAVE THROUGH A CLOUD ROUTE (brains, 31 Oct 2026) ───
   *
   * LP names, fund and deal terms are wrapped `<!-- confidential -->…<!-- /confidential -->` in a
   * brain. Only her Claude seat may read them, and the Worker has no Claude seat, so EVERY message
   * is cut here, first, before a candidate is screened or a request body exists. Fail closed: an
   * unclosed mark cuts everything after it, and if any mark survived the cut the run is refused.
   * Pinned by tests/boss/brains.test.ts ("a non-Claude route never receives a confidential span").
   */
  const opts: RouteRequest = { ...rawOpts, messages: rawOpts.messages.map((m) => ({ ...m, content: stripConfidential(m.content) })) };
  if (opts.messages.some((m) => hasConfidential(m.content))) {
    throw new RoutingBlocked("A private part of a brain could not be removed, so nothing was sent", "blocked_policy",
      "Check the brain's private marks: each opening mark needs its closing one.");
  }
  const db = env.DB;
  const kind = normalizeKind(opts.kind);
  if (!kind) {
    throw new RoutingBlocked(`UNKNOWN_KIND: ${String(opts.kind)} is not a kind of work in the model plan, so nothing was sent`, "blocked_policy",
      "Pass a kind from src/shared/models/chains.json (1-5), or none for reading and sorting.");
  }
  await rollBudgetWindows(db);

  const risk = opts.risk ?? "low";
  const sensitivity = opts.sensitivity ?? "private";
  const costMode = opts.costMode ?? (await getSetting(db, "cost_mode")) ?? "NORMAL";
  const policy = costPolicy(costMode);
  const base = {
    lane: opts.lane, taskId: opts.taskId, employeeId: opts.employeeId,
    intakeKind: opts.intakeKind, risk, sensitivity, costMode, routeId: opts.routeId,
    modelAccess: DEFAULT_MODEL_ACCESS,
  };

  if (!policy.autonomousSpendAllowed) {
    await recordDecision(db, {
      ...base, outcome: "blocked_policy",
      reason: `Cost mode ${policy.id} stops autonomous spend`,
      candidates: [],
    });
    throw new RoutingBlocked(
      `Cost mode is ${policy.label}, so nothing runs on its own`,
      "blocked_policy",
      "Change the cost mode in Settings to let queued work run.",
    );
  }

  // The lane budget is the outer dollar authority and it is read, not thrown on,
  // at this point. A blocked lane still permits a route that costs literally
  // nothing — refusing free work because paid work is exhausted would be a
  // continuity system switching itself off at the moment it is needed.
  const laneBudget = await laneBudgetState(db, opts.lane);

  const empBudget = await employeeBudgetState(db, opts.employeeId);
  if (empBudget.blocked) {
    await recordDecision(db, {
      ...base, outcome: "blocked_budget",
      reason: "Employee has spent its daily allowance",
      candidates: [],
    });
    throw new RoutingBlocked(
      "This employee has spent its daily allowance",
      "blocked_budget",
      "Raise the employee's daily budget in Team, or wait for the window to roll at 00:00 UTC.",
    );
  }

  const route = await db
    .prepare(
      `SELECT id AS route_id, max_output_tokens, temperature, primary_model_id, fallback_model_id
         FROM routes WHERE id = ? AND lane = ?`,
    )
    .bind(opts.routeId, opts.lane)
    .first<RouteRow>();
  if (!route) {
    await recordDecision(db, {
      ...base, outcome: "blocked_no_model",
      reason: `Route ${opts.routeId} is not defined for the ${opts.lane} lane`,
      candidates: [],
    });
    throw new RoutingBlocked(
      `Route ${opts.routeId} is not defined for the ${opts.lane} lane`,
      "blocked_no_model",
      "Check the routes table, or point the employee at a route that exists.",
    );
  }

  const requireBenchmarkHighRisk = await getBool(db, "require_benchmark_high_risk", true);

  const ctx = {
    policy, risk, sensitivity,
    intakeKind: opts.intakeKind ?? null,
    requireBenchmarkHighRisk,
    cloudForRestrictedAllowed: opts.cloudForRestrictedAllowed ?? false,
    jobPolicy: await loadJobPolicy(db, opts.jobKey),
    isBilled: (m: ModelRow) => {
      const b = WIRING_BY_PROVIDER.get(m.provider_id)?.backendId;
      return b ? routeIsBilled(b, m.slug) : true;
    },
  };

  // Read ONCE and hand to the guard, so every candidate in one routing decision
  // is judged against the same lever and the same lane budget.
  const lever = await spendLeverState(db);
  const lane = await laneAllowance(db, opts.lane);

  /*
   * ─── THE SPEND GRADIENT ────────────────────────────────────────────────────
   *
   * Read ONCE, next to the lever, for the same reason the lever is: every candidate in one routing
   * decision must be judged against one posture. See `router/gradient.ts` for the pro-rating and
   * for the two rules it may never break — it never moves the lever, and it never touches protected
   * work.
   *
   * `appliesAt` inside `gradientState` is what keeps her hand on top: at FREE_ONLY and at OPEN this
   * returns `applies: false` and `gradientEffect` is `NO_EFFECT`, so the gradient decides behaviour
   * only in the interval BETWEEN her instructions.
   */
  const gradient = await gradientState(db, lever.position);
  const protectedWork = isProtectedWork({
    risk, sensitivity, intakeKind: opts.intakeKind ?? null,
  });
  const effect = gradientEffect(gradient, protectedWork);

  /*
   * ─── HER $75 LINE, WHICH THE LANE BUDGETS DO NOT DRAW ─────────────────────
   *
   * The two `period = 'month'` budget rows limit $75 (ops) and $10 (trading) SEPARATELY, so between
   * them they permit $85 before either hard-stops. Her ladder names one figure for the month across
   * everything, and a line nothing compares anything against is the "runs but inert" defect — so it
   * is compared here, against the same summed figure the gradient reports.
   *
   * BYPASS AVAILABLE, AND IT MOVES THE LINE RATHER THAN REMOVING IT — the same semantics as the
   * per-run ceiling above, from the same `bypassFor`, which fails closed on absent, expired,
   * revoked, malformed, future-dated and not-raised-by-the-owner.
   *
   * FREE ROUTES ARE UNAFFECTED, deliberately and consistently with every other money stop in this
   * file: the month she runs out of money must not be the month the system stops doing the work
   * that costs nothing.
   */
  const monthBypass = await bypassFor(db, "month", null);
  const monthLine = monthBypass.active ? monthBypass.active.amount_micros : GRADIENT_HARD_STOP_MICROS;
  const monthLineReached = gradient.spentMicros >= monthLine;

  /*
   * WHAT THIS MODEL HAS ACTUALLY DONE, for the cost stage only.
   *
   * Evidence belongs to §3.1's FIFTH stage and nowhere earlier: it reorders survivors and it can
   * neither make a model eligible nor refuse one. With an empty table every model is `unknown`,
   * every rank is equal, and the order collapses to the cost order that exists today — which is the
   * honest behaviour when there is no evidence, and is why this changes nothing until it has some.
   */
  const experience = await experienceFor(db, opts.intakeKind ?? null);

  const envelopeCeiling = opts.budgetMicros && opts.budgetMicros > 0 ? opts.budgetMicros : null;
  const promptChars = opts.messages.reduce((n, m) => n + m.content.length, 0);

  const declaredIds = [route.primary_model_id, route.fallback_model_id].filter(Boolean) as string[];
  const declared: ModelRow[] = [];
  const considered: CandidateNote[] = [];
  for (const id of declaredIds) {
    const m = await loadModel(db, id);
    if (m) declared.push(m);
    else {
      considered.push({
        model_id: id, backend_id: null, tier: "route", stage: "availability",
        verdict: "skipped", reason: "model or provider is disabled or missing",
      });
    }
  }

  // ── Stage 5 · COST PREFERENCE, applied to the continuity tier only. ─────────
  //
  // AND AT EQUAL COST, CAPABILITY — NOT THE ALPHABET.
  //
  // The tie-break used to be `display_name.localeCompare`, and Workers AI gives this system TWO
  // models that both cost exactly 0: "Llama 3.1 8B" and "Llama 3.3 70B". Alphabetically the 8B wins
  // every tie, the loop calls it, succeeds, and stops — so the 70B was never even SCREENED, let
  // alone rejected. `rtd_m2b0p2mdcrt61m4g` is what that produced: three candidates, no mention of
  // the 70B, and an 8-billion-parameter model answering a request to find a buyer for $1B of OpenAI
  // stock with "Classification: General Inquiry. Routing: Route to Customer Service Team."
  //
  // A tie-break is a decision. An alphabetical one was silently overruling Stage 2 — capability —
  // with a fact about spelling, for free. `general` outranks `fast` because that is what those words
  // mean, and cost is genuinely unchanged, so nothing here promotes a candidate past an earlier
  // stage: every model in this list has already survived screening on its own merits.
  /*
   * AND THE COST IT IS ORDERED BY IS THE COST THAT WILL BE CHARGED.
   *
   * `estimateCostMicros` is a list price. For a route on an included allowance nothing is charged,
   * so ordering two free routes against each other by their list prices ranks them on a number
   * neither will ever produce. That went from theoretical to live in migration 0248: both Workers AI
   * models had been priced at 0, and the moment they carried their real published rates the 8B
   * became "cheaper" than the 70B and won every tie — undoing the tie-break directly above, which
   * exists because an 8B model once answered a $1B secondary question with "Route to Customer
   * Service Team".
   *
   * `routeIsBilled` reads the same `FREE_ROUTES` constant the guard's own free-tier proof reads, so
   * there is one statement of which tiers a vendor gives away. Two free routes tie again, and a tie
   * is decided by capability.
   */
  /*
   * AND THE RECORD OUTRANKS THE PRICE.
   *
   * `experienceRank` is folded into the SAME key rather than sorted separately, so the existing
   * tie-break — capability, not the alphabet — still decides between two candidates that rank and
   * price identically. The rank is multiplied by a figure larger than any per-call estimate can
   * reach, which makes it a strict outer sort: a model PROVEN on this kind of work is preferred
   * over a cheaper one with no record, and a model with a POOR record on it is tried last.
   *
   * UNKNOWN IS NOT RANKED AS BAD, it is ranked as unproven — below proven, above poor, level with
   * every other unknown. And for PROTECTED work it may not be promoted at all: only a proven record
   * lifts a candidate, so an absence of evidence can never carry a model up the order on work that
   * matters. That is the guarantee stated as arithmetic rather than as a hope.
   */
  const effectiveOutputTokens = opts.maxOutputTokens ?? route.max_output_tokens;
  // A search run is billed per search on top of tokens; allow for a generous thirty of them.
  const searchAllowanceMicros = opts.webSearch ? 30 * WEB_SEARCH_CALL_MICROS : 0;
  const RANK_WEIGHT = 1_000_000_000;
  // Smaller than one experience step, larger than any price estimate (100,000,000 micros = $100).
  const VENDOR_WEIGHT = 100_000_000;
  // THE MODEL PLAN'S ORDER IS THE OUTERMOST KEY (4 Dec 2026): a row's lane place in its kind's chain
  // (chains.json, planOrder.mjs). Experience, vendor and price only order rows inside one lane.
  const PLAN_WEIGHT = 10 * RANK_WEIGHT;
  const laneOf = (m: ModelRow) => {
    const b = WIRING_BY_PROVIDER.get(m.provider_id)?.backendId;
    return planLaneOf(b, m.slug, !b || routeIsBilled(b, m.slug));
  };
  const continuity = orderCandidates(
    await loadContinuityModels(db, declaredIds),
    (m) => {
      const backendId = WIRING_BY_PROVIDER.get(m.provider_id)?.backendId;
      const price = backendId && !routeIsBilled(backendId, m.slug)
        ? 0
        : estimateCostMicros(m, promptChars, effectiveOutputTokens) + searchAllowanceMicros;
      const exp = experience.get(m.id);
      const promotable = protectedWork ? mayBePreferredForProtectedWork(exp) : true;
      const r = promotable ? experienceRank(exp) : Math.max(1, experienceRank(exp));
      // Billed routes only: a free route keeps its place above every paid one.
      const vendor = opts.preferStrongVendors && price > 0 ? vendorFamily(m) * VENDOR_WEIGHT : 0;
      return planPosition(kind, laneOf(m)) * PLAN_WEIGHT + r * RANK_WEIGHT + vendor + price;
    },
  );

  // THE TRADING LANE GETS NO CONTINUITY TIER. PLAN_v21 Stage 1's table says it in
  // one line — OpenRouter "may not touch the trading lane" — and the seeded row
  // does not encode it, so it is enforced here, at the only place that chooses a
  // continuity candidate. A trading route falls back to its own declared models
  // or it stops; it never quietly acquires a new vendor.
  const assembled: { model: ModelRow; tier: "route" | "continuity" }[] = [
    ...declared.map((model) => ({ model, tier: "route" as const })),
    ...(opts.lane === "trading" ? [] : continuity.map((model) => ({ model, tier: "continuity" as const }))),
  ];

  /*
   * THE CALLER'S OWN CONFINEMENT, applied before anything is screened.
   *
   * A dropped candidate is NOTED, never silently discarded. The decision log is what a person reads
   * a month later to find out why a particular model answered, and "it was not on the approved
   * backend" is exactly the kind of answer that has to be findable rather than inferred from an
   * absence.
   */
  const confinedTo = opts.onlyProviderId ?? (opts.webSearch ? "prv_openai" : null);
  // What the free tier remembers about this kind of job (experience.ts `freeMemory`): the candidate
  // that last completed it goes first among the free continuity candidates.
  const memory = await freeMemory(db, opts.intakeKind ?? null);
  const isFreeRow = (m: ModelRow) => { const b = WIRING_BY_PROVIDER.get(m.provider_id)?.backendId; return Boolean(b) && !routeIsBilled(b!, m.slug); };
  const winnerAt = memory.lastWinner ? assembled.findIndex((c) => c.tier === "continuity" && c.model.id === memory.lastWinner && isFreeRow(c.model)) : -1;
  // Inside its own plan lane only: the last winner never jumps a lane the plan puts before it.
  const winnerLane = winnerAt >= 0 ? laneOf(assembled[winnerAt]!.model) : null;
  const firstFreeAt = assembled.findIndex((c) => c.tier === "continuity" && isFreeRow(c.model) && laneOf(c.model) === winnerLane);
  if (winnerAt > firstFreeAt && firstFreeAt >= 0) assembled.splice(firstFreeAt, 0, ...assembled.splice(winnerAt, 1));
  // A grounded search passes over the models that refused grounding since today's reset (experience.ts).
  const groundingOut = opts.webSearch ? await groundingOutToday(db) : new Set<string>();
  const ordered = assembled.filter(({ model, tier }) => {
    if (opts.onlyModelId && model.id !== opts.onlyModelId) return false;
    if (groundingOut.has(model.id)) {
      considered.push({
        model_id: model.id, backend_id: WIRING_BY_PROVIDER.get(model.provider_id)?.backendId ?? null,
        tier, stage: "availability", verdict: "skipped",
        reason: "this model refused a grounded search earlier today (out of allowance); it is asked again after the daily reset",
      });
      return false;
    }
    if (!confinedTo || model.provider_id === confinedTo) return true;
    considered.push({
      model_id: model.id,
      backend_id: WIRING_BY_PROVIDER.get(model.provider_id)?.backendId ?? null,
      tier, stage: "privacy", verdict: "skipped",
      reason: `this run is confined to ${confinedTo} and this model is on ${model.provider_id}`,
    });
    return false;
  });

  let approvable = false;
  let lastError: Error | null = null;
  let attemptedCall = false;
  /*
   * WHEN THE WALK BEGAN. Every rung's deadline is measured from here, not from its own start, so
   * fourteen well-behaved-but-slow attempts cannot add up past the chain budget. See deadlines.ts.
   */
  const chainStartedAt = Date.now();
  let budgetRefusal: { message: string; remedy: string } | null = null;
  // The hop limit caps how many BACKENDS a run may call. It deliberately does not
  // cap how many models are screened: in a cheap cost mode the eligible model is
  // often further down the list, and refusing to look at it would block work the
  // mode was meant to allow.
  let hops = 0;
  let freeHops = 0;


  /*
   * ─── THE PER-RUN CEILING, AND THE ONE WAY OVER IT ──────────────────────────
   *
   * `budgets` covers a day and a month and nothing smaller, so until now a single runaway call
   * could take a third of the ops day before the daily cap noticed — and the daily cap would then
   * report the damage rather than prevent it. $0.75 by default (0250), matching the sibling repo
   * and matching the trading lane's whole daily budget.
   *
   * THE DEFAULT IS PASSED TO `getNumber`, so an absent or hand-edited row holds the cap rather than
   * removing it. A setting that cannot be read is not permission.
   *
   * A BYPASS MOVES THIS CEILING; IT NEVER REMOVES IT. `bypassFor` returns null for absent, expired,
   * revoked, malformed, future-dated, or raised-by-anyone-but-the-owner — every one of which leaves
   * the cap exactly where it was.
   */
  const perRunCapDefault = await getNumber(db, "per_run_cap_micros", 750_000);
  const perRunBypass = await bypassFor(db, "per_run", null);
  const perRunCap = perRunBypass.active ? perRunBypass.active.amount_micros : perRunCapDefault;
  let bypassUsed: BypassRow | null = null;
  /*
   * THE COLLISION SHE DECIDED: AT FREE_ONLY, PAID WORK FAILS LOUDLY.
   *
   * Her words: work that needs a paid model must stop and say so, naming the work and the lever —
   * never quietly substitute a weaker one. She knows this can stop her morning brief; that is
   * intended. `leverRefusedPaid` remembers that the lever, and not availability or capability, is
   * what removed a candidate, so the stop below can tell her which of the three it was.
   */
  let leverRefusedPaid = false;
  let freeOnlyStop: { message: string; hint: string } | null = null;

  for (const { model, tier } of ordered) {
    const def = WIRING_BY_PROVIDER.get(model.provider_id);
    const backendId = def?.backendId ?? null;

    const note = (stage: CandidateNote["stage"], verdict: string, reason: string, extra: Partial<CandidateNote> = {}) => {
      considered.push({ model_id: model.id, backend_id: backendId, tier, stage, verdict, reason, ...extra });
    };

    // ── Stages 1–2 · privacy and sensitivity, then capability. ───────────────
    const verdict = evaluateModel(model, ctx);
    if (!verdict.eligible) {
      note(verdict.stage ?? "capability", "rejected", verdict.reason);
      if (verdict.approvable) approvable = true;
      continue;
    }

    // ── Stages 3–4 · AVAILABILITY, then APPROVED BUDGET ──────────────────────
    //
    // DELEGATED, NOT REIMPLEMENTED. `backends/guard.ts` is the one place this
    // system decides whether a backend may run something: it owns the enabled
    // check, the credential presence, the free-tier proof, the spend lever and
    // the min(lane, ceiling) arithmetic. Repeating any of that here would create
    // a second opinion about whether a call is affordable, and the two would
    // eventually disagree in the direction of spending money.
    if (!def) {
      note("availability", "skipped", `provider ${model.provider_id} has no registered execution backend`);
      continue;
    }
    // The SAME output limit the call will send, plus what a search run may add, so the lever, the
    // ceilings and the per-run cap are all checked against what this call can actually cost.
    const estimate = estimateCostMicros(model, promptChars, effectiveOutputTokens) + searchAllowanceMicros;
    const verdictBackend = await checkBackend(env, def.backendId, backendKindFor(opts.intakeKind), {
      model: model.slug,
      sensitivity: sensitivity as never,
      cloudForRestrictedAllowed: opts.cloudForRestrictedAllowed ?? false,
      estimatedCostMicros: estimate,
      laneBudget: lane,
      lever,
      costMode,
    });

    if (verdictBackend.refused) {
      const refusal = verdictBackend as Refusal;
      const budgetShaped = BUDGET_REFUSAL_CODES.has(refusal.code);
      note(budgetShaped ? "budget" : refusal.approvable ? "privacy" : "availability", "rejected", refusal.sentence, {
        estimate_micros: estimate,
      });
      if (refusal.approvable) approvable = true;
      if (refusal.code === "lever_free_only") leverRefusedPaid = true;
      if (budgetShaped) budgetRefusal = { message: refusal.sentence, remedy: refusal.sentence };
      continue;
    }

    const free = verdictBackend.cost_basis.free;
    const backendName = def.providerName;
    if (opts.freeOnly && !free) {
      note("budget", "rejected", `${model.display_name} costs money and this run is $0 only.`, { estimate_micros: estimate, free });
      continue;
    }
    if (free && memory.failedTwice.has(model.id)) {
      note("availability", "skipped", `this free candidate failed its last two ${opts.intakeKind} jobs, so this kind of job moves to the next candidate; it is tried again after a week or one good run`);
      continue;
    }

    /*
     * ─── AT FREE_ONLY, A PROTECTED JOB DOES NOT QUIETLY TAKE THE FREE SEAT ───
     *
     * The guard has already refused every paid candidate with `lever_free_only`. Without this, the
     * loop would carry straight on to the next candidate, find a free Workers AI model, and answer
     * — which is the exact substitution she ruled out: the work that mattered gets a weaker model
     * and nothing anywhere says a downgrade happened.
     *
     * IT ONLY FIRES WHEN THE LEVER ACTUALLY REMOVED SOMETHING. A protected route whose own primary
     * model is free was never downgraded by anything and runs normally; this is not "protected work
     * may not use free models", it is "protected work is not silently MOVED to one by the lever".
     */
    if (lever.position === "FREE_ONLY" && protectedWork && free && leverRefusedPaid) {
      const what = opts.taskId ? `Task ${opts.taskId}` : `This ${opts.lane} ${opts.intakeKind ?? "run"}`;
      const sentence =
        `${what} is protected work (risk ${risk}, sensitivity ${sensitivity}` +
        `${opts.intakeKind ? `, ${opts.intakeKind}` : ""}) and the model its route calls for costs money, but the ` +
        `spend lever is at FREE_ONLY. It stops here rather than running on ${model.display_name}, which is a ` +
        `weaker model than this work asked for. Nothing was substituted.`;
      note("budget", "rejected", sentence, { estimate_micros: estimate, free });
      freeOnlyStop = { message: sentence, hint: lever.remedy };
      break;
    }

    /*
     * ─── HER $75 MONTH LINE ──────────────────────────────────────────────────
     *
     * Protected work is NOT exempt from this one, and that is the difference between the gradient
     * and the hard stop. The gradient is a preference and protected work is carved out of it; $75
     * is money that is gone, and no class of work can spend money that is not there. What protected
     * work gets is a bypass she can raise, which is a decision rather than a downgrade.
     */
    if (monthLineReached && !free) {
      const sentence =
        `This month has cost ${formatMicros(gradient.spentMicros)}, at or past the ` +
        `${formatMicros(monthLine)} line${monthBypass.active ? " you raised a bypass to" : ""}. ` +
        `${model.display_name} charges for this call, so it stops. Free routes keep running.`;
      note("budget", "rejected", sentence, { estimate_micros: estimate, free });
      budgetRefusal = {
        message: sentence,
        remedy: monthBypass.active
          ? `A month bypass is already in force at ${formatMicros(monthLine)} and the month is past even that. ` +
            `Raise a larger one, or let it stop until the window rolls.`
          : `Raise a month bypass naming an amount, a reason and an expiry, or let it stop until the month rolls.`,
      };
      continue;
    }

    /*
     * ─── THE GRADIENT, APPLIED TO ORDINARY WORK ONLY ─────────────────────────
     *
     * `effect` is `NO_EFFECT` for protected work and at every lever position but MODERATE, so this
     * branch is unreachable for either — the guarantee is upstream in `gradientEffect`, not in the
     * shape of this `if`. At the cautious rung ordinary work runs free-first and paid routes are
     * held for protected work; at the cheaper rung it declines to spend on a frontier model.
     */
    if (!free && effect.paidForProtectedOnly) {
      note("budget", "rejected",
        `${effect.reason} ${model.display_name} charges for this call, so it is held back and a free route is ` +
        `used instead. This is ordinary work; protected work is unaffected.`,
        { estimate_micros: estimate, free });
      budgetRefusal = {
        message: effect.reason,
        remedy:
          `The gradient tightened on its own because the month is running hot. Spend less, or raise the ops ` +
          `month budget, or move the spend lever to OPEN — it is your hand and it wins.`,
      };
      continue;
    }
    if (!free && !effect.allowFrontierForOrdinaryWork && model.capability_tier === "frontier") {
      note("budget", "rejected",
        `${effect.reason} ${model.display_name} is a frontier model and this is ordinary work.`,
        { estimate_micros: estimate, free });
      continue;
    }

    const cred = adapterCredential(env, def);
    if (!cred.available) {
      // The guard already checks that the credential EXISTS; this is the value
      // itself, and a disagreement between the two is worth surfacing rather
      // than crashing inside an adapter.
      note("availability", "skipped", cred.detail);
      lastError = new Error(cred.detail);
      continue;
    }

    const breaker = await breakerState(db, def.backendId);
    if (breaker.open) {
      note(
        "availability", "skipped",
        `circuit breaker is open for ${backendName} until ${new Date(breaker.opensAgainAt ?? 0).toISOString()}: ${breaker.reason ?? "repeated failures"}`,
      );
      continue;
    }

    /*
     * ─── THE PER-RUN CEILING, ENFORCED ────────────────────────────────────────
     *
     * Checked on the ESTIMATE, before the call, which is the only moment it can do anything. It is
     * deliberately AFTER the guard: the guard owns the lane, the lever and the backend sub-cap, and
     * a run that a dollar authority has already refused should be refused in those words rather
     * than in these.
     *
     * A FREE ROUTE IS STILL CHECKED. That looks odd and is correct: `estimate` is now a real figure
     * for Workers AI (0248 priced it), and "free" here means "inside an allowance a Worker cannot
     * measure". A generation large enough to breach a per-run ceiling is large enough to be worth
     * her deciding on, whether or not today's allowance happens to absorb it.
     *
     * AND IT PREDICTS. `predictSpend` builds the sentence that names the task, the cap and the
     * shortfall — her request was to learn a task will exceed a cap BEFORE it stops, so the refusal
     * carries the prediction rather than a bare "blocked".
     */
    /*
     * AND THE PER-RUN CEILING TIGHTENS CONTINUOUSLY, WHICH IS THE GRADIENT'S ACTUAL SHAPE.
     *
     * The three band names are a summary for a person to read. `perRunFactor` is the mechanism: it
     * slides from 1.0 to 0.2 with no step in it, so there is no single dollar at which behaviour
     * jumps. PROTECTED WORK'S FACTOR IS ALWAYS EXACTLY 1 — `gradientEffect` returns before any band
     * is read — so this line cannot narrow a protected run's ceiling by a single micro.
     */
    const effectivePerRunCap = Math.max(0, Math.floor(perRunCap * effect.perRunFactor));
    if (estimate > effectivePerRunCap) {
      const prediction = predictSpend({
        what: opts.taskId ? `task ${opts.taskId}` : `${opts.lane} run on ${model.display_name}`,
        estimateMicros: estimate,
        perRunCapMicros: effectivePerRunCap,
        dayRemainingMicros: lane.remaining_micros,
        monthRemainingMicros: null,
      });
      note("budget", "rejected", prediction.sentence, { estimate_micros: estimate, free });
      budgetRefusal = {
        message: prediction.sentence,
        remedy: perRunBypass.active
          ? `A per-run bypass is already in force at ${formatMicros(perRunCap)} and this is over even that. ` +
            `Raise a larger one, or split the work.`
          : `Raise a per-run bypass naming an amount, a reason and an expiry, or split the work into ` +
            `smaller runs. The per-run ceiling is ${formatMicros(perRunCap)}.`,
      };
      await logEvent(db, {
        level: "warn", scope: "router", event: "per_run_cap_would_be_breached", lane: opts.lane,
        entityId: opts.taskId ?? null,
        detail: {
          model_id: model.id, estimate_micros: estimate, cap_micros: effectivePerRunCap,
          declared_cap_micros: perRunCap, gradient_factor: effect.perRunFactor,
          gradient_band: gradient.band, protected_work: protectedWork,
          over_by_micros: estimate - effectivePerRunCap, bypass_id: perRunBypass.active?.id ?? null,
        },
      });
      continue;
    }

    // Spend that ran under a bypass is stamped, so a month reads as "the budget, plus these
    // decisions". Recorded when the CALL is made, not when the bypass is read, so a bypass that
    // existed and was never needed leaves no trace in the ledger.
    if (perRunBypass.active && estimate > perRunCapDefault) bypassUsed = perRunBypass.active;

    // The task's permission envelope binds on top of everything the guard said.
    // It is what a human granted THIS piece of work, not a spending preference.
    if (envelopeCeiling !== null && estimate > envelopeCeiling) {
      const sentence =
        `estimated ${formatMicros(estimate)} exceeds the ${formatMicros(envelopeCeiling)} this task's ` +
        `permission envelope allows`;
      note("budget", "rejected", sentence, { estimate_micros: estimate, free });
      budgetRefusal = { message: sentence, remedy: "Raise the task's envelope budget, or approve the spend." };
      continue;
    }

    // A FREE ROUTE DOES NOT CONSUME A FALLBACK HOP.
    //
    // The cost mode's hop limit exists to bound how much a single run may SPEND
    // trying again. A route that costs nothing spends nothing, so counting it
    // against that limit would switch off the continuity tier at exactly the
    // moment the paid tier has used the budget up — the failure the free tier
    // exists to cover. Free attempts are still bounded, by their own limit.
    if (free) {
      if (freeHops >= MAX_FREE_HOPS) {
        note("availability", "skipped", `already tried ${MAX_FREE_HOPS} free routes on this run`);
        break;
      }
      freeHops++;
    } else {
      if (hops > policy.maxFallbackHops) {
        note(
          "availability", "skipped",
          `cost mode ${policy.id} allows ${policy.maxFallbackHops} paid fallback hop(s), already used`,
        );
        break;
      }
      hops++;
    }
    /*
     * ── THE WHOLE WALK IS BOUNDED, NOT JUST EACH CALL ──────────────────────
     *
     * Before 18 September 2026 nothing on this path had a deadline of any kind — no AbortSignal, no
     * race around the AI binding, nothing. The ladder made that arithmetic much worse: up to ten
     * free attempts plus four paid ones, each retryable, none bounded. The worst case was not a long
     * wait, it had no upper bound, and what she experiences as "nothing is happening" is exactly the
     * complaint that started the day.
     *
     * A DOOMED CALL IS NOT STARTED. If what remains of the budget cannot hold an attempt, the walk
     * ends here with a sentence saying so, rather than beginning a call the budget guarantees will
     * be cut off — which would spend her money and her time on an answer that cannot arrive.
     */
    const attemptBudgetMs = nextAttemptDeadlineMs(chainStartedAt, Date.now(), opts.webSearch ? RESEARCH_ATTEMPT_DEADLINE_MS : ATTEMPT_DEADLINE_MS);
    if (attemptBudgetMs === null) {
      note(
        "availability", "skipped",
        `this run has spent its ${Math.round(CHAIN_BUDGET_MS / 1000)}s budget walking the ladder; ` +
        `no further rung was tried`,
      );
      break;
    }

    // PRIVATE WORK REACHES A MODEL THAT TRAINS ON PROMPTS ONLY WITH NAMES MASKED (rule private-data-routes). The names
    // go back into the answer below. A search run is left alone: the name is often the thing being looked up.
    let masked: MaskedMessages | null = null;
    if (sensitivity !== "public" && sensitivity !== "internal" && !isPrivateModelRoute(model.data_use) && opts.webSearch !== true) {
      try { masked = await maskMessages(opts.messages); } catch {
        note("privacy", "skipped", "the names in this private work could not be masked, so this model was not asked");
        continue;
      }
    }

    attemptedCall = true;

    // Bounded retries: the same backend is tried again ONLY for an error the
    // provider itself marked as temporary. A 400 or a 500 fails identically on a
    // second call and spending a retry on it only delays the fallback.
    let called: { text: string; inTokens: number; outTokens: number; sources?: { title: string; url: string }[]; supports?: { start: number; end: number; sources: number[] }[]; extraCostMicros?: number } | null = null;
    let attempt = 0;
    let attemptError: Error | null = null;
    while (attempt < MAX_ATTEMPTS_PER_BACKEND) {
      attempt++;
      try {
        called = await def.adapter.complete(
          {
            modelSlug: model.slug,
            // A free model never reads a number shaped like an SSN, card or account (blankNumbers.mjs).
            messages: masked ? masked.messages : free ? opts.messages.map((m) => ({ ...m, content: blankNumbers(m.content) })) : opts.messages,
            maxOutputTokens: effectiveOutputTokens,
            temperature: route.temperature,
            webSearch: opts.webSearch === true,
            // Honor the vendor data-use setting recorded for this model.
            requireNoTraining: isPrivateModelRoute(model.data_use),
            /*
             * NEVER LONGER THAN WHAT IS LEFT OF THE CHAIN. `ATTEMPT_DEADLINE_MS` is the ceiling for
             * one call; a run already most of the way through its budget gets the smaller figure, so
             * the last attempt cannot overrun the bound that the whole thing exists to keep.
             */
            signal: AbortSignal.timeout(attemptBudgetMs),
          },
          { baseUrl: model.base_url, apiKey: cred.apiKey, ai: cred.ai, claudeApiLedger: { db, source: "worker", caller: `${opts.lane}:${opts.routeId}` } },
        );
        if (masked) called = { ...called, text: masked.restore(called.text) };
        attemptError = null;
        break;
      } catch (err) {
        attemptError = err as Error;
        const retryable = err instanceof ProviderCallError && err.retryable;
        if (!retryable || attempt >= MAX_ATTEMPTS_PER_BACKEND) break;
        note("call", "retried", `attempt ${attempt} failed and is retryable: ${attemptError.message.slice(0, 200)}`);
      }
    }

    // A FREE ANSWER THAT FAILS THE JOB'S OWN CHECK IS A FAILED CALL, so the walk moves on.
    const unusable = called && !attemptError && free
      ? (opts.accept?.(called.text) ?? null)
      : null;
    if (unusable) attemptError = new Error(`the answer failed this job's check: ${unusable}`);
    // The free tier's memory: this candidate failed this kind of job. Out of allowance (429) is a
    // note and a move to the next candidate, never a failure.
    const failedStatus = attemptError instanceof ProviderCallError ? attemptError.status : null;
    // The model itself is gone: dropped for good. Grounding refused for today: passed over until the reset.
    const retired = Boolean(attemptError) && modelIsRetired(failedStatus, attemptError!.message);
    // A named short wait is a per-minute throttle, not a spent day.
    const groundingCapped = Boolean(attemptError) && free && opts.webSearch === true && failedStatus === 429 && !/\[quota: retry in \d+s\]/.test(attemptError!.message);
    if (retired) await retireModel(db, model.id, attemptError!.message);
    if (groundingCapped) await groundingRefused(db, model.id, opts.lane, opts.taskId ?? null, attemptError!.message);
    if (free && attemptError && !retired && !(attemptError instanceof ProviderCallError && attemptError.status === 429)) {
      await recordOutcome(db, {
        taskKind: opts.intakeKind ?? null, modelId: model.id, outcome: "rejected", source: "router",
        lane: opts.lane, taskId: opts.taskId ?? null, note: attemptError.message.slice(0, 300),
      });
    }

    if (!called || attemptError) {
      lastError = attemptError ?? new Error("provider returned nothing");
      // An answer that failed the job's check says nothing about the provider being down: the
      // breaker, which closes a whole provider, counts real call failures only.
      // Nor does a retired model or one model's grounding allowance: the provider is up, the next model is asked.
      const state = unusable || retired || groundingCapped ? { open: false } : await recordFailure(db, def.backendId, lastError.message);
      note(
        "call", "failed",
        `${lastError.message.slice(0, 240)}${state.open ? " — circuit breaker opened" : ""}`,
      );
      await recordUsage(db, {
        lane: opts.lane, routeId: route.route_id, modelId: model.id, backendId: def.backendId,
        employeeId: opts.employeeId, taskId: opts.taskId,
        inTokens: 0, outTokens: 0, costMicros: 0, status: "error",
        detail: lastError.message.slice(0, 500),
      });
      await logEvent(db, {
        level: "warn", scope: "router", event: "model_call_failed", lane: opts.lane,
        entityId: opts.taskId ?? null,
        detail: {
          model_id: model.id, backend_id: def.backendId, attempts: attempt,
          breaker_open: state.open, message: lastError.message,
        },
      });
      continue;
    }

    const costMicros = free
      ? 0
      : Math.round(
          (called.inTokens / 1000) * model.in_micros_1k + (called.outTokens / 1000) * model.out_micros_1k + (called.extraCostMicros ?? 0),
        );

    await recordSuccess(db, def.backendId);
    await recordUsage(db, {
      lane: opts.lane, routeId: route.route_id, modelId: model.id, backendId: def.backendId,
      employeeId: opts.employeeId, taskId: opts.taskId,
      inTokens: called.inTokens, outTokens: called.outTokens, costMicros, status: "ok",
      bypassId: bypassUsed?.id ?? null,
      detail: free
        ? `Free route on ${backendName}. ${verdictBackend.cost_basis.basis} ` +
          `A Worker cannot read how much of an included allowance is left, so $0 here is the tier's price and not a measurement.`
        : null,
    });

    note("cost", "used", "completed", { estimate_micros: estimate, free });

    /*
     * THE EVIDENCE ROW, WRITTEN AT THE MOMENT IT IS KNOWN.
     *
     * `source: "router"` and not "human", and the distinction is load-bearing: this records that the
     * call RETURNED, which is not the same as the work having stood. `router/experience.ts` will
     * never call a model proven on rows of this kind alone. It is the denominator; a person deciding
     * an approval is the numerator.
     */
    await recordOutcome(db, {
      taskKind: opts.intakeKind ?? null, modelId: model.id, outcome: "succeeded", source: "router",
      lane: opts.lane, taskId: opts.taskId ?? null,
      note: `completed on ${backendName}${free ? " (free route)" : ""}`,
    });

    const isPrimary = model.id === route.primary_model_id;
    const degraded = !isPrimary;
    const degradedReason = degraded ? firstRefusalReason(considered, model.id) : null;
    const notice = degraded
      ? `Degraded run: ${model.display_name} on ${backendName} produced this, not the route's ` +
        `primary model. ${degradedReason ?? "The primary did not run."} A continuity route is not a ` +
        `promise of equal quality — read this the way you would read a draft from a stand-in.`
      : null;

    const decisionId = await recordDecision(db, {
      ...base, chosenModelId: model.id,
      outcome: !degraded ? "routed" : tier === "route" ? "fallback" : "degraded",
      reason: !degraded
        ? "primary model accepted the work"
        : `${tier === "route" ? "route fallback" : "continuity backend"} ran this: ${degradedReason ?? "primary unavailable"}`,
      candidates: considered,
    });

    if (degraded) {
      await logEvent(db, {
        level: "warn", scope: "router", event: "degraded_route", lane: opts.lane,
        entityId: opts.taskId ?? null,
        detail: { model_id: model.id, backend_id: def.backendId, tier, reason: degradedReason, free },
      });
    }

    return {
      text: called.text,
      costMicros,
      modelId: model.id,
      modelName: degraded
        ? `${model.display_name} — DEGRADED TIER via ${backendName}`
        : model.display_name,
      modelDisplayName: model.display_name,
      providerId: model.provider_id,
      sources: called.sources,
      supports: called.supports,
      usedFallback: degraded,
      decisionId,
      backendId: def.backendId,
      backendName,
      degraded,
      degradedReason,
      notice,
      freeTier: free,
    };
  }

  // ── Nothing ran. Say precisely why, in the order §3.1 asks the question in. ──
  const outcome = approvable
    ? "ask_human"
    : attemptedCall
      ? "provider_failed"
      : freeOnlyStop || budgetRefusal
        ? "blocked_budget"
        : "blocked_no_model";

  await recordDecision(db, {
    ...base, outcome,
    reason: approvable
      ? "restricted content and no permitted private route"
      : freeOnlyStop && !attemptedCall
        ? freeOnlyStop.message.slice(0, 300)
      : budgetRefusal && !attemptedCall
        ? budgetRefusal.message.slice(0, 300)
        : lastError
          ? lastError.message.slice(0, 300)
          // THE ROW SAYS THE SAME THING THE REFUSAL SAYS. A decision log that is vaguer than the
          // error it explains is the thing the error was telling her to go and read.
          : (theWall(considered)?.sentence ?? "no model on this route satisfied policy").slice(0, 300),
    candidates: considered,
  });

  // PRIVACY BEFORE CONTINUITY. Restricted material does not escape to cloud
  // because a preferred route failed; it stops here and asks.
  if (approvable) {
    throw new RoutingBlocked(
      "This task holds restricted content and no private model is available",
      "ask_human",
      "Approve the routing card to let it run on a cloud model once, or register a local model.",
      true,
    );
  }

  // A model was eligible and the call itself failed: worth retrying.
  if (attemptedCall && lastError) {
    throw new ProviderFailure(
      `Every model on this route failed: ${lastError.message}`,
      "The provider may be down. The queue will retry; check Diagnostics if it keeps failing.",
    );
  }

  /*
   * FAIL LOUDLY, AND BEFORE THE GENERIC MONEY REFUSAL.
   *
   * A `BudgetExceeded` becomes a spend-approval card, which is the right end for "the lane ran out".
   * This is a different thing and must not be dressed as that one: the money exists, she has said
   * not to spend it, and the answer is her lever — not an approval that would quietly authorise a
   * downgrade she has already ruled out. So it is a policy refusal, terminal, naming the work and
   * the lever.
   */
  if (freeOnlyStop) {
    throw new RoutingBlocked(freeOnlyStop.message, "blocked_budget", freeOnlyStop.hint);
  }

  /*
   * THE JOB SAID WHAT HAPPENS WHEN NO MODEL FITS (model_job_policies, 4 Nov 2026). `stop`: a named
   * stop she sees, never a weaker model's output. `skip`: the job sits this run out.
   */
  if (ctx.jobPolicy) {
    const jp = ctx.jobPolicy;
    if (jp.on_no_model === "stop") {
      throw new RoutingBlocked(
        `NAMED STOP [NO_MODEL_FOR_JOB] No model allowed for ${jp.label} could run, so nothing was written.`,
        "blocked_no_model",
        `Open Settings → Models for each job and widen the list for ${jp.label}, or wait for a model on it to be free again.`,
      );
    }
    throw new RoutingBlocked(
      `${jp.label} was skipped this time: no model on its list could run.`,
      "skipped_by_job",
      `Settings → Models for each job sets which models ${jp.label} may use.`,
    );
  }

  if (budgetRefusal) {
    throw new BudgetExceeded(
      opts.lane,
      laneBudget.blockedPeriod ?? "month",
      budgetRefusal.message,
      budgetRefusal.remedy,
    );
  }

  if (laneBudget.blocked) {
    throw new BudgetExceeded(opts.lane, laneBudget.blockedPeriod ?? "day");
  }

  /*
   * A CONFINED RUN THAT FOUND NOTHING SAYS SO IN THOSE WORDS. Told only that "no model satisfied
   * policy", a reader would go looking through privacy and budget for a refusal that never
   * happened — the candidates were removed a stage earlier, by the caller's own promise.
   */
  if (confinedTo && !ordered.length) {
    throw new RoutingBlocked(
      `Nothing is available on ${confinedTo}, which is the only provider this run was allowed to use`,
      "blocked_no_model",
      "Provision or enable a model on that backend, or approve a different one. Nothing was tried elsewhere on purpose.",
    );
  }

  /*
   * ─── A RED LIGHT CARRIES ITS REMEDY ───────────────────────────────────────
   *
   * "No model on this route satisfied policy", with "check the routing decision" as the hint, is a
   * failure that makes her go and read a JSON column to find out what happened. `tsk_m2bk7zfffhjatvsf`
   * is what that looks like on her desk: a `failed` task with a sentence that could mean privacy,
   * capability, availability, budget or an outage.
   *
   * It was none of those individually — it was ONE fact, true of all four candidates at once:
   *
   *     mdl_kimi_k2        availability   Fireworks is registered, not enabled
   *     mdl_qwen_fast      capability     model is cleared to low risk, task is medium
   *     mdl_cf_llama33_70b capability     model is cleared to low risk, task is medium
   *     mdl_cf_llama31_8b  capability     model is cleared to low risk, task is medium
   *
   * Every model in this system carries `max_risk = 'low'`, so nothing classified `medium` can route
   * at all. That is a real ceiling and it is the OWNER'S to lift — raising a model's risk clearance
   * is a promotion, and §3.1 says a promotion needs benchmark evidence and an approved card, not a
   * quiet UPDATE by whoever hit the wall first. So this does not widen anything. It states the wall,
   * in one sentence, with the decision that would move it.
   */
  const wall = theWall(considered);
  throw new RoutingBlocked(
    lastError ? `No model could run this: ${lastError.message}` : wall?.sentence ?? "No model on this route satisfied policy",
    "blocked_no_model",
    wall?.remedy ?? "Check the routing decision for why each model was refused.",
  );
}

/**
 * ─── A RED LIGHT CARRIES ITS REMEDY ─────────────────────────────────────────
 *
 * "No model on this route satisfied policy", with "check the routing decision" as the hint, is a
 * failure that makes her go and read a JSON column to find out what happened. `tsk_m2bk7zfffhjatvsf`
 * is what that looks like on her desk: a `failed` task carrying a sentence that could mean privacy,
 * capability, availability, budget or a provider outage.
 *
 * It meant ONE thing, true of three of the four candidates:
 *
 *     mdl_kimi_k2        availability   Fireworks is registered, not enabled
 *     mdl_qwen_fast      capability     model is cleared to low risk, task is medium
 *     mdl_cf_llama33_70b capability     model is cleared to low risk, task is medium
 *     mdl_cf_llama31_8b  capability     model is cleared to low risk, task is medium
 *
 * THE LARGEST GROUP, NOT A UNANIMOUS ONE. The first version of this required every rejection to
 * share a stage and a reason, and on the real decision it fired on nothing — one Fireworks model
 * refused for a different reason was enough to silence it. A wall three candidates out of four hit
 * is the wall, and saying "3 of 4" is more honest than saying nothing.
 *
 * IT WIDENS NOTHING. Raising a model's risk clearance is a PROMOTION, and §3.1 requires benchmark
 * evidence and an approved card — not a quiet UPDATE by whoever hit the wall first. So this states
 * the wall and names the decision that would move it; the decision stays the owner's.
 */
export function theWall(considered: CandidateNote[]): { sentence: string; remedy: string } | null {
  const rejected = considered.filter((c) => c.verdict === "rejected");
  if (rejected.length === 0) return null;

  const groups = new Map<string, { stage: string; reason: string; n: number }>();
  for (const c of rejected) {
    const key = `${c.stage}|${c.reason}`;
    const g = groups.get(key) ?? { stage: String(c.stage), reason: c.reason, n: 0 };
    g.n += 1;
    groups.set(key, g);
  }
  const biggest = [...groups.values()].sort((a, b) => b.n - a.n)[0]!;

  const REMEDY: Record<string, string> = {
    capability:
      "The models here are not cleared for work at this risk. Either this task is not really that "
      + "risky — reclassify it — or a model needs a risk promotion, which takes a benchmark and an "
      + "approved card. Nothing widens a risk ceiling on its own.",
    availability:
      "The backends that could take this are not commissioned. Enable one in Systems -> Backends, or "
      + "provision a model on one that is already enabled.",
    budget: "Raise the ceiling for this lane, or wait for the window to roll.",
    privacy: "Approve the routing card to let it run once, or register a model that may hold this.",
  };

  return {
    sentence: `No model on this route satisfied policy: ${biggest.n} of ${rejected.length} `
      + `refused at ${biggest.stage} — ${biggest.reason}`,
    remedy: REMEDY[biggest.stage] ?? "Check the routing decision for why each model was refused.",
  };
}

/** Why the primary did not run, in the words already recorded for it. */
function firstRefusalReason(considered: CandidateNote[], chosenId: string): string | null {
  const first = considered.find((c) => c.model_id !== chosenId && c.verdict !== "used" && c.verdict !== "retried");
  return first ? `${first.reason}.` : null;
}

/**
 * Take a backend out of service deliberately — a cost-limit breach or a policy
 * change, both named by §3.1 as breaker triggers alongside outage.
 */
export async function tripBackend(db: D1Database, backendId: string, reason: string): Promise<void> {
  await trip(db, backendId, reason);
  await logEvent(db, {
    level: "warn", scope: "router", event: "breaker_tripped", entityId: backendId,
    detail: { reason },
  });
}
