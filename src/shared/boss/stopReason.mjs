/**
 * A STOP CARRIES ITS REASON (4 Dec 2026, rc_m90h5jwyewzsf2av).
 *
 * Simone's initiatives unit of 3 Dec 2026 failed as `RUN_EXIT_1` and opened a repair asking to "find the
 * cause" — with the cause deleted. The launcher's own last line (ai-run's or the CLI's stderr, stdout,
 * or the session log's last event) was in hand and thrown away; only the exit status reached
 * `tasks.error`. The same shape as the Gmail read of 29 Nov 2026
 * (scripts/validate/a-refusal-carries-its-reason.mjs), so the same guard covers both seams.
 *
 * ONE rule for both halves: the Mac launcher (scripts/ops/simone.mjs) turns raw output into a short
 * sentence with `stopWhy`, and the Worker (`releaseSimone`) re-checks it and stores `stopRecord`.
 * `stopCode` reads our own stored format back. Pure.
 */
import { containsCredential } from "./service/secretLines.mjs";

/** The longest sentence kept from a launcher; the stored record is clipped to STOP_RECORD_MAX. */
export const WHY_MAX = 240;
export const STOP_RECORD_MAX = 300;
/** Said instead of words that held a credential value: the reason is withheld, never the secret kept. */
export const WHY_WITHHELD = "its last line held a credential, so the words were not kept";

const RECORD = /^([A-Z0-9_]{2,50}): /;

/** The last non-empty line of a text, or "". */
function lastLine(text) {
  const lines = String(text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.at(-1) ?? "";
}

/** The text of a session log's last readable event (stream-json), or "". */
export function lastEventWords(log) {
  const lines = String(log ?? "").split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    let event;
    try { event = JSON.parse(lines[i]); } catch { continue; }
    if (!event || typeof event !== "object") continue;
    const content = Array.isArray(event.message?.content) ? event.message.content : [];
    const text = [
      typeof event.result === "string" ? event.result : "",
      typeof event.error === "string" ? event.error : event.error?.message ?? "",
      ...content.map((b) => (typeof b?.text === "string" ? b.text : typeof b?.content === "string" ? b.content : "")),
    ].find((t) => typeof t === "string" && t.trim());
    if (text) return lastLine(text);
  }
  return "";
}

/**
 * The sentence a stop keeps: the first source with a meaningful last line (stderr, then stdout, then
 * the session log's last event), whitespace collapsed, control characters stripped, clipped to
 * WHY_MAX. A line that holds a credential value is replaced by WHY_WITHHELD. Null when there is none.
 */
export function stopWhy({ err = "", out = "", log = "" } = {}, env = {}) {
  const raw = [lastLine(err), lastLine(out), lastEventWords(log)].find(Boolean) ?? "";
  return cleanWhy(raw, env);
}

/** One sentence made safe to store: no control characters, one line, at most WHY_MAX, no credential. */
export function cleanWhy(text, env = {}) {
  // eslint-disable-next-line no-control-regex
  const line = String(text ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  if (!line) return null;
  if (containsCredential(line, env)) return WHY_WITHHELD;
  return line.length > WHY_MAX ? `${line.slice(0, WHY_MAX - 1)}…` : line;
}

/** What `tasks.error` holds: `CODE: why` when a reason arrived, else the bare code. */
export function stopRecord(code, why) {
  const said = typeof why === "string" ? why.trim() : "";
  if (!said) return code;
  const record = `${code}: ${said}`;
  return record.length > STOP_RECORD_MAX ? `${record.slice(0, STOP_RECORD_MAX - 1)}…` : record;
}

/** The code part of a stored stop (our own `CODE: why` format); anything else comes back unchanged. */
export function stopCode(error) {
  const text = String(error ?? "");
  return RECORD.exec(text)?.[1] ?? text;
}
