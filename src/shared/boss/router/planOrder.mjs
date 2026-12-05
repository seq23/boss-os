/**
 * THE WORKER ROUTER WALKS THE MODEL PLAN'S ORDER FOR ITS KIND (model plan draft 3, her yes 4 Dec 2026).
 *
 * The router's candidates are registry rows (D1 `models`, one backend each). The order they are tried
 * in is not written here or in router/index.ts: it is `src/shared/models/chains.json`, read by kind
 * through chainFor. This maps a row to the plan lane it runs on, and gives that lane's place in the
 * kind's order. A row on no lane of the plan (a metered OpenAI, OpenRouter or Fireworks row) goes after
 * every plan lane, so the capped Claude API stays the last plan lane and nothing off the plan jumps it.
 */
import { chainFor } from "../../models/chains.mjs";

/** The chains.json lane a registry row runs on, or null when the plan has no lane for it. */
export function planLaneOf(backendId, slug, billed) {
  switch (backendId) {
    case "bk_gemini": return billed ? null : "gemini_free";
    // The Worker's AI binding is the main account (Workers Paid): free allowance, then capped overage.
    case "bk_workers_ai": return "workers_ai_main";
    case "bk_openrouter": return !billed && String(slug ?? "").endsWith(":free") ? "openrouter_free" : null;
    case "bk_anthropic": return "claude_api";
    default: return null;
  }
}

/**
 * A lane's place in the kind's order (0 = first). Off-plan → the order's length (after every plan lane).
 * An unknown kind throws UNKNOWN_KIND: a caller never silently gets another kind's order.
 */
export function planPosition(kind, lane) {
  const order = chainFor(kind);
  const at = lane ? order.findIndex((s) => s.lane === lane) : -1;
  return at >= 0 ? at : order.length;
}
