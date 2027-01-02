import type { Env } from "../env";
import { stripSignature } from "../../../shared/boss/intake/messageBody.mjs";
import { auditOfPrevious } from "./audit";
import { readJsonObject } from "../router/types";

export const OPERATING_STOP = "owner_operating_stop";
export const OPERATIONS_ENABLED = `NOT EXISTS (SELECT 1 FROM settings
  WHERE key = '${OPERATING_STOP}' AND value IS NOT 'running')`;

export async function operatingStopped(db: D1Database): Promise<boolean> {
  const row = await db.prepare(`SELECT ${OPERATIONS_ENABLED} AS enabled`).first<{ enabled: number }>();
  return row?.enabled !== 1;
}

/**
 * Her exact control words, read by code so the stop works during a model outage. "stop everything"
 * only asks her to confirm (#582 review finding 7: a stop pauses all of Boss OS, morning email
 * included); her reply "yes, stop everything" stops; "resume" resumes at once.
 */
export const STOP_CONFIRM_WORDS = "yes, stop everything";
export function operatingStopCommand(words: string): boolean | "confirm" | null {
  switch (words.trim().toLowerCase().replace(/[.!]+$/, "")) {
    case "stop everything": return "confirm";
    case "yes, stop everything":
    case "yes stop everything": return true;
    case "resume": return false;
    default: return null;
  }
}

/*
 * AN EMAILED STOP READS HER INTENT, NOT HER EXACT BYTES (Simone parity with Wren/Walker, 28 Nov 2026; #618 review F3).
 * The stop used to be an exact match on her whole email, so "yes, stop everything" with "Sent from my iPhone", a
 * "--" signature, her name under it, or in Spanish was filed as an ordinary message and nothing paused.
 *   1. Her own words (the caller passes `herWords`: quotes and forwards cut) with the signature taken off
 *      (`stripSignature`, the same walk every work card uses). The exact words above still decide at once, with no
 *      model, so the stop works during an outage.
 *   2. Otherwise a model reads whether she is asking to pause, or resume, ALL of Boss OS, and whether she already
 *      confirmed. A stop she has not confirmed only asks her to (the two-step rule stays).
 *   3. A model that does not answer, or answers in any other shape, is "unread": the caller tells her it could not
 *      check and how to stop, and the email still goes on, so nothing she asked is dropped. Never ignored, never a
 *      guessed pause.
 */
export type OperatingStopReading = boolean | "confirm" | "unread" | null;
export type StopIntent = { intent: "stop" | "resume" | "none"; confirmed?: boolean } | null;
type StopReader = (env: Env, words: string) => Promise<StopIntent>;

const STOP_SYSTEM = [
  "You read one email the owner wrote to her chief of staff. Boss OS has an owner control that pauses EVERY agent and",
  "job until she resumes it. Decide only whether this email, now, asks to pause all of Boss OS (intent \"stop\"), to",
  "resume all of Boss OS after such a pause (intent \"resume\"), or neither (intent \"none\"). Any language counts.",
  "Stopping or resuming one job, email, agent or task is \"none\". A question, a quote, an example, a past or",
  "hypothetical stop, or a negation (\"don't stop\") is \"none\". \"confirmed\" is true only when she explicitly",
  "confirms the full stop in this email (for example \"yes, stop everything\"); a first ask is not confirmed.",
  'Answer with JSON only: {"intent": "stop"|"resume"|"none", "confirmed": true|false}.',
].join(" ");

// Her email is read on the model plan's first_read chain: paid first, then the free lanes with names masked (her own
// mail, rule private-data-routes, her ruling 25 Dec 2026).
const STOP_JSON = { name: "operating_stop", schema: { type: "object", properties: { intent: { type: "string", enum: ["stop", "resume", "none"] }, confirmed: { type: "boolean" } }, required: ["intent", "confirmed"] } };
const routerStopReader: StopReader = async (env, words) => {
  const { readLadder } = await import("../intake/firstRead");
  const walk = await readLadder<NonNullable<StopIntent>>(env, {
    prompt: `${STOP_SYSTEM}\n\nHer email:\n${words}`, json: STOP_JSON, caller: "operating_stop", herMail: true,
    read: (t) => {
      const j = readJsonObject(t) as { intent?: unknown; confirmed?: unknown } | null;
      return j && ["stop", "resume", "none"].includes(String(j.intent)) ? { intent: j.intent as "stop" | "resume" | "none", confirmed: j.confirmed === true } : "not the asked shape";
    },
  }).catch(() => null);
  return walk?.value ?? null;
};
let stopReaderImpl: StopReader = routerStopReader;
/** Tests swap in a fake model; null restores the router. */
export function setOperatingStopReader(f: StopReader | null): void { stopReaderImpl = f ?? routerStopReader; }

/** Her own direct words in, the control out. Never throws. */
export async function readOperatingStop(env: Env, words: string): Promise<OperatingStopReading> {
  const own = stripSignature(String(words ?? "")).trim();
  if (!own) return null;
  const exact = operatingStopCommand(own);
  if (exact !== null) return exact;
  const reading = await stopReaderImpl(env, own.slice(0, 4_000)).catch(() => null);
  if (!reading || !["stop", "resume", "none"].includes(reading.intent)) return "unread";
  if (reading.intent === "stop") return reading.confirmed === true ? true : "confirm";
  return reading.intent === "resume" ? false : null;
}

/** Her one line when no model could check an email for a stop. */
export const STOP_UNREAD_LINE = `No model could check this email for a stop just now. If you meant to pause Boss OS, reply “${STOP_CONFIRM_WORDS}” and it pauses at once.`;

/** Her one line when a stop could not be confirmed on a turn already running in the cloud. */
export const STILL_STOPPING = "A turn in the cloud is still stopping. It ends at its next check-in, usually within 3 minutes and 15 at the longest, and its work goes back to the queue.";

/**
 * The one writer of her stop, so every way she says it ends a running container turn too. A stop destroys it and
 * hands its ask back; `stillStopping` when that could not be confirmed. A resume starts and stops nothing.
 */
export async function setOperatingStop(env: Env, stopped: boolean, now: number): Promise<{ stopped: boolean; stillStopping: boolean }> {
  const db = env.DB;
  const state = stopped ? "stopped" : "running";
  await db.batch([
    db.prepare(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      WHERE excluded.updated_at >= settings.updated_at`)
      .bind(OPERATING_STOP, state, now),
    auditOfPrevious(db, { actor: "owner", lane: "ops", entityType: "setting", entityId: OPERATING_STOP,
      action: stopped ? "operations_stopped" : "operations_resumed" }, "rows", { onlyIfChanged: true }),
  ]);
  const isStopped = await operatingStopped(db);
  if (!stopped || !isStopped) return { stopped: isStopped, stillStopping: false };
  return { stopped: true, stillStopping: await endCloudTurns(env, now) };
}

/** True while a container turn may still be working. A lease that cannot be read counts as one. */
export async function cloudTurnHeld(db: D1Database): Promise<boolean> {
  try {
    const { leaseRow } = await import("../agents/cloud/lease");
    for (const agent of ["simone", "noelle"] as const) {
      const row = await leaseRow(db, agent);
      if (row?.state === "claimed" && row.runner === "cloud") return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Ends what is running; true when that could not be confirmed. */
async function endCloudTurns(env: Env, now: number): Promise<boolean> {
  try {
    // Loaded here: the turn code itself reads her stop.
    const { stopContainerTurns } = await import("../agents/cloud/turns");
    await stopContainerTurns(env, now);
  } catch {
    return true;
  }
  return cloudTurnHeld(env.DB);
}
