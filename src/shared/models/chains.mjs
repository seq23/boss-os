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

/**
 * The agents' own order (Simone, Noelle; her ask 9 Dec 2026: "claude first , agy second and codex 3rd"), from the
 * `agents` kind. Plan lanes only, checked here, fail closed: a step on a lane that is not paid by her plan (free,
 * overage, the capped API) throws NAMED STOP [AGENTS_LANE_NOT_PLAN] and no lane runs. `private: true` (a run that can
 * read private brain text) keeps only the kind's privateLanes; every other step comes back in `skipped` with its why.
 */
export function agentsChain({ private: isPrivate = false } = {}) {
  const kind = CHAINS.kinds.agents;
  if (!kind) throw new Error("NAMED STOP [AGENTS_ORDER_MISSING] chains.json has no agents kind");
  const steps = chainFor("agents");
  for (const s of steps) {
    if (CHAINS.lanes[s.lane]?.pay !== "plan") throw new Error(`NAMED STOP [AGENTS_LANE_NOT_PLAN] ${s.lane} is not a plan lane; the agents never use a free lane or the API`);
  }
  if (!isPrivate) return { steps, skipped: [] };
  const allowed = new Set(kind.privateLanes ?? []);
  return {
    steps: steps.filter((s) => allowed.has(s.lane)),
    skipped: steps.filter((s) => !allowed.has(s.lane)).map((s) => ({ lane: s.lane, why: "PRIVATE_TEXT_LANE: private brain text stays on Claude, agy-Claude or Codex" })),
  };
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
    for (const key of ["order", "stepUp", "dealStepUp"]) {
      const steps = kind[key] ?? [];
      steps.forEach((s, i) => { if (s.lane === API_LANE && i !== steps.length - 1) out.push(`kinds.${id}.${key}[${i}]: claude_api is step ${i + 1} of ${steps.length}; it must be last`); });
    }
  }
  return out;
}
