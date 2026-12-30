import { orderCandidates, vendorFamily } from "@shared/boss/router/candidateOrder.mjs";
import { CHAINS } from "../../../shared/models/chains.mjs";
import { holdWords, isPlanSpent } from "../backends/spent";
import { ANTIGRAVITY_SEAT } from "./seatOrder";

/**
 * THE LADDER THE EXECUTIVE BRIEFING WALKS: HER $0 PLAN SEATS, AND NOTHING BELOW THEM.
 *
 * ─── The owner's question, 19 September 2026 ──────────────────────────────
 *
 *   "the Boss OS briefing is run using my two $0 lanes first, right — Claude and OpenAI? The ladder
 *    is working?"
 *
 * THE HONEST ANSWER BEFORE THIS FILE WAS NO. The duty row carried `backend_id: "bk_claude_code"`
 * and `queue/consumer.ts` dispatched to that one backend and stopped: a refusal from the guard
 * (ceiling spent, backend disabled) FAILED the task with "Change the backend on the duty", and a run
 * parked for `bk_claude_code` could be claimed only by the Claude Code seat — `/claim` filters on
 * `r.backend_id = ?`. `bk_codex` was enabled on 17 September, priced, proven with a real generation
 * (PR #25) and could never be reached by this duty by any path. Second on the ladder in the
 * documentation; unreachable in the code.
 *
 * ─── What this module is ───────────────────────────────────────────────────
 *
 * ONE ordered list, built from the rows the router already reads, that three places consume:
 *
 *   · `materialise.ts` stamps `backend_ladder` on the task from `BRIEFING_SEATS`, so the consumer
 *     walks the seats in order and stops by name when every one refuses;
 *   · `/claim` lets a seat take a run parked for an EARLIER seat on the same ladder when the Mac
 *     reports that earlier seat cannot authenticate;
 *   · `scripts/ops/briefing-ladder.mjs` and the on-par validator print and pin the order.
 *
 * The cloud rungs below the seats are `models.ladder_rung` (migration 0256), ordered by the shipped
 * comparator, and are NOT a second copy: they are read from the same table the router walks.
 */

export interface BriefingSeat {
  backend_id: string;
  /** The model the seat runs for this duty. Null means the CLI's own default on her seat. */
  model: string | null;
  label: string;
  /** What the seat costs this system. Both are subscription seats: $0 in API dollars. */
  cost: "plan_equivalent";
}

export { ANTIGRAVITY_SEAT };

/**
 * THE BRIEFING'S WRITERS, IN THE ONE ORDER (her ruling 24 Dec 2026: Claude, Codex and Antigravity only).
 * The order is chains.json kind "2" and is never typed here; `agy_*` lanes are one seat on this ladder,
 * and the runner walks Antigravity's own models inside it (sync-agent/backends/agy.mjs, the same list).
 * The queue consumer may still move a twice-failed Codex seat to the back.
 *
 * MODELS. Claude: the plan's own alias, never a dated id (the dated one was retired and every morning
 * run from 5 Dec 2026 died at the start); the first attempt of the day is the strongest, see
 * claudeModelForAttempt. Daily Codex research and writing use the central strong selector; Antigravity carries null.
 * The weekly retains its own existing Codex default.
 */
const SEAT_OF_LANE: Record<string, BriefingSeat> = {
  claude_seat: { backend_id: "bk_claude_code", model: CHAINS.models.claude_seat.opus, label: "Claude Code on her Max seat", cost: "plan_equivalent" },
  codex_seat: { backend_id: "bk_codex", model: CHAINS.models.codex_seat.routine_escalation, label: "Codex CLI on her ChatGPT Plus seat", cost: "plan_equivalent" },
  agy: { backend_id: ANTIGRAVITY_SEAT, model: null, label: "Antigravity on her Google plan", cost: "plan_equivalent" },
};

export function briefingSeatsFrom(chains: { kinds: Record<string, { order: readonly { lane: string }[] }> }): BriefingSeat[] {
  const seats: BriefingSeat[] = [];
  const order = chains.kinds["2"]?.order;
  if (!order) throw new Error("NAMED STOP [NO_BRIEFING_ORDER] chains.json has no kind \"2\" order, so no seat is named to write the briefing");
  for (const step of order) {
    const seat = SEAT_OF_LANE[step.lane.startsWith("agy_") ? "agy" : step.lane];
    if (seat && !seats.includes(seat)) seats.push(seat);
  }
  return seats;
}

export const BRIEFING_SEATS: BriefingSeat[] = briefingSeatsFrom(CHAINS);

/**
 * NO PAID RUNG, EVER, FOR THE BRIEFING (her "nothing paid" posture). When every seat refuses, the
 * task stops by name and the morning email says so; it never falls to a paid cloud model.
 */
export const BRIEFING_CLOUD_FALLBACK = false;

export const BRIEFING_LADDER_IDS = BRIEFING_SEATS.map((s) => s.backend_id);

/**
 * THE WEEKLY'S SEATS: the two that may hold its private reader file (sync-agent/briefingSteps.mjs).
 * Antigravity is a writer of the daily only; the weekly is not widened to it.
 */
export const WEEKLY_LADDER_IDS = BRIEFING_LADDER_IDS.filter((id) => id !== ANTIGRAVITY_SEAT);

/**
 * The Claude seat's model for this attempt of the day (21 Dec 2026): the first attempt runs the
 * strongest plan alias, and a retry (the first one missed the floor, or Opus was refused or out of
 * room) runs the next one down on the same seat, then the next seat in the order. The names come
 * from chains.json, so no id is typed here.
 */
export function claudeModelForAttempt(attemptsToday: number): string {
  return attemptsToday <= 0 ? CHAINS.models.claude_seat.opus : CHAINS.models.claude_seat.sonnet;
}

/** `requested.model_by_backend`, so `/claim` hands each seat its own model. */
export function modelBySeat(attemptsToday = 0, kind: "daily" | "weekly" = "daily"): Record<string, string | null> {
  return Object.fromEntries(BRIEFING_SEATS.map((s) => [s.backend_id,
    s.backend_id === "bk_claude_code" ? claudeModelForAttempt(attemptsToday)
      : kind === "weekly" && s.backend_id === "bk_codex" ? null : s.model]));
}

export interface BackendRow {
  id: string;
  status: string;
  class: string;
  monthly_ceiling_micros: number | null;
  spent_micros?: number | null;
  window_started_at?: number | null;
  /** 0274/0400. A seat held until this time (plan spent or device unavailable). */
  exhausted_until?: number | null;
  exhausted_reason?: string | null;
  exhausted_by?: string | null;
}

export interface ModelRow {
  id: string;
  provider_id: string;
  backend_id?: string | null;
  slug: string;
  display_name: string;
  capability_tier: string;
  enabled: number;
  provider_enabled: number;
  in_micros_1k: number;
  out_micros_1k: number;
  ladder_rung: number | null;
  data_use?: string | null;
}

export interface Candidate {
  position: number;
  kind: "seat" | "free_rung" | "paid_rung";
  backend_id: string;
  model: string | null;
  label: string;
  /** What one run costs this system in API dollars, in words. */
  cost: string;
  eligible: boolean;
  why: string;
}

const FREE_SLUG = /:free$/;

/**
 * The ordered candidates for the briefing, from the rows as they stand.
 *
 * SEATS FIRST, IN THEIR OWN ORDER — they are not on `models.ladder_rung` because they are not
 * models; they are her subscriptions. Then every live model on the ladder, ordered by the shipped
 * comparator (cost, then rung, then tier, then name), split into free and paid by what it bills.
 *
 * `eligible` says whether the guard would let it run THIS month: a seat that is disabled or whose
 * plan-equivalent ceiling is spent is listed and marked, never dropped, so the printed ladder shows
 * where a walk would actually start today.
 */
export function orderBriefingCandidates(
  rows: { backends: BackendRow[]; models: ModelRow[] },
  now = Date.now(),
): Candidate[] {
  const out: Candidate[] = [];
  const monthStart = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);

  for (const seat of BRIEFING_SEATS) {
    const b = rows.backends.find((x) => x.id === seat.backend_id);
    let eligible = true;
    let why = "runs on her own subscription; this system is billed nothing";
    if (!b) { eligible = false; why = "no execution_backends row"; }
    else if (b.status !== "enabled") { eligible = false; why = `backend is ${b.status}`; }
    else if (isPlanSpent(b, now)) { eligible = false; why = holdWords(b, now); }
    else if ((b.monthly_ceiling_micros ?? 0) > 0) {
      const inWindow = (b.window_started_at ?? 0) >= monthStart;
      const spent = inWindow ? (b.spent_micros ?? 0) : 0;
      if (spent >= (b.monthly_ceiling_micros ?? 0)) { eligible = false; why = `plan-equivalent ceiling spent ($${(spent / 1e6).toFixed(2)} of $${((b.monthly_ceiling_micros ?? 0) / 1e6).toFixed(2)})`; }
      else why = `${why}; $${(spent / 1e6).toFixed(2)} of a $${((b.monthly_ceiling_micros ?? 0) / 1e6).toFixed(2)} plan-equivalent ceiling used this month`;
    }
    out.push({ position: out.length + 1, kind: "seat", backend_id: seat.backend_id, model: seat.model, label: seat.label, cost: "$0 (subscription)", eligible, why });
  }

  const live = rows.models.filter((m) => Number(m.enabled) === 1 && Number(m.provider_enabled) === 1 && m.ladder_rung !== null && m.ladder_rung !== undefined);
  // The briefing is strong-model work, so among PAID rungs the Claude family goes first, then OpenAI —
  // the same term the router adds (router/index.ts, `preferStrongVendors`). A free rung costs 0 and keeps its place.
  const costOf = (m: ModelRow) => {
    const price = Number(m.in_micros_1k ?? 0) + Number(m.out_micros_1k ?? 0);
    const free = FREE_SLUG.test(m.slug) || m.provider_id === "prv_workers_ai";
    return price > 0 && !free ? vendorFamily(m) * 100_000_000 + price : price;
  };
  const ordered = orderCandidates(live as any, costOf as any) as unknown as ModelRow[];
  for (const m of ordered) {
    const free = FREE_SLUG.test(m.slug) || m.provider_id === "prv_workers_ai";
    const backend = m.backend_id ?? (m.provider_id === "prv_workers_ai" ? "bk_workers_ai" : m.provider_id === "prv_openrouter" ? "bk_openrouter" : m.provider_id);
    const b = rows.backends.find((x) => x.id === backend);
    const eligible = Boolean(b && b.status === "enabled");
    out.push({
      position: out.length + 1,
      kind: free ? "free_rung" : "paid_rung",
      backend_id: backend,
      model: m.slug,
      label: `${m.display_name} — rung ${m.ladder_rung}`,
      cost: free ? "$0 (free tier)" : `paid — ${m.in_micros_1k}/${m.out_micros_1k} micros per 1k`,
      eligible,
      why: !b || b.status !== "enabled"
        ? `backend ${backend} is ${b?.status ?? "missing"}`
        : free ? "free rung, walked by the cloud router if every seat refuses" : "paid rung; the last resort",
    });
  }
  // Her "nothing paid" rule (24 Oct 2026): below the seats nothing is reachable for the
  // briefing. Every seat refusing is a stop by name in the morning email, never a cloud call.
  if (!BRIEFING_CLOUD_FALLBACK) {
    for (const c of out) if (c.kind !== "seat") { c.eligible = false; c.why = "unreachable: the briefing never falls to a cloud rung (nothing paid); if every seat refuses it stops by name"; }
  }
  return out;
}

/** The same list, read from D1. */
export async function resolveBriefingCandidates(db: D1Database, now = Date.now()): Promise<Candidate[]> {
  const backends = (await db.prepare(`SELECT id, status, class, monthly_ceiling_micros, spent_micros, window_started_at, exhausted_until, exhausted_reason, exhausted_by FROM execution_backends`).all<BackendRow>()).results ?? [];
  const models = (await db.prepare(
    `SELECT m.id, m.provider_id, m.slug, m.display_name, m.capability_tier, m.enabled,
            m.in_micros_1k, m.out_micros_1k, m.ladder_rung, m.data_use, p.enabled AS provider_enabled
       FROM models m JOIN providers p ON p.id = m.provider_id`,
  ).all<ModelRow>()).results ?? [];
  return orderBriefingCandidates({ backends, models }, now);
}

/** One line per rung, for a terminal or a PR body. */
export function renderLadder(candidates: Candidate[]): string {
  return candidates
    .map((c) => `${String(c.position).padStart(2)}. ${c.eligible ? "✓" : "✗"} ${c.kind.padEnd(9)} ${c.backend_id.padEnd(15)} ${(c.model ?? "(seat default)").padEnd(48)} ${c.cost.padEnd(34)} ${c.why}`)
    .join("\n");
}

/** The briefing is public-market research. The duty declares its kind, risk and recipient. */
export const BRIEFING_CLASSIFICATION = {
  risk: "low",
  sensitivity: "public",
  model_access: "public_model_approved",
} as const;
