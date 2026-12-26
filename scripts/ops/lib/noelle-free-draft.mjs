/**
 * NOELLE'S FREE DRAFT (her ask 14 Dec 2026: "noelle walker wren and any full agent should also get the same
 * treatment" — every job falls back on the free models). Noelle's sessions need tools, so ai-run walks only the
 * lanes that can act (Claude, Antigravity, Codex). When every one of them is out (ai-run exit 75/76), the session
 * is no longer lost: ONE free read (Workers AI, then OpenRouter's free models, then Gemini's free tier, the
 * `noelle` worker's order in freeModel.ts) does the thinking part of THAT session from the same system prompt
 * and her handoff, as text: drafts, the plan and the exact next steps. It is written beside the session
 * (free-draft.md) and a pointer goes at the top of her HANDOFF.md, so the next session that can act starts from it.
 *
 * Nothing it writes is sent, posted or counted as done: the session still ends ALL_LANES_OUT and finish judges the
 * day as before. Her growth text holds no children's writing or LP data; WKYS is private (PRIVATE_BUSINESSES in
 * noelle-tasks.mjs), so a WKYS session (its id names its business) or a handoff that names WKYS gets no free draft
 * at all (fail closed). Her charter names WKYS only as rules, so the system prompt itself is not the test.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { PRIVATE_BUSINESSES } from "./noelle-tasks.mjs";

export const FREE_DRAFT_FILE = "free-draft.md";
export const FREE_DRAFT_MARK = "<!-- free-draft -->";
const SOURCE_CAP = 60_000;
const PRIVATE_RE = /\bwkys\b|we[- ]keep[- ]you[- ]spry/i;

/** How long a calendar read keeps her handoff out of the free draft. */
export const CALENDAR_HOLD_DAYS = 14;

/** True when she read the calendar lately, or the stamp cannot be judged (fail closed). No stamp = never read. */
export function calendarHeld(stampPath, now = Date.now()) {
  if (!stampPath || !existsSync(stampPath)) return false;
  let at;
  try { at = Date.parse(readFileSync(stampPath, "utf8").trim()); } catch { return true; }
  return !Number.isFinite(at) || now - at <= CALENDAR_HOLD_DAYS * 86_400_000;
}

/** True when this session or her handoff touches a private business: no free model may read it. Pure. */
export function privateSession(sessId, handoff) {
  const parts = String(sessId).toLowerCase().split("-");
  return PRIVATE_BUSINESSES.some((b) => parts.slice(2).join("-").includes(b)) || PRIVATE_RE.test(handoff);
}

export const FREE_DRAFT_INSTRUCTION = [
  "You are Noelle, the growth director, and every lane that can act (run tools, browse, post, write files) is out right now.",
  "You have NO tools: nothing you write is sent, posted, published or saved anywhere except as a draft for your next session.",
  "Below is your system prompt for THIS SESSION, then your handoff. Do the thinking and writing part of the session as text:",
  "1) the drafts the session would produce (posts, emails, page copy), each under a heading naming its business and channel;",
  "2) the plan: what the next session that can act should do first, in order, with exact steps.",
  "Never say anything was done, sent or posted. End with the line: FREE DRAFT ONLY — nothing was done.",
].join("\n");

/** The free read's source: her session's system prompt, then her handoff. Pure. */
export function freeDraftSource(persona, handoff) {
  const parts = [`# THIS SESSION'S SYSTEM PROMPT\n${persona.trim()}`];
  if (handoff.trim()) parts.push(`# YOUR HANDOFF\n${handoff.trim()}`);
  return parts.join("\n\n").slice(0, SOURCE_CAP);
}

/** Her handoff with one pointer line at the top, replacing an older one. Pure. */
export function handoffWithPointer(handoff, draftPath, day) {
  const line = `${FREE_DRAFT_MARK} Free draft from ${day} (every lane that can act was out; nothing was done): read ${draftPath} first and do what it plans.`;
  const rest = handoff.split("\n").filter((l) => !l.startsWith(FREE_DRAFT_MARK)).join("\n");
  return `${line}\n${rest}`;
}

/**
 * Run it: { code, line }. code 0 written, 2 nothing to read, 3 no free lane answered, 4 private. `read` is free-read.mjs's
 * freeRead (injectable for tests).
 */
export async function writeFreeDraft({ sessDir, handoffPath, day, read, calendarStamp }) {
  const personaPath = join(sessDir, "persona-full.md");
  if (!existsSync(personaPath)) return { code: 2, line: "NAMED STOP [FREE_DRAFT_NO_PROMPT] the session's system prompt is missing; no free draft" };
  const handoff = existsSync(handoffPath) ? readFileSync(handoffPath, "utf8") : "";
  const persona = readFileSync(personaPath, "utf8");
  if (privateSession(basename(sessDir), handoff)) return { code: 4, line: "NAMED STOP [FREE_DRAFT_PRIVATE] the session or handoff names WKYS, which never reaches a free model; no free draft" };
  const r = await read({
    worker: "noelle", instruction: FREE_DRAFT_INSTRUCTION,
    // Her handoff may repeat what the calendar showed: it is left out of the free read after a recent one.
    source: freeDraftSource(persona, calendarHeld(calendarStamp) ? "" : handoff), maxOutputTokens: 4000,
  });
  if (r.code !== 0 || !r.out.trim()) return { code: 3, line: `NAMED STOP [FREE_DRAFT_NONE] ${r.err || "no free lane answered"}` };
  const draftPath = join(sessDir, FREE_DRAFT_FILE);
  writeFileSync(draftPath, `# Free draft, ${day} (${r.err.replace(/^free reader: /, "")})\n\n${r.out.trim()}\n`);
  writeFileSync(handoffPath, handoffWithPointer(handoff, draftPath, day));
  return { code: 0, line: `OUTPUT free draft written (${r.err.replace(/^free reader: /, "")}); nothing was done` };
}
