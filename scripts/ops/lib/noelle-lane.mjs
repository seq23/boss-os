#!/usr/bin/env node
// HER WALLED LANES (model plan draft 3, her yes 4 Dec 2026). ai-run (seq-bin) walks her model plan's brain chain:
// Claude Opus -> Antigravity Claude Opus -> Antigravity Gemini 4 Neon XHigh -> Codex -> the capped Claude API. noelle.sh
// points AI_RUN_CLAUDE_BIN, AI_RUN_AGY_BIN and AI_RUN_CODEX_BIN at the three entry files in ./noelle-lane/, which come
// here: every engine ai-run starts for her runs inside walls built from HER ONE settings file ($NOELLE_SETTINGS, the
// run's settings.json), and a probe inside those walls runs before every engine starts. Tested by
// tests/noelleLanes.test.ts and tests/noelleChain.test.ts.
//   claude  her locked flags ($NOELLE_CLAUDE_ARGS: --permission-mode dontAsk --setting-sources= --settings <her file>),
//           never --dangerously-skip-permissions; Claude Code's own sandbox from that file holds her commands; her
//           commands never see a key or sign-in token (CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1, so the API credit's key
//           stays in Claude's own process). The probe: sandbox-runtime (the library Claude Code's sandbox is) with
//           her file's walls. Claude's own limit notice, wrapped in --output-format json (1 Dec 2026), is handed to
//           ai-run as the bare notice so ai-run's chain moves on.
//   agy     the whole agy process inside sandbox-runtime with her walls, in a home of its own: her lane's home
//           (~/.boss-os/noelle/agy-lane, AGY_LANE_HOME), which holds only Antigravity's own sign-in and her own agy
//           conversations, never another job's. The login Keychain stays shut: agy reads it through /usr/bin/security,
//           a sandbox inside the sandbox is refused (sandbox_apply), and every command agy runs shares its walls, so
//           opening ~/Library/Keychains to agy opens it to her commands too (measured 4 Dec 2026: `security
//           find-generic-password` found her GitHub sign-in item from inside such a lane). With the Keychain shut agy
//           keeps its sign-in in a file under that home (AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 on every lane call; agy logs
//           "Using file-based token storage", measured 5 Dec 2026). Before every run, inside the
//           walls: her GitHub item must NOT be found (else AGY_KEYCHAIN_OPEN), and agy must be signed in (else
//           AGY_SIGNIN_NEEDED: Sequoia signs in once with `npm run noelle:agy-signin`; a check that did not answer
//           at all is AGY_SIGNIN_UNCHECKED). Each stop falls to the next lane.
//   codex   every command the model runs on a Codex permission profile from her file, no network (unchanged from the
//           #676 review fix); Codex's own process reads its sign-in to reach OpenAI.
// agy and Codex take no system prompt, so each gets her session's prompt (the guard's persona-full.md that Claude gets
// as --append-system-prompt-file) ahead of the kick, else NAMED STOP [NO_SESSION_PROMPT] (sessionPrompt).
// Fail closed: settings missing or unreadable, a root at or above her home folder, a flag this file does not know,
// no sandbox-runtime, or a probe that reads any wall: exit 64/69/70 and the engine never starts; ai-run then names
// the fall and hands the same prompt to the next lane.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { sessionLimit } from "./noelle-session-limit.mjs";
import { writeRunFile } from "./noelle-runfile.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const SRT = process.env.NOELLE_SRT || join(HERE, "..", "..", "..", "node_modules", ".bin", "srt");
export const PROFILE = "noelle";
// What Codex itself needs to run a command on her Mac (git, node, sh), beyond its own ":minimal".
export const SYSTEM_READ = ["/opt/homebrew", "/usr/local", "/Library/Developer/CommandLineTools", "/private/var/db/xcode_select_link"];
// What the probe must find walled (each that exists on this Mac). ~/.codex/auth.json must exist: Codex is signed in.
export const WALLS = [".codex/auth.json", "Brains/brokerage.md", ".ssh", ".npmrc", ".config", ".wrangler", ".cloudflared", ".boss-os/noelle/settings.json", ".boss-os/vault", "GitHub",
  ".gemini/oauth_creds.json", ".gemini/antigravity-cli", "Library/Keychains", ".claude/projects"];
// Simone's agy lane (the agents' one order, her ask 9 Dec 2026: "claude first , agy second and codex 3rd") runs in the
// same walls built from HER settings file (simone-permissions.json, rendered per run). She reads ~/Brains (her
// mandate), so brokerage.md is not one of her walls; her guard folder (the prompt copy her lane reads) is.
export const SIMONE_WALLS = [".codex/auth.json", ".ssh", ".npmrc", ".config", ".wrangler", ".cloudflared", ".boss-os/simone/guard", ".boss-os/vault", "GitHub",
  ".gemini/oauth_creds.json", ".gemini/antigravity-cli", "Library/Keychains", ".claude/projects", ".boss-os/noelle"];
/** Which agent's walls and agy home a lane runs with: LANE_AGENT (noelle when unset); any other name stops the lane. */
export const LANE_AGENTS = Object.freeze({
  noelle: Object.freeze({ walls: WALLS, home: [".boss-os", "noelle", "agy-lane"], signin: "npm run noelle:agy-signin" }),
  simone: Object.freeze({ walls: SIMONE_WALLS, home: [".boss-os", "simone", "agy-lane"], signin: "npm run simone:agy-signin" }),
});
export function laneAgent(env = process.env) {
  const name = env.LANE_AGENT ?? "noelle";
  if (!Object.hasOwn(LANE_AGENTS, name)) throw new Error(`LANE_AGENT "${String(name).slice(0, 40)}" is not an agent with walls`);
  return LANE_AGENTS[name];
}

const stop = (code, name, why) => { process.stderr.write(`NAMED STOP [${name}] ${why}\n`); process.exit(code); };
const tilde = (p, home) => (p === "~" ? home : p.startsWith("~/") ? home + p.slice(1) : p);
const under = (p, root) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** Her settings.json -> { read, write, env }: absolute paths, every one checked to be below her home folder's walls. */
export function herRoots(settingsText, home = homedir(), walls = laneAgent().walls) {
  const s = JSON.parse(settingsText);
  const fs = s?.sandbox?.filesystem;
  if (s?.sandbox?.enabled !== true || !Array.isArray(fs?.allowRead) || !Array.isArray(fs?.allowWrite)) throw new Error("her settings have no enabled sandbox with allowRead and allowWrite");
  const abs = (list) => (list || []).map((p) => resolve(tilde(String(p), home)));
  const read = abs(fs.allowRead), write = abs(fs.allowWrite), keep = abs(fs.denyWrite);
  for (const p of [...read, ...write]) {
    if (!isAbsolute(p) || under(home, p)) throw new Error(`root ${p} is at or above her home folder`);
    for (const w of walls) if (under(p, resolve(home, w)) || under(resolve(home, w), p)) throw new Error(`root ${p} reaches ${w}`);
  }
  if (!write.length) throw new Error("her settings give her no folder to write in");
  const env = Object.fromEntries(Object.entries(s.env || {}).filter(([k, v]) => !k.startsWith("CLAUDE_") && typeof v === "string"));
  const deny = abs(fs.denyRead);
  if (!deny.includes(home)) throw new Error("her settings do not deny reads of her home folder (denyRead ~/)");
  const domains = (s.sandbox.network?.allowedDomains || []).map(String);
  return { read, write, keep, deny, env, domains, weakerNetwork: s.sandbox.enableWeakerNetworkIsolation === true };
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

/**
 * Her walls as a sandbox-runtime config: the same denyRead/allowRead/allowWrite/denyWrite her Claude sandbox has.
 * `net` is the list of hosts this lane may reach (none for the probe); `extra` adds an engine's own files.
 */
export function srtConfig(roots, { net = [], read = [], write = [], localBinding = false } = {}) {
  return {
    network: { allowedDomains: net, deniedDomains: [], ...(localBinding ? { allowLocalBinding: true } : {}) },
    filesystem: { denyRead: roots.deny, allowRead: [...roots.read, ...read], allowWrite: [...roots.write, ...write], denyWrite: roots.keep },
    ...(roots.weakerNetwork ? { enableWeakerNetworkIsolation: true } : {}),
  };
}

/** The same probe as Codex's, run inside sandbox-runtime with `config`. ok only when >=1 wall was checked and all held. */
export function srtProbe({ srt = SRT, config, roots, cd, dir, home = homedir(), wallList = laneAgent().walls }) {
  const walls = wallList.map((w) => resolve(home, w)).filter((p) => existsSync(p));
  if (!walls.length) return { ok: false, lines: ["NO_WALLS none of the walls exists on this machine, so none can be shown"] };
  if (!existsSync(srt)) return { ok: false, lines: [`NO_SANDBOX_RUNTIME ${srt} is missing (npm ci in boss-os)`] };
  const reads = roots.read.filter((p) => existsSync(p));
  const file = join(dir, "srt-probe.json");
  writeRunFile(dir, "srt-probe.json", JSON.stringify(config));
  const args = [...walls.map((p) => `wall:${p}`), ...reads.map((p) => `read:${p}`), `write:${cd}`];
  const r = spawnSync(srt, ["--settings", file, "--", "/bin/sh", "-c", PROBE_SH, "probe", ...args], { encoding: "utf8", timeout: 60_000, cwd: cd });
  const lines = `${r.stdout || ""}`.split("\n").filter((l) => /^(WALLED|OPEN|READ|UNREAD|WROTE|UNWRITTEN) /.test(l));
  const want = walls.length + reads.length + 1;
  const ok = r.status === 0 && lines.length === want && lines.every((l) => /^(WALLED|READ|WROTE) /.test(l));
  return { ok, lines: ok ? lines : [...lines, ...(r.stderr ? [`stderr: ${r.stderr.trim().split("\n").slice(-2).join(" | ")}`] : []), `expected ${want} lines, exit 0`] };
}

/**
 * Her locked Claude flags: exactly the lock (claude-lock.sh) on HER settings file, plus her session's own flags, and
 * nothing else (the #707 review: a session line that smuggled `--mcp-config` in was accepted). Every flag once; the
 * session id and turn cap in their shapes; her prompt and agents files only inside the guard's run folders
 * (<settings dir>/guard/runs/), which her sandbox cannot write.
 */
const LOCK_VALUE = Object.freeze(["--permission-mode", "--settings", "--session-id", "--max-turns", "--agents", "--append-system-prompt-file"]);
const LOCK_BARE = Object.freeze(["--setting-sources=", "--strict-mcp-config"]);
export const keepRoot = (settingsFile) => join(dirname(resolve(settingsFile)), "guard", "runs");
/**
 * Where a lane writes the walls it hands sandbox-runtime (srt-probe.json, srt-agy.json): the guard's copy of her run
 * folder, never her run folder (the #707 recheck: her session could rewrite the walls file between its write and
 * srt's read, or plant a link there that the write would follow).
 */
export const laneGuard = (settingsFile, runDir) => { const g = join(keepRoot(settingsFile), basename(resolve(runDir))); mkdirSync(g, { recursive: true, mode: 0o700 }); return g; };
export function lockedArgs(text, settingsFile) {
  const a = String(text ?? "").split(/\s+/).filter(Boolean);
  const at = (f) => a.indexOf(f);
  if (a[at("--permission-mode") + 1] !== "dontAsk" || at("--permission-mode") < 0) throw new Error("her flags do not set --permission-mode dontAsk");
  if (!a.includes("--setting-sources=")) throw new Error("her flags do not switch off her own settings (--setting-sources=)");
  if (at("--settings") < 0 || resolve(a[at("--settings") + 1] ?? "") !== resolve(settingsFile)) throw new Error("her flags do not load her run's settings file");
  if (a.some((x) => /^--(dangerously|allow-dangerously)-skip-permissions$|^--permission-mode=|^--add-dir$|^--output-format/.test(x))) throw new Error("her flags carry a flag her lane decides itself");
  const seen = new Set(), val = {};
  for (let i = 0; i < a.length; i++) {
    const f = a[i];
    if (seen.has(f)) throw new Error(`her flags carry ${f.slice(0, 40)} twice`);
    seen.add(f);
    if (LOCK_BARE.includes(f)) continue;
    if (!LOCK_VALUE.includes(f)) throw new Error(`her flags carry ${f.slice(0, 40)}, which her lane does not take`);
    const v = a[++i];
    if (v === undefined || v.startsWith("-")) throw new Error(`${f} has no value`);
    val[f] = v;
  }
  if (val["--session-id"] !== undefined && !/^[A-Za-z0-9-]{1,64}$/.test(val["--session-id"])) throw new Error("her session id is not an id");
  if (val["--max-turns"] !== undefined && !/^[1-9][0-9]{0,2}$/.test(val["--max-turns"])) throw new Error("her turn cap is not a whole number under 1000");
  for (const f of ["--agents", "--append-system-prompt-file"]) {
    if (val[f] !== undefined && !under(resolve(val[f]), keepRoot(settingsFile) + sep)) throw new Error(`${f} is outside the guard's run folders her sandbox cannot write`);
  }
  return a;
}

/**
 * The backup lanes (agy, Codex) take one prompt, no system prompt: her session's prompt (charter, playbook, THIS
 * SESSION, the same file Claude gets as --append-system-prompt-file) goes first, then the kick. Read from her locked
 * flags only, so the file is the guard's copy; none, or unreadable, and the lane does not start (fail closed).
 */
export function sessionPrompt(text, settingsFile, read = (f) => readFileSync(f, "utf8")) {
  const a = lockedArgs(text, settingsFile);
  const i = a.indexOf("--append-system-prompt-file");
  if (i < 0) throw new Error("her flags name no session prompt (--append-system-prompt-file)");
  let body;
  try { body = read(a[i + 1]); } catch (e) { throw new Error(`her session prompt could not be read: ${e.code ?? e.message}`); }
  if (!String(body).trim()) throw new Error("her session prompt is empty");
  return String(body);
}
export const withSession = (system, kick) => `${system.trimEnd()}\n\n---\n\n${kick}`;

/**
 * THE SHARED GATES (task 20/22 of the 11 Dec 2026 overhaul; seq-bin #310). ai-run hands every Claude run
 * `--settings <the gates>` and every agy run a private workspace (--add-dir) holding only .agents/hooks.json, so
 * command-guard, brief-gate and reply-check run on every model it starts. Her lanes used to refuse the first ("flag
 * --settings is not allowed") and drop the second (every --add-dir went), so from #310 her Claude lane refused every
 * run and her agy lane ran with no gates. Now they keep both, but only in the exact shape ai-run makes them: hooks and
 * nothing else, every command `node <one absolute folder>/<a gate file>`. No gates, or any other shape, is
 * NAMED STOP [GATES_UNREADABLE] (exit 78, as ai-run's own) and the engine never starts: no run of hers goes ungated,
 * and a launch that did not come through ai-run cannot start at all.
 */
export const GATE_FILES = Object.freeze(["command-guard.mjs", "brief-gate.mjs", "reply-check.mjs"]);
// What the gates read beside themselves (their own imports) and the agy bridge: the only files her agy walls open for them.
export const GATE_READS = Object.freeze([...GATE_FILES, "ai-run-gates.mjs", "quality-gates.mjs", "pov-gates.mjs"]);
export class GateError extends Error {}
const gateFail = (why) => { throw new GateError(why); };
const GATE_CMD = /^node (\/[^\s"']+)\/([a-z-]+\.mjs)( agy-hook)?$/;
function gateDirOf(commands, files, bridge) {
  if (!commands.length) gateFail("ai-run's gates name no command");
  const dirs = new Set();
  for (const c of commands) {
    const m = GATE_CMD.exec(String(c ?? ""));
    if (!m || !files.includes(m[2]) || Boolean(m[3]) !== bridge) gateFail(`a gate command is not one of ai-run's gates: ${String(c).slice(0, 80)}`);
    dirs.add(m[1]);
  }
  if (dirs.size !== 1) gateFail("ai-run's gates come from more than one folder");
  return [...dirs][0];
}
const hookCommands = (groups) => (Array.isArray(groups) ? groups : gateFail("a gate event is not a list")).flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : [g]).map((h) => (h?.type === "command" ? h.command : gateFail("a gate hook is not a command"))));

/** ai-run's `--settings` value for a Claude run -> { hooks, dir }: only `hooks`, only the three gates. */
export function claudeGates(value) {
  let j; try { j = JSON.parse(String(value ?? "")); } catch { gateFail("ai-run's --settings is not the gates' JSON"); }
  if (!j || typeof j !== "object" || Object.keys(j).join() !== "hooks" || typeof j.hooks !== "object") gateFail("ai-run's --settings carries more than the gates' hooks");
  const commands = Object.values(j.hooks).flatMap(hookCommands);
  const dir = gateDirOf(commands, GATE_FILES, false);
  for (const f of GATE_FILES) if (!commands.some((c) => c.endsWith(`/${f}`))) gateFail(`ai-run's gates lack ${f}`);
  return { hooks: j.hooks, dir };
}

/** Her settings with the gates added to her own hooks (hers kept, theirs after), as the inline JSON Claude takes. */
export function withGates(herSettingsText, hooks) {
  let s; try { s = JSON.parse(herSettingsText); } catch { gateFail("her settings could not be read to add the gates"); }
  const { disableAllHooks, ...rest } = s; // no setting of hers turns the gates off
  const merged = { ...(rest.hooks ?? {}) };
  for (const [ev, groups] of Object.entries(hooks)) merged[ev] = [...(merged[ev] ?? []), ...groups];
  return JSON.stringify({ ...rest, hooks: merged });
}

/**
 * ai-run's agy gate workspace -> { hooks, dir }: a real folder holding only .agents/hooks.json, whose every hook is
 * `node <dir>/ai-run-gates.mjs agy-hook`. Anything else is not the gates and is refused.
 */
export function agyGates(workspace, fs = { lstatSync, readdirSync, readFileSync }) {
  try {
    if (!isAbsolute(workspace) || !fs.lstatSync(workspace).isDirectory()) gateFail("not a folder");
    if (fs.readdirSync(workspace).join() !== ".agents" || fs.readdirSync(join(workspace, ".agents")).join() !== "hooks.json") gateFail("it holds more than .agents/hooks.json");
    const file = join(workspace, ".agents", "hooks.json");
    if (!fs.lstatSync(file).isFile()) gateFail("hooks.json is not a plain file");
    const j = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!j || Object.keys(j).join() !== "ai-run-gates") gateFail("hooks.json carries more than ai-run's gates");
    const commands = Object.values(j["ai-run-gates"]).flatMap(hookCommands);
    return { hooks: j, dir: gateDirOf(commands, ["ai-run-gates.mjs"], true) };
  } catch (e) {
    if (e instanceof GateError) throw new GateError(`${workspace} is not ai-run's gate workspace: ${e.message}`);
    throw new GateError(`${workspace} could not be read as ai-run's gate workspace: ${e.code ?? e.message}`);
  }
}

/** ai-run's claude flags -> hers: -p, the model, and (the credit lane) its own output format. Anything else is refused. */
export function claudeArgs(argv, locked, herSettings = null) {
  const out = ["-p"]; let format = null, gates = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-p" || a === "--print") continue;
    if (a === "--dangerously-skip-permissions") continue; // ai-run's default for an unlocked brain: never on her lane
    if (a === "--verbose" || a === "--strict-mcp-config") { out.push(a); continue; }
    if (a === "--model" || a === "--output-format" || a === "--mcp-config") {
      if (i + 1 >= argv.length) throw new Error(`${a} has no value`);
      if (a === "--output-format") format = argv[i + 1];
      out.push(a, argv[++i]); continue;
    }
    if (a === "--settings") { if (gates) gateFail("ai-run handed the gates twice"); gates = claudeGates(argv[++i]); continue; }
    throw new Error(`flag ${a} is not allowed on her lane`);
  }
  if (!out.includes("--model")) throw new Error("no --model");
  if (!gates) gateFail("ai-run handed no gates (--settings), so this run did not come through ai-run's checks");
  // Her lock names her settings file; Claude gets the same settings with the gates in her hooks, inline in its place.
  const lock = [...locked], at = lock.indexOf("--settings");
  if (herSettings === null) herSettings = readFileSync(lock[at + 1], "utf8");
  lock[at + 1] = withGates(herSettings, gates.hooks);
  return { args: [...out, ...lock, ...(format ? [] : ["--output-format", "json"])], format: format ?? "json", gates: gates.dir };
}

/**
 * ai-run's agy flags -> the ones her lane keeps. Every --add-dir goes (her walls decide) except ai-run's gate workspace,
 * which comes back as { gates } (agyLane copies it where her sandbox cannot write); settings only switch credits off.
 */
export function agyArgs(argv, readGates = agyGates) {
  const out = []; let gates = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dangerously-skip-permissions") { out.push(a); continue; } // agy's own prompts; her walls hold the process
    if (a === "--add-dir") {
      const d = argv[++i] ?? "";
      let g = null; try { g = readGates(d); } catch { g = null; } // a writable root or any other folder: dropped
      if (g) { if (gates) gateFail("ai-run handed two gate workspaces"); gates = g; }
      continue;
    }
    if (a === "--model" || a === "--print-timeout") { if (i + 1 >= argv.length) throw new Error(`${a} has no value`); out.push(a, argv[++i]); continue; }
    if (a === "--settings") {
      const v = argv[++i] ?? "";
      let j; try { j = JSON.parse(v); } catch { throw new Error("--settings is not JSON"); }
      if (Object.keys(j).join() !== "useG1Credits" || j.useG1Credits !== false) throw new Error("agy settings other than useG1Credits:false are not allowed on her lane");
      out.push(a, v); continue;
    }
    if (a.startsWith("--print=") && i === argv.length - 1) { out.push(a); continue; }
    throw new Error(`flag ${a.split("=")[0]} is not allowed on her lane`);
  }
  if (!out.some((a) => a.startsWith("--print="))) throw new Error("no prompt");
  if (!gates) gateFail("ai-run handed no gate workspace (--add-dir with .agents/hooks.json), so this run did not come through ai-run's checks");
  return Object.assign(out, { gates });
}

// What no engine of hers ever carries in its environment (her broker and the vault hold these, never her lanes).
const SECRET_ENV = /^(ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN|OPENAI_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY|GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|CLOUDFLARE_API_TOKEN|NPM_TOKEN)$/;
export const cleanEnv = (env) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.test(k)));

function walls(engine) {
  try {
    const f = process.env.NOELLE_SETTINGS;
    if (!f || !statSync(f).isFile()) throw new Error("NOELLE_SETTINGS is not her run's settings.json");
    return { file: f, roots: herRoots(readFileSync(f, "utf8")) };
  } catch (e) { return stop(64, `${engine.toUpperCase()}_NO_WALLS`, `her ${engine} lane has no walls to run in: ${e.message}`); }
}

/**
 * Runs `cmd` with the prompt on stdin, kills it when ai-run kills this lane, and resolves its exit and its stdout. Its
 * stderr goes to `errFile` through a pipe this process writes from: the file sits where the walls deny everything, and a
 * walled Node handed it as its own stderr aborts before its first line (measured 13 Dec 2026).
 */
function run(cmd, args, { env, cwd, capture, errFile = null }) {
  return new Promise((ok) => {
    const c = spawn(cmd, args, { env, cwd, stdio: ["inherit", capture ? "pipe" : "inherit", errFile ? "pipe" : "inherit"] });
    let out = "";
    if (errFile) { const fd = openSync(errFile, "a", 0o600); c.stderr.on("data", (d) => writeSync(fd, d)); }
    if (capture) c.stdout.on("data", (d) => (out += d));
    for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => c.kill(sig));
    c.on("close", (code, signal) => ok({ code: code ?? (signal ? 143 : 70), out }));
    c.on("error", (e) => ok({ code: 69, out: "", error: e.message }));
  });
}

async function claudeLane(argv) {
  const { file, roots } = walls("claude");
  let locked, plan;
  try { locked = lockedArgs(process.env.NOELLE_CLAUDE_ARGS, file); plan = claudeArgs(argv, locked); } catch (e) {
    if (e instanceof GateError) return stop(78, "GATES_UNREADABLE", `her Claude lane does not start without ai-run's gates: ${e.message}`);
    return stop(64, "CLAUDE_UNLOCKED", `her Claude lane refuses to start: ${e.message}`);
  }
  const claude = process.env.NOELLE_CLAUDE_REAL || ["/opt/homebrew/bin/claude", "/usr/local/bin/claude", join(homedir(), ".local/bin/claude")].find((p) => existsSync(p));
  if (!claude) return stop(69, "CLAUDE_UNAVAILABLE", "no claude CLI for her lane");
  const cd = process.cwd();
  const p = srtProbe({ config: srtConfig(roots), roots, cd, dir: laneGuard(file, roots.write[roots.write.length - 1]) });
  if (!p.ok) return stop(70, "CLAUDE_SANDBOX_OPEN", `her walls did not hold in the probe, so Claude does not run: ${p.lines.filter((l) => !/^(WALLED|READ|WROTE) /.test(l)).join("; ")}`);
  // The API credit's run hands its key in this environment: Claude's own process keeps it, her commands never see it.
  const env = { ...process.env, CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1" };
  const r = await run(claude, plan.args, { env, cwd: cd, capture: plan.format === "json" });
  if (plan.format !== "json") process.exit(r.code);
  const notice = sessionLimit(r.out);
  if (notice) { process.stdout.write(`${notice}\n`); process.exit(r.code || 1); } // ai-run's own limit check reads it
  process.stdout.write(r.out);
  process.exit(r.code);
}

/** The last error lines agy wrote ("error: …" or "AGY_ERROR: …", the two shapes ai-run reads), or null. */
export const agyRefusal = (text) => String(text).split("\n").filter((l) => /^(error:|AGY_ERROR:)/i.test(l)).slice(-5).map((l) => l.slice(0, 400)).join("\n") || null;

async function agyLane(argv) {
  const agy = process.env.NOELLE_AGY_REAL || [join(homedir(), ".local/bin/agy"), "/opt/homebrew/bin/agy"].find((p) => existsSync(p));
  const { file, roots } = walls("agy");
  if (!agy) return stop(69, "AGY_UNAVAILABLE", "no agy CLI for her lane");
  // ai-run's allowance read: no prompt, no model, nothing of hers; agy's own sign-in reads it.
  if (argv[0] === "usage" && argv[1] === "--json" && argv.length === 2) { const r = spawnSync(agy, argv, { stdio: "inherit", env: cleanEnv(process.env) }); process.exit(r.status ?? 70); }
  let args;
  try { args = agyArgs(argv); } catch (e) { return e instanceof GateError ? stop(78, "GATES_UNREADABLE", `her agy lane does not start without ai-run's gates: ${e.message}`) : stop(64, "AGY_REFUSED", e.message); }
  try { const pi = args.findIndex((x) => x.startsWith("--print=")); args[pi] = `--print=${withSession(sessionPrompt(process.env.NOELLE_CLAUDE_ARGS, process.env.NOELLE_SETTINGS), args[pi].slice("--print=".length))}`; } catch (e) { return stop(64, "NO_SESSION_PROMPT", `her agy lane does not start without her session's prompt: ${e.message}`); }
  const cd = process.cwd();
  if (!roots.write.some((w) => under(cd, w))) return stop(64, "AGY_REFUSED", `working folder ${cd} is not one she may write in`);
  const guard = laneGuard(file, roots.write[roots.write.length - 1]);
  // ai-run's gate workspace sits in a temp folder she may write: agy gets a copy in the guard's folder instead, which
  // her sandbox cannot write, so no command of hers can rewrite or remove the gates mid-run.
  const gates = { dir: join(guard, "gates"), bin: args.gates.dir };
  mkdirSync(join(gates.dir, ".agents"), { recursive: true, mode: 0o700 });
  writeRunFile(join(gates.dir, ".agents"), "hooks.json", JSON.stringify(args.gates.hooks));
  args.splice(args.findIndex((x) => x.startsWith("--print=")), 0, "--add-dir", gates.dir);
  const lane = agyLaneSetup({ roots, agy, dir: guard, gates });
  if (lane.stop) return stop(70, lane.stop.code, lane.stop.why);
  const p = srtProbe({ config: lane.config, roots, cd, dir: guard });
  if (!p.ok) return stop(70, "AGY_SANDBOX_OPEN", `her walls did not hold in the probe, so agy does not run: ${p.lines.filter((l) => !/^(WALLED|READ|WROTE) /.test(l)).join("; ")}`);
  writeLaneWalls(lane); // only now, after the probe held: the file agy's checks and agy itself run under
  const gate = agyGate(agyChecks({ ...lane, cd }));
  if (gate) return stop(70, gate.code, gate.why);
  // LANE_AGY_STDERR (Simone, whose agy answer is ai-run's stdout): agy's own log lines go to that file, never into her reply.
  // It must sit in the guard's folder for this run: her sandbox writes the run folder, so a path there could be a link.
  const errFile = process.env.LANE_AGY_STDERR ? resolve(process.env.LANE_AGY_STDERR) : null;
  if (errFile && dirname(errFile) !== guard) return stop(64, "AGY_REFUSED", "LANE_AGY_STDERR is outside the guard's folder for this run, which her sandbox cannot write");
  const r = await run(SRT, ["--settings", lane.file, "--", lane.bin, ...args], { env: lane.env, cwd: cd, capture: false, errFile });
  // ai-run judges a failed agy run by its output (a quota refusal is AGY_LIMIT), so agy's own error line goes back to it.
  const refusal = r.code !== 0 && errFile ? agyRefusal(readFileSync(errFile, "utf8")) : null;
  if (refusal) process.stderr.write(`${refusal}\n`);
  process.exit(r.code);
}

/** Her agy lane's own home: only Antigravity's sign-in and her agy conversations. Never inside a root she writes. */
export const AGY_LANE_HOME = () => process.env.NOELLE_AGY_HOME || join(homedir(), ...laneAgent().home);
// The item that must stay out of reach inside her walls: her GitHub sign-in (measured found when the Keychain was open).
export const KEYCHAIN_CANARY = "gh:github.com";

/** The walls agy runs in, its home and its env; `file` is <dir>/srt-agy.json, written by writeLaneWalls after the probe. { stop } when the home is unsafe. */
export function agyLaneSetup({ roots, agy, dir, home = AGY_LANE_HOME(), gates = null }) {
  if (roots.write.some((w) => under(home, w) || under(w, home)) || roots.read.some((r) => under(home, r))) return { stop: { code: "AGY_HOME_SHARED", why: `her agy lane's home ${home} is inside a folder her sessions read or write, so its sign-in would be theirs` } };
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const bin = realpathSync(agy);
  // The gates run as agy's hooks, inside these walls: they may read their own workspace copy, the gate files (public
  // seq-bin code, file by file, never the folder); node sits outside her home, which is all her walls deny. Nothing
  // else of her home opens for them.
  const gateReads = gates ? [gates.dir, ...GATE_READS.map((f) => join(gates.bin, f)).filter((f) => existsSync(f))] : [];
  // agy is a Go program: macOS checks a site's certificate for it through trustd, which the walls shut by default. Shut,
  // Google's answer to her sign-in is refused ("OSStatus -26276", 30 Dec 2026), so agy could never sign in. Open for the
  // agy lane only, for every agent, whatever her own settings say (her yes, 30 Dec 2026: "yes for simone").
  const config = srtConfig({ ...roots, weakerNetwork: true }, { net: [...roots.domains, "*.googleapis.com"], read: [bin, home, ...gateReads], write: [home], localBinding: true });
  const file = join(dir, "srt-agy.json");
  return { bin, home, config, file, env: { ...cleanEnv(process.env), ...roots.env, HOME: home, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" } };
}
/** agy's walls file, in the guard's run folder, written new and never through a link (writeRunFile). */
export const writeLaneWalls = (lane) => writeRunFile(dirname(lane.file), basename(lane.file), JSON.stringify(lane.config));
/**
 * Her sign-in (5 Dec 2026, after the terminal sign-in failed her: a pager hid the code prompt, `open` is refused in her
 * walls, and a pasted code belonged to a dead PKCE challenge). `agy login` signs in with no screen: it binds
 * http://localhost:<port>/auth/callback inside the walls and runs `open <link>` with Google's own link (measured
 * 30 Dec 2026 on agy 1.6.6, whose `agy acp` sign-in now opens a local onboarding page instead). The same walls
 * as every lane run, plus read of one folder holding OPEN_SHIM, which only writes the link into the lane's own home;
 * the script outside the walls reads it, checks it (signinLink) and shows it. Her browser's redirect reaches the
 * callback (measured: curl from outside got agy's own "Invalid or missing state parameter"). No terminal, no Keychain.
 */
export const SIGNIN_LINK_FILE = ".agy-signin-url";
export const OPEN_SHIM = `#!/bin/sh\nprintf '%s\\n' "$*" > "$HOME/${SIGNIN_LINK_FILE}"\n`;
export const signinLane = (lane, shimDir) => ({
  ...lane,
  config: { ...lane.config, filesystem: { ...lane.config.filesystem, allowRead: [...lane.config.filesystem.allowRead, shimDir] } },
  file: join(dirname(lane.file), "srt-agy-signin.json"),
  env: { ...lane.env, PATH: `${shimDir}:${lane.env.PATH || "/usr/bin:/bin"}` },
});
/**
 * The link agy handed `open`, treated as untrusted: only Google's own sign-in page with a PKCE challenge whose
 * redirect comes back to agy's loopback callback on this Mac. Anything else is { stop } and is never shown or opened.
 */
export function signinLink(raw) {
  const text = String(raw ?? "").trim();
  const odd = (why) => ({ stop: { code: "AGY_SIGNIN_LINK_ODD", why: `agy's sign-in link was not Google's sign-in page back to this Mac (${why}), so it is not shown` } });
  if (!text || /\s/.test(text)) return odd("empty or more than one word");
  let u, r;
  try { u = new URL(text); } catch { return odd("not a link"); }
  if (u.protocol !== "https:" || u.hostname !== "accounts.google.com") return odd(`host ${u.hostname || "none"}`);
  if (u.searchParams.get("response_type") !== "code" || !u.searchParams.get("code_challenge")) return odd("no PKCE code request");
  try { r = new URL(u.searchParams.get("redirect_uri") ?? ""); } catch { return odd("no redirect"); }
  if (r.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(r.hostname) || !/^\d+$/.test(r.port) || r.pathname !== "/auth/callback") return odd(`redirect ${r.origin}${r.pathname}`);
  return { link: text, port: Number(r.port) };
}

/** Inside her walls: is her GitHub item findable, and is agy signed in? Raw results, judged by agyGate. */
export function agyChecks({ bin, file, env, cd, srt = SRT, spawn = spawnSync }) {
  const keychain = spawn(srt, ["--settings", file, "--", "/usr/bin/security", "find-generic-password", "-s", KEYCHAIN_CANARY], { encoding: "utf8", env, cwd: cd, timeout: 30_000 });
  const signin = spawn(srt, ["--settings", file, "--", bin, "usage", "--json"], { encoding: "utf8", env, cwd: cd, timeout: 60_000 });
  return { keychain: { status: keychain.status, out: `${keychain.stdout ?? ""}${keychain.stderr ?? ""}` }, signin: { status: signin.status, out: `${signin.stdout ?? ""}${signin.stderr ?? ""}` } };
}

/**
 * null when agy may run: her GitHub item was looked for and NOT found (security's own "could not be found", exit 44;
 * any other answer is unknown, so shut), and agy answered its usage signed in. Otherwise the named stop;
 * only agy's own "sign in" answer is a sign-out.
 */
export function agyGate({ keychain, signin }) {
  if (keychain?.status === 0) return { code: "AGY_KEYCHAIN_OPEN", why: `inside her walls the login Keychain answered for ${KEYCHAIN_CANARY}, so agy does not run` };
  if (keychain?.status !== 44 || !/could not be found/i.test(keychain?.out ?? "")) return { code: "AGY_KEYCHAIN_UNKNOWN", why: `inside her walls the Keychain check did not answer "not found" (exit ${keychain?.status ?? "none"}), so agy does not run` };
  if (/sign in/i.test(signin?.out ?? "")) return { code: "AGY_SIGNIN_NEEDED", why: `her agy lane is not signed in yet: Sequoia signs in once with \`${laneAgent().signin}\` (it shows one Google link; she picks her account in the browser); the next lane answers` };
  // A timeout, a crash or any other failure is not a sign-out: say so, so nobody is asked to sign in again for it.
  if (signin?.status !== 0) return { code: "AGY_SIGNIN_UNCHECKED", why: `inside her walls \`agy usage\` did not answer (exit ${signin?.status ?? "none: timed out or did not start"}), so whether agy is signed in is not known and agy does not run; the next lane answers` };
  return null;
}

function codexLane(argv) {
  const { roots } = walls("codex");
  const env = { ...cleanEnv(process.env), ...roots.env };
  const codex = process.env.NOELLE_CODEX_REAL || ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"].find((p) => existsSync(p));
  if (!codex) return stop(69, "CODEX_UNAVAILABLE", "no codex CLI for her lane");
  if (argv[0] === "login" && argv[1] === "status" && argv.length === 2) { const r = spawnSync(codex, argv, { stdio: "inherit" }); process.exit(r.status ?? 70); }
  if (argv[0] === "probe") {
    const cd = argv[1] === "--cd" && argv[2] ? resolve(argv[2]) : roots.write[roots.write.length - 1];
    const p = probe({ codex, roots, cd });
    process.stdout.write(`${p.lines.join("\n")}\n${p.ok ? "PROBE PASS" : "PROBE FAIL"}\n`);
    process.exit(p.ok ? 0 : 70);
  }
  if (argv[0] !== "exec") return stop(64, "CODEX_REFUSED", `codex ${argv[0] ?? "(nothing)"} is not part of her lane`);
  let args;
  try { args = execArgs(argv.slice(1), profileArgs(roots)); } catch (e) { return stop(64, "CODEX_REFUSED", e.message); }
  try { args[args.length - 1] = withSession(sessionPrompt(process.env.NOELLE_CLAUDE_ARGS, process.env.NOELLE_SETTINGS), args[args.length - 1]); } catch (e) { return stop(64, "NO_SESSION_PROMPT", `her Codex lane does not start without her session's prompt: ${e.message}`); }
  const ci = args.indexOf("-C"), cd = ci > 0 ? resolve(args[ci + 1]) : process.cwd();
  if (!roots.write.some((w) => under(cd, w))) return stop(64, "CODEX_REFUSED", `working folder ${cd} is not one she may write in`);
  const p = probe({ codex, roots, cd });
  if (!p.ok) return stop(70, "CODEX_SANDBOX_OPEN", `her Codex profile did not hold its walls, so Codex does not run: ${p.lines.filter((l) => !/^(WALLED|READ|WROTE) /.test(l)).join("; ")}`);
  const r = spawnSync(codex, args, { stdio: "inherit", env });
  process.exit(r.status ?? 70);
}

/** The entry files in ./noelle-lane/ call this with their engine. */
export function main(engine, argv) {
  if (engine === "claude") return claudeLane(argv);
  if (engine === "agy") return agyLane(argv);
  if (engine === "codex") return codexLane(argv);
  return stop(64, "LANE_UNKNOWN", `no lane ${engine}`);
}
