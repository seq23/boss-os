#!/usr/bin/env node
/**
 * Review a plan before it goes to her (src/shared/boss/planReview.mjs).
 *   npm run -s plan:review -- <plan.md> [more.md ...]
 * Prints each plan's questions (unsourced constraints, a missing owner) and failures (an owned area
 * with no daily flow or growth entry, an abbreviation never spelled out, an empty strategy input).
 * Exit 0 clean (questions are listed, not failures), 1 any failure, 2 NAMED STOP when no plan was read.
 */
import { readFileSync } from "node:fs";
import { reviewPlan } from "../../src/shared/boss/planReview.mjs";

const files = process.argv.slice(2).filter((a) => !a.startsWith("--"));
let read = 0, failed = 0;
for (const f of files) {
  let md;
  try { md = readFileSync(f, "utf8"); } catch (e) { console.log(`${f}: not read: ${e.code ?? e.message}`); continue; }
  read++;
  const r = reviewPlan(md);
  console.log(`${f}: ${r.fails.length ? "FAIL" : "PASS"} (${r.fails.length} failing, ${r.questions.length} questions for her)`);
  for (const q of r.questions) console.log(`  QUESTION ${q}`);
  for (const x of r.fails) console.log(`  FAIL ${x}`);
  if (r.fails.length) failed++;
}
if (!read) { console.log("NAMED STOP [PLAN_REVIEW_NOTHING_READ]: no plan file was read."); process.exit(2); }
process.exit(failed ? 1 : 0);
