/**
 * A FAILED SEAT RUN SAYS WHAT FAILED (5 Dec 2026).
 *
 * Camille's 04:00 Executive Intelligence Report (tsk_m92tveasb0fckgtn) recorded its whole failure as
 * the two words "exit 1", and Simone's morning run opened a repair asking to find the cause — with
 * the cause deleted. Both seat adapters picked ONE of three facts (stderr, a parse failure, the exit
 * number) and, when the first two were empty, kept the number alone. That shape is exactly the run
 * where the CLI DID say what went wrong, in its own JSON: Claude Code's `subtype`
 * ("error_during_execution", "error_max_turns") and its `result`, or Codex's own error event. Both
 * were thrown away.
 *
 * The 29 Nov 2026 lesson (scripts/validate/a-refusal-carries-its-reason.mjs) again, one seam over:
 * two adapters, each with its own hand-spelled precedence chain, both ending in a bare number.
 *
 * SO THERE IS ONE SEAM. Both adapters call this. It COMPOSES every fact the run left behind, in a
 * fixed order, instead of choosing one: the CLI's own words, its own error name, the stderr tail, the
 * parse failure, the kill, the failed start, the delivery state — and the exit code LAST, never alone.
 * Key-shaped strings are redacted, because stderr and a model's words may quote anything.
 *
 * Guarded by scripts/validate/a-failed-run-says-what-failed.mjs (npm run validate:failure-says-what).
 */

/** The longest reason recorded. Long enough to name a cause; short enough for a Decide line. */
export const REASON_MAX_CHARS = 1200;
const WORDS_MAX = 400;
const STDERR_MAX = 500;

/** Credentials a CLI or a model might echo. Matched loosely on purpose: a false redaction costs nothing. */
const KEY_SHAPES = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}/g,
  /\bya29\.[A-Za-z0-9_.-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
];
/** A labelled credential ("Bearer …", "api_key=…"): the label stays, the value goes. */
const LABELLED = /\b(Bearer|token|api[_-]?key|secret|password)(\s*[:=]\s*|\s+)["']?[A-Za-z0-9_./+=-]{12,}/gi;

/** Does the text carry a value shaped like a key? A door that must refuse (not redact) asks this. */
export const hasKeyShape = (text) => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) || KEY_SHAPES.some((re) => String(text).search(re) !== -1);

/** Replace anything key-shaped with [redacted]. */
export function redactKeys(text) {
  let out = String(text ?? "");
  for (const re of KEY_SHAPES) out = out.replace(re, "[redacted]");
  return out.replace(LABELLED, (_m, label, sep) => `${label}${sep}[redacted]`);
}

const clean = (v) => redactKeys(String(v ?? "")).replace(/\s+/g, " ").trim();
const head = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const tail = (s, n) => (s.length > n ? `…${s.slice(-(n - 1))}` : s);
const sentence = (s) => (/[.!?…"]$/.test(s) ? s : `${s}.`);

/**
 * One bounded sentence naming everything the record knows about a failed run.
 *
 * @param {{
 *   seat?: string, exit_code?: number | null, timed_out?: boolean, timeout_seconds?: number | null,
 *   spawn_error?: string | null, stderr?: string | null, parse_error?: string | null,
 *   error_name?: string | null, num_turns?: number | null, cli_words?: string | null,
 *   delivery?: { present: boolean, status: string | null } | null,
 * }} facts
 * @returns {string}
 */
export function seatFailureReason(facts = {}) {
  const seat = clean(facts.seat) || "The seat";
  const parts = [];

  const words = clean(facts.cli_words);
  if (words) parts.push(`It said: "${head(words, WORDS_MAX)}"`);

  const name = clean(facts.error_name);
  if (name) {
    const turns = Number.isFinite(Number(facts.num_turns)) && facts.num_turns !== null ? ` after ${Number(facts.num_turns)} turns` : "";
    parts.push(`Its own error: ${name}${turns}`);
  }

  const err = clean(facts.stderr);
  if (err && err !== words) parts.push(`stderr: ${tail(err, STDERR_MAX)}`);

  const parse = clean(facts.parse_error);
  if (parse) parts.push(`Its output could not be read: ${parse}`);

  if (facts.timed_out) {
    const secs = Number(facts.timeout_seconds);
    parts.push(Number.isFinite(secs) && secs > 0 ? `It was killed after ${secs}s, on its time limit` : "It was killed on its time limit");
  }

  const start = clean(facts.spawn_error);
  if (start) parts.push(`It could not be started: ${start}`);

  const d = facts.delivery;
  if (d && d.present) parts.push(`Its deliverable says ${clean(d.status) || "nothing about its own status"}`);
  else if (d) parts.push("It wrote no deliverable");

  if (!words && !name && !err && !parse && !facts.timed_out && !start) {
    parts.push("It left no words, no error name and nothing on stderr");
  }

  const code = facts.exit_code === null || facts.exit_code === undefined ? "no exit code" : `exit ${facts.exit_code}`;
  const body = parts.map(sentence).join(" ");
  const full = `${seat} failed. ${body} (${code})`;
  if (full.length <= REASON_MAX_CHARS) return full;
  const suffix = ` (${code})`;
  return `${full.slice(0, REASON_MAX_CHARS - suffix.length - 1)}…${suffix}`;
}
