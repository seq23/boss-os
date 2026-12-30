import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runAgent, runOnAgy, type SimoneCall } from "../scripts/ops/simone.mjs";
import { listenForSimoneTools } from "../scripts/ops/lib/simone-tools.mjs";
import { HELPER_NO_PRIVATE, helperPrompt, runHelper } from "../scripts/ops/lib/helper.mjs";

/** Confidential brain spans are her Claude seat's alone (brains/brain.mjs): no other lane reads them. All text invented. */
const SECRET = "TEST-ONLY-SPAN";
const BRAIN = `Open line TEST.\n<!-- confidential -->${SECRET}<!-- /confidential -->\nAfter line TEST.\n`;
const call = { id: "tsk_private", lease: 1, roster: [], message: { body: "Check the day.", source: "simone_daily" } } as unknown as SimoneCall;
const api = async () => ({ ok: true, rows: [{ note: BRAIN }] });

afterEach(() => vi.unstubAllEnvs());

/** A real MCP client on the run's own tool server: the text the model would be handed. */
async function toolText(command: string, args: string[], tool = "morning") {
  const client = new Client({ name: "fixture", version: "1.0.0" });
  await client.connect(new StdioClientTransport({ command, args }));
  try {
    const answer = await client.callTool({ name: "run_tool", arguments: { tool, task: "look TEST" } });
    return (answer.content as { text: string }[])[0]!.text;
  } finally { await client.close(); }
}

async function broker(options: { keepPrivate?: boolean }) {
  const dir = mkdtempSync("/tmp/pl-"); // short: the unix socket lives under it
  const socket = join(dir, "t.sock");
  const asked: unknown[] = [];
  const open = await listenForSimoneTools(socket, call, api, () => false, undefined, {
    readRoots: [], ...options, runHelper: async (input: unknown) => { asked.push(input); return { ok: true, receipt: "helper", answer: BRAIN }; },
  });
  const server = ["scripts/ops/lib/simone-tool-server.mjs", socket];
  try {
    return { rows: await toolText(process.execPath, server), helper: await toolText(process.execPath, server, "helper"), asked };
  } finally { await open.close(); rmSync(dir, { recursive: true, force: true }); }
}

function herHome() {
  const home = realpathSync(mkdtempSync("/tmp/pl-"));
  mkdirSync(join(home, "Brains"));
  writeFileSync(join(home, "Brains", "team.md"), BRAIN);
  mkdirSync(join(home, "Work", "simone", "tasks"), { recursive: true });
  writeFileSync(join(home, "Work", "simone", "owner-notes.md"), BRAIN);
  return home;
}

async function claudeTurn(lane: string) {
  const home = herHome();
  vi.stubEnv("HOME", home);
  let seen = { settings: "", persona: "", context: "", tool: "", copy: null as string | null };
  try {
    await runAgent(call, "PROMPT", api, lane, null, {
      runAsImpl: async (_who: string, options: { out: string; prompt: string; env: Record<string, string> }) => {
        const args = String(options.env.AI_RUN_CLAUDE_ARGS);
        const file = (flag: string) => readFileSync(String(args.match(new RegExp(`--${flag} (\\S+)`))?.[1]), "utf8");
        const server = JSON.parse(file("mcp-config")).mcpServers.simone;
        const persona = String(args.match(/--append-system-prompt-file (\S+)/)?.[1]);
        const copy = join(persona, "..", "brains", "team.md");
        const work = [copy, join(persona, "..", "..", "brains", "team.md")].find(existsSync);
        seen = { settings: file("settings"), persona: file("append-system-prompt-file"), context: options.prompt,
          tool: await toolText(server.command, server.args), copy: work ? readFileSync(work, "utf8") : null };
        writeFileSync(options.out, "");
        return { code: 0, stdout: "", stderr: "" };
      },
    });
  } finally { rmSync(home, { recursive: true, force: true }); }
  return seen;
}

describe("her confidential spans", () => {
  it("are cut from every tool result, the helper's answer included, unless the turn is on her Claude seat", async () => {
    const other = await broker({});
    for (const text of [other.rows, other.helper]) { expect(text).toContain("After line TEST."); expect(text).not.toContain(SECRET); }
    expect(other.asked).toEqual([{ task: "look TEST", asker: "Simone" }]);
    const seat = await broker({ keepPrivate: true });
    expect(seat.rows).toContain(SECRET);
    expect(seat.helper).toContain(SECRET);
    expect(seat.asked).toEqual([{ task: "look TEST", asker: "Simone", keepPrivate: true }]);
  });

  it("reach a Claude turn on her seat: brains folder, notes and tools whole", async () => {
    const seat = await claudeTurn("claude_seat");
    expect(seat.context).toContain(SECRET);
    expect(seat.tool).toContain(SECRET);
    expect(JSON.parse(seat.settings).sandbox.filesystem.allowRead).toContain("~/Brains");
    expect(seat.copy).toBeNull();
  });

  it("never reach a paid API turn: notes and tools cut, ~/Brains closed, cut copies offered instead", async () => {
    const paid = await claudeTurn("claude_api");
    expect(paid.context).toContain("After line TEST.");
    expect(paid.context).not.toContain(SECRET);
    expect(paid.tool).toContain("After line TEST.");
    expect(paid.tool).not.toContain(SECRET);
    const settings = JSON.parse(paid.settings);
    expect(settings.sandbox.filesystem.allowRead).not.toContain("~/Brains");
    expect(settings.permissions.deny).toContain("Read(~/Brains/**)");
    expect(paid.persona).toContain("brains/ folder");
    expect(paid.copy).toContain("After line TEST.");
    expect(paid.copy).not.toContain(SECRET);
  });

  it("never reach an agy turn: ~/Brains closed and cut copies in its folder", async () => {
    const home = herHome();
    const work = join(home, ".boss-os", "simone", "runs", "r1");
    mkdirSync(work, { recursive: true });
    let settings = "", copy = "";
    const spawnImpl = () => {
      settings = readFileSync(join(home, ".boss-os", "simone", "r1.settings.json"), "utf8");
      copy = readFileSync(join(work, "brains", "team.md"), "utf8");
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true, pid: 1 });
      setImmediate(() => { child.stdout.emit("data", "Checked TEST\nOUTPUT: 1 done\n"); child.emit("close", 0); });
      return child;
    };
    try {
      await runOnAgy({ home, id: "r1", work, lane: "agy_claude", model: "m", socket: join(work, "t.sock"), rules: "R", persona: "P", context: "C", spawnImpl: spawnImpl as never, bin: "/x/ai-run" });
    } finally { rmSync(home, { recursive: true, force: true }); }
    expect(JSON.parse(settings).sandbox.filesystem.allowRead).not.toContain("~/Brains");
    expect(JSON.parse(settings).permissions.deny).toContain("Read(~/Brains/**)");
    expect(copy).toContain("After line TEST.");
    expect(copy).not.toContain(SECRET);
  });

  it("are named off limits to every helper but a Claude seat helper asked by her Claude seat", async () => {
    expect(helperPrompt("t TEST", "Simone")).toContain(HELPER_NO_PRIVATE);
    expect(helperPrompt("t TEST", "Simone", true)).not.toContain(HELPER_NO_PRIVATE);
    const env = { ANTHROPIC_CLAUDE_CODE_OAUTH_TOKEN: "t", PATH: "/bin" };
    const inputs: Record<string, string> = {};
    await runHelper({ task: "t TEST", keepPrivate: true }, { exists: () => true, env, home: "/h",
      run: async (cmd: string, _args: string[], options: { input: string }) => { inputs[cmd] = options.input; return { code: 1, out: "", why: "exit 1" }; } });
    expect(inputs.claude).not.toContain(HELPER_NO_PRIVATE);
    expect(inputs.codex).toContain(HELPER_NO_PRIVATE);
  });
});
