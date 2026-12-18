#!/usr/bin/env node
// Counts of what runs where, read from the Schedule manifest and launchd/*.txt, never typed.
// docs/boss/OPERATING_FACTS.md quotes these numbers; tests/jobCounts.test.ts fails when the doc drifts.
// Run `node scripts/ops/job-counts.mjs` to print them.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const lines = (file) =>
  readFileSync(join(root, file), "utf8")
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("#"));

export function jobCounts() {
  const rows = JSON.parse(readFileSync(join(root, "src/shared/boss/schedule/manifest.json"), "utf8")).rows;
  const mac = rows.filter((r) => r.system === "mac");
  const running = mac.filter((r) => !r.paused);
  const stays = new Set(lines("launchd/stays-on-mac.txt").map((l) => l.split("\t")[0]));
  const retired = lines("launchd/retired.txt").map((l) => l.split("\t"));
  const retiredIds = retired.flatMap((c) => (c[1] || "").split(",").filter(Boolean));
  const backups = running.filter((r) => r.trigger?.backup_launchd).map((r) => r.id);
  const ruledToStay = running.filter((r) => stays.has(r.id)).length + backups.length;
  return {
    macRows: mac.length,
    macPaused: mac.length - running.length,
    macRunning: running.length,
    staysListed: stays.size,
    backupPairs: backups.length,
    ruledToStay,
    onNeitherList: running.length - ruledToStay,
    retiredLabels: retired.length,
    retiredScheduleIds: retiredIds.length,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(jobCounts(), null, 2));
