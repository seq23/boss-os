#!/usr/bin/env node
/**
 * ai-map.mjs: the AI and accounts map, generated from code.
 *
 *   npm run ai-map                       write docs/AI_AND_ACCOUNTS_MAP.md and docs/ai-accounts-map.html
 *   npm run ai-map:check                 CI: the checks, and the two files equal a fresh render (exit 0 clean, 1 problems)
 *   npm run ai-map -- --refresh-siblings Mac: re-read her other checkouts and launchd into src/shared/aiMap/siblings.json
 *   npm run ai-map -- --mac              Mac: the snapshot still equals what her checkouts say now (exit 2 if none found)
 *   npm run ai-map -- --live [--html-out path]
 *                                        Mac: a copy of the page with Today read from Cloudflare and OpenRouter
 *                                        (through the vault; never printed). Default ~/Work/ai-map/ai-accounts-map.html
 *   npm run ai-map -- --self-test
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { allProblems, openrouterUsage, renderHtml, renderMarkdown, renderProblems, workersUsage } from "./lib/ai-map.mjs";
import { loadSources, readSiblings, renderModel } from "./lib/ai-map-sources.mjs";
import { selfTest } from "./lib/ai-map-selftest.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const MD = "docs/AI_AND_ACCOUNTS_MAP.md";
const HTML = "docs/ai-accounts-map.html";
const SNAP = "src/shared/aiMap/siblings.json";
const tryRead = (p) => { try { return readFileSync(join(root, p), "utf8"); } catch { return null; } };
const census = (src) => `${src.m.accounts.length} accounts; ${src.m.processes.length} processes; ${Object.keys(src.chains.lanes).length} lanes; ${Object.keys(src.chains.kinds).length} kinds; ${Object.keys(src.m.secrets).length} AI secret names; ${Object.keys(src.snapshot?.repos || {}).length} sibling repos in the snapshot (${src.snapshot?.readAt || "never read"})`;

function problemsOf(src) {
  return allProblems({ chains: src.chains, m: src.m, wpos: src.wpos, kindsText: src.kindsText, files: src.files, tracked: src.tracked, workflowSecrets: src.workflowSecrets, bindings: src.bindings, snapshot: src.snapshot, localRead: src.localRead, extraText: src.extraText });
}
function report(problems, src, label) {
  console.log(census(src));
  if (problems.length) { console.log(`${label}: ${problems.length} problem(s)`); for (const p of problems) console.log(`  - ${p}`); process.exit(1); }
  console.log(`${label}: clean`);
  process.exit(0);
}

if (has("--self-test")) {
  const r = await selfTest(root);
  console.log(r.ok ? `ai-map self-test: ${r.n} cases passed` : `ai-map self-test FAILED:\n  ${r.failures.join("\n  ")}`);
  process.exit(r.ok ? 0 : 1);
}

let src = loadSources(root);

if (has("--refresh-siblings")) {
  const snap = await readSiblings(src.m, { root });
  if (!Object.keys(snap.repos).length) { console.log("NAMED STOP [AI_MAP_NOTHING_CHECKED]: no sibling repo found under ~/GitHub"); process.exit(2); }
  writeFileSync(join(root, SNAP), JSON.stringify(snap, null, 2) + "\n");
  console.log(`wrote ${SNAP}: ${Object.keys(snap.repos).length} repos read, not on this Mac: ${snap.notOnThisMac.join(", ") || "none"}; ${snap.macJobs.length} launchd jobs`);
  process.exit(0);
}

if (has("--mac")) {
  const fresh = await readSiblings(src.m, { root });
  if (!Object.keys(fresh.repos).length) { console.log("NAMED STOP [AI_MAP_NOTHING_CHECKED]: no sibling repo found under ~/GitHub"); process.exit(2); }
  const strip = (s) => JSON.stringify({ ...s, readAt: null });
  const problems = problemsOf(src);
  if (strip(fresh) !== strip(src.snapshot || {})) problems.push("src/shared/aiMap/siblings.json is stale: her checkouts changed. Run npm run ai-map -- --refresh-siblings, then npm run ai-map, and commit");
  console.log(`not on this Mac: ${fresh.notOnThisMac.join(", ") || "none"}; ${fresh.macJobs.length} launchd jobs read`);
  report(problems, src, "ai-map --mac");
}

const model = renderModel(src);
const md = renderMarkdown(model);
const html = renderHtml(model);

if (has("--live")) {
  const env = process.env;
  const live = {};
  for (const a of src.m.accounts.filter((x) => x.live?.accountEnv)) live[a.id] = await workersUsage({ account: env[a.live.accountEnv], token: env[a.live.tokenEnv] });
  for (const a of src.m.accounts.filter((x) => x.live?.openrouterKey)) live[a.id] = await openrouterUsage({ key: env.OPENROUTER_API_KEY });
  const out = args[args.indexOf("--html-out") + 1]?.startsWith("--") === false && has("--html-out") ? args[args.indexOf("--html-out") + 1] : join(homedir(), "Work/ai-map/ai-accounts-map.html");
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, renderHtml(renderModel(src, { live })));
  const read = Object.entries(live).map(([id, r]) => `${id}: ${r.notRead ? `not read (${r.notRead})` : "read"}`).join("; ");
  console.log(`wrote ${out}\n${read}`);
  process.exit(0);
}

if (has("--check")) {
  const problems = [...problemsOf(src), ...renderProblems({ chains: src.chains, wpos: src.wpos, model, md, html })];
  if (tryRead(MD) !== md) problems.push(`${MD} differs from a fresh render: run npm run ai-map and commit it`);
  if (tryRead(HTML) !== html) problems.push(`${HTML} differs from a fresh render: run npm run ai-map and commit it`);
  report(problems, src, "ai-map:check");
}

writeFileSync(join(root, MD), md);
writeFileSync(join(root, HTML), html);
console.log(`wrote ${MD} and ${HTML}`);
console.log(census(src));
const problems = [...problemsOf(src), ...renderProblems({ chains: src.chains, wpos: src.wpos, model, md, html })];
if (problems.length) { for (const p of problems) console.log(`  - ${p}`); process.exit(1); }
