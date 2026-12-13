import { describe, expect, it } from "vitest";
import { executeRun, REQUIRED_FORBIDDEN } from "../../scripts/sync-agent/runner.mjs";
import { claudeCodeExecutor, parseCliJson } from "../../scripts/sync-agent/backends/claudeCode.mjs";
// @ts-expect-error — codex.mjs ships no declaration file, like the tests that import it elsewhere.
import { codexExecutor } from "../../scripts/sync-agent/backends/codex.mjs";
import { seatFailureReason, redactKeys, REASON_MAX_CHARS } from "../../scripts/lib/seat-failure-reason.mjs";
import type { Envelope, GitState } from "../../scripts/sync-agent/runner.d.mts";

/**
 * A FAILED SEAT RUN SAYS WHAT FAILED (5 Dec 2026).
 *
 * Camille's 04:00 Executive Intelligence Report (tsk_m92tveasb0fckgtn) recorded its whole failure as
 * "exit 1": the Claude Code adapter chose stderr, else the parse failure, else the number — and the
 * CLI's own JSON, which names its error in `subtype`, was folded into a boolean and dropped. These
 * pin today's exact shape, the Codex twin, and the ladder's view (what the cloud stores).
 *
 * NOTHING HERE STARTS A CLI: the spawn is faked the way agentRunner.test.ts fakes it.
 */

const envelope = (over: Partial<Envelope> = {}): Envelope => ({
  run_id: "run_ei",
  task_id: "task_ei",
  backend_id: "bk_claude_code",
  envelope_id: "env_ei",
  approved: true,
  approval_receipt: "rcpt_ei",
  kind: "research",
  repo_path: "/Users/owner/GitHub/example",
  allowed_paths: ["**"],
  instruction: "Write this morning's Executive Intelligence Report.",
  instruction_origin: "owner",
  verification: [],
  forbidden_actions: [...REQUIRED_FORBIDDEN],
  allowed_kinds: ["research"],
  capabilities: ["agentic_coding"],
  credential_ref: "local:claude-code-session",
  max_seconds: 60,
  ...over,
});

const CLEAN: GitState = { head: "aaa", branch: "work", upstream: "bbb", dirty: false, changed_files: [] };
// Today's shape: exit 1, valid JSON naming its own error, no `result`, nothing on stderr.
const TODAY = JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, num_turns: 7, total_cost_usd: 0 });

const claudeRun = (stdout: string, code: number, stderr = "") =>
  claudeCodeExecutor(
    { envelope: envelope(), prompt: "p", sentinel: "s", forbidden: REQUIRED_FORBIDDEN, cwd: "/work" },
    { spawnImpl: fakeSpawn({ stdout, stderr, code }), readDelivers: async () => null },
  ) as Promise<any>;

describe("a failed seat run says what failed", () => {
  it("Claude Code, today's shape: the recorded error names the CLI's own error and the exit code, and is not 'exit 1'", async () => {
    const out = await claudeRun(TODAY, 1);
    expect(out.error).not.toBe("exit 1");
    expect(out.error).toContain("error_during_execution");
    expect(out.error).toContain("after 7 turns");
    expect(out.error).toContain("It wrote no deliverable");
    expect(out.error).toMatch(/\(exit 1\)$/);
  });

  it("parseCliJson keeps the CLI's own error name, and only when it is an error", () => {
    expect(parseCliJson(TODAY).error_name).toBe("error_during_execution");
    expect(parseCliJson(JSON.stringify({ subtype: "success", result: "ok" })).error_name).toBeNull();
  });

  it("Claude Code: the CLI's own words reach the reason, and stderr no longer hides a parse failure", async () => {
    const words = await claudeRun(JSON.stringify({ is_error: true, result: "API Error: 529 Overloaded" }), 1);
    expect(words.error).toContain("API Error: 529 Overloaded");
    const both = await claudeRun("Segmentation fault", 1, "panic in renderer");
    expect(both.error).toContain("panic in renderer");
    expect(both.error).toContain("stdout was not JSON");
  });

  it("Codex: the CLI's own words reach the reason; the benign stderr line never does", async () => {
    const run = (stdout: string, stderr: string, code: number) =>
      codexExecutor(
        { envelope: envelope({ backend_id: "bk_codex" }), prompt: "p", cwd: "/work" },
        { spawnImpl: fakeSpawn({ stdout, stderr, code }), readDelivers: async () => null },
      ) as Promise<any>;
    const said = await run("thinking…\nERROR: stream disconnected before completion", "", 1);
    expect(said.error).not.toBe("exit 1");
    expect(said.error).toContain("stream disconnected before completion");
    expect(said.error).toMatch(/\(exit 1\)$/);
    const benign = await run("", "ERROR: failed to refresh available models: unknown variant `max`", 1);
    expect(benign.error).not.toContain("refresh available models");
    expect(benign.error).toContain("stdout was empty");
  });

  it("Codex web run: a failed turn's own error text reaches the reason", async () => {
    const stream = [
      JSON.stringify({ type: "item.completed", item: { type: "web_search", query: "q" } }),
      JSON.stringify({ type: "turn.failed", error: { message: "stream error: unexpected status 503" } }),
    ].join("\n");
    const out = (await codexExecutor(
      { envelope: envelope({ backend_id: "bk_codex", web_tools: ["WebSearch"] } as Partial<Envelope>), prompt: "p", cwd: "/work" },
      { spawnImpl: fakeSpawn({ stdout: stream, code: 1 }), readDelivers: async () => null },
    )) as any;
    expect(out.error).toContain("unexpected status 503");
  });

  it("the ladder's view: executeRun carries the sentence into the packet the cloud stores", async () => {
    const out = await executeRun(envelope(), {
      execute: (input) => claudeCodeExecutor(input, { spawnImpl: fakeSpawn({ stdout: TODAY, code: 1 }), readDelivers: async () => null }),
      gitProbe: async () => CLEAN,
    });
    expect(out.status).toBe("failed");
    expect(out.error).toContain("error_during_execution");
    expect(out.error).not.toBe("exit 1");
  });

  it("a complete delivery still records no error (9 Sep 2026)", async () => {
    const out = (await claudeCodeExecutor(
      { envelope: envelope(), prompt: "p", sentinel: "s", forbidden: REQUIRED_FORBIDDEN, cwd: "/work" },
      { spawnImpl: fakeSpawn({ stdout: TODAY, code: 1 }), readDelivers: async () => JSON.stringify({ status: "complete", sections: [] }) },
    )) as any;
    expect(out.error).toBeNull();
  });

  it("the seam: never a bare number, keys redacted, bounded, exit code last", () => {
    expect(seatFailureReason({ seat: "Codex", exit_code: 1 })).toBe("Codex failed. It left no words, no error name and nothing on stderr. (exit 1)");
    const key = "sk-ant-api03-PLANTEDTESTKEYplantedtestkey0000";
    expect(seatFailureReason({ seat: "Claude Code", exit_code: 1, stderr: `auth failed ${key}` })).not.toContain(key);
    expect(redactKeys("Authorization: Bearer abcdefghijklmnopqrstuvwxyz")).toBe("Authorization: Bearer [redacted]");
    const long = seatFailureReason({ seat: "Claude Code", exit_code: 2, cli_words: "x".repeat(5000), stderr: "y".repeat(5000), spawn_error: "z".repeat(5000) });
    expect(long.length).toBeLessThanOrEqual(REASON_MAX_CHARS);
    expect(long).toMatch(/\(exit 2\)$/);
  });
});

function fakeSpawn({ stdout = "", stderr = "", code = 0 }: { stdout?: string; stderr?: string; code?: number }) {
  return (_bin?: string, _args?: string[], _opts?: unknown) => {
    const stream = (text: string) => ({
      on(event: string, cb: (chunk: string) => void) { if (event === "data" && text) queueMicrotask(() => cb(text)); return this; },
    });
    return {
      stdout: stream(stdout),
      stderr: stream(stderr),
      stdin: { end(_v?: string) { return true; } },
      kill() { return true; },
      on(event: string, cb: (...a: any[]) => void) {
        if (event === "close") setTimeout(() => cb(code), 1);
        return this;
      },
    };
  };
}
