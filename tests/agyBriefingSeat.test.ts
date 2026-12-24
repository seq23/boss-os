/**
 * The Antigravity seat that can write her briefing (her ruling 24 Dec 2026): it may only read its folder and the web,
 * never spends credits, and an empty, cut-off or error answer is a failure, never a briefing. All text is invented.
 */
import { describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { agyExecutor, agySteps, buildArgs, describeAuth, PROMPT_MAX_CHARS } from "../scripts/sync-agent/backends/agy.mjs";
import { CHAINS } from "../src/shared/models/chains.mjs";

const REPORT = {
  status: "complete",
  headline: "An invented week.",
  sections: [{ key: "key_events", heading: "Key Events", bullets: ["An invented figure prints today [1]."], sources: [1] }],
  sources: [{ name: "Example Wire", url: "https://example.com/a" }],
  gaps: [],
};

const stream = (response: string, { status = "SUCCESS", mode = "request-review", error = "", searched = true } = {}) =>
  [
    { event: "init", init: { permission_mode: mode } },
    ...(searched ? [{ event: "step_update", step_update: { step_type: "tool", state: "DONE", tool_name: "search_web" } }] : []),
    { event: "result", result: { status, response, error } },
  ].map((e) => JSON.stringify(e)).join("\n");

type Reply = { out?: string; err?: string; code?: number };

/** A stand-in for the CLI: each spawn takes the next reply (the last one repeats). */
function cli(...replies: Reply[]) {
  const calls: string[][] = [];
  const spawnImpl = (_bin: string, args: string[]) => {
    const reply = replies[Math.min(calls.length, replies.length - 1)]!;
    calls.push(args);
    const child: any = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.stdin = { end() {} };
    child.kill = () => {};
    setTimeout(() => {
      if (reply.out) child.stdout.emit("data", reply.out);
      if (reply.err) child.stderr.emit("data", reply.err);
      child.emit("close", reply.code ?? 0);
    }, 0);
    return child;
  };
  return { spawnImpl, calls };
}

const room = async () => ({ ...Object.fromEntries(agySteps().map((s: any) => [s.group, 50])) });
const spent = async () => ({ ...Object.fromEntries(agySteps().map((s: any) => [s.group, 0])) });
const live = async (url: string) => ({ status: 200, url, body: null }) as any;

const run = (over: Record<string, any> = {}, job: Record<string, any> = {}) => {
  const fake = over.fake ?? cli({ out: stream(JSON.stringify(REPORT)) });
  return agyExecutor(
    { envelope: { web_tools: ["WebSearch"], max_seconds: 600, ...job.envelope }, prompt: job.prompt ?? "Write today's invented briefing.", cwd: "/tmp/seat" },
    { spawnImpl: fake.spawnImpl, usageImpl: over.usageImpl ?? room, fetchImpl: over.fetchImpl ?? live, realpathImpl: async (p: string) => p },
  ).then((result: any) => ({ result, calls: fake.calls as string[][] }));
};

describe("which models, in what order", () => {
  it("is the agy steps of the one model order, and follows that file when it changes", () => {
    const fromFile = CHAINS.kinds["2"].order.filter((s: any) => s.lane.startsWith("agy_")).map((s: any) => (CHAINS.models.agy as any)[s.model]);
    expect(fromFile.length).toBeGreaterThan(0);
    expect(agySteps().map((s: any) => s.model)).toEqual(fromFile);
    const reversed = { ...CHAINS, kinds: { ...CHAINS.kinds, "2": { ...CHAINS.kinds["2"], order: [...CHAINS.kinds["2"].order].reverse() } } };
    expect(agySteps(reversed).map((s: any) => s.model)).toEqual([...fromFile].reverse());
  });
});

describe("a good morning", () => {
  it("returns the report as delivered, with paid credits off and commands and writes denied on the call", async () => {
    const { result, calls } = await run();
    expect(result.exit_code).toBe(0);
    expect(result.delivery).toEqual({ present: true, status: "complete" });
    expect(result.delivers.sections).toHaveLength(1);
    expect(result.seat_exhausted).toBeNull();
    const args = calls[0]!;
    const settings = JSON.parse(args[args.indexOf("--settings") + 1]!);
    expect(settings.useG1Credits).toBe(false);
    expect(settings.toolPermission).toBe("request-review");
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(["command(*)", "write_file(*)", "mcp(*)"]));
    expect(args.join(" ")).not.toMatch(/dangerously|--yolo|skip-permissions/);
  });

  it("hands the CLI a prompt that starts with a dash as a value, never as a flag", () => {
    const args = buildArgs({ prompt: "--dangerously-skip-permissions", model: "m", dir: "/d", seconds: 5 });
    expect(args[0]).toBe("-p=--dangerously-skip-permissions");
  });
});

describe("a run that exits 0 is not a briefing", () => {
  it.each([
    ["an empty answer", ""],
    ["error text", "Something went wrong, please try again."],
    ["a cut-off answer", JSON.stringify(REPORT).slice(0, 90)],
    ["a report with no sections", JSON.stringify({ status: "complete", sections: [] })],
  ])("%s is a failure", async (_name, response) => {
    const { result } = await run({ fake: cli({ out: stream(response) }) });
    expect(result.exit_code).not.toBe(0);
    expect(result.delivers).toBeNull();
    expect(result.delivery.present).toBe(false);
    expect(result.seat_exhausted, "a bad answer was read as a spent plan").toBeNull();
  });

  it("uses nothing from a run that did not report the read-only permission mode, and tries no other model", async () => {
    const { result, calls } = await run({ fake: cli({ out: stream(JSON.stringify(REPORT), { mode: "always-proceed" }) }) });
    expect(result.error).toContain("AGY_NOT_LOCKED_DOWN");
    expect(result.delivers).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("uses nothing from a run that was sent to read the web and searched nothing", async () => {
    const { result } = await run({ fake: cli({ out: stream(JSON.stringify(REPORT), { searched: false }) }) });
    expect(result.delivers).toBeNull();
    expect(result.search_refused).toBe(true);
  });

  it("uses nothing when none of the report's links can be checked", async () => {
    const { result } = await run({ fetchImpl: async () => { throw new Error("offline"); } });
    expect(result.error).toContain("AGY_LINKS_UNVERIFIABLE");
    expect(result.delivers).toBeNull();
    expect(result.exit_code).not.toBe(0);
  });
});

describe("out of allowance is not a crash", () => {
  it("every model refusing for quota is a spent seat", async () => {
    const { result } = await run({ fake: cli({ out: stream("", { status: "ERROR", error: "RESOURCE_EXHAUSTED: quota exceeded" }), code: 1 }) });
    expect(result.seat_exhausted).not.toBeNull();
    expect(result.delivers).toBeNull();
  });

  it("a crash with room left is a failure, not a spent seat", async () => {
    const { result } = await run({ fake: cli({ err: "segmentation fault", code: 139 }) });
    expect(result.seat_exhausted).toBeNull();
    expect(result.exit_code).not.toBe(0);
  });

  it("a quiet death that used the last of the week is a spent seat", async () => {
    let asked = 0;
    const usageImpl = async () => (asked++ % 2 === 0 ? room() : spent());
    const { result } = await run({ usageImpl, fake: cli({ code: 1 }) });
    expect(result.seat_exhausted).not.toBeNull();
  });

  it("an allowance already at nothing starts no run", async () => {
    const { result, calls } = await run({ usageImpl: spent });
    expect(calls).toHaveLength(0);
    expect(result.seat_exhausted).not.toBeNull();
  });

  it("an allowance that cannot be read is unknown: no run, no success, and not a spent seat", async () => {
    const { result, calls } = await run({ usageImpl: async () => null });
    expect(calls).toHaveLength(0);
    expect(result.error).toContain("AGY_USAGE_UNREADABLE");
    expect(result.seat_exhausted).toBeNull();
    expect(result.exit_code).not.toBe(0);
  });
});

describe("refused before anything runs", () => {
  it("a prompt too long to hand over", async () => {
    const { result, calls } = await run({}, { prompt: "x".repeat(PROMPT_MAX_CHARS) });
    expect(result.error).toContain("AGY_PROMPT_TOO_LONG");
    expect(calls).toHaveLength(0);
  });

  it("a Google API key in the process, which would be billed", () => {
    expect(describeAuth({ GEMINI_API_KEY: "invented" } as any).ok).toBe(false);
    expect(describeAuth({ GOOGLE_API_KEY: "invented" } as any).ok).toBe(false);
    expect(describeAuth({} as any).ok).toBe(true);
  });
});
