/**
 * TALK TO SIMONE BY VOICE (22 Dec 2026, "the part where i can talk to her via my siri?"). A Siri shortcut posts the
 * words here with a key that can do two things: add an ask, and hear the answer to an ask said by voice in the last day
 * (2 Jan 2027, "make simone answer out loud too"). The receipt says "Saved" only after the row has been read back, and what a `voice` ask may lead to is listed in simoneTools.ts (VOICE_TOOLS).
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { getSetting, setSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";
import { OWNER_TIMEZONE, wallClock } from "../../../shared/boss/timezone";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { SIMONE, VOICE_HOURLY_CAP, VOICE_ROWS, words } from "./simone";

const KEY_HASH = "simone_voice_key_sha256";
const KEY_MADE = "simone_voice_key_made_at";
/** Its own prefix, so no other door's token check ever accepts it. */
const BEARER = /^Bearer\s+(bsv_[a-f0-9]{64})$/;

export const VOICE_MAX_CHARS = 2000;

/** A new key retires the old one. Returned once; only its hash is kept. */
export async function makeVoiceKey(db: D1Database, now = Date.now()) {
  const key = `bsv_${crypto.randomUUID().replace(/-/g, "")}${crypto.randomUUID().replace(/-/g, "")}`;
  await setSetting(db, KEY_HASH, await sha256Hex(key));
  await setSetting(db, KEY_MADE, String(now));
  return key;
}

export async function turnOffVoiceKey(db: D1Database) {
  await setSetting(db, KEY_HASH, "");
}

export async function voiceKeyStatus(db: D1Database) {
  const on = Boolean(await getSetting(db, KEY_HASH));
  return { on, madeAt: on ? Number(await getSetting(db, KEY_MADE)) || null : null };
}

export async function voiceKeyOk(db: D1Database, authorization: string | undefined) {
  const given = BEARER.exec(authorization ?? "")?.[1];
  if (!given) return false;
  const want = await getSetting(db, KEY_HASH);
  return Boolean(want) && want === (await sha256Hex(given));
}

/** Read aloud on a locked phone or a car speaker: no links, no emoji, the first twelve words. Numbers and names stay. */
export function heardBack(text: string) {
  const clean = words(text.replace(/(?:https?:\/\/|www\.)\S+/gi, "a link").replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " "));
  const said = clean.slice(0, 12).join(" ").replace(/[\s.,;:!?]+$/, "");
  return clean.length > 12 ? `${said}, and the rest` : said;
}

/**
 * "She starts again at 10." Read from the schedule of her Mac's inbox job, never typed again here: said only inside a
 * gap of an hour or more between two of one day's slots (the morning quiet hours), so no other time is ever promised.
 */
export function gapLine(now: number) {
  const slots = (schedule.rows as { id: string; slots?: string[] }[]).find((r) => r.id === "simone-commands")?.slots ?? [];
  const minutes = slots.flatMap((slot) => {
    const m = /^daily (\d\d):(\d\d)$/.exec(slot);
    return m ? [Number(m[1]) * 60 + Number(m[2])] : [];
  }).sort((a, b) => a - b);
  const clock = wallClock(now, OWNER_TIMEZONE);
  const at = clock.h * 60 + clock.min;
  const last = minutes.filter((m) => m <= at).at(-1);
  const next = minutes.find((m) => m > at);
  if (last === undefined || next === undefined || next - last < 60) return null;
  return `She starts again at ${((Math.floor(next / 60) + 11) % 12) + 1}${next % 60 ? `:${String(next % 60).padStart(2, "0")}` : ""}.`;
}

export async function voiceReceipt(env: Env, text: string, already: boolean, now = Date.now()) {
  const said = heardBack(text);
  // The ask is saved by now, so a failed read of the pause switch drops that line and never the receipt.
  const paused = await operatingStopped(env.DB).catch(() => false);
  return [
    already ? "Already saved." : "Saved.",
    said ? `I heard: ${said}.` : null,
    "I will read you the answer. It will be in Tell Simone and your email too.",
    paused ? "Boss OS is paused, so she starts when you resume." : gapLine(now),
  ].filter(Boolean).join(" ");
}

/** Her last spoken asks, for the Tell Simone page. */
export async function recentVoiceAsks(db: D1Database, now = Date.now()) {
  const { results } = await db.prepare(`SELECT id, json_extract(input, '$.body') AS said, created_at, status, output FROM tasks
    WHERE ${VOICE_ROWS} AND created_at > ? ORDER BY created_at DESC, id LIMIT 5`)
    .bind(SIMONE, now - 7 * 86_400_000).all<{ id: string; said: string; created_at: number; status: string; output: string | null }>();
  return (results ?? []).map((row) => ({
    id: row.id, said: row.said, at: row.created_at,
    state: row.status === "queued" ? "waiting" as const : row.status === "running" ? "working" as const
      : row.status === "done" ? "answered" as const : "stopped" as const,
    reply: row.output ? (JSON.parse(row.output) as { text?: string }).text ?? null : null,
  }));
}

/** The ask just saved, so the phone can wait for that one answer. Null when she starts later: then the phone does not wait. */
export async function voiceAskId(db: D1Database, body: string, now = Date.now()) {
  if (gapLine(now) || await operatingStopped(db)) return null;
  return (await db.prepare(`SELECT id FROM tasks WHERE ${VOICE_ROWS} AND json_extract(input, '$.body') = ?
    ORDER BY created_at DESC LIMIT 1`).bind(SIMONE, body).first<{ id: string }>())?.id ?? null;
}

const SPOKEN_MAX = 700;
/** Her answer as speech: no links, marks or symbols, and a long one stops at the end of a sentence. */
export function spokenAnswer(text: string) {
  const clean = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/(?:https?:\/\/|www\.)\S+/gi, "a link")
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, " ").replace(/^[ \t|:-]*-{3,}[ \t|:-]*$/gm, "")
    .replace(/^\s*(?:#+|[-*•>]|\d{1,2}\.)\s+/gm, "").replace(/(^|[\s(])(\*\*|__|\*|_)(?=\S)(.+?)\2(?=[\s.,;:!?)]|$)/gm, "$1$3").replace(/`/g, "").replace(/[ \t]*\|[ \t]*/g, ", ").replace(/^, |, $/gm, "")
    .replace(/([^.!?:;,\s])\s*\n+\s*/g, "$1. ").replace(/\s+/g, " ").trim();
  if (clean.length <= SPOKEN_MAX) return clean;
  const cut = clean.slice(0, SPOKEN_MAX);
  const end = [...cut.matchAll(/(?<!\b(?:Dr|Mr|Mrs|Ms|St|Jr|Sr|vs|No|[ap]\.m))[.?!](?= )/g)].at(-1)?.index ?? -1;
  return `${end > 100 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}.`} The rest is in your email.`;
}

const ANSWER_FOR_MS = 86_400_000;
type Answered = { id: string; said: string; status: string; output: string | null };
const ANSWERED = `SELECT id, json_extract(input, '$.body') AS said, status, output FROM tasks
  WHERE ${VOICE_ROWS} AND created_at > ? AND status IN ('done', 'failed', 'cancelled')`;
const sentence = (row: Answered) => {
  let text: unknown = null;
  try { text = row.output ? (JSON.parse(row.output) as { text?: unknown }).text : null; } catch { /* said below, without it */ }
  if (typeof text !== "string") text = "";
  const said = spokenAnswer(text as string);
  if (row.status !== "done") return said || "I could not finish that one. Look in Tell Simone.";
  return said || "That one is finished. The details are in Tell Simone.";
};
/** True for the one caller that marks it, so an answer is never read out twice. A later success after a failure is a new answer. */
const markHeard = async (db: D1Database, { id, status }: Answered, now: number) => (await db.prepare(`INSERT INTO task_events (id, task_id, ts, event)
  VALUES (?, ?, ?, 'heard') ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_heard_${status}`, id, now).run()).meta.changes === 1;

/** The answer to one spoken ask, waiting a little for it. Null: not ready, or not an ask said by voice in the last day. */
export async function answerAloud(db: D1Database, id: string, waitMs: number, now = Date.now()) {
  for (let waited = 0; ; waited += 2000) {
    const row = await db.prepare(`${ANSWERED} AND id = ?`).bind(SIMONE, now - ANSWER_FOR_MS, id).first<Answered>();
    if (row) {
      await markHeard(db, row, now);
      return sentence(row);
    }
    if (waited >= waitMs) return null;
    await new Promise((done) => setTimeout(done, 2000));
  }
}

/** An answer that came after the phone stopped waiting: the newest one, read once, the next time she says the phrase. */
export async function lateAnswer(db: D1Database, now = Date.now()) {
  const row = await db.prepare(`${ANSWERED} AND NOT EXISTS (SELECT 1 FROM task_events e WHERE e.id = 'tev_' || tasks.id || '_heard_' || tasks.status)
    ORDER BY created_at DESC LIMIT 1`).bind(SIMONE, now - ANSWER_FOR_MS).first<Answered>();
  if (!row || !await markHeard(db, row, now)) return null;
  return `Earlier you asked: ${heardBack(row.said)}. ${sentence(row)}`;
}
