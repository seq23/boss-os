/**
 * IS THIS AN OPEN LOOP? ONE MODEL READ AT THE DOOR (her ask 11 Dec 2026: "figuring out wtf goes in as a row").
 *
 * `POST /api/boss/open-loops` asks this before a NEW row is written: a model reads the row's meaning against
 * `LOOP_SCOPE` (src/shared/boss/openLoops/scope.mjs) and says loop, rule or small_task. Never a keyword list.
 *   · Cheapest capable reader: the free lanes of kind 3 (reading and sorting), here in the Worker.
 *   · THE WORKER NEVER CALLS THE CLAUDE API FOR THIS (her ruling 11 Dec 2026: "claude api credit should be a last resort
 *     when everything is out"). When the free lanes give no usable answer, or the row is filed under brokerage,
 *     west-peek-ventures or wkys (`isPrivateLoop`: LP, deal and WKYS client text never reaches a free or training
 *     route), the read is "pending": the route saves the row as `pending_read` (not an open row, counted nowhere) and
 *     the Mac reads it on the plan lanes, the API last (scripts/ops/open-loops-pending.mjs). A row is never let in unread.
 */
import type { Env } from "../env";
import { readWorkerSource } from "../router/freeModel";
import { SCOPE_INSTRUCTION, SCOPE_JSON, isPrivateLoop, parseScope, scopeSource, type ScopeKind } from "../../../shared/boss/openLoops/scope.mjs";

export type ScopeRead = { status: "ok"; kind: ScopeKind; reason: string; reader: string } | { status: "pending"; why: string };
export type ScopeReader = (env: Env, row: Record<string, unknown>) => Promise<ScopeRead>;

/** The whole read, wall clock: a person (or ~/bin/loop) is waiting on the answer. */
export const SCOPE_BUDGET_MS = 25_000;
/** A row waiting for the Mac's read: stored, never counted as open until it is read and accepted. */
export const PENDING_READ = "pending_read";

const withDeadline = <T>(ms: number, p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`no answer in ${Math.round(ms / 1000)} s`)), ms); })])
    .finally(() => t && clearTimeout(t));
};

export const realScopeReader: ScopeReader = async (env, row) => {
  if (isPrivateLoop(row)) return { status: "pending", why: "private row: read on the Mac's plan lanes, never a free lane" };
  const source = scopeSource(row);
  try {
    const free = await withDeadline(SCOPE_BUDGET_MS, readWorkerSource({
      worker: "danielle", instruction: SCOPE_INSTRUCTION, source, maxOutputTokens: 300, kind: 3,
      json: SCOPE_JSON as never, accept: (t) => parseScope(t) !== null,
    }, env as never));
    const v = free.status === "ok" ? parseScope(free.text) : null;
    if (v) return { status: "ok", ...v, reader: `free:${free.status === "ok" ? free.provider : "?"}` };
    return { status: "pending", why: `free lanes ${free.status}` };
  } catch (e) {
    return { status: "pending", why: `free lanes: ${String((e as Error)?.message ?? e).slice(0, 120)}` };
  }
};

let override: ScopeReader | null = null;
/** Tests swap in their own reader; null restores the real one. */
export function setScopeReader(r: ScopeReader | null): void { override = r; }
export const readLoopScope: ScopeReader = (env, row) => (override ?? realScopeReader)(env, row);
