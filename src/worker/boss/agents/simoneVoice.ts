/**
 * TALK TO SIMONE BY VOICE (22 Dec 2026, "the part where i can talk to her via my siri?"). A Siri shortcut posts the
 * words here with a write-only key that can do nothing but add an ask. The receipt says "Saved" only after the row has
 * been read back, and what a `voice` ask may lead to is listed in simoneTools.ts (VOICE_TOOLS).
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { getSetting, setSetting } from "../lib/settings";
import { operatingStopped } from "../lib/operatingStop";
import { OWNER_TIMEZONE, wallClock } from "../../../shared/boss/timezone";
import schedule from "../../../shared/boss/schedule/manifest.json";
import { SIMONE, SIMONE_DECLARED, type SimoneMessage } from "./simone";

const KEY_HASH = "simone_voice_key_sha256";
const KEY_MADE = "simone_voice_key_made_at";
/** Its own prefix, so no other door's token check ever accepts it. */
const BEARER = /^Bearer\s+(bsv_[a-f0-9]{64})$/;

export const VOICE_MAX_CHARS = 2000;
export const VOICE_HOURLY_CAP = 20;
/** The same words again inside this window are the same ask: a retry, not a second one. */
export const VOICE_REPEAT_MS = 10 * 60_000;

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

const VOICE_ROWS = `employee_id = ? AND CASE WHEN json_valid(input) THEN json_extract(input, '$.source') END = 'voice'`;
const words = (text: string) => text.split(/\s+/).filter(Boolean);

export type VoiceFiled = "saved" | "already" | "conflict" | "capped" | "unsaved";

/** Files one spoken ask. `saved` and `already` are answered only for a row read back with these words in it. */
export async function fileVoiceAsk(env: Env, ask: { body: string; id?: string }, now = Date.now()): Promise<VoiceFiled> {
  const db = env.DB;
  const hashed = async (key: string) => `tsk_${(await sha256Hex(`simone:${key}`)).slice(0, 32)}`;
  const id = ask.id
    ? await hashed(`voice-id:${ask.id}`)
    : await hashed(`voice:${await sha256Hex(ask.body)}:${Math.floor(now / VOICE_REPEAT_MS)}`);
  const stored = () => db.prepare(`SELECT json_extract(input, '$.body') AS body FROM tasks WHERE id = ? AND ${VOICE_ROWS}`)
    .bind(id, SIMONE).first<{ body: string }>();
  const before = ask.id ? await stored() : await db.prepare(`SELECT json_extract(input, '$.body') AS body FROM tasks
    WHERE ${VOICE_ROWS} AND created_at > ? AND json_extract(input, '$.body') = ? LIMIT 1`)
    .bind(SIMONE, now - VOICE_REPEAT_MS, ask.body).first<{ body: string }>();
  if (before) return before.body === ask.body ? "already" : "conflict";

  const message: SimoneMessage & { agent: "simone" } = {
    source: "voice", agent: "simone", body: ask.body, subject: `By voice: ${words(ask.body).slice(0, 8).join(" ")}`.slice(0, 180),
  };
  const c = SIMONE_DECLARED;
  // The count and the insert are one statement, so parallel posts with a stolen key cannot pass the cap together.
  await db.batch([
    db.prepare(`INSERT INTO tasks (id, lane, employee_id, title, input, status, created_at, intake_kind,
        execution_assignment, risk, sensitivity, audience, cost_mode)
      SELECT ?, 'ops', ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, 'PLAN_ONLY'
      WHERE (SELECT COUNT(*) FROM tasks WHERE ${VOICE_ROWS} AND created_at > ?) < ?
      ON CONFLICT(id) DO NOTHING`)
      .bind(id, SIMONE, message.subject, JSON.stringify(message), now, c.intakeKind, c.executionAssignment, c.risk,
        c.sensitivity, c.audience, SIMONE, now - 3_600_000, VOICE_HOURLY_CAP),
    db.prepare(`INSERT INTO task_events (id, task_id, ts, event) SELECT ?, id, ?, 'intake' FROM tasks WHERE id = ?
      ON CONFLICT(id) DO NOTHING`).bind(`tev_${id}_intake`, now, id),
  ]);
  const row = await stored();
  if (row) return row.body === ask.body ? "saved" : "conflict";
  const hour = await db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${VOICE_ROWS} AND created_at > ?`)
    .bind(SIMONE, now - 3_600_000).first<{ n: number }>();
  return (hour?.n ?? 0) >= VOICE_HOURLY_CAP ? "capped" : "unsaved";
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
    "Her answer will be in Tell Simone and your email.",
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
