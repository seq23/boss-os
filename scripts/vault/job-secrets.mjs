/**
 * EACH JOB GETS ONLY THE SECRET NAMES IT DECLARES (4 Dec 2026, her "yes to all plan changes").
 *
 * Before this, `vault:run -- <cmd>` put all ~336 vault secrets into every child, so any scheduled job,
 * its npm dependencies and any agent with a shell held every key at once. Now `vault:run` works out
 * WHICH job is starting and passes only the names that job's list in `job-secrets.json` holds.
 *
 * - The job is named by the command itself (`node scripts/ops/x.mjs` → "scripts/ops/x.mjs",
 *   `npm run lp:drip` → "npm:lp:drip", `node ~/bin/y.mjs` → "~/bin/y.mjs"), by `--job <name>`, or the
 *   caller lists the names it needs with `--names A,B` (an ad-hoc run: no list file entry needed).
 * - The lists are written by `job-secrets-scan.mjs` from what each job's code really reads; names only.
 * - mode "shadow": the job still gets every secret, and the run is logged (names only) so a list that
 *   misses a name shows up BEFORE anything is taken away. mode "enforce": a job with no list does not
 *   start (NAMED STOP [VAULT_NO_ALLOWLIST]); a job with a list gets exactly those names.
 * - A flag can only tighten: VAULT_ENFORCE=1 turns shadow into enforce; nothing turns enforce off.
 * - An unreadable or malformed list file is enforce mode with no lists: every job stops, named.
 *
 * Pure functions here (tested in tests/vaultJobSecrets.test.ts); vault.mjs does the I/O.
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, isAbsolute, relative, resolve } from "node:path";

export const JOB_SECRETS_FILE = new URL("./job-secrets.json", import.meta.url).pathname;
export const STOP_NO_LIST = "VAULT_NO_ALLOWLIST";
export const STOP_BAD_LIST = "VAULT_ALLOWLIST_UNREADABLE";
export const STOP_BAD_ARGS = "VAULT_RUN_ARGS";
const NAME = /^[A-Z][A-Z0-9_]*$/;

/** `run` arguments: leading `--job <key>` / `--names A,B`, an optional `--`, then the command. */
export function parseRunArgs(args) {
  const a = [...(args ?? [])];
  if (a[0] === "--") a.shift();
  let job = null;
  let names = null;
  while (a[0] === "--job" || a[0] === "--names") {
    const flag = a.shift();
    const v = a.shift();
    if (!v) throw stop(STOP_BAD_ARGS, `${flag} needs a value`);
    if (flag === "--job") job = v;
    else {
      names = v.split(",").map((s) => s.trim()).filter(Boolean);
      const bad = names.filter((n) => !NAME.test(n));
      if (bad.length || names.length === 0) throw stop(STOP_BAD_ARGS, `--names takes NAME,NAME (no wildcard); bad: ${bad.join(",") || "(empty)"}`);
    }
  }
  if (a[0] === "--") a.shift();
  return { job, names, command: a };
}

function stop(code, message) {
  const e = new Error(`NAMED STOP [${code}] ${message}`);
  e.code = code;
  return e;
}

/** Path of a script as a job key: repo-relative inside the repo, "~/…" under home, else absolute. */
export function pathKey(file, { cwd, repoRoot, home }) {
  const abs = isAbsolute(file) ? file : file.startsWith("~/") ? resolve(home, file.slice(2)) : resolve(cwd, file);
  const inRepo = relative(repoRoot, abs);
  if (!inRepo.startsWith("..") && !isAbsolute(inRepo)) return inRepo;
  const inHome = relative(home, abs);
  if (!inHome.startsWith("..") && !isAbsolute(inHome)) return `~/${inHome}`;
  return abs;
}

const SCRIPT_EXT = /\.(mjs|cjs|js|ts|mts|sh|py)$/;

/**
 * The job key a command names, or null when it cannot be told from the command (`bash -c "…"`,
 * `node -e …`, a bare tool such as `npx wrangler`): such a run must say `--job` or `--names`.
 */
export function jobKeyFor(command, ctx) {
  const [bin, ...rest] = command ?? [];
  if (!bin) return null;
  const tool = basename(bin);
  if (tool === "npm" || tool === "pnpm") {
    const i = rest.findIndex((x) => x === "run" || x === "run-script");
    if (i < 0) return null;
    const name = rest.slice(i + 1).find((x) => !x.startsWith("-"));
    return name ? `npm:${name}` : null;
  }
  if (tool === "node" || tool === "tsx" || tool === "bash" || tool === "sh" || tool === "zsh" || tool === "python3") {
    for (const x of rest) {
      if (x === "-e" || x === "-c" || x === "--eval" || x === "-lc" || x === "-p" || x === "--input-type=module") return null;
      if (x.startsWith("-")) continue;
      return SCRIPT_EXT.test(x) || existsSync(resolve(ctx.cwd, x)) ? pathKey(x, ctx) : null;
    }
    return null;
  }
  if (bin.includes("/") || SCRIPT_EXT.test(bin)) return pathKey(bin, ctx);
  return null;
}

/** Read and check the list file. Throws a named stop when it is missing or malformed. */
export function loadJobSecrets(file = JOB_SECRETS_FILE) {
  let t;
  try {
    t = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw stop(STOP_BAD_LIST, `${file} cannot be read (${e.code ?? e.name}); every vault:run stops until it can`);
  }
  if (!t || (t.mode !== "shadow" && t.mode !== "enforce") || typeof t.jobs !== "object" || t.jobs === null) {
    throw stop(STOP_BAD_LIST, `${file} has no valid mode ("shadow"|"enforce") or jobs map`);
  }
  for (const [k, j] of Object.entries(t.jobs)) {
    if (!j || !Array.isArray(j.names) || j.names.some((n) => !NAME.test(n))) throw stop(STOP_BAD_LIST, `job "${k}" has a bad names list`);
    if (j.mode !== undefined && j.mode !== "shadow" && j.mode !== "enforce") throw stop(STOP_BAD_LIST, `job "${k}" has a bad mode`);
  }
  return t;
}

/** Shadow or enforce for this job: a flag or the job's own mode can only make it stricter. */
export function modeFor(table, key, env = {}) {
  if (env.VAULT_ENFORCE === "1") return "enforce";
  if (table.mode === "enforce") return "enforce";
  return table.jobs[key]?.mode === "enforce" ? "enforce" : "shadow";
}

/**
 * THE DECISION for one run. `secrets` = the vault (name → value); `base` = the caller's environment.
 * Returns { env, mode, key, listed, allowed, missing } or throws a named stop. Every vault name is
 * removed from `base` first in enforce mode, so a secret a caller already carried never rides along.
 */
export function planJobEnv({ secrets, base, parsed, table, ctx }) {
  // `--names` declares the list at the call (a one-off, or a tool such as `npx wrangler`); it follows
  // the same shadow/enforce switch as a listed job, so declaring names never breaks a run during shadow.
  const named = parsed.job ?? jobKeyFor(parsed.command, ctx);
  const key = parsed.names ? `adhoc:${named ?? basename(parsed.command[0] ?? "") + (parsed.command[1] ? ` ${parsed.command[1]}` : "")}` : named;
  const declared = parsed.names ?? (key ? table?.jobs?.[key]?.names : null) ?? null;
  const mode = table ? modeFor(table, key, base) : "enforce";
  const listed = Array.isArray(declared);
  if (!listed && mode === "enforce") {
    throw stop(STOP_NO_LIST, `job "${key ?? parsed.command.join(" ").slice(0, 80)}" has no secret list in scripts/vault/job-secrets.json. Add it with \`npm run vault:jobs-scan\`, or run it as \`vault:run -- --names NAME,NAME -- <cmd>\` (or \`--job <key>\`).`);
  }
  const allowed = listed ? [...new Set(declared)].sort() : [];
  const missing = listed ? allowed.filter((n) => !(n in secrets)) : [];
  if (mode === "shadow") return { env: { ...base, ...secrets }, mode, key, listed, allowed, missing };
  const env = {};
  for (const [k, v] of Object.entries(base ?? {})) if (!(k in secrets)) env[k] = v;
  for (const n of allowed) if (n in secrets) env[n] = secrets[n];
  return { env, mode, key, listed, allowed, missing };
}

/**
 * What the shadow log says (names only): per job, how often it ran, whether it has a list, and every
 * vault name it read that the list lacks. Clean = every job that ran has a list AND read nothing
 * outside it. Enforce mode is switched on only from a clean report (her plan, item 1).
 */
export function shadowReport(text, since = null) {
  const jobs = new Map();
  const sinceMs = since ? Date.parse(since) : 0;
  let bad = 0;
  for (const raw of String(text ?? "").split("\n")) {
    if (!raw.trim()) continue;
    let r;
    try { r = JSON.parse(raw); } catch { bad += 1; continue; }
    if (sinceMs && !(Date.parse(r.at) >= sinceMs)) continue;
    const k = r.job ?? "(no key: say --job or --names)";
    const j = jobs.get(k) ?? { runs: 0, listed: true, unlisted: new Set(), labels: new Set(), stopped: 0 };
    if (r.read_unlisted) for (const n of r.read_unlisted) j.unlisted.add(n);
    else {
      j.runs += 1;
      if (!r.listed) j.listed = false;
      if (r.stopped) j.stopped += 1;
      if (r.launchd) j.labels.add(r.launchd);
    }
    jobs.set(k, j);
  }
  const lines = [];
  let missing = 0;
  let unlistedJobs = 0;
  for (const [k, j] of [...jobs].sort()) {
    const where = j.labels.size ? ` (${[...j.labels].join(", ")})` : "";
    if (!j.listed) { unlistedJobs += 1; lines.push(`NO LIST ${k}${where}: ${j.runs} run(s)${j.stopped ? `, ${j.stopped} stopped` : ""}${j.unlisted.size ? `; reads ${[...j.unlisted].sort().join(",")}` : ""}`); continue; }
    if (j.unlisted.size) { missing += j.unlisted.size; lines.push(`MISSING ${k}${where}: ${[...j.unlisted].sort().join(",")}`); }
  }
  const clean = jobs.size > 0 && missing === 0 && unlistedJobs === 0;
  if (jobs.size === 0) lines.push("SHADOW EMPTY: no vault:run recorded in this window, so nothing is proven");
  else lines.push(`SHADOW ${clean ? "CLEAN" : "NOT CLEAN"}: ${jobs.size} jobs ran, ${unlistedJobs} with no list, ${missing} missing name(s)${bad ? `, ${bad} unreadable line(s)` : ""}`);
  return { clean, jobs: jobs.size, missing, unlistedJobs, lines };
}
