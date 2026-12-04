#!/usr/bin/env node
/**
 * npm run businesses:sync — writes the business kit's derived parts from the roster
 * (src/shared/boss/businesses/roster.mjs): each `newRow` into the scorecard manifest, and a starter
 * playbook for a business that has none. Never edits a playbook that exists. `--check` changes nothing
 * and exits 1 when anything would change (tests/businessKit.test.ts runs the same check).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROSTER, syncScorecard, playbookStub, PLAYBOOK_DIR } from "../../src/shared/boss/businesses/roster.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const check = process.argv.includes("--check");
const manifestPath = join(repo, "src/shared/boss/scorecard/manifest.json");
const before = readFileSync(manifestPath, "utf8");
const after = JSON.stringify(syncScorecard(JSON.parse(before), ROSTER), null, 2) + "\n";
const changes = [];
if (after !== before) changes.push("scorecard manifest");
for (const e of ROSTER) {
  const p = join(repo, PLAYBOOK_DIR, `${e.key}.md`);
  if (!existsSync(p)) { changes.push(`playbook ${e.key}`); if (!check) writeFileSync(p, playbookStub(e)); }
}
if (!check && after !== before) writeFileSync(manifestPath, after);
console.log(`OUTPUT ${changes.length} kit parts ${check ? "out of date" : "written"}${changes.length ? `: ${changes.join(", ")}` : ""}`);
process.exit(check && changes.length ? 1 : 0);
