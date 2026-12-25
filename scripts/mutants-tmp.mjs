// Mutation proof, run on a GitHub runner from a throwaway branch: break each fix in turn, run its tests, list what went red.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const NODE = ["tests/unlinkedMentions.test.ts"];
const RULES = "src/shared/boss/growth/unlinkedMentions.mjs";
const STEP = "scripts/ops/ai-mentions.mjs";
const BOSS = ["-c", "vitest.boss.config.ts", "tests/boss/aiAnswers.test.ts"];
const ROUTE = "src/worker/boss/growth/aiAnswers.ts";

const M = [
  ["a page that could not be read is judged anyway", RULES, "  if (!res || res.error) return", "  return null;\n  if (!res || res.error) return", NODE],
  ["no stop when no cited page could be read", STEP, "if (out.pages > 0 && out.read === 0) {", "if (false) {", NODE],
  ["no stop when no site's cited pages were read", STEP, "if (!pool.sites.length) {", "if (false) {", NODE],
  ["a judge that fails counts as a mention", STEP, "catch { verdict = \"unsure\"; } }", "catch { verdict = \"us\"; } }", NODE],
  ["a page that links to the site is listed", RULES, "return { kind: \"linked\" };", "void 0;", NODE],
  ["our own pages counted as other people's", STEP, "pages.filter((p) => !ours(p.url))", "pages.filter(() => true)", NODE],
  ["a cited page that redirects to our own site is judged", STEP, "if (ours(res.final || page.url))", "if (false)", NODE],
  ["every page told again each week", RULES, "found.filter((f) => f.fresh)", "found.filter(() => true)", NODE],
  ["unread pages left out of the count line", RULES, "+ (notRead ? ", "+ (false ? ", NODE],
  ["no season / Google note on a verdict", "src/shared/boss/searchWatch/edits.mjs", "? [CAUSE_NOTE] : []", "? [] : []", ["tests/searchWatchEdits.test.ts"]],
  ["the weekly job no longer runs the step", "scripts/ops/ai-visibility.sh", "node scripts/ops/ai-mentions.mjs \"$WORK/openseo.jsonl\"", "true", NODE],
  ["a saved page is told as new again", ROUTE, "if (r.meta.changes) fresh.push", "fresh.push", BOSS],
  ["the route takes any row", ROUTE, "|| !pages.every(good)", "", BOSS],
];

function failed(args) {
  const r = spawnSync("npx", ["vitest", "run", ...args, "--reporter=json", "--outputFile=/tmp/m.json"], { encoding: "utf8", timeout: 600_000 });
  try {
    const out = JSON.parse(readFileSync("/tmp/m.json", "utf8"));
    execFileSync("rm", ["/tmp/m.json"]);
    const names = out.testResults.flatMap((f) => f.assertionResults.filter((a) => a.status === "failed").map((a) => a.fullName));
    return { names, total: out.numTotalTests, status: r.status };
  } catch (e) {
    return { names: [], total: 0, status: r.status, note: `${e.message}\n${(r.stderr || r.stdout).slice(-600)}` };
  }
}

let bad = 0;
for (const args of [NODE, ["tests/searchWatchEdits.test.ts"], BOSS]) {
  const b = failed(args);
  console.log(`BASELINE ${args.at(-1)}: ${b.total} tests, ${b.names.length} failed, exit ${b.status}${b.note ? ` ${b.note}` : ""}`);
  if (b.status !== 0 || !b.total) bad++;
}
for (const [what, file, from, to, args] of M) {
  const before = readFileSync(file, "utf8");
  if (!before.includes(from)) { console.log(`MUTANT NOT APPLIED: ${what} (${file})`); bad++; continue; }
  writeFileSync(file, before.replace(from, () => to));
  const r = failed(args);
  writeFileSync(file, before);
  console.log(`MUTANT ${what}: ${r.names.length} of ${r.total} red${r.note ? ` ${r.note}` : ""}`);
  for (const name of r.names) console.log(`    RED ${name}`);
  if (!r.names.length) bad++;
}
console.log(bad ? `MUTATION PROOF FAILED: ${bad}` : `MUTATION PROOF OK: ${M.length} mutants, each red`);
process.exit(bad ? 1 : 0);
