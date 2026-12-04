#!/usr/bin/env node
/**
 * WRITES job-secrets.json FROM WHAT EACH JOB'S CODE READS (4 Dec 2026). Names only, never a value.
 *
 *   node scripts/vault/job-secrets-scan.mjs            # rescan, rewrite the list file, print a summary
 *   node scripts/vault/job-secrets-scan.mjs --check    # exit 3 if the file differs from a fresh scan
 *
 * 1. FIND THE JOBS: every `vault:run -- …` / `vault.mjs run -- …` call in this repo's scripts and
 *    package.json, in her launchd plists and in ~/bin, plus every job the shadow log saw. Each call's
 *    command becomes a job key (job-secrets.mjs `jobKeyFor`); a call whose key cannot be told from its
 *    command (`bash -c "…"`, `node -e`, `npx wrangler`) is listed as UNKEYED with its file and line:
 *    it must say `--job` or `--names` before enforce mode.
 * 2. READ EACH JOB'S CODE: the entry file and everything it reaches (relative imports, script paths it
 *    names, `npm run x` it calls), comments dropped. Every vault name written there is on its list;
 *    a name built at run time (`${biz}_GEMINI_API_KEY`) matches by its fixed prefix or suffix. A job
 *    that starts the Claude CLI or wrangler gets the names those tools read (TOOL_NEEDS).
 * 3. KEEP HAND-ADDED NAMES: a job's `extra` (name → why) and `mode` survive a rescan.
 *
 * Over-inclusion is the safe direction (a job keeps a name it may not need); a missed name is what the
 * shadow log exists to catch before enforce mode takes anything away.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { JOB_SECRETS_FILE, jobKeyFor } from "./job-secrets.mjs";
import { vaultNames, VAULT_MANIFEST } from "../lib/vault-env.mjs";

const REPO = resolve(dirname(new URL(import.meta.url).pathname), "../..");
const HOME = homedir();

/** Names a tool reads from the environment without the job's code ever writing them. */
export const TOOL_NEEDS = [
  { re: /["'`\s(]claude["'`\s]|\bclaude -p\b|\bai-run\b|claudeCode\.mjs/, names: ["ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN"] },
  { re: /\bwrangler\b/, names: ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"] },
];

/** JS/TS/sh text without its comments (block, and whole-line // or #), so a mention is not a read. */
export function stripComments(text) {
  return String(text)
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .split("\n")
    .filter((l) => !/^\s*(\/\/|#(?!!))/.test(l))
    .join("\n");
}

/** The vault names a text reads: literal names, plus names matching a fixed prefix/suffix of a built name. */
export function namesIn(text, known) {
  const out = new Set();
  for (const m of text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)) if (known.has(m[0])) out.add(m[0]);
  const suffixes = [...text.matchAll(/(?:\}|["'`])(_[A-Z][A-Z0-9_]{3,})\b/g)].map((m) => m[1]);
  const prefixes = [...text.matchAll(/\b([A-Z][A-Z0-9_]*_)(?:\$\{|["'`]\s*\+)/g)].map((m) => m[1]).filter((p) => p.length >= 4);
  for (const n of known) {
    if (suffixes.some((s) => n.endsWith(s)) || prefixes.some((p) => n.startsWith(p))) out.add(n);
  }
  for (const t of TOOL_NEEDS) if (t.re.test(text)) for (const n of t.names) if (known.has(n)) out.add(n);
  return out;
}

const EXT = ["", ".mjs", ".ts", ".js", ".cjs", ".mts", "/index.ts", "/index.mjs", "/index.js"];
function resolveFile(spec, fromDir) {
  let base;
  if (spec.startsWith("./") || spec.startsWith("../")) base = resolve(fromDir, spec);
  else if (spec.startsWith("~/")) base = join(HOME, spec.slice(2));
  else if (spec.startsWith("$HOME/")) base = join(HOME, spec.slice(6));
  else if (/^(scripts|src)\//.test(spec)) base = join(REPO, spec);
  else return null;
  for (const e of EXT) {
    for (const c of [base + e, base.replace(/\.js$/, ".ts") + e]) {
      try { if (statSync(c).isFile()) return c; } catch { /* next */ }
    }
  }
  return null;
}

const RUNS = /\b(node|bash|sh|zsh|tsx|python3|spawn|spawnSync|execFile|execFileSync|execSync|exec|fork|run)\b/;

function inScope(file) {
  if (file.includes("/scripts/vault/") || /install-[\w-]*launchd\.sh$/.test(file)) return false; // the vault itself, the installers
  return !file.includes("/node_modules/") && !file.includes("/tests/") && (file.startsWith(REPO + "/") || file.startsWith(join(HOME, "bin") + "/"));
}

let PKG = null;
function pkgScripts() {
  if (!PKG) PKG = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).scripts ?? {};
  return PKG;
}

/** Every file and npm script a job reaches, and the vault names written in them. */
export function scanJob(key, known) {
  const names = new Set();
  const seen = new Set();
  const queue = [key];
  const files = [];
  while (queue.length) {
    const k = queue.shift();
    if (seen.has(k)) continue;
    seen.add(k);
    let text;
    let dir = REPO;
    if (k.startsWith("npm:")) {
      text = pkgScripts()[k.slice(4)];
      if (text === undefined) continue;
    } else {
      const file = k.startsWith("~/") ? join(HOME, k.slice(2)) : k.startsWith("/") ? k : join(REPO, k);
      if (!existsSync(file) || !inScope(file)) continue;
      text = readFileSync(file, "utf8");
      dir = dirname(file);
      files.push(file);
    }
    const code = stripComments(text);
    for (const n of namesIn(code, known)) names.add(n);
    const specs = [
      ...[...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'`]([^"'`$]+)["'`]/g)].map((m) => m[1]),
      // A file found next to this one at run time (`new URL("../lib/x.mjs", import.meta.url)`) is code it runs.
      ...[...code.matchAll(/new URL\(\s*["'`](\.{1,2}\/[^"'`]+)["'`]\s*,\s*import\.meta\.url/g)].map((m) => m[1]),
      // A script path is followed only on a line that runs something (node/bash/spawn/exec…), so a
      // path named in a message or a doc string does not pull that script's names in.
      ...code.split("\n").filter((l) => RUNS.test(l)).flatMap((l) =>
        [...l.matchAll(/(?:^|["'`\s(=])((?:\.{1,2}\/|scripts\/|src\/|~\/bin\/|\$HOME\/bin\/)[\w./@-]+\.(?:mjs|js|cjs|ts|mts|sh|py))/g)].map((m) => m[1])),
    ];
    for (const s of specs) {
      const f = resolveFile(s, dir);
      if (f && inScope(f)) queue.push(f.startsWith(REPO + "/") ? f.slice(REPO.length + 1) : f);
    }
    for (const m of code.matchAll(/\bnpm run (?:--silent |-s )?([\w:.-]+)/g)) queue.push(`npm:${m[1]}`);
    // A ~/bin command started by bare name (`ai-run`, `open-loops-mirror.mjs`)
    for (const l of code.split("\n").filter((x) => RUNS.test(x))) for (const m of l.matchAll(/(?:\$HOME|~|\$\{HOME\})\/bin\/([\w.-]+)/g)) queue.push(`~/bin/${m[1]}`);
  }
  return { names: [...names].sort(), files: files.length, reached: files };
}

const CALL = /vault(?::run|\.mjs"?\s+run|\.mjs["']?,\s*["']run)\b["']?,?\s*(?:["']?--["']?,?\s*)?(.*)$/;

/** The command after one `vault:run --` call, as argv (quotes dropped; stops at ; & | ) or a redirect). */
export function callCommand(line) {
  const m = CALL.exec(line);
  if (!m) return null;
  let rest = m[1];
  if (rest.trim().startsWith("[") || /^\s*["'],/.test(rest)) rest = rest.replace(/[[\]]/g, " ");
  rest = rest.split(/\s(?:;|&&|\|\||\||\)|>>?|2>>?)\s?|;|`|\)\s*$/)[0];
  const argv = [...rest.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((x) => (x[1] ?? x[2] ?? x[3]).replace(/<\/string>.*$/, "").replace(/["'`)\]},;]+$/, "").replace(/^["'`(]+/, "")).filter((x) => x && x !== ",");
  return argv
    .map((a) => a.replace(/^\$\{?HOME\}?\//, "~/").replace(/^\$\{?HOME_DIR\}?\//, "~/").replace(/^\$\{?BIN\}?\//, "~/bin/"))
    .filter((a) => a !== "--");
}

function listFiles(dir, re, depth = 4) {
  const out = [];
  let ents = [];
  try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...listFiles(p, re, depth - 1));
    else if (e.isFile() && re.test(p)) out.push(p);
  }
  return out;
}

/** Every vault:run call site: { key, where } — key null when the command does not name the job. */
export function findCalls() {
  const files = [
    ...listFiles(join(REPO, "scripts"), /\.(mjs|js|sh|ts)$/),
    join(REPO, "package.json"),
    ...listFiles(join(HOME, "Library", "LaunchAgents"), /\.plist$/, 0),
    ...listFiles(join(HOME, "bin"), /./, 0),
  ];
  const ctx = { cwd: REPO, repoRoot: REPO, home: HOME };
  const calls = [];
  for (const f of files) {
    if (f.endsWith("scripts/vault/vault.mjs") || f.includes("/scripts/vault/job-secrets")) continue;
    let text;
    try { text = readFileSync(f, "utf8"); } catch { continue; }
    if (!/vault(:run|\.mjs)/.test(text)) continue;
    const lines = text.replace(/&amp;/g, "&").split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|#)/.test(line)) return;
      for (const seg of line.split(/(?=vault(?::run|\.mjs"?\s+run|\.mjs["']?,\s*["']run))/).slice(1)) {
        const argv = callCommand(seg);
        if (!argv || argv.length === 0) continue;
        let job = null;
        const ji = argv.indexOf("--job");
        if (ji >= 0) job = argv[ji + 1];
        if (argv.includes("--names")) continue; // declares its own names at the call
        const key = job ?? jobKeyFor(argv, ctx);
        calls.push({ key, where: `${f.replace(HOME, "~")}:${i + 1}`, cmd: argv.slice(0, 4).join(" ") });
      }
    });
  }
  return calls;
}

/** What the shadow log saw: every job key that ran, and each vault name a job read outside its list. */
export function shadowSeen(text) {
  const keys = new Set();
  const reads = new Map();
  for (const l of String(text ?? "").split("\n")) {
    let r;
    try { r = JSON.parse(l); } catch { continue; }
    if (!r?.job || r.job.startsWith("adhoc:") || r.job.startsWith("unkeyed:")) continue;
    keys.add(r.job);
    for (const n of r.read_unlisted ?? []) {
      if (!reads.has(r.job)) reads.set(r.job, new Map());
      reads.get(r.job).set(n, String(r.at ?? "").slice(0, 10));
    }
  }
  return { keys, reads };
}

function readShadowLog() {
  try { return readFileSync(process.env.VAULT_SHADOW_LOG_FILE || join(HOME, "Library", "Logs", "vault-shadow.jsonl"), "utf8"); } catch { return ""; }
}

export function buildTable(prev, known, shadowText = readShadowLog()) {
  const calls = findCalls();
  const seen = shadowSeen(shadowText);
  const keys = new Set([...calls.map((c) => c.key).filter(Boolean), ...seen.keys, ...Object.keys(prev?.jobs ?? {})]);
  const jobs = {};
  for (const k of [...keys].sort()) {
    const { names, files } = scanJob(k, known);
    const old = prev?.jobs?.[k] ?? {};
    // A name the job was SEEN reading on a real run (shadow log) joins its list, with the day it was seen.
    const extra = { ...(old.extra ?? {}) };
    for (const [n, day] of seen.reads.get(k) ?? []) if (known.has(n) && !names.includes(n) && !extra[n]) extra[n] = `read on a real run (shadow log ${day})`;
    if (files === 0 && !k.startsWith("npm:") && !Object.keys(extra).length && !old.mode) continue; // gone, or not code we can read
    const entry = { names: [...new Set([...names, ...Object.keys(extra)])].sort() };
    if (Object.keys(extra).length) entry.extra = extra;
    if (old.mode) entry.mode = old.mode;
    jobs[k] = entry;
  }
  const unkeyed = calls.filter((c) => !c.key).map((c) => `${c.where} ${c.cmd}`);
  return {
    table: {
      _note: "Generated by scripts/vault/job-secrets-scan.mjs from what each job's code reads. Secret NAMES only, never a value. Hand-added names go in a job's extra (name: why). mode shadow = jobs still get every secret and the shadow log records misses; enforce = each job gets only its names and a job with no entry does not start.",
      mode: prev?.mode ?? "shadow",
      jobs,
    },
    unkeyed,
  };
}

async function main() {
  const check = process.argv.includes("--check");
  const known = vaultNames(VAULT_MANIFEST);
  if (known.size === 0) {
    console.error(`NAMED STOP [VAULT_NAMES_UNREAD] no vault manifest at ${VAULT_MANIFEST}: nothing to match names against`);
    process.exit(2);
  }
  let prev = null;
  try { prev = JSON.parse(readFileSync(JOB_SECRETS_FILE, "utf8")); } catch { prev = null; }
  const { table, unkeyed } = buildTable(prev, known);
  const text = JSON.stringify(table, null, 2) + "\n";
  const sizes = Object.values(table.jobs).map((j) => j.names.length).sort((a, b) => a - b);
  const median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 0;
  console.log(`jobs: ${sizes.length} · names per job: median ${median}, max ${sizes.at(-1) ?? 0} (vault holds ${known.size})`);
  console.log(`unkeyed calls (need --job or --names before enforce): ${unkeyed.length}`);
  for (const u of unkeyed) console.log(`  UNKEYED ${u}`);
  if (check) {
    const same = existsSync(JOB_SECRETS_FILE) && readFileSync(JOB_SECRETS_FILE, "utf8") === text;
    console.log(same ? "CHECK OK: job-secrets.json matches the code" : "CHECK STALE: rerun node scripts/vault/job-secrets-scan.mjs");
    process.exit(same ? 0 : 3);
  }
  writeFileSync(JOB_SECRETS_FILE, text);
  console.log(`wrote ${JOB_SECRETS_FILE.replace(REPO + "/", "")}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
