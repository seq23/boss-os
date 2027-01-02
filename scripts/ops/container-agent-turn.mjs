#!/usr/bin/env node
/**
 * The entry of one agent turn's container (step 3). Take the lease Boss OS gave this turn, refresh main,
 * run scripts/ops/agent-turn.mjs, say it is over. The turn's own output is thrown away (it may quote her
 * mail); only its one result line, which is built to be public, is printed.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runLeased } from "./lib/agent-turn-lease.mjs";
import { bossMachine } from "./noelle.mjs";

/** Run a command in its own process group; a stop ends the whole group, not just the first process. */
export function stoppable(cmd, args, options, signal, graceMs = 10_000) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(143);
    const child = spawn(cmd, args, { ...options, detached: true, stdio: "ignore" });
    const group = (name) => { try { process.kill(-child.pid, name); } catch { /* already gone */ } };
    let hard;
    const stop = () => { group("SIGTERM"); hard = setTimeout(() => group("SIGKILL"), graceMs); };
    signal.addEventListener("abort", stop, { once: true });
    const done = (code) => {
      signal.removeEventListener("abort", stop);
      clearTimeout(hard);
      if (signal.aborted) group("SIGKILL"); // nothing of a stopped turn keeps working once the lease is freed
      resolve(code);
    };
    child.on("error", () => done(127));
    child.on("exit", (code) => done(code ?? 143));
  });
}

/** All the fetch, the install and the probe are given. Install scripts are other people's code: no secret. */
export const plainEnv = (env) => ({ PATH: env.PATH ?? "", HOME: env.HOME ?? "" });

/** Main as it is now, never the image's older copy. */
async function refresh(app, signal, start, env) {
  const lock = () => createHash("sha256").update(readFileSync(join(app, "package-lock.json"))).digest("hex");
  const run = (cmd, args) => start(cmd, args, { cwd: app, env: plainEnv(env) }, signal);
  const before = lock();
  if ((await run("git", ["fetch", "-q", "--depth", "1", "origin", "main"])) !== 0) return false;
  if ((await run("git", ["reset", "-q", "--hard", "FETCH_HEAD"])) !== 0) return false;
  return before === lock() || (await run("npm", ["ci", "--no-audit", "--no-fund"])) === 0;
}

/** The probe the image is proven with (agent-image-proof.sh): user namespaces, or no sandbox and so no turn. */
export const SANDBOX_PROBE = ["bwrap", ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-user", "--unshare-pid", "--unshare-net", "true"]];

export async function main(env = process.env, { fetchImpl = fetch, run = stoppable, log = (line) => console.log(line), onSignal = (name, fn) => process.on(name, fn) } = {}) {
  const app = env.BOSS_OS_REPO || "/app";
  let api;
  try {
    api = bossMachine((url, init) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(20_000) }), env, "/agents-cloud");
  } catch {
    log("NAMED STOP [NO_MACHINE_TOKEN] the container was started without its Boss OS token");
    return 3;
  }
  const turn = { agent: env.AGENT_NAME, turn_id: env.AGENT_TURN_TOKEN };
  // False until the turn itself starts: an ask given back before that has not had a try.
  let ran = false;
  return runLeased({
    renew: async () => (await api("POST", "/lease/renew", turn))?.held,
    end: (ok) => api("POST", "/end", { ...turn, ok, ran }),
    log,
    onStopSignal: (halt) => {
      onSignal("SIGTERM", () => halt("SIGTERM"));
      onSignal("SIGINT", () => halt("SIGINT"));
    },
    work: async (signal) => {
      const probed = await run(...SANDBOX_PROBE, { env: plainEnv(env) }, signal);
      if (signal.aborted) return 143;
      if (probed !== 0) {
        log("NAMED STOP [SANDBOX_UNAVAILABLE] this machine cannot start the sandbox; no turn was run and the ask was given back");
        return 9;
      }
      if (!(await refresh(app, signal, run, env))) {
        log("NAMED STOP [CODE_NOT_REFRESHED] could not fetch main; not run on stale code");
        return 9;
      }
      const result = join(mkdtempSync(join(tmpdir(), "agent-turn-")), "result");
      ran = true;
      const code = await run(process.execPath, ["scripts/ops/agent-turn.mjs"], { cwd: app, env: { ...env, AGENT_TURN_RESULT: result } }, signal);
      let lines = [];
      try { lines = readFileSync(result, "utf8").split("\n").filter(Boolean).slice(0, 2); } catch { /* the turn died before writing it */ }
      for (const line of lines.length ? lines : ["retry AGENT_TURN_UNAVAILABLE"]) log(line);
      return code;
    },
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
