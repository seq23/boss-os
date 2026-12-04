// Noelle's model plan when Claude is out (4 Dec 2026). On 1 Dec both runs died on Claude's weekly limit with 0
// tokens used and were logged as HANDOFF_NOT_WRITTEN: `--output-format json` wrapped the notice in a long JSON line,
// ai-run's short-output check missed it, and nothing else was tried. These tests run the real lane
// (scripts/ops/lib/noelle-fallback.sh) against a stub ai-run, and the real finish on the 1 Dec session's shape.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script, no types
import { endVerdict, finish, sessionLimit } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs script, no types
import { wakeMemory } from "../scripts/ops/lib/noelle-memory.mjs";

const REPO = resolve(__dirname, "..");
const LIB = join(REPO, "scripts/ops/lib/noelle-fallback.sh");

// The 1 Dec 2026 session.log, shape for shape (17:08 run): one JSON line, 0 tokens, Claude's notice as the result.
const LIMITED = JSON.stringify({
  type: "result", subtype: "success", is_error: true, duration_api_ms: 0, num_turns: 1, total_cost_usd: 0,
  result: "You've hit your weekly limit · resets Dec 4 at 7am (America/Chicago) · out of usage credits",
  usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 }, terminal_reason: "api_error",
  session_id: "8da0a580-2aa6-46cb-82d5-e7a1925ddf4a", permission_denials: [], modelUsage: {},
});
const WORKED = JSON.stringify({ type: "result", subtype: "success", is_error: false, num_turns: 41, result: "Queued 7 P&P posts and fixed the pin drip. Your weekly limit question: none.\nOUTPUT: 2 done - 7 posts queued, drip fixed" });

function lane({ log, rc = 1, stubRc = 0 }: { log: string; rc?: number; stubRc?: number }) {
  const dir = mkdtempSync(join(tmpdir(), "noelle-fb-"));
  const work = join(dir, "run"); const home = join(dir, "home");
  mkdirSync(work); mkdirSync(home);
  writeFileSync(join(work, "persona-full.md"), "# You are Noelle (TEST persona)\n");
  writeFileSync(join(work, "session.log"), log);
  const stub = join(dir, "ai-run");
  writeFileSync(stub, `#!/bin/bash
out=""; prev=""; for a in "$@"; do [ "$prev" = "--out" ] && out="$a"; prev="$a"; done
{ echo "ARGS $*"; echo "NO_CLAUDE_FALLBACK=\${AI_RUN_NO_CLAUDE_FALLBACK:-}"; echo "CLAUDE_ARGS=\${AI_RUN_CLAUDE_ARGS:-}"; echo "ADD_DIRS=\${AI_RUN_ADD_DIRS:-}"; echo "CODEX_BIN=\${AI_RUN_CODEX_BIN:-}"; echo "CODEX_SETTINGS=\${NOELLE_CODEX_SETTINGS:-}"; echo "STDIN"; cat; } > "${dir}/stub-called"
[ "${stubRc}" -eq 0 ] && printf 'Wrote 3 P&P January posts in my clone.\\nOUTPUT: 3 done - 3 posts committed on noelle/jan\\n' > "$out"
exit ${stubRc}
`);
  chmodSync(stub, 0o755);
  const sock = join(dir, "broker.sock"); writeFileSync(sock, "");
  const script = `say() { echo "$*"; }
sleep 60 & BROKER_PID=$!
source "${LIB}"
RC=${rc}; SESSION_LOG="${work}/session.log"; REPO="${REPO}"; WORK="${work}"; NHOME="${home}"; NTMP="${work}/tmp"; RUN_LOG="${dir}/run.log"
KICK="This is your daily run."; CLAUDE_LOCK="--permission-mode dontAsk --setting-sources= --settings /x/settings.json"; AI_RUN="${stub}"; BROKER_SOCK="${sock}"; SETTINGS="${work}/settings.json"; FINISH_MODE=""
noelle_codex_lane
echo "SESSION_LOG=$SESSION_LOG"; echo "RC=$RC"; echo "FINISH_MODE=$FINISH_MODE"
sleep 0.3; kill -0 "$BROKER_PID" 2>/dev/null && echo BROKER=alive || echo BROKER=gone; kill "$BROKER_PID" 2>/dev/null; true`;
  const r = spawnSync("bash", ["-c", script], { encoding: "utf8" });
  const brokerAlive = /^BROKER=alive$/m.test(r.stdout);
  const called = existsSync(join(dir, "stub-called")) ? readFileSync(join(dir, "stub-called"), "utf8") : "";
  return { out: r.stdout + r.stderr, called, work, home, sockGone: !existsSync(sock), brokerAlive };
}

describe("Claude out of usage: her model plan's next lane runs, and the limit is named", () => {
  it("the 1 Dec session (rc 1, notice inside JSON) goes on on Codex, offline and with her broker stopped", () => {
    const r = lane({ log: LIMITED, rc: 1 });
    expect(r.out).toMatch(/NAMED STOP \[CLAUDE_LIMIT\] You've hit your weekly limit · resets Dec 4/);
    expect(r.called).toMatch(/^ARGS --role worker --routine --cwd \S+ --out \S+session-codex\.log$/m);
    expect(r.called).not.toMatch(/--network/); // no network: nothing she reads on Codex can leave this lane
    expect(r.called).toMatch(/^NO_CLAUDE_FALLBACK=1$/m); // Codex alone: Antigravity cannot honour her sandbox
    expect(r.called).toContain(`ADD_DIRS=${r.home}`);
    // Her walls (#676 private-data review): Codex runs through noelle-codex.mjs on a profile built from her settings.
    expect(r.called).toMatch(/^CODEX_BIN=\S+\/scripts\/ops\/lib\/noelle-codex\.mjs$/m);
    expect(r.called).toContain(`CODEX_SETTINGS=${r.work}/settings.json`);
    expect(r.called).toContain("read only ~/Work/noelle and this run folder");
    expect(r.called).toContain("goes to OpenAI's model");
    expect(r.called).toMatch(/^CLAUDE_ARGS=--permission-mode dontAsk --setting-sources= --settings \/x\/settings\.json$/m);
    expect(r.called).toContain("# You are Noelle (TEST persona)");
    expect(r.called).toContain("no network and no broker");
    expect(r.sockGone).toBe(true);
    expect(r.brokerAlive).toBe(false);
    expect(r.out).toContain(`SESSION_LOG=${r.work}/session-codex.log`);
    expect(r.out).toMatch(/^RC=0$/m);
    expect(r.out).toMatch(/^FINISH_MODE=codex-lane$/m);
  });
  it("ai-run's own exit 76 takes the same lane", () => {
    const r = lane({ log: "", rc: 76 });
    expect(r.out).toMatch(/NAMED STOP \[CLAUDE_LIMIT\] ai-run exit 76/);
    expect(r.called).toMatch(/^ARGS --role worker/m);
  });
  it("Codex out too: the usage-limited finish, her Claude log kept, never a done run", () => {
    const r = lane({ log: LIMITED, rc: 1, stubRc: 75 });
    expect(r.out).toMatch(/^FINISH_MODE=usage-limited$/m);
    expect(r.out).toContain(`SESSION_LOG=${r.work}/session.log`);
    expect(r.out).toMatch(/^RC=1$/m);
  });
  it("a real Claude session never starts the Codex lane, even when its words mention a limit", () => {
    const r = lane({ log: WORKED, rc: 0 });
    expect(r.called).toBe("");
    expect(r.brokerAlive).toBe(true);
    expect(r.out).toContain(`SESSION_LOG=${r.work}/session.log`);
  });
});

describe("the finish names the limit, never the handoff", () => {
  it("sessionLimit reads Claude's notice from the JSON result, and nothing from real work", () => {
    expect(sessionLimit(LIMITED)).toMatch(/^You've hit your weekly limit/);
    expect(sessionLimit(WORKED)).toBe("");
    expect(sessionLimit("")).toBe("");
  });
  it("endVerdict on the 1 Dec log is CLAUDE_LIMIT with Claude's own words", () => {
    expect(endVerdict({ log: LIMITED })).toMatchObject({ ok: false, code: "CLAUDE_LIMIT", line: expect.stringMatching(/out of usage: You've hit your weekly limit/) });
  });
  it("finish on the 1 Dec log reports CLAUDE_LIMIT, not HANDOFF_NOT_WRITTEN (the session never started, so it wrote nothing)", async () => {
    const home = mkdtempSync(join(tmpdir(), "noelle-fb-finish-"));
    writeFileSync(join(home, "owner-notes.md"), "## 2026-12-01\nFixture");
    mkdirSync(join(home, "notes"));
    const runId = "noelle-fixture-limit-1";
    const wake = { ...wakeMemory(home), runId };
    const sent: unknown[] = [];
    const api = async (_m: string, p: string, body: unknown) => { sent.push([p, body]); return {}; };
    const v = await finish({ dir: home, home, log: LIMITED, api, slot: "17:08", kind: "daily", runId, wake, tries: 2 });
    expect(v).toMatchObject({ ok: false, code: "CLAUDE_LIMIT" });
    expect(JSON.stringify(sent)).toContain("CLAUDE_LIMIT");
    expect(JSON.stringify(sent)).not.toContain("HANDOFF_NOT_WRITTEN");
  });
  it("the Codex lane's answer is judged like any run: its OUTPUT line makes it a done run, 0 done stays stopped", () => {
    expect(endVerdict({ log: "Wrote 3 posts.\nOUTPUT: 3 done - 3 posts committed on noelle/jan\n", plain: true })).toMatchObject({ ok: true, line: expect.stringMatching(/^OUTPUT: 3 done/) });
    expect(endVerdict({ log: "Nothing.\nOUTPUT: 0 done - nothing\n", plain: true })).toMatchObject({ ok: false, code: "NOTHING_DONE" });
    expect(endVerdict({ log: "Wrote 3 posts.\nOUTPUT: 3 done\n" })).toMatchObject({ ok: false, code: "NO_CLAUDE_RESULT" }); // plain text is judged only from the Codex lane
  });
});

describe("her launcher takes the lane", () => {
  it("noelle.sh sources the lane and runs it after her Claude session and before the finish judges the run", () => {
    const sh = readFileSync(join(REPO, "scripts/ops/noelle.sh"), "utf8");
    expect(sh).toMatch(/^source .*\/lib\/noelle-fallback\.sh"$/m);
    const session = sh.indexOf('"$AI_RUN" --role "$ROLE"');
    const laneAt = sh.search(/^noelle_codex_lane\b/m);
    const finishAt = sh.indexOf('step finish "$WORK" "$SESSION_LOG"');
    expect(session).toBeGreaterThan(0);
    expect(laneAt).toBeGreaterThan(session);
    expect(finishAt).toBeGreaterThan(laneAt);
  });
});

describe("the lane is one of her guard files", () => {
  it("an agent branch that changes lib/noelle-fallback.sh (say, to give the Codex lane the network) is refused like noelle.sh", async () => {
    const { protectedChiefPath, chiefSignoff } = await import("../scripts/ops/simone/chief-signoff.mjs");
    expect(protectedChiefPath("scripts/ops/lib/noelle-fallback.sh")).toBe(true);
    expect(protectedChiefPath("scripts/ops/lib/noelle-codex.mjs")).toBe(true); // her Codex walls
    expect(chiefSignoff({ head: "a".repeat(40), branch: "noelle/lane", paths: ["scripts/ops/lib/noelle-fallback.sh"], messages: ["Open the lane"], body: "", comments: [] })).toBe("PROTECTED_PATH");
  });
});
