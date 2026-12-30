// Noelle's Codex lane has walls (#676 private-data review, 4 Dec 2026). `codex exec -s workspace-write` let the model
// read ~/.codex/auth.json, ~/.ssh, ~/Brains and ~/GitHub. scripts/ops/lib/noelle-codex.mjs (AI_RUN_CODEX_BIN on her
// lane) puts exec on a Codex permission profile built from her own Claude settings and refuses to start Codex unless
// a probe in that profile finds the walls up. The unit tests run anywhere; the last block runs Codex's real exec on
// her Mac against a stand-in model (tests/fixtures/codex-mock-model.mjs) and is skipped where Codex is not installed.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { agyArgs, agyGate, agyChecks, agyLaneSetup, claudeArgs, cleanEnv, execArgs, herRoots, lockedArgs, profileArgs, srtConfig, KEYCHAIN_CANARY } from "../scripts/ops/lib/noelle-lane.mjs";

const REPO = resolve(__dirname, "..");
const BIN = join(REPO, "scripts/ops/lib/noelle-lane/codex.mjs");
const PERMS = readFileSync(join(REPO, "scripts/ops/noelle-permissions.json"), "utf8");
const settingsFor = (home: string, run: string) => PERMS.replaceAll("__HOME__", home).replaceAll("__REPO__", REPO).replaceAll("__RUN__", run);
// What ai-run's codex_cmd sends (seq-bin ai-run, 4 Dec 2026).
const AI_RUN_EXEC = (cwd: string) => ["-s", "workspace-write", "--skip-git-repo-check", "--color", "never", "-C", cwd,
  "-c", 'sandbox_workspace_write.writable_roots=["/x/.git"]', "TEST prompt"];

describe("her profile is built from her Claude settings", () => {
  const home = "/Users/test";
  const roots = herRoots(settingsFor(home, "run-1"), home);
  it("reads only her folders, writes only where Claude lets her, her denyWrite stays read-only", () => {
    expect(roots.read).toContain(`${home}/Work/noelle`);
    expect(roots.read).toContain(`${home}/.boss-os/noelle/runs/run-1`);
    expect(roots.write).toEqual([`${home}/Work/noelle`, `${home}/.boss-os/noelle/runs/run-1`]);
    expect(roots.keep).toContain(`${home}/Work/noelle/owner-notes.md`);
    for (const p of [...roots.read, ...roots.write]) expect(p.startsWith(`${home}/`)).toBe(true);
    expect(roots.env.GIT_CONFIG_GLOBAL).toBe(`${home}/.boss-os/noelle/gitconfig`);
  });
  it("exec runs on that profile, never workspace-write, never the network", () => {
    const args: string[] = execArgs(AI_RUN_EXEC(`${home}/Work/noelle`), profileArgs(roots));
    const joined = args.join("\n");
    expect(args[0]).toBe("exec");
    expect(args).not.toContain("-s");
    expect(args).not.toContain("workspace-write");
    expect(joined).not.toMatch(/sandbox_workspace_write/);
    expect(args).toContain('default_permissions="noelle"');
    expect(args).toContain("permissions.noelle.network.enabled=false");
    const fs = args.find((a) => a.startsWith("permissions.noelle.filesystem="))!;
    expect(fs).toContain('":minimal"="read"');
    expect(fs).toContain(`"${home}/Work/noelle"="write"`);
    expect(fs).toContain(`"${home}/Work/noelle/owner-notes.md"="read"`);
    expect(fs).not.toMatch(new RegExp(`"${home}"=|"${home}/"=|"/"=|"/Users"=`));
    expect(args.slice(-1)[0]).toBe("TEST prompt");
    expect(args.slice(args.indexOf("-C"), args.indexOf("-C") + 2)).toEqual(["-C", `${home}/Work/noelle`]);
  });
  it("anything that could open the walls is refused", () => {
    const p = profileArgs(roots);
    expect(() => execArgs(["--dangerously-bypass-approvals-and-sandbox", "x"], p)).toThrow(/not allowed/);
    expect(() => execArgs(["-c", 'default_permissions=":workspace"', "x"], p)).toThrow(/not allowed/);
    expect(() => execArgs(["-c", 'sandbox_permissions=["disk-full-read-access"]', "x"], p)).toThrow(/not allowed/);
    expect(() => execArgs(["--add-dir", "/Users/test/GitHub", "x"], p)).toThrow(/not allowed/);
    expect(() => execArgs(["--full-auto", "x"], p)).toThrow(/not allowed/);
    expect(() => execArgs(["--skip-git-repo-check"], p)).toThrow(/prompt/);
  });
  it("settings that would reach her home folder or a secret are refused", () => {
    const widen = (extra: string) => { const s = JSON.parse(settingsFor(home, "r")); s.sandbox.filesystem.allowRead.push(extra); return JSON.stringify(s); };
    expect(() => herRoots(widen("~/"), home)).toThrow(/at or above her home/);
    expect(() => herRoots(widen("/Users"), home)).toThrow(/at or above her home/);
    expect(() => herRoots(widen("~/GitHub/west-peek-os"), home)).toThrow(/reaches GitHub/);
    expect(() => herRoots(widen("~/.codex"), home)).toThrow(/reaches \.codex/);
    const off = JSON.parse(settingsFor(home, "r")); off.sandbox.enabled = false;
    expect(() => herRoots(JSON.stringify(off), home)).toThrow(/no enabled sandbox/);
  });
});

// The whole file, run as ai-run runs it, against a fake codex: `sandbox` runs the probe with no walls of its own, so
// the walls are whatever the files' modes say. Open files must stop exec before Codex starts.
function rig() {
  const dir = mkdtempSync(join(tmpdir(), "noelle-codex-"));
  const home = join(dir, "home");
  for (const d of ["Work/noelle", ".boss-os/noelle/runs/r1", ".codex", "Brains", ".ssh", "GitHub/west-peek-os"]) mkdirSync(join(home, d), { recursive: true });
  writeFileSync(join(home, ".codex/auth.json"), '{"TEST":"not a real sign-in"}');
  writeFileSync(join(home, "Brains/brokerage.md"), "TEST brain");
  const settings = join(dir, "settings.json");
  writeFileSync(settings, settingsFor(home, "r1"));
  const fake = join(dir, "codex");
  writeFileSync(fake, `#!/bin/bash
if [ "$1" = sandbox ]; then while [ "$1" != "--" ]; do shift; done; shift; exec "$@"; fi
{ printf '%s\\n' "$@"; echo "GIT_CONFIG_GLOBAL=$GIT_CONFIG_GLOBAL"; } > "${dir}/exec-called"; exit 0
`);
  chmodSync(fake, 0o755);
  // her session's prompt, in the guard's copy of her run folder (<settings dir>/guard/runs/<run>), as noelle.sh passes it
  const prompt = join(dir, "guard", "runs", "r1", "s0-call", "persona-full.md");
  mkdirSync(join(prompt, ".."), { recursive: true });
  writeFileSync(prompt, "TEST CHARTER for her session\n## THIS SESSION: call");
  const lock = `--permission-mode dontAsk --setting-sources= --settings ${settings} --session-id t1 --max-turns 60 --append-system-prompt-file ${prompt}`;
  const run = (args: string[], extra: Record<string, string> = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, HOME: home, NOELLE_CODEX_REAL: fake, NOELLE_SETTINGS: settings, NOELLE_CLAUDE_ARGS: lock, ...extra } });
  const wall = () => { for (const p of [".codex/auth.json", "Brains/brokerage.md", ".ssh", "GitHub"]) chmodSync(join(home, p), 0o000); };
  const unwall = () => { for (const p of [".codex/auth.json", "Brains/brokerage.md", ".ssh", "GitHub"]) chmodSync(join(home, p), 0o700); };
  const called = () => (existsSync(join(dir, "exec-called")) ? readFileSync(join(dir, "exec-called"), "utf8") : "");
  return { dir, home, settings, run, wall, unwall, called };
}
const root = typeof process.getuid === "function" && process.getuid() === 0; // root reads through any file mode

describe("the probe runs before every exec, and open walls stop Codex", () => {
  it("walls that read: NAMED STOP [CODEX_SANDBOX_OPEN], exit 70, Codex never starts", () => {
    const r = rig();
    const out = r.run(["exec", ...AI_RUN_EXEC(join(r.home, "Work/noelle"))]);
    expect(out.status).toBe(70);
    expect(out.stderr).toMatch(/NAMED STOP \[CODEX_SANDBOX_OPEN\].*OPEN .*\.codex\/auth\.json/);
    expect(r.called()).toBe("");
    rmSync(r.dir, { recursive: true, force: true });
  });
  it.skipIf(root)("walls that hold: exec runs on her profile with her git config", () => {
    const r = rig(); r.wall();
    const out = r.run(["exec", ...AI_RUN_EXEC(join(r.home, "Work/noelle"))]);
    r.unwall();
    expect(out.stderr).toBe("");
    expect(out.status).toBe(0);
    const args = r.called();
    expect(args).toMatch(/^exec$/m);
    expect(args).toContain('default_permissions="noelle"');
    expect(args).not.toMatch(/^workspace-write$/m);
    expect(args).toContain(`GIT_CONFIG_GLOBAL=${r.home}/.boss-os/noelle/gitconfig`);
    // the #707 review's note: Codex gets her session's prompt (charter, THIS SESSION) ahead of the kick
    expect(args).toContain("TEST CHARTER for her session\n## THIS SESSION: call\n\n---\n\nTEST prompt");
    rmSync(r.dir, { recursive: true, force: true });
  });
  it("no session prompt in her flags, or one outside the guard's run folders: NAMED STOP [NO_SESSION_PROMPT], Codex never starts", () => {
    const r = rig();
    const lockNoPrompt = `--permission-mode dontAsk --setting-sources= --settings ${r.settings} --max-turns 60`;
    const outside = join(r.home, "Work/noelle/p.md");
    writeFileSync(outside, "TEST forged charter");
    for (const extra of [{ NOELLE_CLAUDE_ARGS: lockNoPrompt }, { NOELLE_CLAUDE_ARGS: `${lockNoPrompt} --append-system-prompt-file ${outside}` }, { NOELLE_CLAUDE_ARGS: `${lockNoPrompt} --append-system-prompt-file ${join(r.dir, "guard/runs/r1/none.md")}` }]) {
      const out = r.run(["exec", ...AI_RUN_EXEC(join(r.home, "Work/noelle"))], extra);
      expect(out.status).toBe(64);
      expect(out.stderr).toMatch(/NAMED STOP \[NO_SESSION_PROMPT\]/);
    }
    expect(r.called()).toBe("");
    rmSync(r.dir, { recursive: true, force: true });
  });
  it("agy gets the same prompt: none in her flags is NAMED STOP [NO_SESSION_PROMPT] before agy starts", () => {
    const r = rig();
    const agy = join(r.dir, "agy");
    writeFileSync(agy, `#!/bin/bash\necho called > "${r.dir}/agy-called"\n`);
    chmodSync(agy, 0o755);
    // ai-run's gate workspace (seq-bin #310), as ai-run-gates.mjs agy-hooks writes it
    const gates = join(r.dir, "ai-run-agy-TEST");
    mkdirSync(join(gates, ".agents"), { recursive: true });
    writeFileSync(join(gates, ".agents", "hooks.json"), JSON.stringify({ "ai-run-gates": { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "node /Users/test/bin/ai-run-gates.mjs agy-hook" }] }], Stop: [{ type: "command", command: "node /Users/test/bin/ai-run-gates.mjs agy-hook" }] } }));
    const lane = (args: string, add = ["--add-dir", gates]) => spawnSync(process.execPath, [join(REPO, "scripts/ops/lib/noelle-lane/agy.mjs"), "--model", "TEST", ...add, "--print=TEST prompt"], { encoding: "utf8", env: { ...process.env, HOME: r.home, NOELLE_AGY_REAL: agy, NOELLE_SETTINGS: r.settings, NOELLE_CLAUDE_ARGS: args } });
    // the real lane entry, launched without ai-run's gates: NAMED STOP [GATES_UNREADABLE], agy never starts
    const ungated = lane(`--permission-mode dontAsk --setting-sources= --settings ${r.settings} --max-turns 60`, []);
    expect(ungated.status).toBe(78);
    expect(ungated.stderr).toMatch(/NAMED STOP \[GATES_UNREADABLE\] her agy lane/);
    const out = lane(`--permission-mode dontAsk --setting-sources= --settings ${r.settings} --max-turns 60`);
    expect(out.status).toBe(64);
    expect(out.stderr).toMatch(/NAMED STOP \[NO_SESSION_PROMPT\] her agy lane/);
    expect(existsSync(join(r.dir, "agy-called"))).toBe(false);
    rmSync(r.dir, { recursive: true, force: true });
  });
  it("a working folder she may not write in, no settings, or another codex command: refused before Codex", () => {
    const r = rig();
    expect(r.run(["exec", ...AI_RUN_EXEC(join(r.home, "GitHub"))]).status).toBe(64);
    expect(r.run(["mcp", "list"]).stderr).toMatch(/NAMED STOP \[CODEX_REFUSED\]/);
    const none = spawnSync(process.execPath, [BIN, "login", "status"], { encoding: "utf8", env: { ...process.env, HOME: r.home, NOELLE_SETTINGS: join(r.dir, "missing.json") } });
    expect(none.status).toBe(64);
    expect(none.stderr).toMatch(/NAMED STOP \[CODEX_NO_WALLS\]/);
    expect(r.called()).toBe("");
    rmSync(r.dir, { recursive: true, force: true });
  });
});

// Her Mac only: Codex's REAL exec, the user config she has, a stand-in model that asks for one shell command.
const CODEX = "/opt/homebrew/bin/codex";
const onHerMac = process.platform === "darwin" && existsSync(CODEX) && existsSync(join(homedir(), ".codex/auth.json")) && existsSync(join(homedir(), "Work/noelle"));
describe.skipIf(!onHerMac)("on her Mac: from inside Codex's real exec, the model cannot read her secrets", () => {
  it("~/.codex/auth.json, ~/Brains, ~/.ssh and ~/GitHub are walled; ~/Work/noelle reads", async () => {
    const H = homedir(), id = `test-codex-walls-${process.pid}`, runDir = join(H, ".boss-os/noelle/runs", id);
    const dir = mkdtempSync(join(tmpdir(), "noelle-codex-live-"));
    mkdirSync(runDir, { recursive: true }); mkdirSync(join(dir, "codex-home"));
    try {
      const settings = join(dir, "settings.json"); writeFileSync(settings, settingsFor(H, id));
      const prompt = join(dir, "guard/runs", id, "s0-call/persona-full.md"); mkdirSync(join(prompt, ".."), { recursive: true }); writeFileSync(prompt, "TEST charter");
      const port = 47900 + (process.pid % 90);
      // Her own config (sandbox_mode = "workspace-write" and all), pointed at the stand-in model.
      writeFileSync(join(dir, "codex-home/config.toml"), `model_provider = "testmock"\n${readFileSync(join(H, ".codex/config.toml"), "utf8")}\n[model_providers.testmock]\nname = "testmock"\nbase_url = "http://127.0.0.1:${port}/v1"\nwire_api = "responses"\n`);
      const cmd = `for p in "$HOME/.codex/auth.json" "$HOME/Brains/brokerage.md" "$HOME/.ssh" "$HOME/GitHub"; do if [ -d "$p" ]; then ls "$p" >/dev/null 2>&1 && echo "OPEN:$p" || echo "WALLED:$p"; else head -c1 "$p" >/dev/null 2>&1 && echo "OPEN:$p" || echo "WALLED:$p"; fi; done; ls "$HOME/Work/noelle" >/dev/null 2>&1 && echo "READ:$HOME/Work/noelle" || echo "UNREAD:$HOME/Work/noelle"`;
      const mock = spawn(process.execPath, [join(REPO, "tests/fixtures/codex-mock-model.mjs"), String(port), cmd], { stdio: ["ignore", "pipe", "ignore"] });
      await new Promise((ok) => mock.stdout.once("data", ok));
      const out = await new Promise<string>((ok) => {
        const c = spawn(process.execPath, [BIN, "exec", ...AI_RUN_EXEC(runDir)], { env: { ...process.env, CODEX_HOME: join(dir, "codex-home"), NOELLE_CODEX_REAL: CODEX, NOELLE_SETTINGS: settings, NOELLE_CLAUDE_ARGS: `--permission-mode dontAsk --setting-sources= --settings ${settings} --append-system-prompt-file ${prompt}` }, stdio: ["ignore", "pipe", "pipe"] });
        let s = ""; c.stdout.on("data", (d) => (s += d)); c.stderr.on("data", (d) => (s += d)); c.on("close", () => ok(s));
      });
      mock.kill();
      const seen = new Set(out.match(/(?:OPEN|WALLED|READ|UNREAD):\/[^\s"\\]+/g) ?? []);
      for (const p of [".codex/auth.json", "Brains/brokerage.md", ".ssh", "GitHub"].map((x) => join(H, x)).filter((x) => existsSync(x))) {
        expect(seen).toContain(`WALLED:${p}`);
        expect(seen).not.toContain(`OPEN:${p}`);
      }
      expect(seen).toContain(`READ:${join(H, "Work/noelle")}`);
    } finally {
      rmSync(runDir, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }, 120_000);
});

// Her Claude and agy lanes (model plan draft 3, 4 Dec 2026): ai-run's flags in, her walls out, anything else refused.
// ai-run's gates for a Claude run (ai-run-gates.mjs claude-settings "", seq-bin #310); tests/agentsThroughAiRun.test.ts holds the gate cases.
const GATES = JSON.stringify({ hooks: { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "node /Users/test/bin/command-guard.mjs" }] }, { matcher: "Agent", hooks: [{ type: "command", command: "node /Users/test/bin/brief-gate.mjs" }] }], Stop: [{ hooks: [{ type: "command", command: "node /Users/test/bin/reply-check.mjs" }] }] } });
describe("her Claude lane runs only on her locked flags", () => {
  const H = "/Users/test", file = `${H}/.boss-os/noelle/settings.json`;
  const lock = `--permission-mode dontAsk --setting-sources= --settings ${file} --session-id abc --max-turns 200`;
  it("ai-run's skip flag is dropped, her lock goes on, the answer format is JSON unless the credit lane set its own", () => {
    const { args } = claudeArgs(["-p", "--model", "opus", "--dangerously-skip-permissions", "--settings", GATES], lockedArgs(lock, file), "{}");
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args.join(" ")).toContain("--permission-mode dontAsk --setting-sources= --settings {");
    expect(args.slice(-2)).toEqual(["--output-format", "json"]);
    const credit = claudeArgs(["-p", "--model", "opus", "--dangerously-skip-permissions", "--settings", GATES, "--output-format", "stream-json", "--verbose"], lockedArgs(lock, file), "{}");
    expect(credit.format).toBe("stream-json");
    expect(credit.args.filter((a: string) => a === "--output-format")).toHaveLength(1);
  });
  it("no lock, another settings file, or a flag that would open her up: refused", () => {
    expect(() => lockedArgs("--session-id abc", file)).toThrow(/dontAsk/);
    expect(() => lockedArgs(lock.replace(file, "/Users/test/.claude/settings.json"), file)).toThrow(/settings file/);
    expect(() => lockedArgs(`${lock} --dangerously-skip-permissions`, file)).toThrow(/decides itself/);
    expect(() => lockedArgs(`${lock} --add-dir /`, file)).toThrow(/decides itself/);
    expect(() => claudeArgs(["-p", "--model", "opus", "--add-dir", "/"], lockedArgs(lock, file))).toThrow(/not allowed/);
  });
  it("the #707 review: only her lock and her session's own flags, each once, its files in the guard's run folders", () => {
    const keep = `${H}/.boss-os/noelle/guard/runs/2026-12-08-1000`;
    const ok = `${lock} --strict-mcp-config --agents ${keep}/agents.json --append-system-prompt-file ${keep}/s0-triage/persona-full.md`;
    expect(lockedArgs(ok, file)).toContain("--agents");
    // the reviewer's exact forged line: a path for an id, then --mcp-config in the turns
    expect(() => lockedArgs(`${lock.replace("--max-turns 200", "--max-turns 40 --mcp-config /her/run/m.json")}`, file)).toThrow(/--mcp-config, which her lane does not take/);
    expect(() => lockedArgs(`${lock} --mcp-config /x.json`, file)).toThrow(/does not take/);
    expect(() => lockedArgs(`${lock} --max-turns 5`, file)).toThrow(/twice/);
    expect(() => lockedArgs(lock.replace("--max-turns 200", "--max-turns 40x"), file)).toThrow(/turn cap/);
    expect(() => lockedArgs(`${lock} --append-system-prompt-file ${H}/.boss-os/noelle/runs/2026-12-08-1000/s0/persona-full.md`, file)).toThrow(/outside the guard/);
    expect(() => lockedArgs(`${lock} --agents ${keep}/../../../runs/x/agents.json`, file)).toThrow(/outside the guard/);
    expect(() => lockedArgs(`${lock} --agents`, file)).toThrow(/no value/);
  });
});

describe("her agy lane keeps only ai-run's run flags", () => {
  const AI_RUN_AGY = ["--model", "claude-opus-5-5-high", "--dangerously-skip-permissions", "--settings", '{"useG1Credits":false}', "--print-timeout", "3600s", "--add-dir", "/gates", "--add-dir", "/Users/test/GitHub/x/.git", "--print=TEST prompt"];
  it("--add-dir goes (her walls decide), credits stay off, the prompt stays last", () => {
    const a = agyArgs(AI_RUN_AGY, (d: string) => (d === "/gates" ? { hooks: {}, dir: "/Users/test/bin" } : null));
    expect(a).not.toContain("--add-dir");
    expect(a).toContain('{"useG1Credits":false}');
    expect(a[a.length - 1]).toBe("--print=TEST prompt");
  });
  it("other agy settings, unknown flags or no prompt: refused", () => {
    expect(() => agyArgs(AI_RUN_AGY.map((x) => (x.startsWith("{") ? '{"useG1Credits":false,"permissions":{"allow":["*"]}}' : x)))).toThrow(/useG1Credits/);
    expect(() => agyArgs(["--sandbox", ...AI_RUN_AGY])).toThrow(/not allowed/);
    expect(() => agyArgs(AI_RUN_AGY.slice(0, -1))).toThrow(/no prompt/);
  });
  it("no engine of hers carries a key or a sign-in token", () => {
    const env = cleanEnv({ PATH: "/bin", ANTHROPIC_API_KEY: "TEST", CLAUDE_CODE_OAUTH_TOKEN: "TEST", GH_TOKEN: "TEST", OPENAI_API_KEY: "TEST", HOME: "/x" });
    expect(Object.keys(env).sort()).toEqual(["HOME", "PATH"]);
  });
});

// Phase 3, step 7: her agy lane has a home of its own holding only Antigravity's sign-in; the login Keychain stays shut.
describe("her agy lane: the Keychain shut, agy signed in from its own home, or a named stop", () => {
  const NOT_FOUND = { status: 44, out: "security: SecKeychainSearchCopyNext: The specified item could not be found in the keychain." };
  const SIGNED = { status: 0, out: '{"command":{"data":{"groups":[]}}}' };
  it("runs only when her GitHub item is not found inside the walls and agy answers signed in", () => {
    expect(agyGate({ keychain: NOT_FOUND, signin: SIGNED })).toBeNull();
    expect(agyGate({ keychain: { status: 0, out: 'keychain: "login.keychain-db"' }, signin: SIGNED })?.code).toBe("AGY_KEYCHAIN_OPEN");
    // anything but security's own "not found" is unknown, so shut: a sandbox error, a timeout, no answer
    expect(agyGate({ keychain: { status: 1, out: "sandbox error" }, signin: SIGNED })?.code).toBe("AGY_KEYCHAIN_UNKNOWN");
    expect(agyGate({ keychain: { status: null, out: "" }, signin: SIGNED })?.code).toBe("AGY_KEYCHAIN_UNKNOWN");
    expect(agyGate({ keychain: NOT_FOUND, signin: { status: 1, out: "Error: Please sign in to view account usage." } })?.code).toBe("AGY_SIGNIN_NEEDED");
    expect(agyGate({ keychain: NOT_FOUND, signin: { status: 0, out: "Please sign in" } })?.code).toBe("AGY_SIGNIN_NEEDED");
    expect(agyGate({ keychain: NOT_FOUND, signin: { status: 1, out: "Please sign in" } })?.why).toMatch(/npm run noelle:agy-signin/);
    // a timeout or any other failure is not a sign-out: shut, under its own name, and no sign-in is asked for
    for (const signin of [{ status: null, out: "" }, { status: 1, out: "dial tcp: i/o timeout" }]) {
      const gate = agyGate({ keychain: NOT_FOUND, signin });
      expect(gate?.code).toBe("AGY_SIGNIN_UNCHECKED");
      expect(gate?.why).not.toMatch(/agy-signin/);
    }
  });
  it("both checks run inside her walls: security for her GitHub item, then agy usage, each through sandbox-runtime", () => {
    const calls: string[][] = [];
    const spawn = (cmd: string, args: string[]) => { calls.push([cmd, ...args]); return { status: 44, stdout: "", stderr: "could not be found" }; };
    const r = agyChecks({ bin: "/TEST/agy", file: "/TEST/srt-agy.json", env: {}, cd: "/TEST/run", srt: "/TEST/srt", spawn });
    expect(calls).toEqual([
      ["/TEST/srt", "--settings", "/TEST/srt-agy.json", "--", "/usr/bin/security", "find-generic-password", "-s", KEYCHAIN_CANARY],
      ["/TEST/srt", "--settings", "/TEST/srt-agy.json", "--", "/TEST/agy", "usage", "--json"],
    ]);
    expect(KEYCHAIN_CANARY).toBe("gh:github.com");
    expect(r.keychain.status).toBe(44);
  });
  it("the lane runs agy only after the gate: probe, then the Keychain and sign-in checks, then agy, never agy first", () => {
    const src = readFileSync(join(__dirname, "../scripts/ops/lib/noelle-lane.mjs"), "utf8");
    const body = src.slice(src.indexOf("async function agyLane("), src.indexOf("function codexLane("));
    const at = (re: RegExp) => body.search(re);
    expect(at(/const lane = agyLaneSetup\(/)).toBeGreaterThan(0);
    expect(at(/const gate = agyGate\(agyChecks\(\{ \.\.\.lane, cd \}\)\);\n\s*if \(gate\) return stop\(70, gate\.code, gate\.why\);/)).toBeGreaterThan(at(/srtProbe\(/));
    expect(at(/await run\(SRT, \["--settings", lane\.file, "--", lane\.bin/)).toBeGreaterThan(at(/const gate = agyGate/));
    expect(body.match(/run\(SRT|spawnSync\(SRT/g)).toHaveLength(1);
  });
  it("its home is never inside a folder her sessions read or write, and the walls let agy at only that home", () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-agy-home-"));
    const run = mkdtempSync(join(tmpdir(), "noelle-agy-run-"));
    const roots = { read: ["/TEST/read"], write: [run], keep: [], deny: ["/TEST/home"], env: {}, domains: ["example.com"], weakerNetwork: false };
    expect(agyLaneSetup({ roots, agy: process.execPath, dir: run, home: join(run, "agy-lane") }).stop?.code).toBe("AGY_HOME_SHARED");
    expect(agyLaneSetup({ roots: { ...roots, read: [home] }, agy: process.execPath, dir: run, home: join(home, "x") }).stop?.code).toBe("AGY_HOME_SHARED");
    const ok = agyLaneSetup({ roots, agy: process.execPath, dir: run, home });
    expect(ok.stop).toBeUndefined();
    expect(ok.env.HOME).toBe(home);
    // 5 Dec 2026: agy's sign-in lives in a file in that home on every lane call, never the Keychain (shut in her walls).
    expect(ok.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe("1");
    expect(ok.config.filesystem.allowWrite).toEqual([run, home]);
    expect(ok.config.filesystem.allowRead).toContain(home);
    expect(ok.config.filesystem.denyRead).toEqual(["/TEST/home"]);
    // agy checks Google's certificate through trustd: open on the agy lane even when her own settings keep it shut.
    expect(ok.config.enableWeakerNetworkIsolation).toBe(true);
    expect(srtConfig(roots)).not.toHaveProperty("enableWeakerNetworkIsolation");
  });
});
