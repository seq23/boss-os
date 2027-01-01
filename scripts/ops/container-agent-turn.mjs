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

/** Main as it is now, never the image's older copy. */
async function refresh(app, signal) {
  const lock = () => createHash("sha256").update(readFileSync(join(app, "package-lock.json"))).digest("hex");
  const run = (cmd, args) => stoppable(cmd, args, { cwd: app }, signal);
  const before = lock();
  if ((await run("git", ["fetch", "-q", "--depth", "1", "origin", "main"])) !== 0) return false;
  if ((await run("git", ["reset", "-q", "--hard", "FETCH_HEAD"])) !== 0) return false;
  return before === lock() || (await run("npm", ["ci", "--no-audit", "--no-fund"])) === 0;
}

async function main(env = process.env) {
  const app = env.BOSS_OS_REPO || "/app";
  const api = bossMachine((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }), env, "/agents-cloud");
  const turn = { agent: env.AGENT_NAME, turn_id: env.AGENT_TURN_TOKEN };
  return runLeased({
    renew: async () => (await api("POST", "/lease/renew", turn))?.held,
    end: () => api("POST", "/end", turn),
    log: (line) => console.log(line),
    onStopSignal: (halt) => {
      process.on("SIGTERM", () => halt("SIGTERM"));
      process.on("SIGINT", () => halt("SIGINT"));
    },
    work: async (signal) => {
      if (!(await refresh(app, signal))) {
        console.log("NAMED STOP [CODE_NOT_REFRESHED] could not fetch main; not run on stale code");
        return 9;
      }
      const result = join(mkdtempSync(join(tmpdir(), "agent-turn-")), "result");
      const code = await stoppable(process.execPath, ["scripts/ops/agent-turn.mjs"], { cwd: app, env: { ...env, AGENT_TURN_RESULT: result } }, signal);
      let line = "retry AGENT_TURN_UNAVAILABLE";
      try { line = readFileSync(result, "utf8").split("\n")[0] || line; } catch { /* the turn died before writing it */ }
      console.log(line);
      return code;
    },
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
