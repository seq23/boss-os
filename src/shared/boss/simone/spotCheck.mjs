/**
 * MONTHLY SPOT-CHECKS BY A DIFFERENT MODEL READING REAL OUTPUT (29 Nov 2026 CoS plan, Step 7).
 *
 * - Never the agent itself (reader model must differ from the agent's model).
 * - Reads up to 3 real outputs per agent (posts, emails, pages, bookings).
 * - An agent with 0 real outputs FAILS the sample (NOT WORKING).
 * - Produces one plain line per agent: e.g. "3 of Noelle's posts read, 1 weak, fixed".
 */

export const DEFAULT_SAMPLE_SIZE = 3;
export const SPOT_CHECK_CADENCE = "monthly";

const MODEL_FAMILIES = Object.freeze(["claude", "codex", "gemini"]);

export function modelFamily(modelName) {
  const m = String(modelName ?? "").trim().toLowerCase();
  if (!m) return null;
  if (m.includes("claude") || m.includes("sonnet") || m.includes("opus") || m.includes("haiku")) return "claude";
  if (m.includes("codex") || m.includes("gpt") || m.includes("openai")) return "codex";
  if (m.includes("gemini")) return "gemini";
  return m;
}

/**
 * Pick a reader model from a DIFFERENT model family than the agent that produced the output.
 * Returns `{ ok: true, readerModel }` or `{ ok: false, stop: "NAMED STOP [SAME_MODEL_READER] ..." }`.
 */
export function pickSpotCheckReader(agentModel, availableModels = MODEL_FAMILIES) {
  const producerFamily = modelFamily(agentModel);
  if (!producerFamily) {
    return { ok: false, stop: "NAMED STOP [PRODUCER_MODEL_UNKNOWN] Agent model is unknown; cannot guarantee a different reader model." };
  }
  const candidate = (availableModels ?? []).find((m) => {
    const fam = modelFamily(m);
    return fam && fam !== producerFamily;
  });
  if (!candidate) {
    return {
      ok: false,
      stop: `NAMED STOP [SAME_MODEL_READER] No reader model available outside ${producerFamily}; an agent never grades its own work.`,
    };
  }
  return { ok: true, stop: null, readerModel: candidate, readerFamily: modelFamily(candidate) };
}

/**
 * Evaluate a spot-check sample of an agent's real outputs.
 * `outputs`: array of `{ id, kind, url?, verdict: "pass" | "weak" | "broken", fixed?: boolean, note?: string }`
 */
export function evaluateSpotCheckSample({
  agent,
  agentModel,
  readerModel,
  outputs,
  outputNoun = "outputs",
  targetSampleSize = DEFAULT_SAMPLE_SIZE,
} = {}) {
  const producerFam = modelFamily(agentModel);
  const readerFam = modelFamily(readerModel);
  if (!producerFam || !readerFam || producerFam === readerFam) {
    return {
      ok: false,
      passed: false,
      stop: `NAMED STOP [SAME_MODEL_READER] Spot-check reader (${readerModel ?? "none"}) must differ from ${agent ?? "agent"}'s model (${agentModel ?? "none"}).`,
      line: null,
    };
  }
  if (!Array.isArray(outputs) || outputs.length === 0) {
    return {
      ok: true,
      passed: false,
      stop: null,
      verdict: "NOT WORKING",
      readCount: 0,
      weakCount: 0,
      fixedCount: 0,
      line: `NOT WORKING: ${agent} produced 0 real ${outputNoun} to sample.`,
    };
  }

  const sample = outputs.slice(0, targetSampleSize);
  const weak = sample.filter((o) => o.verdict === "weak" || o.verdict === "broken");
  const fixed = weak.filter((o) => Boolean(o.fixed));
  const unfixed = weak.length - fixed.length;
  const passed = unfixed === 0;

  let line;
  if (weak.length === 0) {
    line = `${sample.length} of ${agent}'s ${outputNoun} read by ${readerFam}, all clean.`;
  } else if (unfixed === 0) {
    line = `${sample.length} of ${agent}'s ${outputNoun} read by ${readerFam}, ${weak.length} weak, fixed.`;
  } else {
    line = `NOT WORKING: ${sample.length} of ${agent}'s ${outputNoun} read by ${readerFam}, ${weak.length} weak (${unfixed} still open).`;
  }

  return {
    ok: true,
    passed,
    stop: null,
    verdict: passed ? "PASS" : "NOT WORKING",
    readCount: sample.length,
    weakCount: weak.length,
    fixedCount: fixed.length,
    line,
  };
}
