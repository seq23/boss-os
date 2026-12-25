/*
 * ONE OWED LINE FOR A JOB THAT IS TWO SCRIPTS (25 Dec 2026). com.seq.boss-simone-commands runs
 * simone-commands.mjs and then simone.mjs, and a launch with two OWED lines reads as unread. So the first
 * script leaves its count in a file and the second takes it and says both. A count is taken once, and the
 * first script marks the file unread as it starts, so an earlier tick's count can never be read as this one's.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const countFile = (env = process.env) => env.BOSS_SIMONE_COUNT ?? join(env.HOME || homedir(), ".boss-os", "simone-commands.count");

/** `count` is {owed, done}, or null for "not counted yet". A file that cannot be written is named, never thrown. */
export function leaveCommandCount(count) {
  try {
    const path = countFile();
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, count ? `${count.owed} ${count.done}\n` : "");
  } catch (e) {
    console.error(`NAMED STOP [SIMONE_COUNT_NOT_KEPT] ${String(e?.message ?? e).slice(0, 200)}`);
  }
}

/** The commands pass's count, taken once. Null when there is none to read. */
export function takeCommandCount() {
  try {
    const path = countFile();
    const found = /^(\d+) (\d+)$/.exec(readFileSync(path, "utf8").trim());
    writeFileSync(path, "");
    return found ? { owed: Number(found[1]), done: Number(found[2]) } : null;
  } catch {
    return null;
  }
}

/** What Simone's own run owed and did, from the state runSimone returned. */
export function runCount(state) {
  if (state === "idle") return { owed: 0, done: 0 };
  return { owed: 1, done: state === "done" ? 1 : 0 };
}
