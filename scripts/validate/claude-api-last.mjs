#!/usr/bin/env node
/**
 * claude-api-last.mjs — THE CLAUDE API IS THE LAST RESORT (her ruling 11 Dec 2026: "claude api credit should be a last
 * resort when everything is out nothing should run on it"). Part of `npm run validate:ai-boundary`; alone:
 * `npm run validate:api-last`. Fails (exit 1, each problem named) when:
 *   (a) any kind or step-up in src/shared/models/chains.json holds `claude_api` anywhere but last (chains.mjs apiLastProblems);
 *   (b) a source file under src/ or scripts/ reaches the API outside a chain walker: hands an adapter `claudeApiLedger`
 *       (the Worker's Anthropic adapter refuses without it), takes the Anthropic wiring (`WIRING_BY_PROVIDER.get("prv_anthropic")`),
 *       takes the Worker's capped-API caller (`cappedClaudeApi(`), calls any-model's `apiCredit(`, or names the spend
 *       endpoint `api.anthropic.com/v1/messages`.
 * The walkers are named one by one in WALKERS with their reason; nothing drifts in behind them. WKYS's paid product
 * engine lives in its own repo and keeps its own API route by her ruling ("the paid wkys is api and thats fine").
 * One caller is her named exception, not a walker: the Worker's outreach reply read (her answer 16 Dec 2026, "ok keep
 * this to paid models then sinc its important"), on the capped API at once, every call on the ledger.
 * `--self-test` feeds a chain with the API second and a stray caller through the same checks and asserts both are caught.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { CHAINS, apiLastProblems } from "../../src/shared/models/chains.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** The only files that may reach the Claude API, each a walker of the chain order (or the adapter itself). */
export const WALKERS = new Map([
  ["src/worker/boss/router/anthropic.ts", "the Anthropic adapter: refuses any call without the cap's ledger"],
  ["src/worker/boss/router/backends.ts", "the adapter registry: names the wiring, performs no call"],
  ["src/worker/boss/router/types.ts", "the adapter context's type (claudeApiLedger)"],
  ["src/worker/boss/router/claudeApi.ts", "cappedClaudeApi: the Worker's one capped-API call, the ledger always handed to the adapter"],
  ["src/worker/boss/intake/firstRead.ts", "planRungs: the Worker's first_read walker; the API last and only when her Mac is down"],
  ["src/worker/boss/outreach/classify.ts", "NAMED EXCEPTION, outreach reply reads only (her answer 16 Dec 2026, asked how outreach replies should be sorted in the cloud: \"ok keep this to paid models then sinc its important\"): readOnClaudeApi reads each reply on kind 3's capped API step at once, never a free lane, no Mac wait; every call is a ledger row counted against the cap"],
  ["src/worker/boss/router/index.ts", "the registry router: reaches Anthropic only through a provider_registry row (none in production, 11 Dec 2026)"],
  ["src/worker/boss/router/bench.ts", "the model bench: measures registry models only (no Anthropic row in production, 11 Dec 2026)"],
  ["scripts/ops/lib/any-model.mjs", "readAnyModel: the Mac's walker; the API last, never past an untried Mac lane"],
]);

const PATTERNS = [
  [/claudeApiLedger\s*:/, "hands an adapter claudeApiLedger"],
  [/WIRING_BY_PROVIDER\.get\(\s*["']prv_anthropic["']\s*\)/, "takes the Anthropic wiring"],
  [/\bcappedClaudeApi\s*\(/, "takes the Worker's capped-API caller"],
  [/\bapiCredit\s*\(/, "calls any-model's apiCredit"],
  [/api\.anthropic\.com\/v1\/messages/, "names the API's spend endpoint"],
];

/** Problems in a map of { relativePath: source }. Pure: the real tree and the self-test go through it. */
export function callerProblems(files, walkers = WALKERS) {
  const out = [];
  for (const [rel, src] of Object.entries(files)) {
    if (walkers.has(rel)) continue;
    for (const [re, what] of PATTERNS) if (re.test(src)) out.push(`${rel}: ${what} outside a chain walker (the Claude API is the last step of a chain, never called directly)`);
  }
  return out;
}

function sourceFiles() {
  const files = {};
  const walk = (dir) => {
    for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (e.name !== "node_modules" && rel !== "scripts/validate") walk(rel); }
      else if (/\.(ts|tsx|mjs|js|sh)$/.test(e.name) && !/\.d\.m?ts$/.test(e.name)) files[rel] = readFileSync(path.join(ROOT, rel), "utf8");
    }
  };
  walk("src");
  walk("scripts");
  return files;
}

function selfTest() {
  const bad = structuredClone(CHAINS);
  bad.kinds["3"].order.splice(1, 0, { lane: "claude_api", model: "haiku" });
  bad.kinds["3"].stepUp = [{ lane: "claude_api", model: "sonnet" }, { lane: "claude_seat", model: "sonnet" }];
  const chainCaught = apiLastProblems(bad);
  const callers = callerProblems({
    "src/worker/boss/x.ts": `await wiring.adapter.complete(req, { apiKey, claudeApiLedger: { db } });`,
    "scripts/ops/y.mjs": `const r = await apiCredit(input, process.env);`,
    "scripts/ops/z.mjs": `fetch("https://api.anthropic.com/v1/messages", {})`,
    "src/worker/boss/w.ts": `const wiring = WIRING_BY_PROVIDER.get("prv_anthropic");`,
    "src/worker/boss/outreach/engine.ts": `const api = cappedClaudeApi(env, { db, caller: "x", kind: "3" });`,
    "scripts/ops/lib/any-model.mjs": `apiCredit(input)`,
  });
  const fails = [];
  if (chainCaught.length !== 2) fails.push(`chain check caught ${chainCaught.length} of 2`);
  if (callers.length !== 5) fails.push(`caller check caught ${callers.length} of 5 (the walker must pass)`);
  if (apiLastProblems(CHAINS).length) fails.push("the real chain file fails (run without --self-test)");
  if (fails.length) { console.error(`claude-api-last --self-test FAILED: ${fails.join("; ")}`); return 1; }
  console.log("claude-api-last --self-test: a chain with the API early and 5 stray callers are caught; the walker passes");
  return 0;
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const files = sourceFiles();
  const problems = [...apiLastProblems(CHAINS), ...callerProblems(files)];
  for (const [rel] of WALKERS) if (!(rel in files)) problems.push(`WALKERS names ${rel}, which is gone`);
  if (problems.length) { for (const p of problems) console.error(`claude-api-last: ${p}`); return 1; }
  console.log(`claude-api-last: every kind ends with claude_api; ${Object.keys(files).length} files scanned, only the ${WALKERS.size} walkers reach it`);
  return 0;
}

process.exit(main());
