#!/usr/local/bin/node
/**
 * THE AGENT CLI'S OWN ROOM, in the backup runner's container (2 Jan 2027). In boss-os run 53273042577 a helper shell with
 * no token in its own environment read all three from its parent through /proc/<pid>/environ: the runner and the agent
 * CLI are one user, and /proc shows one user's processes to each other (man7.org/linux/man-pages/man5/proc_pid_environ.5.html).
 * So in the image `claude`, `codex` and `agy` on the PATH are this file, and the real program runs:
 *   - in its own PID namespace with its own /proc, where the runner's processes do not exist
 *     (man7.org/linux/man-pages/man7/pid_namespaces.7.html, man7.org/linux/man-pages/man1/unshare.1.html);
 *   - with everything read-only except the folders an agent works in (inside.sh), so it cannot rewrite code the runner
 *     runs next with the tokens;
 *   - without the keys only the runner needs.
 * No command is listed or filtered. If any step fails, the CLI does not run.
 * Docs: https://code.claude.com/docs/en/env-vars (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB), https://code.claude.com/docs/en/sandboxing,
 * https://developers.cloudflare.com/containers/platform-details/architecture/
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const [real, ...args] = process.argv.slice(2);
if (!real) {
  console.error("usage: agent-jail.mjs <program> [args]");
  process.exit(2);
}

const env = { ...process.env };
// The runner's own keys. No program in here has a use for them.
for (const name of Object.keys(env)) if (name.startsWith("AGENT_TURN_") || name === "BOSS_OPEN_LOOPS_TOKEN") delete env[name];
// Claude's plan key signs Claude in and is no other program's.
if (basename(real) === "claude") {
  // Its own shell, hooks and tool servers get no key and, on Linux, their own PID namespace.
  env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = "1";
  // Keeps ~/.claude.json inside a folder that stays writable.
  env.CLAUDE_CONFIG_DIR ||= join(env.HOME ?? "", ".claude");
} else delete env.CLAUDE_CODE_OAUTH_TOKEN;
env.AGENT_JAIL_UID = String(process.getuid());
env.AGENT_JAIL_GID = String(process.getgid());

// setpriv: a SIGKILL on this process ends unshare too, and --kill-child then ends everything in the namespace.
// tini is the namespace's first process: it passes a stop on and reaps. unshare itself ignores SIGTERM and SIGINT.
const child = spawn("setpriv", [
  "--pdeathsig", "KILL", "--",
  "unshare", "--user", "--map-root-user", "--mount", "--pid", "--fork", "--kill-child", "--mount-proc", "--",
  "tini", "--", "/bin/sh", fileURLToPath(new URL("./inside.sh", import.meta.url)), real, ...args,
], { stdio: "inherit", env });

const STOPS = ["SIGTERM", "SIGINT", "SIGHUP"];
const pass = (signal) => {
  let below = [];
  try { below = readFileSync(`/proc/${child.pid}/task/${child.pid}/children`, "utf8").split(" ").filter(Boolean); } catch { /* already gone */ }
  // Nothing under unshare yet: end unshare itself, which ends the rest.
  if (!below.length) child.kill("SIGKILL");
  for (const pid of below) try { process.kill(Number(pid), signal); } catch { /* already gone */ }
};
for (const signal of STOPS) process.on(signal, pass);
child.on("error", (error) => {
  console.error(`NAMED STOP [AGENT_JAIL_UNAVAILABLE] the agent CLI's own room could not start: ${error.message}`);
  process.exit(126);
});
child.on("exit", (code, signal) => process.exit(code ?? 128 + (constants.signals[signal] ?? 0)));
