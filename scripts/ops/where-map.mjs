#!/usr/bin/env node
/**
 * ZORA: WHERE THINGS LIVE, CHECKED AGAINST THE MAC (overhaul task 10, 12 Dec 2026). Sunday 18:30 Central,
 * launchd com.seq.boss-where-map through duty-run.sh -> duty_where_map (migration 0411).
 *
 * Reads the one map (src/shared/boss/maps/where.json) and looks for every path, runbook file, command and boss-os
 * npm script it names on this Mac. Then it rewrites ~/README.md as the short pointer to the map, with the Mac's own
 * counts (repos, brains, jobs, skills), so the README can never drift from the map again.
 *
 * Rule 0: every run prints `OUTPUT <n> places checked`. Nothing checked is NAMED STOP [WHERE_NOTHING_CHECKED];
 * a place the map names that the Mac does not have is NAMED STOP [WHERE_MAP_DRIFT] with each one listed, exit 2,
 * and the README is still rewritten (it only points at the map). No model reads anything: plain code.
 *
 *   node scripts/ops/where-map.mjs            # check and write ~/README.md
 *   node scripts/ops/where-map.mjs --dry      # check only
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { machineProblems, manifestProblems, readmeText } from "../../src/shared/boss/maps/where.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** How many entries in a folder pass `keep`; null when the folder cannot be read (never 0). */
function countIn(dir, keep) {
  try { return readdirSync(dir).filter(keep).length; } catch { return null; }
}

/** The Mac's own counts for the README. A folder that cannot be read is null, written "not read". */
export function macCounts(home) {
  return {
    repos: countIn(join(home, "GitHub"), (n) => !n.startsWith(".") && !n.startsWith("_")),
    brains: countIn(join(home, "Brains"), (n) => n.endsWith(".md")),
    jobs: countIn(join(home, "Library", "LaunchAgents"), (n) => n.startsWith("com.seq.") && n.endsWith(".plist")),
    skills: countIn(join(home, ".claude", "skills"), (n) => !n.startsWith(".")),
  };
}

function onPath(program) {
  try { execFileSync("/bin/bash", ["-lc", `command -v -- ${JSON.stringify(program)}`], { stdio: "ignore" }); return true; } catch { return false; }
}

/** One run. Returns the exit code. `deps` lets the tests hand in a fake machine. */
export function run({ argv = process.argv.slice(2), home = homedir(), map = null, look = null, write = writeFileSync, now = new Date(), log = console.log } = {}) {
  const dry = argv.includes("--dry");
  const m = map ?? JSON.parse(readFileSync(join(ROOT, "src/shared/boss/maps/where.json"), "utf8"));
  const bad = manifestProblems(m);
  if (bad.length) { log(`NAMED STOP [WHERE_MAP_INVALID] ${bad.join("; ")}`); return 2; }
  const machine = look ?? {
    exists: (p) => existsSync(p),
    onPath,
    npmScripts: new Set(Object.keys(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts ?? {})),
  };
  const { checked, problems } = machineProblems(m, machine, home);
  // Owed: every place the map names (the count comes from the map, not from what is on this Mac).
  log(owedLines(checked, "places checked"));
  log(outputLine(checked, "places checked"));
  if (!checked) { log("NAMED STOP [WHERE_NOTHING_CHECKED] the map named nothing to look for"); return 2; }
  if (!dry) {
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(now);
    const target = join(home, "README.md");
    write(`${target}.tmp`, readmeText(m, macCounts(home), day));
    if (write === writeFileSync) renameSync(`${target}.tmp`, target);
    log(`README ${target} rewritten`);
  }
  if (problems.length) {
    for (const p of problems) log(`DRIFT ${p}`);
    log(`NAMED STOP [WHERE_MAP_DRIFT] ${problems.length} of ${checked} places on the map are not on this Mac: fix the map (src/shared/boss/maps/where.json) or the Mac`);
    return 2;
  }
  log(`DONE where-map: all ${checked} places found`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(run());
