/**
 * govWrite: THE ONLY MODEL CALL IN THE GOV WORK (rule gov-free-only, panel Decisions 3, 4, 5, 17).
 *
 * It reads free Gemini only: `readFreeLane("gemini_free")`, the house's free-Gemini reader, which walks
 * the pooled free keys (chains.json `geminiKeyPool`), cools a key that answers 429 and calls only the
 * `models.gemini_free` slug. It never walks to another lane: no Workers AI, no OpenRouter, no Claude
 * API, not her Claude seat. When every pooled key is out of its free allowance it returns the named
 * WAIT (`WAITING_FREE_ALLOWANCE`) and the caller retries on the next tick: never a weaker model.
 *
 * WHY NOT routeCompletion (the panel's sketch): the router's Gemini backend holds one key
 * (GEMINI_API_KEY) and reports a spent allowance as a generic failure, so it can neither rotate the pool
 * nor say "wait". The FREE_ONLY cost mode is still enforced in the router for every other caller
 * (backends/guard.ts `cost_mode_free_only`).
 *
 * Only public text is ever sent (`publicOnly`): private fields are dropped by flag, and an EIN, SSN, bank
 * number or email address in the text refuses the call. Pinned by tests/boss/govFreeOnly.test.ts, which
 * also fails the build if any other gov file reaches a model.
 */
import { readFreeLane, type WorkerReadingCredentials } from "../router/freeModel";
import { CHAINS } from "../../../shared/models/chains.mjs";
import { publicOnly } from "../../../shared/boss/gov/core";

export const GOV_COST_MODE = "FREE_ONLY" as const;
export const WAIT_STOP = "WAITING_FREE_ALLOWANCE" as const;
export type GovWriteStop = typeof WAIT_STOP | "GOV_WRITE_UNAVAILABLE" | "GOV_WRITE_UNCERTAIN" | "GOV_WRITE_PRIVATE_REFUSED";
export type GovWriteResult =
  | { ok: true; text: string; model: string; lane: "gemini_free"; costMode: typeof GOV_COST_MODE }
  | { ok: false; stop: GovWriteStop; why: string };

export interface GovWriteInput {
  /** What to write, in plain words: a summary, a submit email with {{placeholders}} for numbers. */
  instruction: string;
  /** The material: public notice text and public business text only. */
  fields: { text: string; private?: boolean }[];
  maxOutputTokens?: number;
}

type Reader = typeof readFreeLane;

export async function govWrite(credentials: WorkerReadingCredentials, input: GovWriteInput, read: Reader = readFreeLane): Promise<GovWriteResult> {
  const safe = publicOnly(input.fields);
  if (!safe.ok) return { ok: false, stop: "GOV_WRITE_PRIVATE_REFUSED", why: safe.why };
  const instruction = `${input.instruction}\n\nWrite in plain words a busy owner reads on a phone. Never state a number, a status, a certification or a reference that is not in the source; write {{price}}, {{date}} or {{name}} where one belongs.`;
  const r = await read("gemini_free", { worker: "camille", instruction, source: safe.text.slice(0, 12_000), maxOutputTokens: input.maxOutputTokens ?? 400, keepNumbers: true }, credentials);
  if (r.status === "ok") {
    if (r.provider !== "gemini") return { ok: false, stop: "GOV_WRITE_UNAVAILABLE", why: `answered by ${r.provider}, not free Gemini` };
    return { ok: true, text: r.text.trim(), model: (CHAINS.models.gemini_free as string[])[0]!, lane: "gemini_free", costMode: GOV_COST_MODE };
  }
  if (r.status === "allowance-exhausted") return { ok: false, stop: WAIT_STOP, why: "free allowance used up" };
  if (r.status === "uncertain") return { ok: false, stop: "GOV_WRITE_UNCERTAIN", why: "free Gemini answered but not usably" };
  if (r.status === "refused") return { ok: false, stop: "GOV_WRITE_UNAVAILABLE", why: "the reader refused the request shape" };
  return { ok: false, stop: "GOV_WRITE_UNAVAILABLE", why: r.why ?? "free Gemini did not answer" };
}
