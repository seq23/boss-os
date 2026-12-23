/**
 * Sync ONLY the container runner's listed secrets from the encrypted vault to the jobs-runner Worker
 * (`workers/jobs-runner/wrangler.toml`) using `wrangler secret put` on stdin.
 *
 * Security invariants:
 * - Only secrets named by `runnerSecretNames(manifest)` (every container row's `trigger.secrets` plus
 *   `RUNNER_BASE_SECRETS`) are copied. No other vault key ever crosses to the runner.
 * - West Peek fund keys (`isWestPeekKey`) are refused even if listed.
 * - Values are passed ONLY to `wrangler secret put <NAME>` via stdin (`input`), never on argv, never
 *   logged, never echoed.
 * - Target worker name is parsed from `workers/jobs-runner/wrangler.toml` (single source of truth).
 * - Fail closed: missing vault secret, invalid container row, or missing Cloudflare auth aborts before
 *   uploading anything (no partial sync).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runnerRowProblems, RUNNER_OPTIONAL_SECRETS, runnerSecretNames } from "../../src/shared/boss/schedule/runner.mjs";
import { isWestPeekKey } from "../lib/vault-env.mjs";

export const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
export const RUNNER_WRANGLER_REL = "workers/jobs-runner/wrangler.toml";
export const SCHEDULE_REL = "src/shared/boss/schedule/manifest.json";

/** Parse the top-level `name = "..."` from `workers/jobs-runner/wrangler.toml`. Pure. */
export function parseRunnerWorkerName(tomlText) {
  let inSection = false;
  for (const raw of String(tomlText ?? "").split("\n")) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    if (line.startsWith("[")) { inSection = true; continue; }
    if (inSection) continue;
    const m = /^name\s*=\s*"([^"]+)"/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** Parse a `[vars]` string value (e.g. `STATE_BUCKET = "boss-os-documents"`) from wrangler.toml. Pure. */
export function parseRunnerVar(tomlText, varName) {
  let inVars = false;
  for (const raw of String(tomlText ?? "").split("\n")) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    if (line.startsWith("[")) { inVars = line === "[vars]"; continue; }
    if (!inVars) continue;
    const m = new RegExp(`^${varName}\\s*=\\s*"([^"]+)"`).exec(line);
    if (m) return m[1];
  }
  return null;
}

/**
 * Compute the exact runner secret sync plan, or `{ error }` when the run must refuse before writing.
 * Pure: touches no vault, disk or Cloudflare.
 */
export function planRunnerSync({ manifest, secrets, tomlText, env = {} }) {
  const workerName = parseRunnerWorkerName(tomlText);
  if (!workerName) {
    return { error: `NAMED STOP [RUNNER_NO_WORKER_NAME] ${RUNNER_WRANGLER_REL} has no top-level name.` };
  }
  if (!workerName.startsWith("boss-")) {
    return { error: `NAMED STOP [RUNNER_FOREIGN_TARGET] ${RUNNER_WRANGLER_REL} targets "${workerName}", which is not a Boss OS worker.` };
  }

  const rowProblems = runnerRowProblems(manifest);
  if (rowProblems.length) {
    return { error: `NAMED STOP [RUNNER_ROW_INVALID] refusing sync while container rows have problems: ${rowProblems[0]}` };
  }

  const names = runnerSecretNames(manifest);
  if (!names.length) {
    return { error: "NAMED STOP [RUNNER_NO_SECRETS] runnerSecretNames returned nothing to sync (Rule 0)." };
  }

  const fundKeys = names.filter((n) => isWestPeekKey(n));
  if (fundKeys.length) {
    return { error: `NAMED STOP [RUNNER_FUND_KEY] container rows name West Peek key(s) ${fundKeys.join(", ")}; refusing sync.` };
  }

  const held = secrets && typeof secrets === "object" ? secrets : {};
  const missing = names.filter((n) => typeof held[n] !== "string" || held[n].length === 0);
  if (missing.length) {
    return { error: `NAMED STOP [RUNNER_VAULT_MISSING] vault is missing ${missing.join(", ")}; refusing partial sync.` };
  }

  const accountId = env.CLOUDFLARE_ACCOUNT_ID || held.CLOUDFLARE_ACCOUNT_ID || "";
  if (!accountId) {
    return { error: "NAMED STOP [RUNNER_NO_ACCOUNT] CLOUDFLARE_ACCOUNT_ID not set in env or vault. CREDENTIAL GATE." };
  }
  const apiToken = env.BOSS_RUNNER_CLOUDFLARE_API_TOKEN || held.BOSS_RUNNER_CLOUDFLARE_API_TOKEN || env.CLOUDFLARE_API_TOKEN || held.CLOUDFLARE_API_TOKEN || "";
  if (!apiToken) {
    return { error: "NAMED STOP [RUNNER_NO_TOKEN] neither BOSS_RUNNER_CLOUDFLARE_API_TOKEN nor CLOUDFLARE_API_TOKEN is available. CREDENTIAL GATE." };
  }

  const optional = RUNNER_OPTIONAL_SECRETS.filter((n) => typeof held[n] === "string" && held[n].length > 0);
  return { workerName, configPath: RUNNER_WRANGLER_REL, names: [...names, ...optional], accountId, apiToken };
}

/**
 * Upload ONLY `plan.names` to the jobs-runner Worker via `wrangler secret put <NAME>` on stdin.
 * Values never appear in argv and are never logged.
 */
export function syncRunnerSecrets({
  manifest = JSON.parse(readFileSync(join(REPO_ROOT, SCHEDULE_REL), "utf8")),
  secrets,
  tomlText = readFileSync(join(REPO_ROOT, RUNNER_WRANGLER_REL), "utf8"),
  env = process.env,
  cwd = REPO_ROOT,
  dryRun = false,
  run = spawnSync,
  log = console.log,
}) {
  const plan = planRunnerSync({ manifest, secrets, tomlText, env });
  if (plan.error) throw new Error(plan.error);

  if (dryRun) {
    for (const name of plan.names) log(`Would sync ${name} → ${plan.workerName} (dry run; value never displayed).`);
    log(`Runner secret sync dry run: ${plan.names.length} secret(s) planned for ${plan.workerName}.`);
    return { workerName: plan.workerName, synced: [], planned: plan.names };
  }

  const childEnv = {
    ...env,
    CLOUDFLARE_API_TOKEN: plan.apiToken,
    CLOUDFLARE_ACCOUNT_ID: plan.accountId,
  };
  const synced = [];
  for (const name of plan.names) {
    const res = run("npx", ["--no-install", "wrangler", "secret", "put", name, "--config", plan.configPath], {
      cwd,
      input: secrets[name],
      encoding: "utf8",
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (res.error || res.status !== 0) {
      const code = res.error ? (res.error.code ?? res.error.message) : `exit ${res.status}`;
      throw new Error(`NAMED STOP [RUNNER_SECRET_PUT_FAILED] wrangler secret put ${name} → ${plan.workerName} failed (${code}).`);
    }
    synced.push(name);
    log(`Synced ${name} → Cloudflare worker ${plan.workerName} (value never displayed).`);
  }
  log(`Runner secret sync complete: ${synced.length} secret(s) synced to ${plan.workerName} (values never displayed).`);
  return { workerName: plan.workerName, synced, planned: plan.names };
}
