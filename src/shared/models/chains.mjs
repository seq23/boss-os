/**
 * THE ONE MODEL ORDER (model plan draft 3, her yes 4 Dec 2026: "ok yes go with draft 3").
 *
 * `chains.json` beside this file is the only place a lane order, a model id or the Claude API cap is written.
 * Boss OS (any-model.mjs, freeModel.ts), ai-run and West Peek OS read the same JSON; this file is the tiny
 * dependency-free reader for .mjs and .ts. Shape: README.md beside it.
 */
import CHAINS from "./chains.json" with { type: "json" };

export { CHAINS };
export const LANE_IDS = Object.freeze(Object.keys(CHAINS.lanes));
export const KIND_IDS = Object.freeze(Object.keys(CHAINS.kinds));
export const COOLDOWN_MS = CHAINS.cooldownMinutes * 60_000;
export const CLAUDE_API_CAP = Object.freeze({ ...CHAINS.claudeApiCap });
export const GEMINI_KEY_POOL = Object.freeze([...CHAINS.geminiKeyPool]);
export const DEFAULT_KIND = "3";

const BY_NAME = Object.fromEntries(Object.entries(CHAINS.kinds).map(([id, k]) => [k.name, id]));

/** "3", 3, "reading" → "3"; anything else → null (a caller never silently gets another kind's order). */
export function normalizeKind(kind) {
  if (kind === undefined || kind === null) return DEFAULT_KIND;
  const id = String(kind);
  if (Object.hasOwn(CHAINS.kinds, id)) return id;
  return Object.hasOwn(BY_NAME, id) ? BY_NAME[id] : null;
}

/** The concrete model id a step names, resolved from `models` (null for a lane with no model choice). */
export function modelFor(step) {
  const m = CHAINS.models;
  switch (step.lane) {
    case "claude_seat": return m.claude_seat[step.model] ?? null;
    case "claude_api": return m.claude_api[step.model] ?? null;
    case "agy_claude": case "agy_gemini": return m.agy[step.model] ?? null;
    case "workers_ai_cf2": case "workers_ai_main": return m.workers_ai;
    case "gemini_free": return m.gemini_free[0];
    case "openrouter_free": return m.openrouter_free[0];
    default: return null;
  }
}

function resolve(steps) {
  return (steps ?? []).map((s) => Object.freeze({ ...s, modelId: modelFor(s), ...CHAINS.lanes[s.lane] && { where: CHAINS.lanes[s.lane].where } }));
}

/** A kind's order, first → last, each step with its resolved `modelId`; throws on an unknown kind. */
export function chainFor(kind) {
  const id = normalizeKind(kind);
  if (!id) throw new Error(`UNKNOWN_KIND: ${String(kind)} is not a kind in src/shared/models/chains.json`);
  return resolve(CHAINS.kinds[id].order);
}

/** The step-up a kind takes once on an unsure answer (deal reads take the longer `dealStepUp`). */
export function stepUpFor(kind, { deal = false } = {}) {
  const k = CHAINS.kinds[normalizeKind(kind) ?? ""];
  if (!k) return [];
  return resolve(deal && k.dealStepUp ? k.dealStepUp : k.stepUp);
}

/** Cost in cents of one claude_api call, from the provider's own token counts. Unknown model → null. */
export function claudeApiCents(modelId, inTokens, outTokens) {
  const p = CHAINS.claudeApiPriceMicrosPerToken[modelId];
  if (!p) return null;
  // Haiku bills a prompt over `longPromptOver` tokens at its long-prompt price (claude-api pricing, Dec 2026).
  const long = p.longPromptOver && Number(inTokens) > p.longPromptOver;
  const micros = (Number(inTokens) || 0) * (long ? p.longIn : p.in) + (Number(outTokens) || 0) * (long ? p.longOut : p.out);
  return Math.ceil(micros / 100) / 100;
}
