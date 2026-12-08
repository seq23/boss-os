#!/usr/bin/env node
/**
 * GENERATE `docs/boss/OWNER_REQUESTS_STATUS.md` FROM THE REPO'S OWNER-REQUEST REGISTRIES AND
 * `src/shared/boss/openLoops/open-loops.json`.
 *
 *   node scripts/ops/generate-owner-requests-status.mjs          # write docs/boss/OWNER_REQUESTS_STATUS.md
 *   node scripts/ops/generate-owner-requests-status.mjs --check  # exit 1 if the committed file is stale
 *
 * Fails loudly (exit 1) if any owner request or approved decision has no row in open-loops.json or
 * contradicts its source registry — it never writes a status file from an inconsistent tracking list.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  SOURCE_PATHS,
  ownerRequestsProblems,
  renderOwnerRequestsStatus,
} from "../../src/shared/boss/openLoops/ownerRequests.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OPEN_LOOPS_PATH = "src/shared/boss/openLoops/open-loops.json";
export const STATUS_PATH = "docs/boss/OWNER_REQUESTS_STATUS.md";

function readJson(rel) {
  return JSON.parse(readFileSync(join(ROOT, rel), "utf8"));
}

export function loadRepoState(root = ROOT) {
  const load = (rel) => JSON.parse(readFileSync(join(root, rel), "utf8"));
  const sources = {
    businessMap: load(SOURCE_PATHS.businessMap),
    fullAgents: load(SOURCE_PATHS.fullAgents),
    accountsPlan: load(SOURCE_PATHS.accountsPlan),
    accountsSetup: load(SOURCE_PATHS.accountsSetup),
  };
  const openLoopsFile = load(OPEN_LOOPS_PATH);
  const statusFile = join(root, STATUS_PATH);
  const statusMarkdown = existsSync(statusFile) ? readFileSync(statusFile, "utf8") : "";
  return { sources, openLoopsFile, statusMarkdown };
}

function main() {
  const check = process.argv.includes("--check");
  const { sources, openLoopsFile, statusMarkdown } = loadRepoState(ROOT);
  const problems = ownerRequestsProblems(sources, openLoopsFile);
  if (problems.length) {
    for (const p of problems) console.error(`FAIL ${p}`);
    console.error(`NAMED STOP [OWNER_REQUEST_UNTRACKED] ${problems.length} problem(s) in ${OPEN_LOOPS_PATH}`);
    process.exit(1);
  }
  const rendered = renderOwnerRequestsStatus(sources, openLoopsFile);
  if (check) {
    if (statusMarkdown !== rendered) {
      console.error(`NAMED STOP [STALE_STATUS_FILE] ${STATUS_PATH} does not match generated output.`);
      console.error("  Run: npm run owner-requests:generate");
      process.exit(1);
    }
    console.log(`OUTPUT ${openLoopsFile.rows.length} owner-requested items verified in ${STATUS_PATH}`);
    return;
  }
  writeFileSync(join(ROOT, STATUS_PATH), rendered, "utf8");
  console.log(`OUTPUT ${openLoopsFile.rows.length} owner-requested items written to ${STATUS_PATH}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
