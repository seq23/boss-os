/**
 * IS THIS AN OPEN LOOP? ONE MODEL READ AT THE DOOR (her ask 11 Dec 2026: "figuring out wtf goes in as a row").
 *
 * `POST /api/boss/open-loops` asks this before a NEW row is written: a model reads the row's meaning against
 * `LOOP_SCOPE` (src/shared/boss/openLoops/scope.mjs) and says loop, rule or small_task. Never a keyword list.
 *   · Cheapest capable reader: the free lanes of kind 3 (reading and sorting), then Claude Haiku on the capped API.
 *   · A row filed under brokerage, west-peek-ventures or wkys (`isPrivateLoop`) is read on the paid Claude API only:
 *     LP, deal and WKYS client text never reaches a free or training route.
 *   · Nothing answered, or nothing usable: "unavailable". The route then refuses (503) and saves nothing; a row is
 *     never let in unread.
 */
import type { Env } from "../env";
import { readWorkerSource } from "../router/freeModel";
import { WIRING_BY_PROVIDER, adapterCredential } from "../router/backends";
import { chainFor } from "../../../shared/models/chains.mjs";
import { SCOPE_INSTRUCTION, SCOPE_JSON, isPrivateLoop, parseScope, scopeSource, type ScopeKind } from "../../../shared/boss/openLoops/scope.mjs";

export type ScopeRead = { status: "ok"; kind: ScopeKind; reason: string; reader: string } | { status: "unavailable"; why: string };
export type ScopeReader = (env: Env, row: Record<string, unknown>) => Promise<ScopeRead>;

/** The whole read, wall clock: a person (or ~/bin/loop) is waiting on the answer. */
export const SCOPE_BUDGET_MS = 25_000;

const withDeadline = <T>(ms: number, p: Promise<T>): Promise<T> => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<T>((_, rej) => { t = setTimeout(() => rej(new Error(`no answer in ${Math.round(ms / 1000)} s`)), ms); })])
    .finally(() => t && clearTimeout(t));
};

/** Claude on the capped API (kind 3's claude_api step: Haiku). Null when this Worker has no Anthropic wiring. */
async function claudeApi(env: Env, prompt: string, source: string): Promise<string | null> {
  const step = chainFor(3).find((s) => s.lane === "claude_api");
  const wiring = WIRING_BY_PROVIDER.get("prv_anthropic");
  const cred = wiring ? adapterCredential(env, wiring) : null;
  if (!step?.modelId || !wiring || !cred?.available) return null;
  const r = await wiring.adapter.complete(
    { modelSlug: step.modelId, messages: [{ role: "user", content: `${prompt}\n----------\n${source}` }], maxOutputTokens: 300, temperature: 0, json: SCOPE_JSON } as never,
    { baseUrl: wiring.baseUrl, apiKey: cred.apiKey, claudeApiLedger: { db: env.DB, source: "worker", caller: "open-loops-scope", kind: "3" } } as never,
  );
  return r.text;
}

export const realScopeReader: ScopeReader = async (env, row) => {
  const source = scopeSource(row);
  const tried: string[] = [];
  try {
    return await withDeadline(SCOPE_BUDGET_MS, (async (): Promise<ScopeRead> => {
      if (!isPrivateLoop(row)) {
        const free = await readWorkerSource({
          worker: "danielle", instruction: SCOPE_INSTRUCTION, source, maxOutputTokens: 300, kind: 3,
          json: SCOPE_JSON as never, accept: (t) => parseScope(t) !== null,
        }, env as never);
        const v = free.status === "ok" ? parseScope(free.text) : null;
        if (v) return { status: "ok", ...v, reader: `free:${free.status === "ok" ? free.provider : "?"}` };
        tried.push(`free lanes ${free.status}`);
      }
      const text = await claudeApi(env, SCOPE_INSTRUCTION, source).catch((e) => { tried.push(`claude_api failed (${String((e as Error)?.message ?? e).slice(0, 80)})`); return null; });
      const v = text ? parseScope(text) : null;
      if (v) return { status: "ok", ...v, reader: "claude_api" };
      if (text) tried.push("claude_api answered nothing usable");
      else if (!tried.some((t) => t.startsWith("claude_api"))) tried.push("claude_api not wired");
      return { status: "unavailable", why: tried.join("; ") };
    })());
  } catch (e) {
    return { status: "unavailable", why: [...tried, String((e as Error)?.message ?? e)].join("; ") };
  }
};

let override: ScopeReader | null = null;
/** Tests swap in their own reader; null restores the real one. */
export function setScopeReader(r: ScopeReader | null): void { override = r; }
export const readLoopScope: ScopeReader = (env, row) => (override ?? realScopeReader)(env, row);
