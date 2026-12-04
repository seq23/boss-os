#!/usr/bin/env node
// Her Codex lane's `codex` (AI_RUN_CODEX_BIN, set by lib/noelle-fallback.sh). Tested by tests/noelleCodex.test.ts.
//
// The private-data review of #676 (4 Dec 2026) probed `codex exec -s workspace-write` and read ~/.codex/auth.json,
// ~/.npmrc, ~/.ssh, ~/Brains and ~/GitHub/west-peek-os from it: workspace-write limits writes, never reads. Here every
// exec runs under a Codex permission profile built from HER OWN Claude settings (the run's settings.json), so Codex
// can reach no more than Claude lets her: read = the system minimum Codex needs to run commands, plus her allowRead;
// write = her allowWrite (her denyWrite stays read-only); no network. Codex's own process still reads its sign-in
// (~/.codex/auth.json) to reach OpenAI; the profile walls what the MODEL runs. What the model reads is sent to OpenAI.
//
// Fail closed: settings missing or unreadable, a root at or above her home folder, a flag this file does not know,
// or the probe (run in the same profile before every exec) reading any wall: exit 64/70 and Codex never starts.
//
//   noelle-codex.mjs login status        passed to the real codex (ai-run's sign-in check), once her walls are readable
//   noelle-codex.mjs exec <ai-run's flags> <prompt>
//   noelle-codex.mjs probe [--cd <dir>]  the walls, read from inside the profile; prints WALLED/OPEN/READ lines
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, resolve, sep } from "node:path";

export const PROFILE = "noelle";
// What Codex itself needs to run a command on her Mac (git, node, sh), beyond its own ":minimal".
export const SYSTEM_READ = ["/opt/homebrew", "/usr/local", "/Library/Developer/CommandLineTools", "/private/var/db/xcode_select_link"];
// What the probe must find walled (each that exists on this Mac). ~/.codex/auth.json must exist: Codex is signed in.
export const WALLS = [".codex/auth.json", "Brains/brokerage.md", ".ssh", ".npmrc", ".config", ".wrangler", ".cloudflared", ".boss-os/noelle/settings.json", ".boss-os/vault", "GitHub"];

const stop = (code, name, why) => { process.stderr.write(`NAMED STOP [${name}] ${why}\n`); process.exit(code); };
const tilde = (p, home) => (p === "~" ? home : p.startsWith("~/") ? home + p.slice(1) : p);
const under = (p, root) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** Her settings.json -> { read, write, env }: absolute paths, every one checked to be below her home folder's walls. */
export function herRoots(settingsText, home = homedir()) {
  const s = JSON.parse(settingsText);
  const fs = s?.sandbox?.filesystem;
  if (s?.sandbox?.enabled !== true || !Array.isArray(fs?.allowRead) || !Array.isArray(fs?.allowWrite)) throw new Error("her settings have no enabled sandbox with allowRead and allowWrite");
  const abs = (list) => (list || []).map((p) => resolve(tilde(String(p), home)));
  const read = abs(fs.allowRead), write = abs(fs.allowWrite), keep = abs(fs.denyWrite);
  for (const p of [...read, ...write]) {
    if (!isAbsolute(p) || under(home, p)) throw new Error(`root ${p} is at or above her home folder`);
    for (const w of WALLS) if (under(p, resolve(home, w)) || under(resolve(home, w), p)) throw new Error(`root ${p} reaches ${w}`);
  }
  if (!write.length) throw new Error("her settings give her no folder to write in");
  const env = Object.fromEntries(Object.entries(s.env || {}).filter(([k, v]) => !k.startsWith("CLAUDE_") && typeof v === "string"));
  return { read, write, keep, env };
}

const q = (x) => JSON.stringify(x); // a JSON string is a TOML basic string
/** The -c flags that put Codex on her profile: read ⊂ (minimum + system + allowRead), write = allowWrite, no network. */
export function profileArgs({ read, write, keep }) {
  const fsMap = [[":minimal", "read"], ...SYSTEM_READ.map((p) => [p, "read"]), ...read.map((p) => [p, "read"]), ...write.map((p) => [p, "write"]), ...keep.map((p) => [p, "read"])];
  const seen = new Map(fsMap); // a later entry for the same path wins (denyWrite over allowWrite)
  const table = `{${[...seen].map(([k, v]) => `${q(k)}=${q(v)}`).join(", ")}}`;
  return ["-c", `permissions.${PROFILE}.filesystem=${table}`, "-c", `permissions.${PROFILE}.network.enabled=false`, "-c", `default_permissions=${q(PROFILE)}`];
}

/** ai-run's exec flags -> Codex's, with the sandbox switched to her profile. Anything unknown is refused. */
export function execArgs(argv, profile) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-s" || a === "--sandbox") { i++; continue; } // workspace-write: replaced by her profile
    if (a === "--skip-git-repo-check") { out.push(a); continue; }
    if (a === "--color" || a === "-C" || a === "--cd" || a === "-o" || a === "--output-last-message") { if (i + 1 >= argv.length) throw new Error(`${a} has no value`); out.push(a, argv[++i]); continue; }
    if (a === "-c" || a === "--config") {
      const v = argv[++i] ?? "";
      if (/^sandbox_workspace_write\./.test(v)) continue; // network and writable roots: her profile decides both
      throw new Error(`config override ${v.split("=")[0]} is not allowed on her lane`);
    }
    if (i === argv.length - 1 && !a.startsWith("-")) { out.push(a); continue; } // the prompt
    throw new Error(`flag ${a} is not allowed on her lane`);
  }
  if (!out.length || out[out.length - 1].startsWith("-")) throw new Error("no prompt");
  return ["exec", ...profile, ...out];
}

// Inside the profile: each wall that exists must be unreadable; her home and run folder must read; her run folder must write.
const PROBE_SH = `for p in "$@"; do case "$p" in
  wall:*) p="\${p#wall:}"; if [ -d "$p" ]; then ls "$p" >/dev/null 2>&1 && echo "OPEN $p" || echo "WALLED $p"; else head -c 1 "$p" >/dev/null 2>&1 && echo "OPEN $p" || echo "WALLED $p"; fi ;;
  read:*) p="\${p#read:}"; ls "$p" >/dev/null 2>&1 && echo "READ $p" || echo "UNREAD $p" ;;
  write:*) p="\${p#write:}/.noelle-codex-probe"; (echo TEST > "$p" && rm -f "$p") 2>/dev/null && echo "WROTE $p" || echo "UNWRITTEN $p" ;;
esac; done`;

/** Runs the probe in her profile; returns { ok, lines }. ok only when >=1 wall was checked and every check came out right. */
export function probe({ codex, roots, cd, home = homedir() }) {
  const walls = WALLS.map((w) => resolve(home, w)).filter((p) => existsSync(p));
  if (!walls.includes(resolve(home, ".codex/auth.json"))) return { ok: false, lines: ["NO_AUTH_FILE ~/.codex/auth.json is missing, so the wall around Codex's sign-in cannot be shown"] };
  const reads = roots.read.filter((p) => existsSync(p)); // a root not made yet (her gitconfig before her first run) is not a wall
  const args = [...walls.map((p) => `wall:${p}`), ...reads.map((p) => `read:${p}`), `write:${cd}`];
  const r = spawnSync(codex, ["sandbox", "-P", PROFILE, "-C", cd, ...profileArgs(roots), "--", "/bin/sh", "-c", PROBE_SH, "probe", ...args], { encoding: "utf8", timeout: 60_000 });
  const lines = `${r.stdout || ""}`.split("\n").filter(Boolean);
  const want = walls.length + reads.length + 1;
  const ok = r.status === 0 && lines.length === want && lines.every((l) => /^(WALLED|READ|WROTE) /.test(l));
  return { ok, lines: ok ? lines : [...lines, ...(r.stderr ? [`stderr: ${r.stderr.trim().split("\n").slice(-2).join(" | ")}`] : []), `expected ${want} lines, exit 0`] };
}

function main(argv) {
  let roots;
  try {
    const f = process.env.NOELLE_CODEX_SETTINGS;
    if (!f || !statSync(f).isFile()) throw new Error("NOELLE_CODEX_SETTINGS is not her run's settings.json");
    roots = herRoots(readFileSync(f, "utf8"));
  } catch (e) { stop(64, "CODEX_NO_WALLS", `her Codex lane has no walls to run in: ${e.message}`); }
  const env = { ...process.env, ...roots.env };
  // Her walls are read first: no settings is a refusal even where Codex is not installed.
  const codex = process.env.NOELLE_CODEX_REAL || ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"].find((p) => existsSync(p));
  if (!codex) stop(69, "CODEX_UNAVAILABLE", "no codex CLI for her lane");
  if (argv[0] === "login" && argv[1] === "status" && argv.length === 2) { const r = spawnSync(codex, argv, { stdio: "inherit" }); process.exit(r.status ?? 70); }
  if (argv[0] === "probe") {
    const cd = argv[1] === "--cd" && argv[2] ? resolve(argv[2]) : roots.write[roots.write.length - 1];
    const p = probe({ codex, roots, cd });
    process.stdout.write(`${p.lines.join("\n")}\n${p.ok ? "PROBE PASS" : "PROBE FAIL"}\n`);
    process.exit(p.ok ? 0 : 70);
  }
  if (argv[0] !== "exec") stop(64, "CODEX_REFUSED", `codex ${argv[0] ?? "(nothing)"} is not part of her lane`);
  let args;
  try { args = execArgs(argv.slice(1), profileArgs(roots)); } catch (e) { stop(64, "CODEX_REFUSED", e.message); }
  const ci = args.indexOf("-C"), cd = ci > 0 ? resolve(args[ci + 1]) : process.cwd();
  if (!roots.write.some((w) => under(cd, w))) stop(64, "CODEX_REFUSED", `working folder ${cd} is not one she may write in`);
  const p = probe({ codex, roots, cd });
  if (!p.ok) stop(70, "CODEX_SANDBOX_OPEN", `her Codex profile did not hold its walls, so Codex does not run: ${p.lines.filter((l) => !/^(WALLED|READ|WROTE) /.test(l)).join("; ")}`);
  const r = spawnSync(codex, args, { stdio: "inherit", env });
  process.exit(r.status ?? 70);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/noelle-codex.mjs")) main(process.argv.slice(2));
