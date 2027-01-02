#!/usr/bin/env node
/**
 * THE REST GUARD (overhaul plan gap 7, 4 Dec 2026: "nothing guards against 14-hour chat days"; "after X hours in chat,
 * Simone takes over until morning").
 *
 * Hourly from 12:50 to 23:50 Central (launchd com.seq.boss-rest-guard) this counts the distinct clock hours today in
 * which SHE typed a message to Claude Code (scripts/ops/lib/typed-messages.mjs `activeHours`; agents never count).
 * At REST_HOURS (12) or more:
 *   1. Imani, who owns the practice, sends her ONE gentle note that day (a marker per day; a second run the same day sends nothing);
 *   2. the hold file says "resting" for the rest of that local day, and the notices drain (task-notices.mjs) keeps
 *      every notice that ASKS her for something (a stop, a could-not-do, a missing key …) until the next day's first
 *      tick. Answers to work she asked for still go at once: the guard never blocks her.
 * Nothing is stopped, locked or refused: she can keep working.
 *
 * RULE 0. Logs that cannot be read → NAMED STOP [REST_GUARD_LOGS_UNREAD] exit 2, no hold and no note: "unknown",
 * never "rested". A note Resend refused → NAMED STOP [REST_GUARD_NOTE_REFUSED] exit 5, the marker not written, so
 * the next hour tries again. Message text never leaves the Mac from here: only the count of hours is used.
 * Each hourly run goes through duty-run.sh (com.seq.boss-rest-guard), so it is a recorded, measured run.
 *
 *   npm run rest-guard            # the hourly run
 *   npm run rest-guard -- --dry   # say what it would do, send and write nothing
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { readTypedMessages, activeHours, localDay } from "./lib/typed-messages.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";

export const REST_HOURS = 12;
/** Who signs the note: the seat that owns duty_rest_guard (Imani, Director of Practice, 0410). */
export const REST_SENDER = "Imani";
export const restDir = () => join(process.env.BOSS_OS_STATE_DIR ?? join(homedir(), ".boss-os"), "rest-guard");
export const holdFile = (dir = restDir()) => join(dir, "hold.json");
export const toldFile = (day, dir = restDir()) => join(dir, `told-${day}`);

/** Is the hold on now? Only for the local day it was written; anything unreadable is "no hold". */
export function restHoldActive({ dir = restDir(), now = Date.now() } = {}) {
  try {
    const h = JSON.parse(readFileSync(holdFile(dir), "utf8"));
    return h?.day === localDay(now);
  } catch { return false; }
}

/**
 * The note Imani sends (12 Dec 2026: the rest guard is Imani's duty_rest_guard, migration 0410; it was Simone's): a Note layout, one short paragraph, nothing for her to do. Its words say only what is true:
 * the measure is distinct clock hours of typing (not hours worked), the hold ends at the drain's first tick of the
 * next day (04:05 Central), answers still come, and a reply reaches Imani. Pure.
 */
export function restNote(hours) {
  return {
    subject: `${hours} hours with Claude today`,
    layout: {
      happened: "I'm holding anything that needs a decision or a fix from you until morning, so it will be waiting when you wake up. Answers to things you asked for still arrive as usual. If something can't wait, reply here.",
      details: [],
    },
    owner: { layout: "note", why: `You've been at it about ${hours} hours today`, act: "Nothing for you to do tonight" },
  };
}

/**
 * One run. `send` and `read` are injected for tests. Returns { code, hours, held, told }.
 */
export async function restGuard({ now = Date.now(), dir = restDir(), read = readTypedMessages, send, dry = false, log = console.log }) {
  const day = localDay(now);
  const msgs = await read({ sinceMs: now - 26 * 3_600_000, untilMs: now + 1 });
  if (!Array.isArray(msgs)) { log(owedLines(null, "days checked")); log("NAMED STOP [REST_GUARD_LOGS_UNREAD] the Claude Code logs could not be read; no hold, no note"); return { code: 2, hours: null, held: false, told: false }; }
  const hours = activeHours(msgs, day);
  // The census is the day checked, not the hours: a quiet day is a check done, never an OK with nothing made.
  log(owedLines(1, "days checked"));
  log(outputLine(1, `days checked (${hours} active hours on ${day}; the guard starts at ${REST_HOURS})`));
  if (hours < REST_HOURS) return { code: 0, hours, held: false, told: false };
  if (dry) { log(`DRY RUN — would hold her asks for the rest of ${day}${existsSync(toldFile(day, dir)) ? "" : " and send Imani's note"}`); return { code: 0, hours, held: false, told: false }; }
  mkdirSync(dir, { recursive: true });
  writeFileSync(holdFile(dir), JSON.stringify({ day, hours, at: new Date(now).toISOString() }));
  if (existsSync(toldFile(day, dir))) return { code: 0, hours, held: true, told: false };
  const r = await send(restNote(hours));
  if (!r?.ok) { log(`NAMED STOP [REST_GUARD_NOTE_REFUSED] Imani's note was not sent: ${r?.error ?? "no answer"}; the next hour tries again`); return { code: 5, hours, held: true, told: false }; }
  mkdirSync(dirname(toldFile(day, dir)), { recursive: true });
  writeFileSync(toldFile(day, dir), new Date(now).toISOString());
  log(`Imani's rest note sent (${hours} hours)`);
  return { code: 0, hours, held: true, told: true };
}

export async function main(argv = process.argv.slice(2)) {
  const { sendAsEmployee, ownerTo } = await import("./notify.mjs");
  const res = await restGuard({ dry: argv.includes("--dry"), send: (note) => sendAsEmployee(REST_SENDER, { to: ownerTo(), alert: "reminder", ...note }) });
  return res.code;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main());
