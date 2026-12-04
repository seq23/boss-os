/**
 * SIMONE'S STOP CODES, ONE HOME (4 Dec 2026: "Simone's daily work: standing duties" failed RUN_EXIT_1).
 * Her Mac's Claude CLI exited 1 within two seconds for every caller from 00:16 to 06:20; the runner
 * counted each attempt as "her run produced nothing", spent the task's one retry inside the outage and
 * failed the day's unit for good, while the same code ran clean at 10:01. "Nothing done" must mean a
 * model session ran and did nothing, never that no session ever existed. The Mac runner
 * (scripts/ops/simone.mjs) and the Worker (src/worker/boss/agents/simone.ts) both read this table.
 *
 * - `wait`: a usage limit. The work waits for the reset; nothing is spent and no fallback is tried.
 * - `launcher`: no model session existed (the CLI, ai-run, the sandbox or the fallback never started
 *   one). The task goes back to the queue with the launcher's own line recorded; after
 *   SIMONE_LAUNCHER_STOPS on one task, ONE notice says so while it stays queued.
 * - `run`: a session ran (or a refusal on purpose: SECRET_INPUT, SECRET_OUTPUT). Judged by what it did.
 *
 * An unknown code is `run`, so a code nobody listed is never silently treated as a wait.
 */
export const SIMONE_LAUNCHER_STOPS = 3;

const WAIT = new Set(["CLAUDE_LIMIT", "CODEX_LIMIT"]);
const LAUNCHER = new Set([
  "RUN_TIMED_OUT", "TIME_CAP", "NO_CLAUDE_RESULT",
  "CLAUDE_UNAVAILABLE", "CODEX_UNAVAILABLE", "CODEX_NOT_SIGNED_IN", "CODEX_NO_OUTPUT",
  "AI_RUN_MISSING", "AI_RUN_FAILED_TO_START", "SIMONE_LAUNCH_FAILED", "SANDBOX_UNAVAILABLE",
]);

/** @param {unknown} code @returns {"wait" | "launcher" | "run"} */
export function stopClass(code) {
  if (typeof code !== "string") return "run";
  if (WAIT.has(code)) return "wait";
  if (LAUNCHER.has(code) || /^RUN_EXIT_(\d{1,3}|UNKNOWN)$/.test(code)) return "launcher";
  return "run";
}

export const LAUNCHER_WHY_MAX = 200;

/**
 * The launcher's own words, verbatim: the first non-empty line that is not a JSON event, with control
 * characters flattened and clipped. A line carrying a credential is skipped, never stored. Pure.
 * @param {unknown[]} sources texts in order of preference (stderr, stdout, the session log)
 * @param {(text: string) => boolean} [hasCredential]
 */
export function launcherWhy(sources, hasCredential = () => false) {
  for (const source of sources) {
    for (const raw of String(source ?? "").split("\n")) {
      const line = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
      if (!line || line.startsWith("{")) continue;
      if (hasCredential(line)) continue;
      return line.length > LAUNCHER_WHY_MAX ? `${line.slice(0, LAUNCHER_WHY_MAX - 1)}…` : line;
    }
  }
  return "";
}
