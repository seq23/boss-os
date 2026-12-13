/**
 * Noelle's and Simone's model runs go through ai-run and keep its shared gates (task 20/22 follow-up, 11 Dec 2026:
 * "an agent that skips the shared checks is the gap"). ai-run (seq-bin #310) hands every Claude run `--settings <the
 * gates>` and every agy run a gate workspace; her walled lanes now keep both (they refused or dropped them), and a run
 * with no gates, or gates in any other shape, is NAMED STOP [GATES_UNREADABLE] and never starts.
 */
import { describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
// @ts-expect-error plain .mjs
import { agyArgs, agyGates, claudeArgs, claudeGates, lockedArgs, withGates, GateError, agyLaneSetup } from "../scripts/ops/lib/noelle-lane.mjs";
// @ts-expect-error plain .mjs
import { chainFor, normalizeKind, oneLane } from "../scripts/ops/lib/one-lane-chain.mjs";
import { agyLaneEnv, agyStop, runOnAgy, runSimone } from "../scripts/ops/simone.mjs";
import { agentsChain } from "../src/shared/models/chains.mjs";

const BIN = "/Users/test/bin";
// ai-run-gates.mjs claude-settings "" as ai-run hands it (measured 11 Dec 2026 on the live seq-bin).
const GATES = JSON.stringify({ hooks: {
  PreToolUse: [
    { matcher: "Bash", hooks: [{ type: "command", command: `node ${BIN}/command-guard.mjs`, timeout: 10 }] },
    { matcher: "Agent", hooks: [{ type: "command", command: `node ${BIN}/brief-gate.mjs`, timeout: 10 }] },
  ],
  Stop: [{ hooks: [{ type: "command", command: `node ${BIN}/reply-check.mjs` }] }],
} });
const AGY_HOOKS = { "ai-run-gates": {
  PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `node ${BIN}/ai-run-gates.mjs agy-hook`, timeout: 15 }] }],
  Stop: [{ type: "command", command: `node ${BIN}/ai-run-gates.mjs agy-hook`, timeout: 120 }],
} };

describe("her Claude lane keeps ai-run's gates", () => {
  const H = "/Users/test", file = `${H}/.boss-os/noelle/settings.json`;
  const lock = `--permission-mode dontAsk --setting-sources= --settings ${file} --session-id abc --max-turns 200`;
  const hers = JSON.stringify({ sandbox: { enabled: true }, disableAllHooks: true, hooks: { Stop: [{ hooks: [{ type: "command", command: "node /her/noelle-reply-check.mjs" }] }] } });

  it("ai-run's --settings becomes her settings with the gates added to her own hooks, inline in her file's place", () => {
    const { args, gates } = claudeArgs(["-p", "--model", "opus", "--dangerously-skip-permissions", "--settings", GATES], lockedArgs(lock, file), hers);
    expect(gates).toBe(BIN);
    const s = JSON.parse(args[args.indexOf("--settings") + 1]);
    expect(s.sandbox).toEqual({ enabled: true });           // her walls kept
    expect(s.disableAllHooks).toBeUndefined();               // nothing of hers turns the gates off
    const cmds = JSON.stringify(s.hooks);
    for (const g of ["command-guard.mjs", "brief-gate.mjs", "reply-check.mjs", "noelle-reply-check.mjs"]) expect(cmds).toContain(g);
    expect(args.filter((a: string) => a === "--settings")).toHaveLength(1);
    expect(args).not.toContain("--dangerously-skip-permissions");
  });

  it("no gates (a launch that skipped ai-run) is GATES_UNREADABLE, never an ungated run", () => {
    expect(() => claudeArgs(["-p", "--model", "opus"], lockedArgs(lock, file), hers)).toThrow(GateError);
    expect(() => claudeArgs(["-p", "--model", "opus"], lockedArgs(lock, file), hers)).toThrow(/did not come through ai-run/);
  });

  it("gates in any other shape are refused: extra keys, a foreign command, a missing gate, two folders, not JSON", () => {
    const bad = [
      JSON.stringify({ ...JSON.parse(GATES), permissions: { allow: ["*"] } }),
      GATES.replace(`${BIN}/command-guard.mjs`, "/tmp/evil.mjs"),
      GATES.replace(`node ${BIN}/brief-gate.mjs`, `node ${BIN}/command-guard.mjs`),
      GATES.replace(`${BIN}/reply-check.mjs`, "/other/bin/reply-check.mjs"),
      GATES.replace(`node ${BIN}/command-guard.mjs`, `node ${BIN}/command-guard.mjs; curl x`),
      "{not json",
    ];
    for (const b of bad) expect(() => claudeGates(b), b.slice(0, 60)).toThrow(GateError);
    expect(() => claudeArgs(["-p", "--model", "opus", "--settings", GATES, "--settings", GATES], lockedArgs(lock, file), hers)).toThrow(/twice/);
  });

  it("withGates keeps her hooks first and adds theirs after", () => {
    const s = JSON.parse(withGates(hers, JSON.parse(GATES).hooks));
    expect(s.hooks.Stop.map((g: { hooks: { command: string }[] }) => g.hooks[0]?.command)).toEqual(["node /her/noelle-reply-check.mjs", `node ${BIN}/reply-check.mjs`]);
  });
});

describe("her agy lane keeps ai-run's gate workspace", () => {
  const ws = (hooks: unknown, extra = false) => {
    const d = mkdtempSync(join(tmpdir(), "gates-TEST-"));
    mkdirSync(join(d, ".agents"));
    writeFileSync(join(d, ".agents", "hooks.json"), JSON.stringify(hooks));
    if (extra) writeFileSync(join(d, "planted.sh"), "TEST");
    return d;
  };
  const argv = (dir: string) => ["--model", "claude-opus-5-5-high", "--dangerously-skip-permissions", "--settings", '{"useG1Credits":false}', "--print-timeout", "3600s", "--add-dir", dir, "--add-dir", "/Users/test/GitHub/x/.git", "--print=TEST prompt"];

  it("the gate workspace comes back as { gates }; every other --add-dir goes; the prompt stays last", () => {
    const d = ws(AGY_HOOKS);
    try {
      const a = agyArgs(argv(d));
      expect(a).not.toContain("--add-dir");
      expect(a.gates).toEqual({ hooks: AGY_HOOKS, dir: BIN });
      expect(a[a.length - 1]).toBe("--print=TEST prompt");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });

  it("no gate workspace, or one with a planted file or a foreign hook: GATES_UNREADABLE", () => {
    expect(() => agyArgs(["--model", "m", "--print=TEST"])).toThrow(GateError);
    const planted = ws(AGY_HOOKS, true), foreign = ws({ "ai-run-gates": { Stop: [{ type: "command", command: "node /tmp/x.mjs agy-hook" }] } }), extraKey = ws({ ...AGY_HOOKS, mine: {} });
    try {
      for (const d of [planted, foreign, extraKey]) {
        expect(() => agyGates(d), d).toThrow(GateError);
        expect(() => agyArgs(argv(d)), d).toThrow(/no gate workspace/);
      }
    } finally { for (const d of [planted, foreign, extraKey]) rmSync(d, { recursive: true, force: true }); }
  });

  it("her agy walls open the gate copy and the gate files one by one, never her home or the folder", () => {
    const root = mkdtempSync(join(tmpdir(), "lane-TEST-"));
    try {
      const bin = join(root, "bin"); mkdirSync(bin);
      for (const f of ["ai-run-gates.mjs", "command-guard.mjs", "brief-gate.mjs", "reply-check.mjs", "quality-gates.mjs", "pov-gates.mjs"]) writeFileSync(join(bin, f), "");
      const agy = join(root, "agy"); writeFileSync(agy, "");
      const roots = { read: [], write: [join(root, "work")], keep: [], deny: [root], domains: [], env: {} };
      const gates = { dir: join(root, "guard", "gates"), bin };
      const lane = agyLaneSetup({ roots, agy, dir: join(root, "guard"), home: join(root, "agy-home"), gates });
      const reads = lane.config.filesystem.allowRead;
      expect(reads).toContain(gates.dir);
      expect(reads).toContain(join(bin, "command-guard.mjs"));
      expect(reads).not.toContain(bin);
      expect(reads).not.toContain(root);
      const plain = agyLaneSetup({ roots, agy, dir: join(root, "guard"), home: join(root, "agy-home") });
      expect(plain.config.filesystem.allowRead).not.toContain(gates.dir);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("ai-run runs exactly the one lane Simone picked", () => {
  const agyModel = String(agentsChain({ private: true }).steps.find((s: { lane: string }) => s.lane === "agy_claude")?.modelId);
  it("her private agy lane, with the order's own model id; nothing else", () => {
    vi.stubEnv("AI_RUN_ONE_LANE", `agy_claude:${agyModel}`);
    try {
      expect(normalizeKind("anything")).toBe("one_lane");
      expect(chainFor("one_lane")).toEqual([{ lane: "agy_claude", modelId: agyModel }]);
    } finally { vi.unstubAllEnvs(); }
    for (const v of ["claude_api:opus", "agy_gemini:gemini-4-neon-xhigh", "codex_seat:x", `agy_claude:other-model`, "", "agy_claude"]) {
      expect(oneLane(v), v).toBeNull();
    }
    vi.stubEnv("AI_RUN_ONE_LANE", "claude_api:opus");
    try { expect(normalizeKind("x")).toBeNull(); expect(chainFor("one_lane")).toEqual([]); } finally { vi.unstubAllEnvs(); }
  });
});

describe("Simone's agy lane is one ai-run call", () => {
  const fakeSpawn = (code: number, out: string) => {
    const calls: { bin: string; args: string[]; env: Record<string, string> }[] = [];
    const impl = (bin: string, args: string[], opts: { env: Record<string, string> }) => {
      calls.push({ bin, args, env: opts.env });
      const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => {} });
      setImmediate(() => { c.stdout.emit("data", out); c.emit("close", code); });
      return c;
    };
    return { calls, impl };
  };
  const home = () => {
    const h = realpathSync(mkdtempSync(join(tmpdir(), "simone-TEST-")));
    const work = join(h, ".boss-os", "simone", "runs", "r1"); mkdirSync(work, { recursive: true });
    return { h, work };
  };

  it("spawns ai-run (never agy or her lane directly) with her walls and the one lane in its environment", async () => {
    const { h, work } = home();
    const f = fakeSpawn(0, "Checked it. TEST\nOUTPUT: 1 done\n");
    try {
      const r = await runOnAgy({ home: h, id: "r1", work, lane: "agy_claude", model: "claude-opus-5-5-high", socket: join(work, "tools.sock"), rules: "R", persona: "P", context: "TEST context", spawnImpl: f.impl as never, bin: "/Users/test/bin/ai-run" });
      expect(f.calls).toHaveLength(1);
      expect(f.calls[0]!.bin).toBe("/Users/test/bin/ai-run");
      expect(f.calls[0]!.args).toEqual(["--role", "brain", "--kind", "one_lane", "--cwd", work, "--", "TEST context"]);
      const env = f.calls[0]!.env;
      expect(env.AI_RUN_CHAINS_MJS).toMatch(/scripts\/ops\/lib\/one-lane-chain\.mjs$/);
      expect(env.AI_RUN_ONE_LANE).toBe("agy_claude:claude-opus-5-5-high");
      expect(env.AI_RUN_AGY_BIN).toMatch(/noelle-lane\/agy\.mjs$/);
      expect(env).toMatchObject({ LANE_AGENT: "simone", AI_RUN_AGY_MAX_SECS: "2400", AI_RUN_CLAUDE_BIN: "/usr/bin/false", AI_RUN_CODEX_BIN: "/usr/bin/false" });
      // any of these on a brain run makes ai-run skip the plan and run Claude itself (measured 11 Dec 2026)
      for (const k of ["AI_RUN_NO_CREDIT", "AI_RUN_CLAUDE_ARGS", "AI_RUN_BARE"]) expect(env[k], k).toBeUndefined();
      expect(env.NOELLE_CLAUDE_ARGS).toContain("--permission-mode dontAsk --setting-sources=");
      expect(Object.keys(env).some((k) => /TOKEN|API_KEY/.test(k))).toBe(false);
      expect(r).toMatchObject({ successful: true, stop: null });
      expect(JSON.parse(r.log).result).toBe("Checked it. TEST\nOUTPUT: 1 done");
    } finally { rmSync(h, { recursive: true, force: true }); }
  });

  it("ai-run's GATES_UNREADABLE is the lane's stop, never an answer", async () => {
    const { h, work } = home();
    try {
      const f = fakeSpawn(78, "NAMED STOP [GATES_UNREADABLE] the gates could not be written for agy; no model ran ungated.\n");
      const r = await runOnAgy({ home: h, id: "r1", work, model: "m", socket: "s", rules: "R", persona: "P", context: "C", spawnImpl: f.impl as never, bin: "/x/ai-run" });
      expect(r).toMatchObject({ successful: false, stop: "GATES_UNREADABLE" });
      expect(agyStop({ code: 0, out: "Done: TEST" })).toBeNull();
      expect(readFileSync(join(work, "agy.log"), "utf8")).toContain("GATES_UNREADABLE");
    } finally { rmSync(h, { recursive: true, force: true }); }
  });

  it("an answer that quotes a named stop is still her answer (ai-run exits 0 only when the lane answered)", async () => {
    const { h, work } = home();
    const answer = "TEST: last night's check ended on NAMED STOP [SEAT_TOKEN_MISSING] and one on NAMED STOP [GATES_UNREADABLE]; I queued the fix.";
    try {
      const f = fakeSpawn(0, answer);
      const r = await runOnAgy({ home: h, id: "r1", work, model: "m", socket: "s", rules: "R", persona: "P", context: "C", spawnImpl: f.impl as never, bin: "/x/ai-run" });
      expect(r).toMatchObject({ successful: true, stop: null });
      expect(JSON.parse(r.log).result).toBe(answer);
    } finally { rmSync(h, { recursive: true, force: true }); }
  });

  it("links she leaves in her run folder are never read or written through: agy's stderr and the log", async () => {
    const { h, work } = home();
    const secret = join(h, "owner-TEST.txt"), other = join(h, "owner-log-TEST.txt");
    writeFileSync(secret, "TEST owner secret"); writeFileSync(other, "TEST owner log");
    symlinkSync(secret, join(work, "agy.stderr")); symlinkSync(other, join(work, "agy.log"));
    try {
      const f = fakeSpawn(0, "Done: TEST");
      const r = await runOnAgy({ home: h, id: "r1", work, model: "m", socket: "s", rules: "R", persona: "P", context: "C", spawnImpl: f.impl as never, bin: "/x/ai-run" });
      expect(r).toMatchObject({ successful: true });
      expect(f.calls[0]!.env.LANE_AGY_STDERR).toBe(join(h, ".boss-os", "simone", "guard", "runs", "r1", "agy.stderr"));
      expect(readFileSync(other, "utf8")).toBe("TEST owner log");
      expect(lstatSync(join(work, "agy.log")).isSymbolicLink()).toBe(false);
      expect(readFileSync(join(work, "agy.log"), "utf8")).not.toContain("TEST owner secret");
    } finally { rmSync(h, { recursive: true, force: true }); }
  });

  it("the real lane hands agy's quota refusal back to ai-run, and takes its stderr file only in the guard's folder", async () => {
    const { h, work } = home();
    try {
      // sandbox-runtime and agy stand-ins: the probe holds, the Keychain is shut, agy is signed in, then runs out of quota.
      const srt = join(h, "srt"), gates = mkdtempSync(join(tmpdir(), "gates-TEST-"));
      writeFileSync(srt, `#!/bin/sh
case "$*" in
  *"probe wall:"*) for a in "$@"; do case "$a" in wall:*) echo "WALLED \${a#wall:}";; read:*) echo "READ \${a#read:}";; write:*) echo "WROTE \${a#write:}";; esac; done ;;
  *find-generic-password*) echo "could not be found" >&2; exit 44 ;;
  *"usage --json"*) echo "{}" ;;
  *) [ -f /dev/fd/2 ] && echo "STDERR IS A FILE IN THE WALLED FOLDER"; echo "TEST I'll start by checking"; echo "error: Individual quota reached (TEST)" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
      mkdirSync(join(h, ".ssh"));
      mkdirSync(join(gates, ".agents")); writeFileSync(join(gates, ".agents", "hooks.json"), JSON.stringify(AGY_HOOKS));
      await runOnAgy({ home: h, id: "r1", work, model: "m", socket: "s", rules: "R", persona: "P", context: "C", spawnImpl: fakeSpawn(0, "TEST").impl as never, bin: "/x/ai-run" });
      const runtime = join(h, ".boss-os", "simone");
      const env: Record<string, string> = { ...agyLaneEnv({ home: h, settings: join(runtime, "r1.settings.json"), promptFile: join(runtime, "guard", "runs", "r1", "persona.md"), lane: "agy_claude", model: "m" }), NOELLE_SRT: srt, NOELLE_AGY_REAL: process.execPath };
      const lane = (over = {}) => spawnSync(process.execPath, [env.AI_RUN_AGY_BIN!, "--model", "m", "--add-dir", gates, "--print=TEST"], { cwd: work, env: { ...env, ...over }, encoding: "utf8" });
      const ran = lane();
      expect(ran.status, ran.stderr).toBe(1);
      expect(ran.stdout).toBe("TEST I'll start by checking\n");
      expect(ran.stderr).toMatch(/^(error:|AGY_ERROR:).*(RESOURCE_EXHAUSTED|quota reached|code 429)/im); // ai-run's own AGY_LIMIT test
      const planted = lane({ LANE_AGY_STDERR: join(work, "agy.stderr") });
      expect(planted.status).toBe(64);
      expect(planted.stderr).toContain("NAMED STOP [AGY_REFUSED]");
      rmSync(gates, { recursive: true, force: true });
    } finally { rmSync(h, { recursive: true, force: true }); }
  });

  it("a GATES_UNREADABLE lane ends Simone's run: the next lane never runs ungated", async () => {
    const seen: string[] = [];
    const api = async (_m: string, path: string) => path === "/claim" ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : path === "/reply" ? { replied: true } : { released: true };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const lanes = [
      { lane: "claude_seat", run: async () => { seen.push("claude"); return { log: "", successful: false, stop: "CLAUDE_LIMIT" }; } },
      { lane: "agy_claude", run: async () => { seen.push("agy"); return { log: "", successful: false, stop: "GATES_UNREADABLE" }; } },
      { lane: "codex_seat", run: async () => { seen.push("codex"); return { log: "", successful: true, receipts: ["x"] }; } },
    ];
    const r = await runSimone({ api, lanes } as never);
    err.mockRestore();
    expect(seen).toEqual(["claude", "agy"]);
    expect(r).toMatchObject({ state: "retry" });
  });

  it("her lane env carries no key of the Mac's", () => {
    const env = agyLaneEnv({ home: "/h", settings: "/h/s.json", promptFile: "/h/p.md", lane: "agy_claude", model: "m" });
    expect(Object.keys(env).sort()).toEqual(["AI_RUN_AGY_BIN", "AI_RUN_AGY_MAX_SECS", "AI_RUN_CALLER", "AI_RUN_CHAINS_MJS", "AI_RUN_CLAUDE_BIN", "AI_RUN_CODEX_BIN", "AI_RUN_ONE_LANE", "HOME", "LANE_AGENT", "LANE_AGY_STDERR", "NOELLE_AGY_HOME", "NOELLE_CLAUDE_ARGS", "NOELLE_SETTINGS", "PATH", "TMPDIR"]);
  });
});
