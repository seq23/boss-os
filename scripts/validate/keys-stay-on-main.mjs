#!/usr/bin/env node
/**
 * Keys stay on main (28 Nov 2026, her yes: "lock Boss OS's 19 keys to main-only and turn on Simone's
 * code drafts for Boss OS").
 *
 * Every Actions key of this repo lives in the `reviewed-main` environment, whose only allowed branch is
 * main, and none is left repository-scoped (scripts/ops/noelle-github.mjs requireIsolation refuses
 * Simone's drafts while any is). So a workflow job that reads a key without that environment gets an
 * empty value and goes red, overnight for a cloud job; and a job that a pull request, a PR comment or a
 * branch push starts must never read a key at all, or a draft's code could reach it.
 *
 * This reads every workflow and fails on:
 *   1. a job that reads a key (`secrets.X`, `secrets[...]`, `toJSON(secrets)`, or passes `secrets:` to a
 *      reusable workflow) with no exact `environment: reviewed-main` on that job, or on every job of the
 *      reusable workflow it calls;
 *   2. a key read in a workflow that a pull_request, pull_request_target, issue_comment, or a push to a
 *      branch other than main can start (for a reusable workflow: any caller's triggers count);
 *   3. RULE 0: no workflows read, or no job reading a key found (the scan saw nothing).
 * `secrets.GITHUB_TOKEN` is the run's own token, not a stored key, and is allowed.
 *
 * --self-test runs the same checks over fixtures and asserts each breach is caught.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";

const DIR = ".github/workflows";
const ENV = "reviewed-main";
const UNSAFE = new Set(["pull_request", "pull_request_target", "issue_comment", "pull_request_review", "pull_request_review_comment", "merge_group",
  // 29 Nov 2026 (reviewer note 3 on #624): issue and discussion events carry outside text into main's code.
  "issues", "discussion", "discussion_comment"]);

// Case-insensitive: GitHub expressions are (`SECRETS.X`, `toJson(secrets)`), reviewer note 1 on #624.
const KEY_READ = /\bsecrets\s*\[|\btoJSON\s*\(\s*secrets\s*\)|\bsecrets\.(?!GITHUB_TOKEN\b)[A-Za-z_]/i;

function triggers(doc) {
  const on = doc?.on ?? doc?.[true]; // YAML 1.1 readers turn a bare `on` into true
  if (typeof on === "string") return { [on]: null };
  if (Array.isArray(on)) return Object.fromEntries(on.map((t) => [t, null]));
  return on && typeof on === "object" ? on : {};
}

/** Can someone other than main's own code start this workflow (a PR, a comment, a branch push)?
 * `workflow_run` counts as unsafe when any workflow it names can be started that way, or is not found
 * (fails closed): a main workflow run after a PR workflow sees that PR's output (reviewer note 2 on #624). */
function unsafeTriggers(doc, docs = {}, seen = new Set()) {
  const out = [];
  for (const [name, cfg] of Object.entries(triggers(doc))) {
    if (UNSAFE.has(name)) out.push(name);
    if (name === "workflow_run") {
      const named = Array.isArray(cfg?.workflows) ? cfg.workflows : [];
      if (!named.length) out.push("workflow_run (no source named)");
      for (const w of named) {
        const src = Object.entries(docs).find(([f, d]) => d?.name === w || f === w || f.replace(/\.ya?ml$/, "") === w);
        if (!src) { out.push(`workflow_run of ${w} (not found in this repo)`); continue; }
        if (seen.has(src[0])) continue;
        const inner = unsafeTriggers(src[1], docs, new Set([...seen, src[0]]));
        if (inner.length) out.push(`workflow_run of ${w} (${inner.join(", ")})`);
      }
    }
    if (name === "push") {
      const branches = cfg?.branches;
      if (!Array.isArray(branches) || branches.some((b) => b !== "main") || cfg?.tags || cfg?.["branches-ignore"]) out.push("push (not main only)");
    }
  }
  return out;
}

const readsKey = (value) => KEY_READ.test(JSON.stringify(value ?? null));
const exactEnv = (job) => job?.environment === ENV || (job?.environment && typeof job.environment === "object" && job.environment.name === ENV);

/** files: { "name.yml": text }. Returns { problems, keyJobs }. */
export function check(files) {
  const problems = [];
  const docs = {};
  for (const [file, text] of Object.entries(files)) {
    try { docs[file] = parse(text) ?? {}; } catch (e) { problems.push(`${file}: could not be read as YAML (${e.message.split("\n")[0]})`); }
  }
  const names = Object.keys(docs);
  if (names.length === 0) problems.push("RULE 0: no workflow files were read");

  // Who calls each reusable workflow, so its callers' triggers count as its own.
  const callers = {};
  for (const [file, doc] of Object.entries(docs)) {
    for (const job of Object.values(doc.jobs ?? {})) {
      const m = typeof job?.uses === "string" && job.uses.match(/^\.\/\.github\/workflows\/([^@]+)$/);
      if (m) (callers[m[1]] ??= []).push(file);
    }
  }

  let keyJobs = 0;
  for (const [file, doc] of Object.entries(docs)) {
    const wfEnvKey = readsKey(doc.env);
    const starts = new Set(unsafeTriggers(doc, docs, new Set([file])));
    for (const caller of callers[file] ?? []) for (const t of unsafeTriggers(docs[caller], docs, new Set([caller]))) starts.add(`${t} via ${caller}`);
    for (const [id, job] of Object.entries(doc.jobs ?? {})) {
      let reads = wfEnvKey || readsKey({ ...job, secrets: undefined, uses: undefined });
      let guarded = exactEnv(job);
      if (typeof job?.uses === "string" && job.secrets !== undefined) {
        reads = true;
        const m = job.uses.match(/^\.\/\.github\/workflows\/([^@]+)$/);
        const called = m && docs[m[1]];
        guarded = !!called && Object.values(called.jobs ?? {}).length > 0 && Object.values(called.jobs).every(exactEnv);
        if (!called) problems.push(`${file} job ${id} passes keys to ${job.uses}, which is not a workflow in this repo`);
      }
      if (!reads) continue;
      keyJobs++;
      if (!guarded) problems.push(`${file} job ${id} reads a key without \`environment: ${ENV}\` (the keys live only there; it would run with empty values)`);
      if (starts.size) problems.push(`${file} job ${id} reads a key but can be started by ${[...starts].join(", ")} — a PR or branch run must never read a key`);
    }
  }
  if (names.length && keyJobs === 0) problems.push("RULE 0: no job reading a key was found (Boss OS deploys and cloud jobs read keys; the scan saw nothing)");
  return { problems, keyJobs };
}

function readRepo() {
  const files = {};
  for (const f of readdirSync(DIR)) if (/\.ya?ml$/.test(f)) files[f] = readFileSync(join(DIR, f), "utf8");
  return files;
}

function selfTest() {
  const reusable = `on:\n  workflow_call:\njobs:\n  run:\n    runs-on: ubuntu-latest\n    environment: reviewed-main\n    steps:\n      - run: x\n        env:\n          K: \${{ secrets.BOSS_PASSCODE }}\n`;
  const caller = `on:\n  repository_dispatch:\n  workflow_dispatch:\njobs:\n  run:\n    uses: ./.github/workflows/cloud-job.yml\n    secrets: inherit\n`;
  const deploy = `on:\n  workflow_run:\n    workflows: [e2e]\n    branches: [main]\n  workflow_dispatch:\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    environment: reviewed-main\n    steps:\n      - run: x\n        env:\n          T: \${{ secrets.CLOUDFLARE_API_TOKEN }}\n`;
  const pr = `on:\n  pull_request:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: x\n        env:\n          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}\n`;
  const e2e = `name: e2e\non:\n  workflow_dispatch:\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: x\n`;
  const good = { "cloud-job.yml": reusable, "job-a.yml": caller, "deploy.yml": deploy, "ci.yml": pr, "e2e.yml": e2e };
  const cases = [
    ["the repo as it should be", good, 0],
    ["deploy job with no environment", { ...good, "deploy.yml": deploy.replace("    environment: reviewed-main\n", "") }, 1],
    ["deploy job in production instead", { ...good, "deploy.yml": deploy.replace("environment: reviewed-main", "environment: production") }, 1],
    ["environment chosen by an expression", { ...good, "deploy.yml": deploy.replace("environment: reviewed-main", "environment: ${{ inputs.env }}") }, 1],
    ["environment object form is fine", { ...good, "deploy.yml": deploy.replace("environment: reviewed-main", "environment:\n      name: reviewed-main") }, 0],
    ["reusable job loses its environment", { ...good, "cloud-job.yml": reusable.replace("    environment: reviewed-main\n", "") }, 1],
    ["PR job reads a key", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "secrets.CLOUDFLARE_API_TOKEN") }, 1],
    ["PR job reads a key even inside reviewed-main", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "secrets.BOSS_PASSCODE").replace("    runs-on", "    environment: reviewed-main\n    runs-on") }, 1],
    ["pull_request_target job reads a key", { ...good, "ci.yml": pr.replace("pull_request:", "pull_request_target:").replace("secrets.GITHUB_TOKEN", "secrets.BOSS_PASSCODE") }, 1],
    ["bracket read", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "secrets['BOSS_PASSCODE']") }, 1],
    ["toJSON(secrets) dump", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "toJSON(secrets)") }, 1],
    ["workflow-level env key on a PR workflow", { ...good, "ci.yml": pr.replace("jobs:\n", "env:\n  K: ${{ secrets.BOSS_PASSCODE }}\njobs:\n") }, 1],
    ["PR workflow calls the keyed reusable", { ...good, "job-a.yml": caller.replace("  repository_dispatch:\n", "  pull_request:\n") }, 1],
    ["branch push starts a keyed job", { ...good, "deploy.yml": deploy.replace("on:\n", "on:\n  push:\n") }, 1],
    ["push to main only is fine", { ...good, "deploy.yml": deploy.replace("on:\n", "on:\n  push:\n    branches: [main]\n") }, 0],
    ["caller passes keys to a reusable not in the repo", { ...good, "job-a.yml": caller.replace("cloud-job.yml", "gone.yml") }, 1],
    ["upper-case SECRETS.X read on a PR", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "SECRETS.BOSS_PASSCODE") }, 1],
    ["toJson(secrets) dump in any case", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "toJson(Secrets)") }, 1],
    ["upper-case GITHUB_TOKEN is still allowed", { ...good, "ci.yml": pr.replace("secrets.GITHUB_TOKEN", "SECRETS.GITHUB_TOKEN") }, 0],
    ["workflow_run of a PR workflow starts a keyed job", { ...good, "e2e.yml": e2e.replace("  workflow_dispatch:\n", "  pull_request:\n") }, 1],
    ["workflow_run of a workflow not in the repo", { ...good, "deploy.yml": deploy.replace("[e2e]", "[gone]") }, 1],
    ["issues event starts a keyed job", { ...good, "deploy.yml": deploy.replace("on:\n", "on:\n  issues:\n") }, 1],
    ["discussion_comment starts a keyed job", { ...good, "deploy.yml": deploy.replace("on:\n", "on:\n  discussion_comment:\n") }, 1],
    ["RULE 0: no workflows", {}, 1],
    ["RULE 0: no job reads a key", { "ci.yml": pr }, 1],
  ];
  let failed = 0;
  for (const [name, files, want] of cases) {
    const { problems } = check(files);
    const got = problems.length ? 1 : 0;
    if (got !== want) { failed++; console.error(`SELF-TEST FAIL: ${name}: expected ${want ? "a breach" : "clean"}, got ${problems.join("; ") || "clean"}`); }
  }
  if (failed) { console.error(`keys-stay-on-main self-test: ${failed} of ${cases.length} cases wrong`); process.exit(1); }
  console.log(`keys-stay-on-main self-test: ${cases.length} cases, every breach caught`);
}

if (process.argv.includes("--self-test")) selfTest();
else {
  const { problems, keyJobs } = check(readRepo());
  if (problems.length) { for (const p of problems) console.error(`keys-stay-on-main: ${p}`); process.exit(1); }
  console.log(`keys-stay-on-main: ${keyJobs} key-reading jobs, each in ${ENV}, none startable by a PR or branch`);
}
