/**
 * THE ONE MODEL ORDER (model plan draft 3, her yes 4 Dec 2026: "ok yes go with draft 3").
 *
 * `chains.json` beside this file is the only place a lane order, a model id or the Claude API pool (its keys and caps) is written.
 * Boss OS (any-model.mjs, freeModel.ts), ai-run and West Peek OS read the same JSON; this file is the tiny
 * dependency-free reader for .mjs and .ts. Shape: README.md beside it.
 * The Claude API is a two-key pool (claudeApiPool); its rules (per-key caps, failover) are ledger.mjs.
 */
import CHAINS from "./chains.json" with { type: "json" };

export { CHAINS };
export const LANE_IDS = Object.freeze(Object.keys(CHAINS.lanes));
export const KIND_IDS = Object.freeze(Object.keys(CHAINS.kinds));
export const COOLDOWN_MS = CHAINS.cooldownMinutes * 60_000;
/** The two-key Claude API pool (her ask 9 Dec 2026): each key its own cap, credit month and ledger rows. */
export const CLAUDE_API_POOL = Object.freeze(CHAINS.claudeApiPool);
export const POOL_KEY_IDS = Object.freeze(Object.keys(CHAINS.claudeApiPool.keys));
export const POOL_SCOPES = Object.freeze(Object.keys(CHAINS.claudeApiPool.order));
/** One key's cap and credit month; throws on a key the pool does not name (never another key's cap by mistake). */
export function poolKey(id = "seq") {
  const k = CHAINS.claudeApiPool.keys[id];
  if (!k || !Object.hasOwn(CHAINS.claudeApiPool.keys, id)) throw new Error(`UNKNOWN_KEY: ${String(id)} is not a key in chains.json claudeApiPool`);
  return k;
}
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
    case "claude_seat": case "wp_claude_seat": return m.claude_seat[step.model] ?? null;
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
export function chainFor(kind, { overnight = false } = {}) {
  const id = normalizeKind(kind);
  if (!id) throw new Error(`UNKNOWN_KIND: ${String(kind)} is not a kind in src/shared/models/chains.json`);
  const { order, overnight: night } = CHAINS.kinds[id];
  if (!overnight) return resolve(order);
  // Her ruling 24 Dec 2026: an overnight build or repair has its own order. It starts on a plan lane or is refused.
  if (!night?.length || night.some((step) => !CHAINS.lanes[step.lane]) || CHAINS.lanes[night[0].lane].pay !== "plan") {
    throw new Error("OVERNIGHT_ORDER_MISSING");
  }
  return resolve(night);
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

/**
 * The agents' own order (Simone, Noelle; her ask 9 Dec 2026: "claude first , agy second and codex 3rd"; her ruling
 * 14 Dec 2026: the free lanes after them, "free models are fine for all Boss OS work"; her ruling 14 Dec 2026: "claude agy
 * cdx gemini free cloudflare openrouter claude api"), from the `agents` kind. Plan and free lanes, then the capped Claude
 * API as the one last step, checked here, fail closed: any other paid step throws NAMED STOP [AGENTS_LANE_NOT_PLAN]. Sonnet first and Opus only for kind 1 (her ask 18 Dec 2026: the model plan as efficient as it can be). `skipped` stays for callers and is always empty: Simone's own run drops the free text lanes (simoneLanes, her ruling 16 Dec 2026: "No, keep them off") because she is handed her mail and chat words; Noelle's free draft reads no private text.
 */
export function agentsChain() {
  if (!CHAINS.kinds.agents) throw new Error("NAMED STOP [AGENTS_ORDER_MISSING] chains.json has no agents kind");
  const steps = chainFor("agents");
  steps.forEach((s, i) => {
    const pay = CHAINS.lanes[s.lane]?.pay;
    if (pay === "plan" || pay === "free") return;
    if (s.lane === "claude_api" && i === steps.length - 1) return;
    throw new Error(`NAMED STOP [AGENTS_LANE_NOT_PLAN] ${s.lane} is not a plan or free lane; the agents reach the capped Claude API only as the last step, never an overage lane`);
  });
  return { steps, skipped: [] };
}

/**
 * THE CLAUDE API IS THE LAST RESORT (her ruling 11 Dec 2026: "claude api credit should be a last resort when everything
 * is out nothing should run on it"). In every kind and every step-up, `claude_api` is the last step, so a walker reaches
 * it only after every plan and free lane before it failed. A walker that could not even try an earlier lane (a Worker or
 * a cloud job, where the Mac's plan lanes do not run) never reaches the API either: it ends on NAMED STOP
 * [MAC_LANES_FIRST] and the work goes to the Mac (or waits), where the whole order runs. The one exception is a lane
 * that cannot run because her Mac is down: then it is out, like a spent seat.
 */
export const API_LANE = "claude_api";
export const MAC_LANES_FIRST = "MAC_LANES_FIRST";
export const MAC_LANES_FIRST_WHY = `NAMED STOP [${MAC_LANES_FIRST}] the plan lanes before the Claude API could not be tried here; the Mac runs the whole order`;

/** Every place in a chain file where the Claude API is not the last step (empty = the file keeps the rule). Pure. */
export function apiLastProblems(chains = CHAINS) {
  const out = [];
  for (const [id, kind] of Object.entries(chains.kinds ?? {})) {
    for (const key of ["order", "stepUp", "dealStepUp", "overnight"]) {
      const steps = kind[key] ?? [];
      steps.forEach((s, i) => { if (s.lane === API_LANE && i !== steps.length - 1) out.push(`kinds.${id}.${key}[${i}]: claude_api is step ${i + 1} of ${steps.length}; it must be last`); });
    }
  }
  return out;
}

/** Her ask 14 Dec 2026: "im concerned that the model plan doesnt have a plan for every thing to fall back on free open router models".
 *  Every kind's order holds a free Cloudflare lane, OpenRouter free and Gemini free, each before the Claude API
 *  (step-ups are re-checks of a first answer and are not held to it). Empty = the file keeps the rule. Pure. */
export const FREE_FALLBACK = Object.freeze([["workers_ai_cf2", "workers_ai_main"], ["openrouter_free"], ["gemini_free"]]);
/** Kinds whose text may carry customer details: Workers AI only (it does not train on it), so the rule above does not
 *  apply and any other lane is a problem. */
export const PRIVATE_KINDS = Object.freeze(["private_free"]);
/** Kinds that run on a plan seat or not at all: no free model and no paid API, so any other lane is a problem. */
export const PLAN_ONLY_KINDS = Object.freeze(["directory_refresh"]);
export function freeFallbackProblems(chains = CHAINS) {
  const out = [];
  for (const [id, kind] of Object.entries(chains.kinds ?? {})) {
    const lanes = (kind.order ?? []).map((s) => s.lane);
    if (PRIVATE_KINDS.includes(id)) {
      if (!lanes.length) out.push(`kinds.${id}.order: empty`);
      for (const step of [...(kind.order ?? []), ...(kind.stepUp ?? []), ...(kind.dealStepUp ?? [])]) if (!FREE_FALLBACK[0].includes(step.lane)) out.push(`kinds.${id}: ${step.lane} may not see customer details; Workers AI only`);
      continue;
    }
    if (PLAN_ONLY_KINDS.includes(id)) {
      if (!lanes.length) out.push(`kinds.${id}.order: empty`);
      for (const step of [...(kind.order ?? []), ...(kind.stepUp ?? []), ...(kind.overnight ?? [])]) if (chains.lanes?.[step.lane]?.pay !== "plan") out.push(`kinds.${id}: ${step.lane} is not a plan seat; this kind stops when the plan is spent`);
      continue;
    }
    const api = lanes.indexOf(API_LANE);
    for (const group of FREE_FALLBACK) {
      const at = lanes.findIndex((l) => group.includes(l));
      if (at < 0) out.push(`kinds.${id}.order: no ${group.join(" or ")} lane; every kind falls back to the free models`);
      else if (api >= 0 && at > api) out.push(`kinds.${id}.order: ${lanes[at]} comes after claude_api; the free lanes come before the capped API`);
    }
  }
  return out;
}
