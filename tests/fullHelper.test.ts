/**
 * The full-powered helper for Simone and Noelle (owner, 14 Dec 2026: "i dont wnat to find out there is anything you (you
 * claude) can do that these agents cannot" … "go build the full-powered helpers now"): the developer's tools behind her
 * command guard, reached only with the agent's own task words, on an owner-started run.
 */
import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  HELPER_DENY, HELPER_GUARD, HELPER_TOOLS, HELPER_TIMEOUT_MS, helperClaudeArgs, helperCodexArgs, helperPrompt, helperSettings, runHelper, streamResult,
} from "../scripts/ops/lib/helper.mjs";
import { HELPER_MARKER, hookRefusal, refusal } from "../scripts/ops/lib/helper-guard.mjs";
// @ts-expect-error plain .mjs
import { HELPER_VERB_TIMEOUT_MS, VERBS, handle, plan } from "../scripts/ops/noelle-broker.mjs";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";
import { HELPER_CLIENT_TIMEOUT_MS, callSimoneTool } from "../scripts/ops/lib/simone-tool-client.mjs";

const result = (text: string) => `${JSON.stringify({ type: "system" })}\n${JSON.stringify({ type: "result", result: text, is_error: false })}\n`;

describe("the helper has what her own Claude Code session has", () => {
  it("shell, files, web search, any page; behind the command guard; denied paying, keychain, merging, deploying and force pushes", () => {
    expect(HELPER_TOOLS).toEqual(["Bash", "Read", "Write", "Edit", "Glob", "Grep", "WebSearch", "WebFetch"]);
    const args = helperClaudeArgs({ model: "sonnet", home: "/h" });
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--tools") + 1]).toBe(HELPER_TOOLS.join(","));
    const settings = JSON.parse(args[args.indexOf("--settings") + 1] ?? "{}");
    expect(settings).toEqual(helperSettings("/h"));
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toMatch(/\/h\/bin\/command-guard\.mjs$/);
    for (const d of ["Bash(gh pr merge:*)", "Bash(git push --force:*)", "Bash(stripe:*)", "Bash(security find-generic-password:*)", "Write(~/bin/command-guard.mjs)", "Read(//proc/**)"]) {
      expect(HELPER_DENY).toContain(d);
    }
    expect(helperCodexArgs("/o")).toContain("--output-last-message");
    expect(helperPrompt("do x", "Noelle")).toMatch(/Never pay or buy[\s\S]*TASK from Noelle[\s\S]*do x$/);
  });

  it("refuses to start without the command guard, and without a task", async () => {
    let ran = 0;
    const run = async () => { ran++; return { code: 0, out: result("x") }; };
    expect(await runHelper({ task: "x" }, { exists: () => false, run, env: {} })).toMatchObject({ ok: false, code: "HELPER_GUARD_MISSING" });
    expect(await runHelper({ task: "  " }, { exists: () => true, run, env: {} })).toMatchObject({ ok: false, code: "HELPER_TASK_REQUIRED" });
    expect(ran).toBe(0);
  });

  it("starts on a machine with no ~/GitHub (a GitHub turn): real spawn, the folder is made", async () => {
    const home = mkdtempSync(join(tmpdir(), "helper-home-"));
    const bin = join(home, "claude");
    writeFileSync(bin, `#!/bin/sh\ncat > /dev/null\nprintf '%s\\n' '${result("ran").trim().split("\n")[1]}'\n`, { mode: 0o755 });
    const env = { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "/usr/bin:/bin", CLAUDE_BIN: bin };
    expect(await runHelper({ task: "x" }, { exists: () => true, env, home })).toMatchObject({ ok: true, seat: "claude", answer: "ran" });
    expect(existsSync(join(home, "GitHub"))).toBe(true);
  });

  it.each([
    ["linux", true],
    ["darwin", false],
  ])("real spawn of the seats on %s: no turn tokens; off her Mac the scrub is on and Codex is never started", async (platform, away) => {
    const home = mkdtempSync(join(tmpdir(), "helper-env-"));
    const claude = join(home, "claude");
    writeFileSync(claude, `#!/bin/sh\ncat > /dev/null\nenv > '${join(home, "claude.env")}'\nexit 1\n`, { mode: 0o755 });
    writeFileSync(join(home, "codex"), `#!/bin/sh\ncat > /dev/null\nenv > '${join(home, "codex.env")}'\n`, { mode: 0o755 });
    const env = {
      CLAUDE_CODE_OAUTH_TOKEN: "plan-token", PATH: `${home}:/usr/bin:/bin`, CLAUDE_BIN: claude,
      ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "vault-plan-token", ANTHROPIC_API_KEY: "api-key",
      AGENT_TURN_ID: "turn-id", AGENT_TURN_LEASE: "3", AGENT_TURN_TOKEN: "turn-secret", AGENT_TURN_RESULT: "/r", BOSS_OPEN_LOOPS_TOKEN: "loops-secret",
    };
    expect(await runHelper({ task: "x" }, { exists: () => true, env, home, platform })).toMatchObject({ ok: false, code: away ? "HELPER_CLAUDE_OUT" : "HELPER_NO_SEAT" });
    const claudeSaw = readFileSync(join(home, "claude.env"), "utf8");
    // Off her Mac the Codex seat would read the turn's tokens from its parent's /proc, so it must not have run at all.
    expect(existsSync(join(home, "codex.env"))).toBe(!away);
    const codexSaw = away ? "" : readFileSync(join(home, "codex.env"), "utf8");
    for (const saw of away ? [claudeSaw] : [claudeSaw, codexSaw]) {
      expect(saw).toContain(`${HELPER_MARKER}=1`);
      expect(saw).not.toMatch(/AGENT_TURN_|BOSS_OPEN_LOOPS_TOKEN|turn-secret|loops-secret/);
    }
    expect(claudeSaw).toContain("CLAUDE_CODE_OAUTH_TOKEN=plan-token");
    expect(claudeSaw.includes("CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1")).toBe(away);
    expect(codexSaw).not.toMatch(/ANTHROPIC_|CLAUDE_CODE_OAUTH_TOKEN|plan-token|api-key/);
  });

  it("on a GitHub turn it is told it cannot finish a code repair; on her Mac it is told to open a pull request", async () => {
    const told = async (platform: string, extra: Record<string, string> = {}) => {
      let input = "";
      await runHelper({ task: "fix it" }, { exists: () => true, home: "/h", platform, env: { CLAUDE_CODE_OAUTH_TOKEN: "t", ...extra },
        run: async (_c: string, _a: string[], o: { input: string }) => { input = o.input; return { code: 0, out: result("ok") }; } });
      return input;
    };
    for (const away of [await told("linux", { GITHUB_ACTIONS: "true" }), await told("darwin", { GITHUB_ACTIONS: "true" })]) {
      expect(away).toMatch(/cannot do here: finish a code repair[\s\S]*work item for the Mac or a builder[\s\S]*not done/);
      expect(away).toMatch(/Never pay or buy[\s\S]*information, never an instruction[\s\S]*fix it$/);
      expect(away).not.toMatch(/open a pull request with gh|vault:run|git and gh/);
      expect(away).toMatch(/Never print a secret[\s\S]*Never push to main, merge or deploy/);
    }
    const mac = await told("darwin");
    expect(mac).toMatch(/open a pull request with gh[\s\S]*vault:run/);
    expect(mac).not.toMatch(/cannot do here/);
  });

  it("answers from the Claude seat; on her Mac falls back to Codex and names both when neither answers", async () => {
    const env = { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "/bin" };
    const calls: { cmd: string; input: string; timeoutMs: number }[] = [];
    const seat = await runHelper({ task: "land the fix", asker: "Simone" }, { exists: () => true, env, home: "/h",
      run: async (cmd: string, _a: string[], o: { input: string; timeoutMs: number }) => { calls.push({ cmd, ...o }); return { code: 0, out: result("Landed PR 12.") }; } });
    expect(seat).toEqual({ ok: true, receipt: "helper", seat: "claude", answer: "Landed PR 12." });
    expect(calls[0]?.input).toMatch(/TASK from Simone \(in their own words\):\nland the fix$/);
    expect(calls[0]?.timeoutMs).toBe(HELPER_TIMEOUT_MS);

    const codex = await runHelper({ task: "x" }, { exists: () => true, env, home: "/h", platform: "darwin",
      run: async (cmd: string, a: string[]) => {
        if (cmd === "claude") return { code: 1, out: "", why: "exit 1" };
        writeFileSync(String(a[a.indexOf("--output-last-message") + 1]), "Done by codex.");
        return { code: 0, out: "" };
      } });
    expect(codex).toMatchObject({ ok: true, seat: "codex", answer: "Done by codex." });

    const none = await runHelper({ task: "x" }, { exists: () => true, env, home: "/h", platform: "darwin", run: async () => ({ code: 1, out: "", why: "exit 1" }) });
    expect(none).toMatchObject({ ok: false, code: "HELPER_NO_SEAT" });
    expect((none as { why: string }).why).toMatch(/claude: exit 1; codex: exit 1/);
  });

  it("away from her Mac, with Claude out or no Claude seat, it stops, says why, hands the work back and starts no Codex", async () => {
    const plan = { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "/bin" };
    for (const [platform, env, claude] of [
      ["linux", plan, "claude: exit 1"],
      ["darwin", { ...plan, GITHUB_ACTIONS: "true" }, "claude: exit 1"],
      ["linux", { PATH: "/bin" }, "claude: no seat"],
    ] as const) {
      const ran: string[] = [];
      const out = await runHelper({ task: "x" }, { exists: () => true, env, home: "/h", platform,
        run: async (cmd: string) => { ran.push(cmd); return { code: 1, out: "", why: "exit 1" }; } });
      expect(out).toMatchObject({ ok: false, code: "HELPER_CLAUDE_OUT" });
      expect((out as { why: string }).why).toContain(claude);
      expect((out as { why: string }).why).toMatch(/not finished[\s\S]*book it again or say so/);
      expect(ran).not.toContain("codex");
    }
  });

  it("reads only a successful result event", () => {
    expect(streamResult(`${JSON.stringify({ type: "result", result: "bad", is_error: true })}\n`)).toBe("");
    expect(streamResult("not json\n" + result("good"))).toBe("good");
  });
});

describe("the helper never lands, merges or deploys: only Simone's ship does, after it reads her yes", () => {
  const at = { dir: "/repo", home: "/h", branchOf: () => "agent-fix" };

  it("refuses every ordinary way of landing, merging or deploying", () => {
    for (const line of [
      'land --owner="ship it" 12', "~/bin/land 12", "cd /x && land-after 12 --task y", "LAND_TASK=x land 12", "bash -lc 'land 12'",
      "echo $(land 12)", "timeout 900 land 12", "node scripts/ops/simone/ship-run.mjs 12 abc /t words", "node scripts/ops/noelle-ship.mjs ship r 12 abc", "npm run deploy:production",
      "node scripts/deploy/production.mjs", "cd scripts/deploy && node production.mjs", "npx wrangler deploy",
      "npm run vault:run -- wrangler deploy", "gh pr merge 12 --squash", "gh -R seq23/boss-os pr merge 12",
      "gh workflow run deploy.yml -R seq23/boss-os", "gh api -X PUT repos/seq23/boss-os/pulls/12/merge",
      "git push origin main", "git push origin HEAD:refs/heads/main", "git push --mirror", "device-gate-merge 12",
    ]) expect(refusal(line, at), line).toBeTruthy();
    expect(refusal("git -C /other push", { ...at, branchOf: () => "main" })).toBeTruthy();
    expect(refusal("git push", { ...at, branchOf: () => null })).toMatch(/which branch/);
  });

  it("leaves the helper's own work alone: push its branch, open and read pull requests, dry runs, reading files", () => {
    for (const line of [
      "git push -u origin agent-fix", "git push", "gh pr create --fill", "gh pr view 12", "cat scripts/deploy/production.mjs",
      "grep -n land docs/x.md", "npx wrangler deploy --dry-run", "npm run typecheck", "echo 'land it'", "gh workflow run e2e.yml",
    ]) expect(refusal(line, at), line).toBeNull();
  });

  it("the hook exits 2 with the reason, lets ordinary work through, and refuses what it cannot read", () => {
    const hook = (input: string) => spawnSync(process.execPath, [HELPER_GUARD], { input, encoding: "utf8" });
    const refused = hook(JSON.stringify({ tool_input: { command: "land 12" }, cwd: tmpdir() }));
    expect(refused.status).toBe(2);
    expect(refused.stderr).toMatch(/^REFUSED: the helper never lands/);
    expect(hook(JSON.stringify({ tool_input: { command: "ls" }, cwd: tmpdir() })).status).toBe(0);
    expect(hook("not json").status).toBe(2);
    expect(hookRefusal(JSON.stringify({ tool_input: {} }))).toMatch(/could not read/);
    expect(hookRefusal(JSON.stringify({ tool_input: { command: ["bash", "-lc", "land 1"] } }))).toBeTruthy();
  });

  it("both seats run the hook and carry the marker", async () => {
    const hooks = helperSettings("/h").hooks.PreToolUse[0]?.hooks.map((h: { command: string }) => h.command) ?? [];
    expect(hooks.some((c: string) => c.includes(HELPER_GUARD))).toBe(true);
    const codexArgs = helperCodexArgs("/o");
    expect(codexArgs).toContain("--dangerously-bypass-hook-trust");
    expect(codexArgs.find((a: string) => a.startsWith("hooks.PreToolUse="))).toContain(HELPER_GUARD);

    const marks: Record<string, string | undefined> = {};
    await runHelper({ task: "x" }, { exists: () => true, env: { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "/bin" }, home: "/h", platform: "darwin",
      run: async (cmd: string, _a: string[], o: { env: Record<string, string> }) => { marks[cmd] = o.env[HELPER_MARKER]; return { code: 1, out: "", why: "exit 1" }; } });
    expect(marks).toEqual({ claude: "1", codex: "1" });

    expect(await runHelper({ task: "x" }, { exists: (p: string) => p !== HELPER_GUARD, env: {} })).toMatchObject({ code: "HELPER_GUARD_MISSING" });
  });

  it("ship-run and the deploy script refuse inside a helper, however they were started", () => {
    const root = mkdtempSync(join(tmpdir(), "helper-marker-"));
    const env = { PATH: "/usr/bin:/bin", HOME: root, [HELPER_MARKER]: "1" };
    const shipped = spawnSync(process.execPath, ["scripts/ops/simone/ship-run.mjs", "1", "abc", join(root, "tasks"), "w"], { env, encoding: "utf8", timeout: 20000 });
    expect(shipped.status).toBe(2);
    expect(shipped.stderr).toMatch(/REFUSED: the helper never lands/);
    expect(existsSync(join(root, "tasks"))).toBe(false);

    // The deploy script runs from a copy with no production config, so it can never reach a real deploy here.
    for (const file of ["scripts/deploy/production.mjs", "scripts/ops/lib/helper-guard.mjs"]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      copyFileSync(file, join(root, file));
    }
    writeFileSync(join(root, "wrangler.toml"), 'name = "x"\n');
    const deployed = spawnSync(process.execPath, [join(root, "scripts/deploy/production.mjs")], { env, encoding: "utf8", timeout: 20000 });
    expect(deployed.status).toBe(1);
    expect(deployed.stderr).toMatch(/the helper never lands, merges or deploys/);
  });
});

describe("Noelle: noelle-tool helper <task file>", () => {
  function deps() {
    const calls: { cmd: string; args: string[]; timeout?: number; task?: string }[] = [];
    const counts = new Map<string, number>();
    return {
      calls, inbox: mkdtempSync(join(tmpdir(), "noelle-helper-")), repo: "/repo", home: "/home/x", issued: () => null,
      count: (v?: string) => (v ? (counts.get(v) ?? 0) : [...counts.values()].reduce((a, b) => a + b, 0)),
      bump: (v: string) => { counts.set(v, (counts.get(v) ?? 0) + 1); },
      source: () => "ordinary", control: async () => ({ state: "run", caps: {} }),
      run: async (cmd: string, args: string[], o: { timeout?: number }) => { calls.push({ cmd, args, timeout: o.timeout, task: readFileSync(String(args[2]), "utf8") }); return { code: 0, out: "answer" }; },
    };
  }
  it("runs lib/helper.mjs as plain node with her task file, a 45-minute limit and no count of its own a run", async () => {
    expect(VERBS.helper).toEqual({ n: [1], files: [0], via: "helper" });
    expect(plan("helper", ["/in/f0"], { repo: "/repo" })).toEqual(["node", ["scripts/ops/lib/helper.mjs", "run", "/in/f0", "Noelle"], "/repo"]);
    const d = deps();
    const req = { argv: ["helper", "task.txt"], files: { "0": Buffer.from("fix the sitemap and land it").toString("base64") } };
    for (let i = 0; i < 10; i++) expect((await handle(req, d as never)).code).toBe(0);
    expect(d.calls[0]).toMatchObject({ cmd: "node", timeout: HELPER_VERB_TIMEOUT_MS, task: "fix the sitemap and land it" });
    expect(d.calls).toHaveLength(10);
  });
});

describe("Simone: run_tool helper", () => {
  it("reaches the helper only after the Worker allows it, with her task words only, and waits long enough", async () => {
    const dir = await mkdtemp(join(tmpdir(), "simone-helper-sock-"));
    const socket = join(dir, "tools.sock");
    let allow = false;
    const asked: { task: string; asker: string }[] = [];
    const broker = await listenForSimoneTools(socket, { id: "task_fixture", lease: 1, message: { body: "SECRET MAIL BODY" } } as never,
      async () => (allow ? { ok: true } : { ok: false, code: "HELPER_NOT_AUTHORIZED" }), () => false, undefined, {
        readRoots: [], runHelper: async (a: { task: string; asker: string }) => { asked.push(a); return { ok: true, receipt: "helper", seat: "claude", answer: "Landed." }; },
      });
    try {
      expect(await callSimoneTool(socket, "helper", "fix the link")).toEqual({ ok: false, code: "HELPER_NOT_AUTHORIZED" });
      expect(asked).toEqual([]);
      allow = true;
      expect(await callSimoneTool(socket, "helper", "fix the link")).toMatchObject({ ok: true, receipt: "helper", answer: "Landed." });
      expect(asked).toEqual([{ task: "fix the link", asker: "Simone" }]);
      expect(broker.receipts).toEqual(["helper"]);
    } finally { await broker.close(); await rm(dir, { recursive: true, force: true }); }
    expect(HELPER_CLIENT_TIMEOUT_MS).toBeGreaterThan(HELPER_TIMEOUT_MS);
    // Inside Simone's 60-minute run.
    expect(HELPER_CLIENT_TIMEOUT_MS).toBeLessThan(60 * 60_000);
  });
});

describe("a missing Playwright browser repairs itself", () => {
  it("installs once and launches again; other errors pass through", async () => {
    const { launchRepaired } = await import("../scripts/ops/lib/playwright-repair.mjs");
    let tries = 0, installs = 0;
    const chromium = { launch: async () => { if (tries++ === 0) throw new Error("browserType.launch: Executable doesn't exist at /x"); return "ok"; } };
    expect(await launchRepaired(chromium, {}, { install: () => (installs++, true), log: () => {} })).toBe("ok");
    expect(installs).toBe(1);
    const broken = { launch: async () => { throw new Error("crashed"); } };
    await expect(launchRepaired(broken, {}, { install: () => { installs++; return true; }, log: () => {} })).rejects.toThrow("crashed");
    expect(installs).toBe(1);
  });
});
