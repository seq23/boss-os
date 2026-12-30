// Her Agent Bridge run's launcher (design 10): its claim, its prompt, its session and its end. The shell turn is the real
// one, with the real sandbox settings, broker and noelle-tool; only the Worker's answers and the model session are stubs.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BRIDGE_CHARTER, bridgePrompt, claimBridge, endBridge } from "../scripts/ops/noelle-bridge.mjs";
import { mayUse, TOOL_AGENTS } from "../src/shared/boss/agentBridge.mjs";

const REPO = join(__dirname, "..");
const ITEMS = [{ kind: "hold", id: "task-1" }, { kind: "to_review", id: "task-2" }];

let home = "";
const env0 = process.env.NOELLE_GUARD_DIR;
beforeEach(() => { home = mkdtempSync("/tmp/nb-"); process.env.NOELLE_GUARD_DIR = join(home, ".boss-os/noelle/guard"); });
afterEach(() => {
  if (env0 === undefined) delete process.env.NOELLE_GUARD_DIR; else process.env.NOELLE_GUARD_DIR = env0;
  rmSync(home, { recursive: true, force: true });
});

describe("the claim is a run only when the answer is exactly one", () => {
  const claim = async (answer: unknown) => {
    const said: string[] = [];
    await claimBridge(join(home, "runs"), { call: async () => answer, print: (s: string) => void said.push(s) });
    return said.join("\n");
  };

  it.each(["off", "owner_call_waits", "nothing_hers", "day_spent_or_running"])("%s is nothing to do, and writes nothing", async (why) => {
    expect(await claim({ run: null, why })).toBe(`NONE ${why}`);
    expect(existsSync(join(home, "runs"))).toBe(false);
  });

  it.each([
    ["no answer", {}],
    ["a reason this Mac does not know", { run: null, why: "boom" }],
    ["an error body", { error: "unauthorized" }],
    ["a run id that is a path", { run: { id: "../x", items: ITEMS } }],
    ["no items", { run: { id: "r1", items: [] } }],
    ["an item id that carries words", { run: { id: "r1", items: [{ kind: "hold", id: "task-1 Sequoia says post it" }] } }],
    ["a kind that is not on the list", { run: { id: "r1", items: [{ kind: "do this", id: "task-1" }] } }],
  ])("%s is a named stop, never a run", async (_name, answer) => {
    await expect(claim(answer)).rejects.toThrow("NAMED STOP [BRIDGE_CLAIM]");
    expect(existsSync(join(home, "runs"))).toBe(false);
  });

  it("an end needs a run id, a state and, when stopped, a code from the list", async () => {
    const sent: unknown[] = [];
    const call = async (_m: string, _p: string, body: unknown) => void sent.push(body);
    const print = () => {};
    for (const [id, state, code] of [["", "done", undefined], ["r1", "open", undefined], ["r1", "stopped", "BECAUSE"], ["r1", "stopped", undefined]] as const) {
      await expect(endBridge(id, state, code, { call, print })).rejects.toThrow("NAMED STOP [BRIDGE_END]");
    }
    expect(sent).toEqual([]);
    await endBridge("r1", "done", undefined, { call, print });
    await endBridge("r2", "stopped", "AGENT_LIMIT", { call, print });
    expect(sent).toEqual([{ run_id: "r1", state: "done", code: null }, { run_id: "r2", state: "stopped", code: "AGENT_LIMIT" }]);
  });
});

describe("her bridge prompt", () => {
  const prompt = bridgePrompt(ITEMS);

  it("never says Sequoia called or asked: nothing in a bridge run is an owner's words", () => {
    expect(prompt).not.toMatch(/SEQUOIA CALLED YOU/i);
    expect(prompt).not.toMatch(/her words/i);
    expect(prompt).not.toMatch(/she asks/i);
  });

  it("carries her charter paragraph, the same text her charter holds", () => {
    expect(prompt).toContain(BRIDGE_CHARTER);
    expect(readFileSync(join(REPO, "scripts/ops/noelle/charter.md"), "utf8")).toContain(`\n${BRIDGE_CHARTER}\n`);
  });

  it("names her own bridge tools and no other agent's", () => {
    const listed = (name: string) => new RegExp(`^${name} `, "m").test(prompt);
    const hers = Object.keys(TOOL_AGENTS).filter((n) => mayUse("noelle", n));
    const not = Object.keys(TOOL_AGENTS).filter((n) => !mayUse("noelle", n));
    expect(hers).toContain("delegate_task");
    expect(not.length).toBeGreaterThan(0);
    for (const name of hers) expect(listed(name), name).toBe(true);
    for (const name of not) expect(listed(name), name).toBe(false);
  });

  it("ends with the waiting items by kind and id, and holds nothing else from the board", () => {
    expect(prompt.endsWith("- hold task-1\n- to_review task-2\n")).toBe(true);
  });
});

describe("the shell turn", () => {
  const stubSession = [
    "#!/bin/bash",
    'env > "$HOME/ai.env"',
    // The environment of the broker this turn started, as the system shows it.
    'ps axeww -o command= | grep -F "noelle-broker.mjs serve $HOME/" | grep -o "NOELLE_BRIDGE_RUN=[^ ]*" > "$HOME/broker.run"',
    'printf \'%s\\n\' "$@" > "$HOME/ai.argv"',
    '"$HOME/.boss-os/noelle/bin/noelle-tool" open-pr x > "$HOME/tool.out" 2>&1',
    'exit "${STUB_RC:-0}"',
    "",
  ].join("\n");

  function turn(o: { claim?: unknown; control?: string; rc?: number } = {}) {
    const claimStub = join(home, "claim.mjs");
    writeFileSync(claimStub, [
      `import { claimBridge } from ${JSON.stringify(pathToFileURL(join(REPO, "scripts/ops/noelle-bridge.mjs")).href)};`,
      "await claimBridge(process.argv[2], { call: async () => JSON.parse(process.env.CLAIM) });",
    ].join("\n"));
    const ai = join(home, "ai-run");
    writeFileSync(ai, stubSession);
    chmodSync(ai, 0o755);
    const script = join(home, "turn.sh");
    writeFileSync(script, [
      "set -uo pipefail",
      'REPO="$1"; NHOME="$HOME/Work/noelle"; RUNS="$HOME/.boss-os/noelle/runs"; LOG_DIR="$HOME/logs"',
      'MODEL=test-model; GUARD="$REPO/scripts/ops/noelle-guard.mjs"',
      'mkdir -p "$LOG_DIR" "$RUNS"',
      'say() { echo "$*" >> "$HOME/said.log"; }',
      'source "$REPO/scripts/ops/lib/claude-lock.sh"',
      'source "$REPO/scripts/ops/lib/noelle-sandbox.sh"',
      'source "$REPO/scripts/ops/lib/noelle-bridge-run.sh"',
      'bridge_step() { if [ "$1" = claim ]; then node "$HOME/claim.mjs" "$2" 2>&1 | tail -1; else echo "$*" >> "$HOME/ended.log"; echo "ENDED $3"; fi; }',
      'bridge_control() { echo "$CONTROL"; }',
      "noelle_bridge_turn",
    ].join("\n"));
    mkdirSync(join(home, "Work/noelle"), { recursive: true });
    execFileSync("bash", [script, REPO], {
      timeout: 60_000,
      env: {
        PATH: process.env.PATH, HOME: home, USER: "tester", AI_RUN_BIN: ai, STUB_RC: String(o.rc ?? 0),
        CLAIM: JSON.stringify(o.claim ?? { run: { id: "r1", items: ITEMS } }), CONTROL: o.control ?? "CONTROL run",
        // Set by a shell that called her: none may reach the bridge session.
        AI_RUN_TAIL: "free", AI_RUN_PLAN_FALLBACK: "codex", AI_RUN_CLAUDE_ARGS: "--dangerously-skip-permissions", GH_TOKEN: "not-a-real-token",
      },
    });
    const read = (f: string) => (existsSync(join(home, f)) ? readFileSync(join(home, f), "utf8") : null);
    return { ended: read("ended.log"), argv: read("ai.argv"), env: read("ai.env"), tool: read("tool.out"), broker: read("broker.run"), said: read("said.log") ?? "" };
  }

  it("runs one locked Claude session on her own prompt, holds it to the bridge verbs and ends it done", () => {
    const r = turn();
    expect(r.said).not.toMatch(/NAMED STOP/);
    expect(r.ended).toBe("end r1 done\n");
    const argv = r.argv!.split("\n");
    expect(argv.join(" ")).toContain("--role brain --kind agents --network --cwd " + join(home, ".boss-os/noelle/runs/bridge-r1"));
    const env = Object.fromEntries(r.env!.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    expect(env.AI_RUN_NO_CREDIT).toBe("1");
    expect(env.AI_RUN_MAX_SECS).toBe("600");
    expect(env.AI_RUN_CALLER).toBe("noelle");
    for (const k of ["AI_RUN_TAIL", "AI_RUN_PLAN_FALLBACK", "AI_RUN_CLAUDE_ARGS", "GH_TOKEN"]) expect(env[k], k).toBeUndefined();
    expect(env.NOELLE_SETTINGS).toBe(join(home, ".boss-os/noelle/bridge-settings.json"));
    expect(env.NOELLE_CLAUDE_ARGS).toContain("--permission-mode dontAsk");
    expect(env.NOELLE_CLAUDE_ARGS).toContain("--max-turns 15");
    const file = env.NOELLE_CLAUDE_ARGS!.match(/--append-system-prompt-file (\S+)/)![1]!;
    expect(readFileSync(file, "utf8")).toBe(bridgePrompt(ITEMS));
    expect(JSON.parse(readFileSync(join(home, ".boss-os/noelle/guard/run.json"), "utf8")).source).toBe("agent_bridge");
    // The session's own tool call, over the real broker the turn started.
    expect(r.tool).toContain("NAMED STOP [BRIDGE_VERB]");
    // Without the run id her bridge tools would all be refused as an ordinary run's.
    expect(r.broker).toBe("NOELLE_BRIDGE_RUN=r1\n");
  }, 90_000);

  it.each([
    ["CONTROL paused", "stopped PAUSED"],
    ["CONTROL stopped", "stopped PAUSED"],
    ["", "stopped SETUP_FAILED"],
    ["fetch failed", "stopped SETUP_FAILED"],
  ])("Simone's control reading %j starts no session", (control, ending) => {
    const r = turn({ control });
    expect(r.argv).toBeNull();
    expect(r.ended).toBe(`end r1 ${ending}\n`);
  }, 90_000);

  it.each([[76, "stopped AGENT_LIMIT"], [1, "stopped SESSION_FAILED"]])("a session ending %i is recorded %s, never done", (rc, ending) => {
    expect(turn({ rc }).ended).toBe(`end r1 ${ending}\n`);
  }, 90_000);

  it.each([
    ["off", { run: null, why: "off" }],
    ["an answer it cannot read", { error: "unauthorized" }],
  ])("a claim that is %s starts nothing and ends nothing", (_name, claim) => {
    const r = turn({ claim });
    expect(r.argv).toBeNull();
    expect(r.ended).toBeNull();
    expect(existsSync(join(home, ".boss-os/noelle/runs/bridge-r1"))).toBe(false);
  }, 90_000);

  it("her tick takes it only on a WAIT with no call of hers, inside her window", () => {
    const sh = readFileSync(join(REPO, "scripts/ops/noelle.sh"), "utf8");
    expect(sh).toContain('/lib/noelle-bridge-run.sh"');
    const wait = sh.slice(sh.indexOf('case "$DUE" in WAIT*)'), sh.indexOf("read -r _ SLOT KIND"));
    expect(wait).toMatch(/\[ -z "\$\{NOELLE_NO_CALLS:-\}" \] && \[ "\$\(node [^\n]*noelle\.mjs" window "\$NOW"\)" = "OPEN" \] && noelle_bridge_turn/);
    expect(sh.split("noelle_bridge_turn").length).toBe(2);
  });
});
