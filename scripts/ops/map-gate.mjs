#!/usr/bin/env node
/**
 * "Does the business map hold this job paused?" — asked by duty-run.sh before every Mac duty, before the
 * owner's brief (her ruling 5 Dec 2026: KDP is paused and handed to Noelle; the job reads the map, nothing
 * is unloaded from launchd).
 *
 *   node scripts/ops/map-gate.mjs <local_job>      # e.g. kdp-publish.sh
 *
 * The local job's name without its extension is its Schedule row id (kdp-publish.sh → kdp-publish). When a
 * paused, parked or off map entry lists that row under `jobs.rows` it prints the named skip
 * (SKIPPED [PAUSED_BY_OWNER] …) and exits 10, the same "skip, deliberately and named" code as duty-brief.mjs;
 * otherwise it prints nothing and exits 0. Rule 0: no job name, or a map that cannot be read, is a NAMED STOP
 * exit 2, so duty-run.sh never runs a job it could not clear.
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Pure: a local job name → its Schedule row id. */
export const rowIdOf = (localJob) => String(localJob ?? "").trim().replace(/\.(?:sh|mjs|js)$/, "");

export async function main(argv = process.argv.slice(2), { load = () => import("../../src/shared/boss/businessMap.mjs") } = {}) {
  const id = rowIdOf(argv[0]);
  if (!id) { console.error("NAMED STOP [NO_LOCAL_JOB] map-gate needs the job's script name."); return 2; }
  let pausedBy;
  try { ({ pausedBy } = await load()); if (typeof pausedBy !== "function") throw new Error("no pausedBy in businessMap.mjs"); }
  catch (e) { console.error(`NAMED STOP [MAP_UNREAD] the business map could not be read (${String(e?.message ?? e).slice(0, 160)}); ${id} is not run blind.`); return 2; }
  const p = pausedBy("rows", id);
  if (!p) return 0;
  console.log(p.line);
  return 10;
}

const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && isMain()) process.exit(await main());
