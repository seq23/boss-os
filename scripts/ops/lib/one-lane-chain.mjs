/**
 * ONE LANE OF THE AGENTS' ORDER, RUN BY ai-run (task 20/22 follow-up, 11 Dec 2026: "an agent that skips the shared checks
 * is the gap"). Simone walks the agents' order herself (simone.mjs simoneLanes: her private-lane rule, her receipts,
 * her tool socket), so each of her lanes is one ai-run call that must run THAT lane only. ai-run reads its order through
 * a chains reader (AI_RUN_CHAINS_MJS, ai-run's header); this reader hands it exactly the one lane named in
 * AI_RUN_ONE_LANE ("<lane>:<model id>"), so ai-run adds its gates, usage log, pause and run caps to it and never walks
 * on to a lane she did not pick.
 *
 * Only the agy lanes are taken: Simone's Claude seat already runs through ai-run on the real plan (runAs), and the API
 * credit and the text-only lanes are never hers. Anything else, or a model id that is not the agents' order's own for
 * that lane, and normalizeKind answers null: ai-run then stops with its own CHAINS_UNREADABLE, no model runs.
 */
import { agentsChain } from "../../../src/shared/models/chains.mjs";

export const ONE_LANES = Object.freeze(["agy_claude", "agy_gemini"]);

/** AI_RUN_ONE_LANE -> { lane, modelId } when it is one of Simone's private agy lanes as the order names it, else null. */
export function oneLane(value = process.env.AI_RUN_ONE_LANE) {
  const m = /^([a-z_]+):([A-Za-z0-9._-]{1,80})$/.exec(String(value ?? ""));
  if (!m || !ONE_LANES.includes(m[1])) return null;
  const step = agentsChain({ private: true }).steps.find((s) => s.lane === m[1] && s.modelId === m[2]);
  return step ? { lane: step.lane, modelId: step.modelId } : null;
}

export function normalizeKind() {
  return oneLane() ? "one_lane" : null;
}

export function chainFor(id) {
  const step = id === "one_lane" ? oneLane() : null;
  return step ? [step] : [];
}
