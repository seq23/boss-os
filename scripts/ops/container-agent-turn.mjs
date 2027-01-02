#!/usr/bin/env node
/**
 * The entry of one agent turn's container (step 3). Take the lease Boss OS gave this turn, refresh main (or, with
 * GitHub unreachable, stay on the image's own recent commit), run scripts/ops/agent-turn.mjs, say it is over. The turn's own output is thrown away (it may quote her
 * mail); only its one result line, which is built to be public, is printed.
 */
import { execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runLeased } from "./lib/agent-turn-lease.mjs";
import { scratchDir } from "./lib/private-dir.mjs";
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

/** All the fetch and the probe are given: the probe runs main's code, so it gets no secret. */
export const plainEnv = (env) => ({ PATH: env.PATH ?? "", HOME: env.HOME ?? "" });

/** How long GitHub is given to hand over main: a shallow fetch of this repo takes seconds. */
export const FETCH_LIMIT_MS = 60_000;

/**
 * How old the image's own commit may be and still run when GitHub cannot be reached. The image is rebuilt with each
 * jobs-runner deploy and the longest gap between those in the 60 days to 1 Jan 2027 was 6 days, so twice that and a
 * little more. The Worker still puts every answer through its own current checks.
 */
export const SAVED_CODE_MAX_AGE_MS = 14 * 24 * 60 * 60_000;

/** The commit the image is on, read before anything touches the tree; null when git cannot say. */
function savedCommit(app, env) {
  try {
    const out = execFileSync("git", ["log", "-1", "--format=%h %ct"], { cwd: app, env: plainEnv(env), encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"] });
    const [sha, seconds] = out.trim().split(" ");
    return sha && Number(seconds) > 0 ? { sha, at: Number(seconds) * 1000 } : null;
  } catch {
    return null;
  }
}

/**
 * Bring main as it is now. "fresh": done. "unreachable": GitHub did not hand it over in time and the tree is untouched.
 * "modules-changed": main needs other packages than the image carries, and the tree is untouched. Nothing is installed
 * here: packages come from the built image only, so no install script runs outside a jail. "broken": the tree is part
 * way, which is never run.
 */
async function refresh(app, signal, start, env, limit) {
  const run = (cmd, args, stop = signal) => start(cmd, args, { cwd: app, env: plainEnv(env) }, stop);
  const fetched = await run("git", ["fetch", "-q", "--depth", "1", "origin", "main"], AbortSignal.any([signal, AbortSignal.timeout(limit)]));
  if (fetched !== 0) return "unreachable";
  const modules = await run("git", ["diff", "--quiet", "HEAD", "FETCH_HEAD", "--", "package-lock.json"]);
  if (modules === 1) return "modules-changed";
  return modules === 0 && (await run("git", ["reset", "-q", "--hard", "FETCH_HEAD"])) === 0 ? "fresh" : "broken";
}

/** The probe the image is proven with (agent-image-proof.sh): the CLI jail starts and the sandbox starts inside it, or no turn. An image with no jail fails it. */
export const SANDBOX_PROBE = ["/usr/local/lib/agent-jail/agent-jail.mjs", ["bwrap", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--unshare-user", "--unshare-pid", "--unshare-net", "true"]];

export async function main(env = process.env, { fetchImpl = fetch, run = stoppable, log = (line) => console.log(line), onSignal = (name, fn) => process.on(name, fn), fetchLimit = FETCH_LIMIT_MS } = {}) {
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
      const saved = savedCommit(app, env);
      // TEST turn 2: act as if GitHub could not be reached, to see the saved-code run on Cloudflare.
      const blocked = env.AGENT_TEST_NO_FETCH === "1";
      if (blocked) log("NAMED EVENT [TEST_FETCH_BLOCKED] this TEST turn was told not to fetch from GitHub");
      const refreshed = blocked ? "unreachable" : await refresh(app, signal, run, env, fetchLimit);
      if (signal.aborted) return 143;
      // Which saved commit this turn runs on; empty when it runs main as it is now, or the code in the image.
      let offline = "";
      const recent = Boolean(saved) && Date.now() - saved.at <= SAVED_CODE_MAX_AGE_MS;
      const own = recent ? `${saved.sha} of ${new Date(saved.at).toISOString().slice(0, 10)}` : "";
      if (refreshed === "unreachable" && recent) {
        offline = own;
        log(`NAMED EVENT [SAVED_CODE_RUN] GitHub could not be reached; running the image's own commit ${offline}`);
      } else if (refreshed === "modules-changed" && recent) {
        log(`NAMED EVENT [IMAGE_CODE_RUN] main needs other packages than this image carries; running the image's own commit ${own} until the image is rebuilt`);
      } else if (refreshed !== "fresh") {
        log("NAMED STOP [CODE_NOT_REFRESHED] could not bring main, and no saved code recent enough to run instead");
        return 9;
      }
      const result = join(scratchDir("agent-turn-"), "result");
      ran = true;
      const code = await run(process.execPath, ["scripts/ops/agent-turn.mjs"], { cwd: app, env: { ...env, AGENT_TURN_RESULT: result, AGENT_CODE_SAVED: offline } }, signal);
      let lines = [];
      try { lines = readFileSync(result, "utf8").split("\n").filter(Boolean).slice(0, 2); } catch { /* the turn died before writing it */ }
      for (const line of lines.length ? lines : ["retry AGENT_TURN_UNAVAILABLE"]) log(line);
      return code;
    },
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main());
