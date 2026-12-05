/**
 * THE AI-ANSWER CHECK ON A CLAUDE-OUT DAY (her model plan, 4 Dec 2026). Only a Claude session can do this read (the
 * openseo plugin, its nine-tool read-only lock and the result hook load only there), so when Claude is out of usage the
 * run ends NAMED WAIT [CLAUDE_OUT], exit 75: duty-run records nothing and the next daily tick retries. Never 0, never
 * red, and the capped API credit is never used for it. These run the REAL scripts/ops/ai-visibility.sh with a fake
 * ai-run and a fake `npm` (the vault step); the session streams are the real stream-json shapes.
 */
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { claudeOutNotice, claudeOutLine } from "../scripts/ops/ai-visibility-report.mjs";

const INIT = JSON.stringify({ type: "system", subtype: "init", model: "claude-opus-5", tools: Array.from({ length: 40 }, (_, i) => `mcp__plugin_openseo_openseo__tool_${i}`) });
const LIMIT = "You've hit your weekly limit · resets 7am (America/Chicago) · out of usage credits";
const limitStream = [INIT, JSON.stringify({ type: "result", subtype: "success", is_error: true, result: LIMIT, num_turns: 1, usage: { input_tokens: 0, output_tokens: 0 } })].join("\n");
const openseoCall = JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__plugin_openseo_openseo__whoami", input: {} }] } });
const openseoOk = JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "{\"credits\":100}" }] } });

function runCheck(stream: string, { rc = 1 }: { rc?: number } = {}) {
  const home = mkdtempSync(join(tmpdir(), "aiv-out-"));
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const w = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  writeFileSync(join(home, "stream.jsonl"), stream);
  // The vault step: only `context` is expected before the session; it writes the two files the script checks.
  w("npm", `while [ "$1" != "--" ] && [ $# -gt 0 ]; do shift; done; shift
[ "$3" = context ] || { echo "fake npm: unexpected $*" >&2; exit 2; }
echo "## SITES" > "$4"; echo '{}' > "$5"; exit 0`);
  w("ai-run", `out=""; while [ $# -gt 0 ]; do case "$1" in --out) out="$2"; shift 2;; --) shift; break;; *) shift;; esac; done
echo "no_credit=\${AI_RUN_NO_CREDIT:-}" >> "$HOME/ai-run-calls.log"
cat "$HOME/stream.jsonl" > "$out"; exit ${rc}`);
  const repoRoot = process.cwd();
  const r = spawnSync("/bin/bash", [join(repoRoot, "scripts/ops/ai-visibility.sh")], {
    env: { ...(process.env as Record<string, string>), HOME: home, PATH: `${bin}:${process.env.PATH}`, BOSS_OS_REPO: repoRoot, AI_RUN_BIN: join(bin, "ai-run") },
    encoding: "utf8", timeout: 60000,
  });
  return { rc: r.status, stdout: r.stdout, out: `${r.stdout}${r.stderr}`, calls: readFileSync(join(home, "ai-run-calls.log"), "utf8") };
}

describe("ai-visibility.sh: a Claude-out day is a named wait the next tick retries", () => {
  it("Claude's own limit notice as the whole session: NAMED WAIT [CLAUDE_OUT] on its own line, exit 75, no OUTPUT row, API credit off", () => {
    const { rc, stdout, out, calls } = runCheck(limitStream);
    expect(rc, out).toBe(75);
    expect(stdout).toMatch(/^NAMED WAIT \[CLAUDE_OUT\] .*\(resets 7am \(America\/Chicago\)\); the next daily tick retries it/m);
    expect(out).not.toMatch(/AI_USAGE_EXHAUSTED|AI_VISIBILITY_DID_NOT_COMPLETE|^OUTPUT /m);
    expect(calls.trim()).toBe("no_credit=1");
  }, 60000);

  it("ai-run's own [CLAUDE_LIMIT] stop (exit 76) is the same wait", () => {
    const stream = `${LIMIT}\nNAMED STOP [CLAUDE_LIMIT] resets 7am (America/Chicago) — the work waits for the reset; no Codex or free fallback.`;
    const { rc, stdout, out } = runCheck(stream, { rc: 76 });
    expect(rc, out).toBe(75);
    expect(stdout).toMatch(/^NAMED WAIT \[CLAUDE_OUT\] .*\(resets 7am \(America\/Chicago\)\)/m);
  }, 60000);

  it("a session that never finished for another reason stays a red run (exit 9), never a wait", () => {
    const stream = [INIT, JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: true, result: "", num_turns: 120, usage: { input_tokens: 5, output_tokens: 5 } })].join("\n");
    const { rc, out } = runCheck(stream);
    expect(rc, out).toBe(9);
    expect(out).not.toMatch(/NAMED WAIT/);
  }, 60000);
});

describe("claudeOutNotice reads the stream, never the model's words", () => {
  it("only a short notice with no OpenSEO call counts", () => {
    expect(claudeOutNotice(limitStream)).toBe(LIMIT);
    // The model quoting a limit after reaching OpenSEO is not Claude being out.
    const quoted = [INIT, openseoCall, openseoOk, JSON.stringify({ type: "result", result: "Note: you've hit your weekly limit on prompts in OpenSEO.", usage: {} })].join("\n");
    expect(claudeOutNotice(quoted)).toBeNull();
    // A long answer that mentions a limit is not the notice.
    expect(claudeOutNotice([INIT, JSON.stringify({ type: "result", result: `${"x ".repeat(400)} you've hit your weekly limit` })].join("\n"))).toBeNull();
    expect(claudeOutLine("no reset here")).toMatch(/^NAMED WAIT \[CLAUDE_OUT\] .* out of usage; the next daily tick/);
  });
});
