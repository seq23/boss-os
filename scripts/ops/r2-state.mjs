#!/usr/bin/env node
/**
 * R2 state pull/push for private container `--state` jobs (`scripts/ops/container-job.sh`).
 *
 * Pulls each directory's tarball (`job-state/dirs/<dir>.tgz`) into `$HOME/.boss-os/<dir>` before the
 * job runs, and pushes it back after, through Boss OS's own R2 binding (`/api/boss/duties/state/:dir`)
 * authenticated with `BOSS_PASSCODE` — zero new account-wide Cloudflare keys.
 *
 * The bucket name (`STATE_BUCKET`) comes from config (`workers/jobs-runner/wrangler.toml [vars]`),
 * never hardcoded here.
 *
 * Fail closed (Rule 0):
 * - Missing `STATE_BUCKET` or bad dir name → exit 2 (`STATE_NO_BUCKET` / `STATE_BAD_DIR`).
 * - Unseeded state in R2 (404) or unreadable tarball on pull → exit 3 (`STATE_NOT_SEEDED` / `STATE_UNREADABLE`).
 * - Failed save on push → exit 4 (`STATE_NOT_SAVED`).
 */
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { STATE_DIR_RE, STATE_MAX_BYTES } from "../../src/shared/boss/schedule/runner.mjs";

const DEFAULT_ORIGIN = "https://boss.sequoiataylor.com";
const TIMEOUT_MS = 60_000;
/** One folder's download or upload: a small container needs longer for a big one than for a sign-in. */
const TRANSFER_MS = 240_000;

/** Parse and validate comma-separated STATE_DIRS. Throws on any invalid dir name. Pure. */
export function parseStateDirs(raw) {
  const dirs = String(raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const d of dirs) {
    if (!STATE_DIR_RE.test(d)) {
      throw Object.assign(new Error(`NAMED STOP [STATE_BAD_DIR] "${d}" is not a valid ~/.boss-os state directory name`), { code: 2 });
    }
  }
  return [...new Set(dirs)];
}

/** R2 object key for one state directory (prefix from config, default job-state/dirs). Pure. */
export function stateKey(dir, prefix = "job-state/dirs") {
  const clean = String(prefix || "job-state/dirs").replace(/^\/+|\/+$/g, "");
  return `${clean}/${dir}.tgz`;
}

async function unlock(origin, passcode, fetchImpl) {
  if (!passcode) throw Object.assign(new Error("NAMED STOP [STATE_NO_PASSCODE] BOSS_PASSCODE is required for R2 state sync"), { code: 2 });
  const res = await fetchImpl(`${origin}/api/boss/auth/unlock`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passcode, jobKey: process.env.BOSS_JOB_KEY }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw Object.assign(new Error(`NAMED STOP [STATE_AUTH_FAILED] Boss OS unlock returned ${res.status}`), { code: 3 });
  const cookie = (res.headers.get("set-cookie") ?? "").split(";")[0];
  if (!cookie) throw Object.assign(new Error("NAMED STOP [STATE_AUTH_FAILED] Boss OS unlock returned no session cookie"), { code: 3 });
  return cookie;
}

/** Pull every dir in `dirs` from Boss OS R2 state into `stateHome`. */
export async function pullState({
  dirs,
  bucket,
  origin = DEFAULT_ORIGIN,
  passcode,
  stateHome = join(homedir(), ".boss-os"),
  fetchImpl = fetch,
  tar = (args) => execFileSync("tar", args, { stdio: "pipe" }),
}) {
  if (!bucket) throw Object.assign(new Error("NAMED STOP [STATE_NO_BUCKET] STATE_BUCKET is missing from config; refusing state pull"), { code: 2 });
  if (!dirs.length) return { pulled: [] };
  const cookie = await unlock(origin, passcode, fetchImpl);
  mkdirSync(stateHome, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), "r2-state-pull-"));
  const pulled = [];
  try {
    for (const dir of dirs) {
      const res = await fetchImpl(`${origin}/api/boss/duties/state/${encodeURIComponent(dir)}`, {
        method: "GET",
        headers: { cookie, "x-boss-state-bucket": bucket },
        signal: AbortSignal.timeout(TRANSFER_MS),
      });
      if (res.status === 404) {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SEEDED] ~/.boss-os/${dir} has no copy in R2 (${bucket}) yet; not run.`), { code: 3 });
      }
      if (!res.ok) {
        throw Object.assign(new Error(`NAMED STOP [STATE_PULL_FAILED] R2 state get for ${dir} returned HTTP ${res.status}.`), { code: 3 });
      }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length === 0) {
        throw Object.assign(new Error(`NAMED STOP [STATE_UNREADABLE] ${dir} tarball from R2 (${bucket}) is empty.`), { code: 3 });
      }
      const tgz = join(work, `${dir}.tgz`);
      writeFileSync(tgz, buf);
      // Unpacked beside the job first: a cut or damaged tarball leaves the state already on disk as it was.
      const staged = join(work, `${dir}.staged`);
      mkdirSync(staged);
      try {
        tar(["-xzf", tgz, "-C", staged]);
        cpSync(join(staged, dir), join(stateHome, dir), { recursive: true, preserveTimestamps: true, verbatimSymlinks: true });
      } catch {
        throw Object.assign(new Error(`NAMED STOP [STATE_UNREADABLE] could not extract ${dir} tarball into ${stateHome}.`), { code: 3 });
      }
      pulled.push(dir);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { pulled };
}

/** Push every dir in `dirs` from `stateHome` back to Boss OS R2 state. */
export async function pushState({
  dirs,
  bucket,
  origin = DEFAULT_ORIGIN,
  passcode,
  stateHome = join(homedir(), ".boss-os"),
  fetchImpl = fetch,
  tar = (args) => execFileSync("tar", args, { stdio: "pipe" }),
}) {
  if (!bucket) throw Object.assign(new Error("NAMED STOP [STATE_NO_BUCKET] STATE_BUCKET is missing from config; refusing state push"), { code: 2 });
  if (!dirs.length) return { pushed: [] };
  const cookie = await unlock(origin, passcode, fetchImpl);
  const work = mkdtempSync(join(tmpdir(), "r2-state-push-"));
  const pushed = [];
  try {
    for (const dir of dirs) {
      const target = join(stateHome, dir);
      if (!existsSync(target)) {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SAVED] ~/.boss-os/${dir} is missing after run; refusing to overwrite R2 (${bucket}).`), { code: 4 });
      }
      const tgz = join(work, `${dir}.tgz`);
      try {
        tar(["-czf", tgz, "-C", stateHome, dir]);
      } catch {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SAVED] could not archive ~/.boss-os/${dir}.`), { code: 4 });
      }
      const buf = readFileSync(tgz);
      if (buf.length === 0) {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SAVED] archived tarball for ${dir} is empty.`), { code: 4 });
      }
      if (buf.length > STATE_MAX_BYTES) {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SAVED] the ${dir} tarball is ${buf.length} bytes, over the ${STATE_MAX_BYTES} byte limit; the last saved copy is unchanged.`), { code: 4 });
      }
      const res = await fetchImpl(`${origin}/api/boss/duties/state/${encodeURIComponent(dir)}`, {
        method: "PUT",
        headers: { cookie, "content-type": "application/gzip", "x-boss-state-bucket": bucket },
        body: buf,
        signal: AbortSignal.timeout(TRANSFER_MS),
      });
      if (!res.ok) {
        throw Object.assign(new Error(`NAMED STOP [STATE_NOT_SAVED] R2 state put for ${dir} returned HTTP ${res.status}.`), { code: 4 });
      }
      pushed.push(dir);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { pushed };
}

async function main(env = process.env) {
  const phase = (env.PHASE ?? "").trim();
  if (phase !== "pull" && phase !== "push") {
    console.error(`NAMED STOP [STATE_BAD_PHASE] PHASE must be pull or push (got "${phase}")`);
    return 2;
  }
  const dirs = parseStateDirs(env.STATE_DIRS);
  if (!dirs.length) return 0;
  const opts = {
    dirs,
    bucket: (env.STATE_BUCKET ?? "").trim(),
    origin: env.BOSS_OS_ORIGIN ?? DEFAULT_ORIGIN,
    passcode: env.BOSS_PASSCODE ?? "",
    stateHome: env.BOSS_OS_STATE_HOME ?? join(homedir(), ".boss-os"),
  };
  if (phase === "pull") {
    const r = await pullState(opts);
    console.log(`r2-state: pulled ${r.pulled.join(", ")} from ${opts.bucket}`);
  } else {
    const r = await pushState(opts);
    console.log(`r2-state: pushed ${r.pushed.join(", ")} to ${opts.bucket}`);
  }
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      const said = err?.message ?? String(err);
      const phase = (process.env.PHASE ?? "").trim();
      // A refusal written above names itself; anything else (a time-out, the network) gets a name here, never a bare "failed".
      console.error(said.includes("NAMED STOP") ? said : `NAMED STOP [${phase === "push" ? "STATE_NOT_SAVED" : "STATE_PULL_FAILED"}] the saved files could not be ${phase === "push" ? "saved" : "loaded"}: ${said}`);
      process.exit(err?.name === "TimeoutError" ? (phase === "push" ? 4 : 3) : Number.isInteger(err?.code) ? err.code : 4);
    },
  );
}
