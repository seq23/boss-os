// Her session's result, and Claude's own usage-limit notice in it. Shared by noelle.mjs (finish) and her Claude lane
// (noelle-lane.mjs), so the two never disagree on what a limit looks like.
import { detectUsageLimit } from "../../lib/seat-usage-limit.mjs";

// An errored session's code: Claude's HTTP status when it gives one (`is_error` can be true on a "success" result).
const resultError = (j) => (j.is_error !== true ? "" : Number.isInteger(j.api_error_status) ? `CLAUDE_API_${j.api_error_status}`
  : j.subtype === "success" ? "CLAUDE_API_ERROR" : "CLAUDE_RUN_ERROR");

/** `claude -p --output-format json`'s result line -> { text, turns, subtype, json, error }; any other log is plain text. */
export function runResult(log) {
  const lines = String(log ?? "").split("\n").reverse();
  for (const l of lines) {
    if (!l.trim().startsWith("{")) continue;
    try { const j = JSON.parse(l); if (typeof j?.result === "string" || (j?.type === "result" && j.is_error === true)) return { text: String(j.result ?? ""), turns: Number(j.num_turns) || 0, subtype: String(j.subtype ?? ""), json: true, error: resultError(j) }; } catch { /* not the result line */ }
  }
  return { text: String(log ?? ""), turns: 0, subtype: "", json: false };
}

/**
 * Claude's own usage-limit notice as her session's whole result (1 Dec 2026: `--output-format json` wrapped "You've
 * hit your weekly limit · resets Dec 4 at 7am" in a 1,000-character JSON line, so ai-run's short-output check missed
 * it, the run exited 1 and was judged HANDOFF_NOT_WRITTEN). The notice line, or "" when the result is real work.
 */
export function sessionLimit(log) {
  const result = runResult(log);
  if (!result.json || result.turns > 1) return "";
  const hit = detectUsageLimit({ stdout: result.text });
  return hit.limited ? hit.snippet : "";
}
