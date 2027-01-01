#!/usr/bin/env node
/**
 * IS PRODUCTION WIRED WITH WHAT THE REPO SAYS IT NEEDS? (lesson of 21-25 Dec 2026, seen 20 times)
 *
 * A key, binding or var that the code reads and production does not hold deploys cleanly and then fails at the point of
 * use. Two comparisons, both by NAME only (no value is read or printed):
 *   repo  every binding and var the local profile has is declared under [env.production] too (wrangler does not
 *         inherit them), and every name the Worker's Env declares is wired, listed as a secret, or named below as
 *         deliberately unset. `tests/productionWiring.test.ts` runs this in CI.
 *   live  every secret scripts/vault/cloudflare-mapping.json requires is on the production Worker.
 *
 *   node scripts/deploy/production-wiring.mjs     what `deploy:production` runs before it touches production. Read-only.
 *
 * Exit: 0 wired · 1 NAMED STOP [PRODUCTION_UNWIRED] · 2 NAMED STOP [PRODUCTION_WIRING_NOT_READ].
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig } from "wrangler";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Secrets the Worker cannot run without that are set on it directly, so the vault mapping does not list them. */
export const SET_ON_THE_WORKER = Object.freeze({
  BOSS_SESSION_SECRET: "signs her session; lives only on the Worker",
});

/** Names the Env declares that production does not hold, on purpose: the code works without each one. */
export const UNSET_ON_PURPOSE = Object.freeze({
  BRIDGE_PASSKEY_SETUP_CODE: "she saves it in Cloudflare herself, never in the vault, so no job can read it; until then registering a passkey is refused",
  DB: "the Boss routes' name for WP_OS_DB, not a platform binding",
  APM_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  AP_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  DW_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  KMP_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  PBS_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  PBS_FREE_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  T2R_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  WP_GEMINI_API_KEY: "extra pooled free key; the pool skips an unset one",
  CLOUDFLARE_ACCOUNT_ID: "only widens the billed-account refusal; the main account id is also in code",
  FIREWORKS_API_KEY: "that backend says it is not set and is skipped",
  BOSS_DOMAIN: "set only by the private runtime",
  BOSS_DEFAULT_PROVIDER: "defaults to local",
});

/** The property names of one interface in a TypeScript source. */
export function interfaceNames(source, name) {
  const body = source.match(new RegExp(`interface ${name}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`))?.[1] ?? "";
  return [...body.matchAll(/^ {2}([A-Z][A-Z0-9_]*)\??:/gm)].map((m) => m[1]);
}

/** The binding names and var names one wrangler profile declares. */
export function profile(config) {
  const lists = [config.d1_databases, config.kv_namespaces, config.r2_buckets, config.services, config.queues?.producers];
  const bindings = [
    ...lists.flatMap((l) => (l ?? []).map((b) => b.binding)),
    ...(config.durable_objects?.bindings ?? []).map((b) => b.name),
    ...(config.ratelimits ?? []).map((b) => b.name),
    ...[config.ai, config.browser, config.assets].map((b) => b?.binding).filter(Boolean),
  ];
  return { bindings: new Set(bindings), vars: new Set(Object.keys(config.vars ?? {})) };
}

/** Secrets that must be on the production Worker. */
export function requiredSecrets(mapping) {
  const optional = new Set(mapping.optional_secret_names ?? []);
  return [...mapping.secret_names.filter((n) => !optional.has(n)), ...Object.keys(SET_ON_THE_WORKER)];
}

/** What the repo itself leaves unwired. */
export function repoProblems({ local, production, declared, mapping }) {
  const problems = [];
  if (!declared.length) problems.push("no names were read from the Worker's Env, so nothing was compared");
  const secrets = new Set([...mapping.secret_names, ...Object.keys(SET_ON_THE_WORKER)]);
  for (const name of local.bindings) {
    if (!production.bindings.has(name)) problems.push(`binding ${name} is declared for local runs but not under [env.production] in wrangler.toml`);
  }
  for (const name of local.vars) {
    if (!production.vars.has(name) && !secrets.has(name)) problems.push(`var ${name} is in [vars] but is neither in [env.production.vars] nor a listed secret`);
  }
  for (const name of new Set(declared)) {
    if (production.bindings.has(name) || production.vars.has(name) || secrets.has(name) || Object.hasOwn(UNSET_ON_PURPOSE, name)) continue;
    problems.push(`${name} is declared in the Worker's Env but production has no binding or var for it and it is not a listed secret (add it to wrangler.toml [env.production], to scripts/vault/cloudflare-mapping.json secret_names, or to UNSET_ON_PURPOSE with a reason)`);
  }
  return problems;
}

/** Required secrets the production Worker does not hold. `held` is the Set of names on it. */
export function liveProblems({ held, mapping }) {
  return requiredSecrets(mapping)
    .filter((name) => !held.has(name))
    .map((name) => `secret ${name} is not on the production Worker (npm run vault:run -- npx wrangler secret put ${name} --env production, or mark it optional in scripts/vault/cloudflare-mapping.json)`);
}

/** The repo's own side of the comparison, read from the files in `root`. */
export function readRepo(root = ROOT) {
  const read = (p) => readFileSync(join(root, p), "utf8");
  const config = (env) => profile(unstable_readConfig({ config: join(root, "wrangler.toml"), env }, { hideWarnings: true }));
  return {
    local: config(undefined),
    production: config("production"),
    declared: [
      ...interfaceNames(read("src/worker/env.ts"), "Env"),
      ...interfaceNames(read("src/worker/boss/router/freeModel.ts"), "WorkerReadingCredentials"),
    ],
    mapping: JSON.parse(read("scripts/vault/cloudflare-mapping.json")),
  };
}

/** The secret names on the production Worker, or null when it did not answer. */
function namesOnProduction() {
  const r = spawnSync("npx", ["wrangler", "secret", "list", "--format", "json", "--env", "production"], { cwd: ROOT, encoding: "utf8" });
  try {
    return r.status === 0 ? new Set(JSON.parse(r.stdout).map((s) => s.name)) : null;
  } catch {
    return null;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const repo = readRepo();
  const held = namesOnProduction();
  const problems = [...repoProblems(repo), ...(held ? liveProblems({ held, mapping: repo.mapping }) : [])];
  if (problems.length) {
    console.error(["NAMED STOP [PRODUCTION_UNWIRED] Nothing was deployed or changed.", ...problems.map((p) => `  ${p}`)].join("\n"));
    process.exit(1);
  }
  if (!held) {
    console.error("NAMED STOP [PRODUCTION_WIRING_NOT_READ] the production Worker's secret names could not be read, so it is not known whether it is wired. Nothing was deployed or changed.");
    process.exit(2);
  }
  console.log(`OK: every binding and var is declared for production, and all ${requiredSecrets(repo.mapping).length} required secrets are on the Worker.`);
}
