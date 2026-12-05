#!/usr/bin/env node
/**
 * `npm run accounts:check` — her social account plan (src/shared/boss/growth/accountsPlan.json, the copy on
 * Noelle's page) against its ruling in the personal and spry brains. Reads ~/Brains/<slug>.md (the hourly
 * pull's copy) or `--dir <folder>`. CI has no brain access, so the real run is on her Mac.
 *
 *   PASS exit 0 · DRIFT exit 1 · UNREAD exit 3 (a brain not read is never PASS)
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkAccountsPlan } from "../../src/shared/boss/growth/accountsPlan.mjs";
import { brainReader } from "../brains/map-check.mjs";

function main() {
  const i = process.argv.indexOf("--dir");
  const dir = i > 0 ? process.argv[i + 1] : join(homedir(), "Brains");
  const r = checkAccountsPlan(brainReader(dir));
  for (const l of r.lines) console.log(`accounts-check: ${l}`);
  console.log(`accounts-check: ${r.verdict} — ${r.read} brain(s) read from ${dir}, ${r.rows} account rows on the plan`);
  process.exit(r.verdict === "PASS" ? 0 : r.verdict === "DRIFT" ? 1 : 3);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
