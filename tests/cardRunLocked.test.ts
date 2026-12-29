/**
 * A card with no repository runs LOCKED on the Mac (src/shared/boss/cardRun.mjs). These drive the runner with
 * the real Claude adapter and a fake process, so what is asserted is the command line the seat really gets.
 * Node, not the Workers pool: the folder handling is proven on a real filesystem.
 */
import { EventEmitter } from "node:events";
import { mkdtemp, readdir, readFile, rm, stat, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { defaultCardFolder, executeRun, REQUIRED_FORBIDDEN, workOnce } from "../scripts/sync-agent/runner.mjs";
import { claudeCodeExecutor } from "../scripts/sync-agent/backends/claudeCode.mjs";
const SETTINGS = join(import.meta.dirname, "../scripts/ops/text-only-permissions.json");
import { cardDir } from "../src/shared/boss/cardRun.mjs";

const DIR = cardDir("task_test1");

/** The packet the Worker's claim route hands the runner for a card. */
const envelope = (over: Record<string, unknown> = {}): any => ({
  run_id: "run_1",
  task_id: "task_test1",
  backend_id: "bk_claude_code",
  envelope_id: "env_1",
  approved: true,
  approval_receipt: "rcpt_1",
  kind: "document",
  repo_path: DIR,
  allowed_paths: [DIR],
  instruction: "TEST card: list the two things still missing from the invented record.",
  instruction_origin: "owner",
  verification: [],
  forbidden_actions: [...REQUIRED_FORBIDDEN],
  allowed_kinds: ["repo_work", "research", "document"],
  capabilities: ["agentic_coding", "review"],
  credential_ref: "local:claude-code-session",
  max_seconds: 60,
  ...over,
});

/** A process that prints `stdout`, exits `code`, and records how it was started and what it was told. */
function fakeClaude(stdout: string, code = 0) {
  const calls: { bin: string; args: string[]; cwd: string; prompt: string }[] = [];
  const spawnImpl = (bin: string, args: string[], opts: { cwd: string }) => {
    const call = { bin, args, cwd: opts.cwd, prompt: "" };
    calls.push(call);
    const child: any = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    child.stdin = {
      end: (p: string) => {
        call.prompt = p;
        setImmediate(() => { child.stdout.emit("data", stdout); child.emit("close", code); });
      },
    };
    return child;
  };
  return { calls, spawnImpl };
}

const answer = (result: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "result", subtype: "success", is_error: false, result, total_cost_usd: 0, ...over });

const DRAFT = "Intro line.\n<draft>\nFirst missing thing.\nSecond missing thing.\n</draft>\nOne note after the draft.";

async function run(env: any, fake: ReturnType<typeof fakeClaude>, folder?: any) {
  const events: string[] = [];
  const cardFolder = folder ?? {
    fresh: async (d: string) => void events.push(`fresh ${d}`),
    remove: async (d: string) => void events.push(`remove ${d}`),
  };
  const out: any = await executeRun(env, {
    cardFolder,
    execute: (input: any) => {
      events.push("spawn");
      return claudeCodeExecutor(input, { spawnImpl: fake.spawnImpl as never, readDelivers: async () => null });
    },
    gitProbe: async () => { throw new Error("a card run must not look for a repository"); },
  });
  return { out, events };
}

describe("a card run on the Claude seat is locked", () => {
  it("gets exactly these arguments: no owner settings, no tools, no connectors, no skills, no memory", async () => {
    const fake = fakeClaude(answer(DRAFT));
    await run(envelope(), fake);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.bin).toBe("claude");
    expect(fake.calls[0]!.args).toEqual([
      "--print", "--output-format", "json",
      "--permission-mode", "dontAsk", "--setting-sources=", "--settings", SETTINGS,
      "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--safe-mode", "--no-session-persistence",
    ]);
    const allowed = JSON.parse(await readFile(SETTINGS, "utf8")).permissions.allow;
    expect(allowed).toEqual([]);
  });

  it("keeps the lock when a model is named", async () => {
    const fake = fakeClaude(answer(DRAFT));
    await run(envelope({ model: "claude-test-model" }), fake);
    expect(fake.calls[0]!.args.slice(-3)).toEqual(["--no-session-persistence", "--model", "claude-test-model"]);
    expect(fake.calls[0]!.args).toContain("--safe-mode");
  });

  it("works in its own folder, made fresh before and removed after, and asks for the draft between tags", async () => {
    const fake = fakeClaude(answer(DRAFT));
    const { events } = await run(envelope(), fake);
    expect(events).toEqual([`fresh ${DIR}`, "spawn", `remove ${DIR}`]);
    expect(fake.calls[0]!.cwd).toBe(DIR);
    expect(fake.calls[0]!.prompt).toContain("list the two things still missing");
    expect(fake.calls[0]!.prompt).toContain("<draft>");
  });

  it("sends the whole draft back, not its last line", async () => {
    const { out } = await run(envelope(), fakeClaude(answer(DRAFT)));
    expect(out.status).toBe("succeeded");
    expect(out.error).toBeNull();
    expect(out.summary).toBe("Intro line.\n\nFirst missing thing.\nSecond missing thing.\n\nOne note after the draft.");
  });

  it.each([
    ["a reply with no draft block", fakeClaude(answer("I could not do that."))],
    ["an empty draft block", fakeClaude(answer("<draft>\n  \n</draft>"))],
    ["a CLI that failed", fakeClaude(answer(DRAFT), 1)],
    ["a CLI that reported an error", fakeClaude(answer(DRAFT, { is_error: true }))],
    ["output that is not the CLI's JSON", fakeClaude("<draft>half</draft>")],
  ])("never calls %s done", async (_name, fake) => {
    const { out, events } = await run(envelope(), fake);
    expect(out.status).toBe("failed");
    expect(out.error).toMatch(/^NAMED STOP \[NO_DRAFT_RETURNED\] /);
    expect(events.at(-1)).toBe(`remove ${DIR}`);
  });

  it.each(["bk_codex", "bk_antigravity", "bk_local_runtime"])("is not taken by %s, which cannot be locked", async (seat) => {
    const fake = fakeClaude(answer(DRAFT));
    const { out, events } = await run(envelope({ backend_id: seat }), fake);
    expect(out.status).toBe("refused");
    expect(events).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it.each([
    ["a second path", { allowed_paths: [DIR, "/Users/owner/GitHub/example"] }],
    ["a path climbing out", { repo_path: `${DIR}/../..`, allowed_paths: [`${DIR}/../..`] }],
    ["a command to run", { verification: ["npm test"] }],
    ["a file to read", { materials: ["/Users/owner/notes.txt"] }],
    ["web tools", { web_tools: ["WebSearch"] }],
    ["her browser", { browser: "chrome" }],
  ])("is refused, with nothing started, when the card names %s", async (_name, over) => {
    const fake = fakeClaude(answer(DRAFT));
    const { out, events } = await run(envelope(over), fake);
    expect(out.status).toBe("refused");
    expect(events).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });

  it("starts nothing when the folder cannot be made fresh", async () => {
    const fake = fakeClaude(answer(DRAFT));
    const { out } = await run(envelope(), fake, {
      fresh: async () => { throw Object.assign(new Error("no"), { code: "EACCES" }); },
      remove: async () => {},
    });
    expect(out.status).toBe("refused");
    expect(out.summary).toContain("EACCES");
    expect(fake.calls).toHaveLength(0);
  });
});

describe("the line the Mac logs for a card", () => {
  async function cycle(reply: string, reportStatus = 200) {
    const lines: string[] = [];
    const fake = fakeClaude(answer(reply));
    const out: any = await workOnce({
      origin: "https://boss.invalid", deviceId: "dev_test",
      log: (line: string) => void lines.push(line),
      fetchImpl: (async (url: string) => String(url).endsWith("/claim")
        ? Response.json({ ok: true, data: { run: envelope() } })
        : Response.json({ ok: reportStatus === 200, data: {} }, { status: reportStatus })) as never,
      cardFolder: { fresh: async () => {}, remove: async () => {} },
      execute: (input: any) => claudeCodeExecutor(input, { spawnImpl: fake.spawnImpl as never, readDelivers: async () => null }),
    } as never);
    return { out, lines };
  }

  it("says a draft came back once Boss OS has it, with none of its words", async () => {
    const { out, lines } = await cycle(DRAFT);
    expect(out.reported).toBe(true);
    expect(lines).toEqual([`CARD_DRAFT_RETURNED run run_1: ${out.evidence.summary.length} characters`]);
  });

  it.each([["the run returned no draft", "I could not do that.", 200], ["the report did not get through", DRAFT, 500]])(
    "logs nothing when %s", async (_name, reply, status) => {
      const { out, lines } = await cycle(reply as string, status as number);
      expect([out.claimed, out.reported]).toEqual([true, status === 200]);
      expect(lines).toEqual([]);
    });
});

describe("the card's folder", () => {
  it("holds nothing from an earlier run, is private, and is gone afterwards", async () => {
    const root = await mkdtemp(join(tmpdir(), "card-test-"));
    const dir = join(root, "card-task_test1");
    try {
      await mkdir(dir);
      await writeFile(join(dir, "delivers.json"), "{}");
      await defaultCardFolder.fresh(dir);
      expect(await readdir(dir)).toEqual([]);
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      await writeFile(join(dir, "left-behind.txt"), "x");
      await defaultCardFolder.remove(dir);
      expect(await readdir(root)).toEqual([]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
