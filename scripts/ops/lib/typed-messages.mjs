/**
 * HER TYPED MESSAGES, COUNTED FROM THE CLAUDE CODE LOGS ON HER MAC (4 Dec 2026, overhaul plan gap 7).
 *
 * Claude Code keeps one transcript per session in ~/.claude/projects/<project>/<session>.jsonl. A line
 * she typed herself is a `user` record from the interactive CLI with `promptSource: "typed"` (newer
 * logs; `origin.kind: "human"`). Older logs (before those fields) are read by structure only: an
 * interactive (`entrypoint: "cli"`), non-sidechain, non-meta user record whose text is not a harness
 * wrapper (`<task-notification>`, `<command-name>`, `<system-reminder>` …) and not a compaction
 * summary. Agent runs (`entrypoint: "sdk-cli"`, sidechains, subagent files) are never hers.
 *
 * This file COUNTS and TIMES messages. Whether a message is a correction is a question of meaning, so a
 * model reads it, never a word list here.
 *
 * The text never leaves the Mac from this file: callers get `{ at, text }` and decide.
 */
import { readdirSync, statSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { join } from "node:path";
import { CENTRAL } from "../../../src/shared/boss/schedule/clock.mjs";

export const PROJECTS_ROOT = join(homedir(), ".claude", "projects");

const WRAPPER = /^\s*<(task-notification|command-name|command-message|command-args|local-command|system-reminder|bash-|user-prompt-submit-hook)/;
const COMPACTION = /^This session is being continued from a previous conversation/;

/** The text of a user record's content (string, or the text blocks of a list), or "". Pure. */
export function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  if (content.some((b) => b?.type === "tool_result")) return "";
  return content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
}

/** True when this transcript record is a message she typed. Pure. */
export function isTypedMessage(rec) {
  if (!rec || rec.type !== "user" || rec.isSidechain === true || rec.isMeta === true) return false;
  if (rec.entrypoint && rec.entrypoint !== "cli") return false;
  if (rec.promptSource !== undefined || rec.origin?.kind !== undefined) {
    if (rec.promptSource !== "typed" && rec.origin?.kind !== "human") return false;
  }
  const text = contentText(rec.message?.content).trim();
  if (!text || WRAPPER.test(text) || COMPACTION.test(text)) return false;
  return true;
}

/** Top-level session transcripts changed at or after `sinceMs` (subagent folders are skipped). */
export function transcriptsSince(root, sinceMs) {
  const out = [];
  let projects = [];
  try { projects = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return null; }
  for (const p of projects) {
    let files = [];
    try { files = readdirSync(join(root, p.name)); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith(".jsonl")) continue;
      const full = join(root, p.name, f);
      try { if (statSync(full).mtimeMs >= sinceMs) out.push(full); } catch { /* gone */ }
    }
  }
  return out;
}

/**
 * Her typed messages between `sinceMs` and `untilMs`, oldest first, one per record uuid (a resumed
 * session repeats earlier records). Returns null when the logs folder cannot be read at all — the
 * caller says "unknown", never zero.
 */
export async function readTypedMessages({ root = PROJECTS_ROOT, sinceMs, untilMs = Date.now() } = {}) {
  const files = transcriptsSince(root, sinceMs);
  if (files === null) return null;
  const seen = new Set();
  const out = [];
  for (const file of files) {
    const rl = createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line.includes('"type":"user"')) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; }
      if (!isTypedMessage(rec)) continue;
      const at = Date.parse(rec.timestamp);
      if (!Number.isFinite(at) || at < sinceMs || at >= untilMs) continue;
      const id = rec.uuid ?? `${file}:${at}`;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ at, text: contentText(rec.message?.content).trim() });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const dayFmt = (tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
const hourFmt = (tz) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", hourCycle: "h23" });

/** "YYYY-MM-DD" of `at` in `tz`. Pure. */
export function localDay(at, tz = CENTRAL) { return dayFmt(tz).format(new Date(at)); }

/**
 * How many distinct clock hours of `day` (local to `tz`) hold at least one typed message. "Active 12+
 * hours" means 12 different hours with her typing, so one late message after a long break does not
 * count as a 12-hour day. Pure.
 */
export function activeHours(messages, day, tz = CENTRAL) {
  const hours = new Set();
  const df = dayFmt(tz); const hf = hourFmt(tz);
  for (const m of messages) {
    const d = new Date(m.at);
    if (df.format(d) === day) hours.add(hf.format(d));
  }
  return hours.size;
}

/** `{ "YYYY-MM-DD": count }` per local day. Pure. */
export function perDay(messages, tz = CENTRAL) {
  const out = {};
  for (const m of messages) { const k = localDay(m.at, tz); out[k] = (out[k] ?? 0) + 1; }
  return out;
}
