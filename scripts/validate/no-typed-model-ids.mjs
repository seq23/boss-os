#!/usr/bin/env node
/**
 * no-typed-model-ids.mjs — a Claude model id is written in ONE place: src/shared/models/chains.json.
 *
 * Her question, 18 Dec 2026: "are we sure the model plan artifact is the source of truth for every model routing and
 * usage job?" It was not: Toni's mail watch, the duty kit's default, KDP sign-in, the duty author, the repo lane's
 * phases and the router's direct Anthropic row each typed their own id (several still on Haiku 4.5), so the Model plan
 * page could say one thing while a job ran another. The rule one-model-order already said "no repo types an order or
 * model id elsewhere"; this is its check for Claude ids. Code reads `CHAINS.models.claude_seat.<haiku|sonnet|opus>`
 * (her plan seat) or `CHAINS.models.claude_api.<…>` (the capped API) from src/shared/models/chains.mjs.
 *
 * Scanned: src/** and scripts/** (.ts, .tsx, .mjs, .js). Not scanned: chains.json itself, tests, validators (their
 * fixtures name ids on purpose), .d.mts, comments. ALLOWED lists the few places a typed id is data owned elsewhere, each
 * with its reason; an entry whose line no longer holds an id fails, so the list cannot rot.
 *
 *   node scripts/validate/no-typed-model-ids.mjs            scan
 *   node scripts/validate/no-typed-model-ids.mjs --self-test planted cases
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const MODEL_ID = /["'`]claude-(?:haiku|sonnet|opus)-\d[\w.-]*["'`]/;
const SKIP_DIRS = new Set(["node_modules", "validate", "models", "__tests__", "fixtures"]);
const EXT = /\.(ts|tsx|mjs|js)$/;

/** file → why its typed id is data owned elsewhere. */
export const ALLOWED = {
  "scripts/ops/credential-check.mjs": "duty_credentials' row (migration 0241) pins this id and validate:duty-delivery holds the script to the row; it moves with that row",
};

const isComment = (line) => /^\s*(\/\/|\*|\/\*)/.test(line);

/** Problems in one file's text. Pure. */
export function fileProblems(rel, text) {
  const out = [];
  text.split("\n").forEach((line, i) => {
    if (isComment(line) || !MODEL_ID.test(line)) return;
    if (rel in ALLOWED) return;
    out.push(`${rel}:${i + 1}: types a Claude model id (${line.match(MODEL_ID)[0]}); read it from CHAINS.models in src/shared/models/chains.mjs`);
  });
  return out;
}

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); continue; }
    if (EXT.test(e.name) && !/\.(test|spec)\./.test(e.name) && !e.name.endsWith(".d.mts")) out.push(path.join(dir, e.name));
  }
  return out;
}

export function scan(root = ROOT) {
  const problems = [];
  const files = [...walk(path.join(root, "src")), ...walk(path.join(root, "scripts"))];
  for (const f of files) problems.push(...fileProblems(path.relative(root, f), readFileSync(f, "utf8")));
  for (const rel of Object.keys(ALLOWED)) {
    let text = "";
    try { text = readFileSync(path.join(root, rel), "utf8"); } catch { problems.push(`ALLOWED names ${rel}, which is gone`); continue; }
    if (!text.split("\n").some((l) => !isComment(l) && MODEL_ID.test(l))) problems.push(`ALLOWED names ${rel}, which no longer types an id: take it off the list`);
  }
  return { files: files.length, problems };
}

function selfTest() {
  const fails = [];
  const expect = (name, got, want) => { if (got !== want) fails.push(`${name}: expected ${want}, got ${got}`); };
  expect("a typed seat id", fileProblems("scripts/ops/x.mjs", `const m = "claude-haiku-4-5-20251001";`).length, 1);
  expect("a typed API id in a template", fileProblems("src/worker/x.ts", "slug: `claude-sonnet-5-5`,").length, 1);
  expect("a comment naming an id", fileProblems("src/worker/x.ts", " * Every run was `claude-haiku-4-5` on Claude Code").length, 0);
  expect("the alias read from chains", fileProblems("src/worker/x.ts", "model: CHAINS.models.claude_seat.haiku,").length, 0);
  expect("a bare alias", fileProblems("src/worker/x.ts", `model: "haiku",`).length, 0);
  expect("an allowed file", fileProblems("scripts/ops/credential-check.mjs", `const M = "claude-haiku-4-5-20251001";`).length, 0);
  if (fails.length) { console.error(`no-typed-model-ids --self-test FAILED:\n- ${fails.join("\n- ")}`); process.exit(1); }
  console.log("no-typed-model-ids --self-test: every planted case judged right");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--self-test")) selfTest();
  else {
    const { files, problems } = scan();
    if (files < 100) { console.error(`NAMED STOP [SCAN_TOO_SMALL] only ${files} files read; that is a broken walk, not a clean repo`); process.exit(2); }
    if (problems.length) { console.error(`no-typed-model-ids FAILED:\n- ${problems.join("\n- ")}`); process.exit(1); }
    console.log(`no-typed-model-ids: OK (${files} files; every Claude model id comes from chains.json)`);
  }
}
