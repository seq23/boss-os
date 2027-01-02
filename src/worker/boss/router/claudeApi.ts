import type { Env } from "../env";
import { WIRING_BY_PROVIDER, adapterCredential } from "./backends";
import { ProviderCallError, type JsonOutput } from "./types";

/**
 * One call: the model id (from chains.json), the prompt, the shape asked for and the caller's deadline. `system` holds the
 * caller's own instruction apart from text someone else wrote (the adapter sends it as Anthropic's top-level system).
 */
export interface ClaudeApiCall { model: string; prompt: string; system?: string; json?: JsonOutput; maxOutputTokens: number; signal?: AbortSignal }

export type CappedClaudeApi =
  | { ready: true; detail: string; call: (input: ClaudeApiCall) => Promise<string> }
  | { ready: false; detail: string };

/**
 * THE WORKER'S ONE WAY TO THE CAPPED CLAUDE API (model plan draft 3; the cap, her words 4 Dec 2026: "claude api fallback
 * is last resort but cap it"). Every call hands the Anthropic adapter the ledger (`claudeApiLedger`: source worker, the
 * caller, the chains.json kind), so each answer is written to claude_api_ledger and counted against the cap, and the
 * adapter refuses before any request at the cap (NAMED STOP [CLAUDE_API_CAP]), on a key out of credit
 * ([CLAUDE_API_CREDIT_OUT]) or a key this Worker does not hold ([CLAUDE_API_KEY_UNREACHABLE]). Not ready (no wiring, no
 * ANTHROPIC_API_KEY) is said by name in `detail`, never answered from something else. Only the walkers named in
 * scripts/validate/claude-api-last.mjs take it: the first read's ladder (intake/firstRead.ts planRungs) and the outreach
 * reply read (outreach/classify.ts, her named exception of 16 Dec 2026). Pure but for the credential read.
 */
export function cappedClaudeApi(env: unknown, ledger: { db: D1Database; caller: string; kind: string }): CappedClaudeApi {
  const wiring = WIRING_BY_PROVIDER.get("prv_anthropic");
  if (!wiring) return { ready: false, detail: "no Anthropic wiring" };
  const cred = adapterCredential(env, wiring);
  if (!cred.available) return { ready: false, detail: cred.detail };
  return {
    ready: true,
    detail: cred.detail,
    call: async ({ model, prompt, system, json, maxOutputTokens, signal }) => {
      try {
        const { text } = await wiring.adapter.complete(
          {
            modelSlug: model, messages: [...(system ? [{ role: "system", content: system }] : []), { role: "user", content: prompt }],
            maxOutputTokens, temperature: 0, json, signal,
          } as never,
          { baseUrl: wiring.baseUrl, apiKey: cred.apiKey, claudeApiLedger: { db: ledger.db, source: "worker", caller: ledger.caller, kind: ledger.kind } },
        );
        await refusalAlarm(env, ledger.caller, model, null);
        return text;
      } catch (err) {
        if (refusedForGood(err)) await refusalAlarm(env, ledger.caller, model, err);
        throw err;
      }
    },
  };
}

/** Anthropic said no to the request itself, so the next one is refused too. Never the cap or the credit: those say so by name. */
const refusedForGood = (err: unknown): err is ProviderCallError =>
  err instanceof ProviderCallError && !err.retryable && err.status !== null && err.status >= 400 && err.status < 500 && !err.message.includes("NAMED STOP");

/**
 * Every paid read was refused and nobody was told, because each caller moves on to its next lane (found 2 Jan 2027). A
 * refusal opens one alarm; the next paid answer closes it. Only the row is written here: filing its repair reads with a
 * model, which inside this read would ask the same refused API again and spend the caller's time, so Kendra's daily run
 * files it if the alarm is still open (kendra.ts fileRefusedReads). A key or model problem (401, 403, 404) is one alarm
 * for every caller, and a key Anthropic does not accept is hers to replace. It never changes what the caller gets.
 */
async function refusalAlarm(env: unknown, caller: string, model: string, err: ProviderCallError | null): Promise<void> {
  try {
    const { REFUSED_READ_KEY, clearAlarm, raiseAlarm } = await import("../alarms/kendra");
    const own = `${REFUSED_READ_KEY}${caller}`, shared = `${REFUSED_READ_KEY}every-read`;
    if (!err) {
      for (const key of [own, shared]) await clearAlarm(env as Env, key, "the paid Claude API answered again");
      return;
    }
    const all = [401, 403, 404].includes(err.status ?? 0);
    await raiseAlarm(env as Env, {
      key: all ? shared : own, kind: "output_floor", hers: err.status === 401 || err.status === 403, repair: false,
      text: `The paid Claude API refuses the Worker's ${all ? "reads" : `${caller} read`} on ${model} (${err.status}), so its callers use their next lane: ${err.message.slice(0, 200)}`,
    });
  } catch (e) {
    console.error(`claude api: the refusal alarm was not written (${String((e as Error)?.message ?? e).slice(0, 120)})`);
  }
}
