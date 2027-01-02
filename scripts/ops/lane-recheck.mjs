#!/usr/bin/env node
/**
 * A SIGN-IN MARKED DEAD ON HER MAC IS TRIED AGAIN by the same check the daily probe runs (plan step p0-deadskip):
 * once an hour, and at once when the vault file has changed since the last try. The first check that answers clears
 * it. Runs from the five-minute poll (agent-claim.sh); with nothing dead it makes one read and stops.
 *
 * The vault file is never opened, only its modification time is looked at.
 */
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { probeSeat } from "./credential-check.mjs";
import { laneStore } from "./lib/lane-store.mjs";
import { probeCodex, probeSimoneAgy } from "./lib/lane-probes.mjs";
import { bossMachine } from "./noelle.mjs";

export const RECHECK_MS = 3_600_000;

export const CHECKS = Object.freeze({
  claude: () => probeSeat(),
  codex: () => ({ id: "cred_lane_codex", ...probeCodex() }),
  agy: () => ({ id: "cred_lane_agy_simone", ...probeSimoneAgy() }),
});

/** Due an hour after the last reading or try, or when the vault changed after it. */
export function isDue(row, { now, vaultAt, tried }) {
  const last = Math.max(Number(row.read_at) || 0, Number(tried) || 0);
  return now - last >= RECHECK_MS || vaultAt > last;
}

/** Returns one line per sign-in tried, or null when the lane state could not be read. */
export async function recheck({ store, vaultAt, stamps, now = Date.now(), checks = CHECKS }) {
  const dead = await store.dead();
  if (!dead) return null;
  const lines = [];
  for (const row of dead) {
    const check = checks[row.family];
    if (!check || !isDue(row, { now, vaultAt, tried: stamps[row.family] })) continue;
    stamps[row.family] = now;
    let probe;
    try { probe = await check(); } catch { probe = { state: "unknown" }; }
    const wrote = await store.probed([probe]);
    lines.push(`LANE_RECHECK ${row.family}: ${probe.state}${wrote === false ? " (not written)" : ""}`);
  }
  return lines;
}

async function main(env = process.env) {
  if (!env.BOSS_OPEN_LOOPS_TOKEN) { console.error("NAMED STOP [NO_MACHINE_TOKEN] run through the vault."); process.exit(4); }
  const file = join(env.BOSS_OS_HOME || join(homedir(), ".boss-os"), "lane-recheck.json");
  let stamps = {};
  try { stamps = JSON.parse(readFileSync(file, "utf8")); } catch { /* first run */ }
  let vaultAt = 0;
  try { vaultAt = statSync(join(homedir(), ".west-peek-os", "vault", "secrets.vault")).mtimeMs; } catch { /* no vault here: the hourly try still runs */ }
  const lines = await recheck({ store: laneStore({ api: bossMachine(fetch, env, "/agent-lanes"), place: "mac" }), vaultAt, stamps });
  if (lines === null) { console.error("NAMED STOP [LANE_STATE_UNREAD] the lane state did not answer; nothing was rechecked."); process.exit(6); }
  if (!lines.length) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(stamps));
  for (const line of lines) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
