/**
 * ai-map-sources.mjs: the reading half of the AI and accounts map. Reads files; the checks and the
 * two renderers are in ai-map.mjs and take what this returns.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildModel, isAiSecretName, isScanned, callsModel, workflowSecretNames } from "./ai-map.mjs";

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const tryRead = (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } };

/** `[ai]` in a wrangler.toml, or an "ai" object in wrangler.jsonc; with the account id's first 6 characters when the file names one. */
export function wranglerAi(file, text) {
  if (text == null) return null;
  const hasToml = /^\s*\[ai\]/m.test(text);
  const hasJson = /"ai"\s*:\s*\{/.test(text);
  if (!hasToml && !hasJson) return null;
  const id = /account_id"?\s*[=:]\s*"([0-9a-f]{32})"/i.exec(text)?.[1] || null;
  return { file, accountPrefix: id ? id.slice(0, 6) : null };
}

export function loadSources(root) {
  const chains = readJson(join(root, "src/shared/models/chains.json"));
  const m = readJson(join(root, "src/shared/aiMap/manifest.json"));
  const wpos = readJson(join(root, "docs/model-plan/west-peek-os-modelOrder.json")).modelOrder;
  const kindsText = readJson(join(root, "docs/model-plan/kinds.json"));
  const snapPath = join(root, "src/shared/aiMap/siblings.json");
  const snapshot = existsSync(snapPath) ? readJson(snapPath) : null;
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", maxBuffer: 64e6 }).split("\n").filter(Boolean);
  const files = tracked.filter(isScanned).map((file) => ({ file, source: tryRead(join(root, file)) || "" }));
  const wfDir = join(root, ".github/workflows");
  const wfSecrets = new Map();
  for (const f of existsSync(wfDir) ? readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x)) : []) {
    for (const n of workflowSecretNames(readFileSync(join(wfDir, f), "utf8"))) if (isAiSecretName(n, m)) wfSecrets.set(n, true);
  }
  const workflowSecrets = [...wfSecrets.keys()].sort();
  const bindings = [];
  for (const f of ["wrangler.toml", "wrangler.jsonc", "wrangler.json"]) {
    const b = wranglerAi(f, tryRead(join(root, f)));
    if (b) bindings.push({ repo: "boss-os", ...b });
  }
  const workflowSecretsBy = { "boss-os": workflowSecrets };
  for (const [name, r] of Object.entries(snapshot?.repos || {})) workflowSecretsBy[name] = r.secrets || [];
  const extraText = JSON.stringify(chains) + files.filter((f) => callsModel(f.source)).map((f) => f.source).join("\n");
  return { chains, m, wpos, kindsText, snapshot, files, tracked, workflowSecrets, workflowSecretsBy, bindings, localRead: (file) => tryRead(join(root, file)), extraText };
}

export function renderModel(src, { live = null, now = new Date() } = {}) {
  return buildModel({ chains: src.chains, m: src.m, wpos: src.wpos, kindsText: src.kindsText, snapshot: src.snapshot, live, workflowSecretsBy: src.workflowSecretsBy, bindings: src.bindings, now });
}

// ─── her other checkouts (Mac only) ─────────────────────────────────────────

const SEARCH_ENV = { gemini: /\bGEMINI_API_KEY\s*:/, openrouter: /\bOPENROUTER_API_KEY\s*:/, cf2: /\bCF2_WORKERS_AI_TOKEN\s*:/, main: /\bCLOUDFLARE_WORKERS_AI_TOKEN\s*:/ };

export function searchLoopFacts(workflowTexts, configText) {
  if (configText == null) return null;
  let cfg; try { cfg = JSON.parse(configText); } catch { return null; }
  const caller = workflowTexts.filter((t) => /search-loop/.test(t) && /search-loop\.mjs|search-loop\/\.github\/workflows|search-loop\.yml/.test(t)).join("\n");
  return {
    tier: cfg.tier === "friend" ? "friend" : cfg.tier === undefined || cfg.tier === "own" ? "own" : "friend",
    gemini: SEARCH_ENV.gemini.test(caller), openrouter: SEARCH_ENV.openrouter.test(caller),
    cf2: SEARCH_ENV.cf2.test(caller), mainWorkersAi: SEARCH_ENV.main.test(caller),
  };
}

export function repoDir(name, home = homedir()) {
  const p = join(home, "GitHub", name);
  return existsSync(join(p, ".git")) ? p : null;
}

export async function readSiblings(m, { home = homedir(), root, now = new Date() } = {}) {
  const repos = {};
  const notOnThisMac = [];
  const evidence = [];
  for (const name of m.siblingRepos) {
    const dir = repoDir(name, home);
    if (!dir) { notOnThisMac.push(name); continue; }
    const wfDir = join(dir, ".github/workflows");
    const wfFiles = existsSync(wfDir) ? readdirSync(wfDir).filter((x) => /\.ya?ml$/.test(x)).sort() : [];
    const texts = wfFiles.map((f) => readFileSync(join(wfDir, f), "utf8"));
    const secrets = [...new Set(texts.flatMap(workflowSecretNames))].filter((n) => isAiSecretName(n, m)).sort();
    let aiBinding = null;
    for (const f of ["wrangler.toml", "wrangler.jsonc", "wrangler.json"]) { aiBinding = wranglerAi(f, tryRead(join(dir, f))); if (aiBinding) break; }
    const sl = searchLoopFacts(texts, tryRead(join(dir, "search-loop.config.json")));
    repos[name] = { secrets, ...(aiBinding ? { aiBinding } : {}), ...(sl ? { searchLoop: sl } : {}) };
  }
  for (const pr of m.processes) for (const e of pr.evidence || []) {
    if (e.repo === "boss-os") continue;
    const dir = repoDir(e.repo, home);
    const text = dir ? tryRead(join(dir, e.file)) : null;
    evidence.push({ repo: e.repo, file: e.file, contains: e.contains, ok: text != null && text.includes(e.contains) });
  }
  const out = { readAt: now.toISOString().slice(0, 10), repos: Object.fromEntries(Object.entries(repos).sort(([a], [b]) => a.localeCompare(b))), notOnThisMac: notOnThisMac.sort(), evidence, tierRules: null, workersMain: null, engineKind: null, macJobs: [] };
  const sl = repoDir("search-loop", home);
  if (sl) {
    const mod = await import(pathToFileURL(join(sl, "src/tier.mjs")).href);
    out.tierRules = Object.fromEntries(["own", "friend"].map((t) => [t, { gemini: mod.TIER_RULES[t].gemini, workersCeiling: mod.TIER_RULES[t].workersCeiling, workersRunShare: mod.TIER_RULES[t].workersRunShare }]));
    const fr = tryRead(join(sl, "src/free-reader.mjs")) || "";
    const ceil = /WORKERS_MAIN\s*=\s*\{\s*accountCeiling:\s*(\d+)/.exec(fr)?.[1];
    out.workersMain = ceil ? { accountCeiling: Number(ceil) } : null;
    out.engineKind = /ENGINE_KIND\s*=\s*'(\w+)'/.exec(tryRead(join(sl, "src/llm.mjs")) || "")?.[1] || null;
  }
  out.macJobs = macJobs(m, home);
  return out;
}

/** launchd labels whose command line names a model-calling script the manifest cites for mac-jobs. */
export function macJobs(m, home = homedir()) {
  const scripts = (m.processes.find((p) => p.id === "mac-jobs")?.code || []).filter((c) => c.repo === "boss-os").flatMap((c) => c.paths);
  const dir = join(home, "Library/LaunchAgents");
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".plist")).sort()) {
    let j; try { j = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(dir, f)], { encoding: "utf8" })); } catch { continue; }
    const cmd = [...(j.ProgramArguments || []), ...Object.values(j.EnvironmentVariables || {})].join(" ");
    const hit = scripts.find((s) => cmd.includes(s));
    if (hit) out.push({ label: j.Label || f.replace(/\.plist$/, ""), script: hit });
  }
  return out;
}
