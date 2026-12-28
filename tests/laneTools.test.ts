import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { runAgent, runSimone, toolsUnreachable, type SimoneCall } from "../scripts/ops/simone.mjs";

/** Her turn reaches her tools, on the Mac and on a GitHub runner, and says so by name when it cannot (27 Dec 2026). */
const call = (source: string): SimoneCall => ({ id: "tsk_lane", lease: 1, roster: [], message: { body: "Check the day.", source } } as SimoneCall);
const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join("\n");
const init = (status: string) => ({ type: "system", subtype: "init", mcp_servers: [{ name: "simone", status }] });
const asked = (id: string) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__simone__run_tool", input: { tool: "inventory" } }] } });
const got = (id: string, text: string, is_error = false) => ({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error, content: [{ type: "text", text }] }] } });

afterEach(() => vi.unstubAllEnvs());

async function claudeRun(log = "") {
  const home = mkdtempSync("/tmp/lt-"); // short: the run's unix socket lives under it
  vi.stubEnv("HOME", home);
  let args = "", prompt = "", config: any = null, allow: string[] = [];
  const out = await runAgent(call("simone_daily"), "PROMPT", async () => ({ ok: true }), "claude_seat", null, {
    runAsImpl: async (_who: string, options: { out: string; env: Record<string, string> }) => {
      args = String(options.env.AI_RUN_CLAUDE_ARGS);
      allow = JSON.parse(readFileSync(String(args.match(/--settings (\S+)/)?.[1]), "utf8")).permissions.allow;
      prompt = readFileSync(String(args.match(/--append-system-prompt-file (\S+)/)?.[1]), "utf8");
      const file = args.match(/--mcp-config (\S+)/)?.[1];
      config = file ? JSON.parse(readFileSync(file, "utf8")) : null;
      writeFileSync(options.out, log);
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  rmSync(home, { recursive: true, force: true });
  return { args, prompt, config, allow, out: out as { successful: boolean; stop: string | null } };
}

describe("a Claude run's tools", () => {
  it("are an MCP server outside the Bash sandbox, allowed, loaded before the first turn and named to her", async () => {
    const run = await claudeRun();
    expect(run.args).toContain("--strict-mcp-config --mcp-config ");
    const server = run.config.mcpServers.simone;
    expect(server.args[0]).toMatch(/scripts\/ops\/lib\/simone-tool-server\.mjs$/);
    expect(server.args[1]).toMatch(/tools\.sock$/);
    expect(server.alwaysLoad).toBe(true);
    expect(server.timeout).toBeGreaterThan(120_000);
    expect(run.allow).toContain("mcp__simone__run_tool");
    expect(run.prompt).toContain("mcp__simone__run_tool");
    expect(run.out).toMatchObject({ successful: true, stop: null });
  });

  it("that cannot be reached fail the run by name, though Claude exited 0", async () => {
    const run = await claudeRun(lines(init("failed")));
    expect(run.out).toMatchObject({ successful: false, stop: "TOOLS_UNREACHABLE" });
  });
});

describe("when the tools count as unreachable", () => {
  it.each([
    ["the server did not start", lines(init("failed"))],
    ["the server is not in the run", lines({ type: "system", subtype: "init", mcp_servers: [] })],
    ["every call was lost on the way", lines(init("connected"), asked("a"), got("a", "Connection closed", true), asked("b"), got("b", "Request timed out", true))],
  ])("%s", (_name, log) => expect(toolsUnreachable(log)).toBe("TOOLS_UNREACHABLE"));

  it.each([
    ["the broker refused, which is an answer", lines(init("connected"), asked("a"), got("a", '{"ok":false,"code":"RESTART_STOP_IS_HERS"}', true))],
    ["one call was lost and another answered", lines(init("connected"), asked("a"), got("a", "Request timed out", true), asked("b"), got("b", '{"ok":true,"rows":[]}'))],
    ["the server was still connecting and nothing was called", lines(init("pending"))],
    ["a run with no session to read", "ai-run: no lane"],
  ])("not when %s", (_name, log) => expect(toolsUnreachable(log)).toBeNull());

  it("the model's own words cannot replace code's name for it", async () => {
    const released: string[] = [];
    const api = async (_method: string, path: string, body?: unknown) => {
      if (path === "/release") released.push(String((body as { code?: string }).code));
      return path === "/claim" ? { call: call("simone_daily") } : { released: true };
    };
    const log = lines({ type: "result", subtype: "success", result: "OUTPUT: 0 done\nNAMED STOP [DUTIES_TOOL_UNAVAILABLE] I could not use my tools.", num_turns: 2 });
    await runSimone({ api, lanes: [{ lane: "claude_seat", run: async () => ({ log, successful: false, receipts: [], stop: "TOOLS_UNREACHABLE" }) }] });
    expect(released).toEqual(["TOOLS_UNREACHABLE"]);
  });
});

it("the lane proof installs exactly what her turn installs for the sandbox and Claude Code", () => {
  const install = (file: string, job: string) => {
    const steps = parse(readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8")).jobs[job].steps;
    const run = String(steps.find((step: any) => String(step.run ?? "").includes("bubblewrap")).run);
    const code = run.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    return code.slice(code.findIndex((line) => line.includes("bubblewrap")), code.indexOf("done") + 1);
  };
  const turn = install("agent-turn.yml", "turn");
  expect(turn.join("\n")).toContain("bwrap-userns-restrict");
  expect(install("lane-tools.yml", "lane-tools")).toEqual(turn);
});
