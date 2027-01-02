/**
 * THE ACTION LOG'S MAC SIDE (goal 1.5, 18 Dec 2026): the check both agents share, the hook that runs it before each Claude
 * Code tool call, and the spool that carries the rows to Boss OS. Docs read: https://code.claude.com/docs/en/hooks
 * (exit 2 blocks a PreToolUse call; any other failure, and a timeout, lets it run: so the hook refuses by itself).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import REGISTRY from "../src/shared/boss/agents/agentTools.json";
import { SIMONE_BRIDGE_TOOLS, SIMONE_TOOL_PREFIX } from "../src/shared/boss/agentBridge.mjs";
import { decideBuiltin, decideNamed, makeRow, permissionNames, rowProblem } from "../src/shared/boss/agents/actionCheck.mjs";
// @ts-expect-error plain .mjs
import { runHook } from "../scripts/ops/agent-action-hook.mjs";
// @ts-expect-error plain .mjs
import { SPOOL_LIMIT_BYTES, appendRow, backlogBytes, flushSpool, spoolDir } from "../scripts/ops/lib/agent-actions.mjs";

const read = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");
const perms = (agent: string) => JSON.parse(read(`scripts/ops/${agent}-permissions.json`));
const dir = () => mkdtempSync(join(tmpdir(), "actlog-"));
const pre = (tool: string, id = "toolu_1", input: unknown = {}) => JSON.stringify({ hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, tool_use_id: id });
const post = (tool: string, id = "toolu_1", ev = "PostToolUse") => JSON.stringify({ hook_event_name: ev, tool_name: tool, tool_input: {}, tool_use_id: id });
const spooled = (env: Record<string, string>, agent: string) => {
  const f = join(spoolDir(agent, env), "pending.jsonl");
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
};
/** A spool dir that cannot be made: its parent is a file. */
const brokenEnv = () => { const d = dir(); writeFileSync(join(d, "file"), "x"); return { BOSS_AGENT_ACTIONS_DIR: join(d, "file", "spool") }; };

describe("the registry covers every tool Simone can call, and nothing else", () => {
  it("matches the literals in simoneTools.ts in both directions", () => {
    const src = read("src/worker/boss/agents/simoneTools.ts");
    // The record reads are a table, not a literal: its keys are the first block of the file (the boss test compares the real object).
    const table = src.slice(src.indexOf("export const SIMONE_RECORD_READS = {"), src.indexOf("} as const;", src.indexOf("export const SIMONE_RECORD_READS = {")));
    // The card verbs are a second table, in their own file; retry_team_task is only ever compared with !==.
    const cards = read("src/worker/boss/agents/simoneCards.ts");
    const cardList = cards.slice(cards.indexOf("SIMONE_CARD_TOOLS = ["), cards.indexOf("] as const", cards.indexOf("SIMONE_CARD_TOOLS = [")));
    const lit = new Set<string>([
      ...[...src.matchAll(/request\.tool [!=]== "(\w+)"/g), ...src.matchAll(/\bcase "(\w+)":/g), ...cardList.matchAll(/"(\w+)"/g), ...table.matchAll(/^  ([a-z_0-9]+):/gm)].map((m) => m[1] as string)]);
    // Her bridge tools are no literals there: one prefix sends them through the bridge's own door.
    expect(src).toContain("simoneBridgeTool(");
    for (const t of SIMONE_BRIDGE_TOOLS) lit.add(`${SIMONE_TOOL_PREFIX}${t}`);
    const reg = Object.keys(REGISTRY.named.simone);
    expect(lit.size).toBeGreaterThan(40);
    expect(reg.filter((t) => !lit.has(t))).toEqual([]);
    expect([...lit].filter((t) => !reg.includes(t))).toEqual([]);
  });
  it("gives every tool a kind the table accepts", () => {
    for (const k of [...Object.values(REGISTRY.named.simone), ...Object.values(REGISTRY.builtin.simone), ...Object.values(REGISTRY.builtin.noelle)]) expect(Object.keys(REGISTRY.kinds)).toContain(k);
  });
  it("lists every tool each permissions file allows, and denies none it allows", () => {
    for (const agent of ["simone", "noelle"] as const) {
      const { allow, deny } = permissionNames(perms(agent));
      for (const t of allow as string[]) expect(Object.keys(REGISTRY.builtin[agent]), `${agent} allows ${t}`).toContain(t);
      expect(allow.filter((t) => deny.includes(t))).toEqual([]);
    }
  });
  it("reads a path-scoped deny as the platform's, never as a ban on the whole tool", () => {
    expect(permissionNames({ permissions: { deny: ["Edit(~/.claude/**)", "Agent"] } }).deny).toEqual(["Agent"]);
    expect(decideBuiltin("noelle", JSON.parse(pre("Edit")), { rules: permissionNames(perms("noelle")) }).decision).toBe("allowed");
    expect(decideBuiltin("simone", JSON.parse(pre("Bash")), { rules: permissionNames(perms("simone")) }).decision).toBe("allowed");
  });
});

describe("the check before a call", () => {
  const rules = (a: string) => permissionNames(perms(a));
  it("refuses a tool on the agent's own deny list, by name", () => {
    expect(decideBuiltin("simone", JSON.parse(pre("Agent")), { rules: rules("simone") })).toMatchObject({ decision: "refused", reason: "TOOL_DENIED" });
    expect(decideBuiltin("simone", JSON.parse(pre("mcp__8raise__send")), { rules: rules("simone") })).toMatchObject({ decision: "refused", reason: "TOOL_DENIED" });
  });
  it("refuses a call it cannot read", () => {
    for (const ev of [{}, { tool_name: "" }, { tool_name: 7 }, { tool_name: "Bash; rm" }, null]) {
      expect(decideBuiltin("noelle", ev, { rules: rules("noelle") })).toMatchObject({ decision: "refused", reason: "GUARD_UNREAD" });
    }
  });
  it("refuses on a guard stop and keeps its code", () => {
    expect(decideBuiltin("noelle", JSON.parse(pre("Bash")), { rules: rules("noelle"), guard: { stop: "CONTEXT_HANDOFF" } })).toMatchObject({ decision: "refused", reason: "CONTEXT_HANDOFF" });
  });
  it("refuses a fake Simone tool and an agent that is not hers", () => {
    expect(decideNamed("simone", "launch_missiles")).toMatchObject({ decision: "refused", reason: "TOOL_UNKNOWN" });
    expect(decideNamed("wren", "gmail")).toMatchObject({ decision: "refused", reason: "AGENT_UNKNOWN" });
  });
  it("never lets a row carry a free-text target or an unlisted Simone tool", () => {
    const ok = makeRow({ agent: "simone", run_id: "r", call_id: "c", phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown" });
    expect(rowProblem(ok)).toBeNull();
    expect(rowProblem({ ...ok, target: "send the board the numbers" })).toMatch(/target/);
    expect(rowProblem({ ...ok, source: "named", tool: "not_listed", kind: "unknown" })).toMatch(/not listed/);
    expect(rowProblem({ ...ok, cost_micros: 1.5 })).toMatch(/cost/);
  });
});

describe("the hook", () => {
  it("refuses a call whose input is not JSON", async () => {
    const r = await runHook("noelle", "run1", "not json", { env: { BOSS_AGENT_ACTIONS_DIR: dir() } });
    expect(r.code).toBe(2);
    expect(r.err).toContain("NAMED STOP [GUARD_UNREAD]");
  });
  it("refuses an event it does not know, and a permissions file it cannot read", async () => {
    expect((await runHook("noelle", "run1", JSON.stringify({ hook_event_name: "Stop" }), { env: { BOSS_AGENT_ACTIONS_DIR: dir() } })).code).toBe(2);
    expect((await runHook("noelle", "run1", pre("Bash"), { env: { BOSS_AGENT_ACTIONS_DIR: dir() }, permissions: "oops" as any })).code).toBe(2);
  });
  it("refuses a call when the check itself throws", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const r = await runHook("noelle", "run1", pre("Read", "toolu_t"), { env, guardOf: async () => { throw new Error("boom"); } });
    expect(r.code).toBe(2);
    expect(r.err).toContain("check failed");
  });
  it("logs a refused call as refused, and blocks it with its reason", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const r = await runHook("simone", "run1", pre("Agent", "toolu_9"), { env });
    expect(r.code).toBe(2);
    expect(r.err).toContain("NAMED STOP [TOOL_DENIED]");
    expect(spooled(env, "simone")).toEqual([expect.objectContaining({ call_id: "toolu_9", phase: "decision", decision: "refused", reason: "TOOL_DENIED", outcome: "refused" })]);
  });
  it("logs an allowed call twice: the decision before and the result after", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    expect((await runHook("simone", "run1", pre("Bash", "toolu_2"), { env })).code).toBe(0);
    expect((await runHook("simone", "run1", post("Bash", "toolu_2"), { env })).code).toBe(0);
    expect((await runHook("simone", "run1", post("Bash", "toolu_3", "PostToolUseFailure"), { env })).code).toBe(0);
    expect(spooled(env, "simone").map((r) => [r.call_id, r.phase, r.outcome, r.kind])).toEqual([
      ["toolu_2", "decision", "unknown", "exec"], ["toolu_2", "result", "ok", "exec"], ["toolu_3", "result", "failed", "exec"]]);
  });
  it("stores ids and codes only, never the command or its output", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    await runHook("simone", "run1", pre("Bash", "toolu_4", { command: "echo SECRET-LP-NAME > /tmp/x" }), { env });
    expect(readFileSync(join(spoolDir("simone", env), "pending.jsonl"), "utf8")).not.toMatch(/SECRET|echo|tmp/);
  });
  it("refuses a write when its log line cannot be written, and lets a read go on saying so", async () => {
    const env = brokenEnv();
    const w = await runHook("simone", "run1", pre("Bash"), { env });
    expect(w.code).toBe(2);
    expect(w.err).toContain("NAMED STOP [ACTION_LOG_DOWN]");
    const rd = await runHook("simone", "run1", pre("WebSearch"), { env });
    expect(rd.code).toBe(0);
    expect(rd.err).toContain("unlogged");
    expect((await runHook("noelle", "run1", pre("Read"), { env })).err).toContain("unlogged");
    expect((await runHook("noelle", "run1", pre("Bash"), { env })).code).toBe(2);
  });
  it("refuses a call with no call id: nothing could pair its result", async () => {
    const e = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const ev = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: {} });
    expect((await runHook("simone", "run1", ev, { env: e })).code).toBe(2);
  });
  it("refuses outward tools once the spool has not been sent for too long, but still logs and lets reads go", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    appendRow("simone", { pad: "x".repeat(SPOOL_LIMIT_BYTES + 10) }, env);
    const w = await runHook("simone", "run1", pre("Bash", "toolu_5"), { env });
    expect(w.code).toBe(2);
    expect(w.err).toContain("ACTION_LOG_DOWN");
    expect((await runHook("simone", "run1", pre("WebSearch", "toolu_6"), { env })).code).toBe(0);
  });
  it("applies Noelle's own guard dry: a guard stop refuses and is logged with its code", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const r = await runHook("noelle", "run1", pre("Bash", "toolu_7"), { env, guardOf: async () => ({ stop: "DEPLOY_ONLY_LAND" }) });
    expect(r.code).toBe(2);
    expect(spooled(env, "noelle")[0]).toMatchObject({ decision: "refused", reason: "DEPLOY_ONLY_LAND" });
  });
  it("refuses when Noelle's guard cannot be read", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const r = await runHook("noelle", "run1", pre("Bash", "toolu_8"), { env, guardOf: async () => ({ stop: "GUARD_UNREAD" }) });
    expect(r.code).toBe(2);
  });
  it("runs as a real process: bad input exits 2, an allowed call exits 0 and leaves its row", () => {
    const env = { ...process.env, BOSS_AGENT_ACTIONS_DIR: dir() };
    const script = join(__dirname, "..", "scripts/ops/agent-action-hook.mjs");
    expect(spawnSync("node", [script, "simone", "run1"], { input: "garbage", env }).status).toBe(2);
    expect(spawnSync("node", [script, "wren", "run1"], { input: pre("Bash"), env }).status).toBe(2);
    expect(spawnSync("node", [script, "simone", "run1"], { input: pre("Bash", "toolu_p"), env }).status).toBe(0);
    expect(spooled(env as any, "simone")).toHaveLength(1);
  });
});

describe("both permissions files run the hook on every tool, before and after", () => {
  it.each(["simone", "noelle"])("%s", (agent) => {
    const hooks = perms(agent).hooks;
    for (const ev of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) {
      const mine = (hooks[ev] ?? []).filter((g: any) => g.hooks.some((h: any) => /agent-action-hook\.mjs/.test(h.command)));
      expect(mine, `${agent} ${ev}`).toHaveLength(1);
      expect(mine[0].matcher).toBe("*");
      const cmd = mine[0].hooks[0].command as string;
      expect(cmd).toContain(`agent-action-hook.mjs ${agent} __RUN__`);
      // a hook that cannot start (no node, no file) exits non-2 and Claude Code would run the call: this turns it into a block
      expect(cmd.endsWith("|| exit 2")).toBe(true);
    }
  });
  it("Simone's run is rendered with the repo root", () => {
    const src = read("scripts/ops/simone.mjs");
    expect(src.match(/replaceAll\("__REPO__", REPO_ROOT\)/g)).toHaveLength(2);
  });
});

describe("the spool's flush", () => {
  const row = (id: string) => makeRow({ agent: "simone", run_id: "r", call_id: id, phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown" });
  it("sends what is waiting, then removes it", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    appendRow("simone", row("a"), env); appendRow("simone", row("b"), env);
    const sent: unknown[] = [];
    const r = await flushSpool("simone", async (m: string, p: string, body: any) => { sent.push([m, p, body.rows.length]); return {}; }, env);
    expect(r).toMatchObject({ sent: 2, kept: 0, error: null });
    expect(sent).toEqual([["POST", "/ingest", 2]]);
    expect(readdirSync(spoolDir("simone", env))).toEqual([]);
  });
  it("sends at most 200 rows in one post, so the Worker's 500 cap is never hit", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    for (let i = 0; i < 450; i++) appendRow("simone", row(`c${i}`), env);
    const sizes: number[] = [];
    const r = await flushSpool("simone", async (_m: string, _p: string, body: any) => { sizes.push(body.rows.length); return {}; }, env);
    expect(sizes).toEqual([200, 200, 50]);
    expect(r.sent).toBe(450);
  });
  it("never writes through a link left where its file goes", () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    const victim = join(dir(), "runner-file");
    writeFileSync(victim, "untouched");
    mkdirSync(spoolDir("simone", env), { recursive: true });
    symlinkSync(victim, join(spoolDir("simone", env), "pending.jsonl"));
    expect(() => appendRow("simone", row("a"), env)).toThrow(/ELOOP/);
    expect(readFileSync(victim, "utf8")).toBe("untouched");
  });
  it("keeps every row when the send fails, names it, and sends them next time", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    appendRow("simone", row("a"), env);
    const r = await flushSpool("simone", async () => { throw new Error("502"); }, env);
    expect(r).toMatchObject({ sent: 0, kept: 1 });
    expect(r.error).toContain("ACTION_FLUSH_FAILED");
    expect(readdirSync(spoolDir("simone", env)).length).toBe(1);
    expect(await flushSpool("simone", async () => ({}), env)).toMatchObject({ sent: 1, kept: 0, error: null });
  });
  it("sets aside a batch the Worker refuses as malformed, so it never blocks the backlog, and still sends the next", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: mkdtempSync(join(tmpdir(), "aa-rej-")) };
    appendRow("simone", makeRow({ agent: "simone", run_id: "r1", call_id: "c-bad", phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown" }), env);
    const r = await flushSpool("simone", async () => { throw new Error('NAMED STOP [BOSS_REFUSED] POST /ingest → 400 "BAD_ROW: time is out of range"'); }, env);
    expect(r).toMatchObject({ sent: 0, kept: 0 });
    expect(r.error).toMatch(/ACTION_BATCH_REJECTED/);
    const files = readdirSync(spoolDir("simone", env));
    expect(files.some((f) => f.startsWith("rejected-batch-"))).toBe(true);
    expect(backlogBytes("simone", env)).toBe(0);
    appendRow("simone", makeRow({ agent: "simone", run_id: "r1", call_id: "c-good", phase: "decision", tool: "Bash", kind: "exec", decision: "allowed", outcome: "unknown" }), env);
    expect(await flushSpool("simone", async () => ({}), env)).toMatchObject({ sent: 1, kept: 0, error: null });
  });
  it("names a line it cannot read and still sends the rest", async () => {
    const env = { BOSS_AGENT_ACTIONS_DIR: dir() };
    appendRow("simone", row("a"), env);
    writeFileSync(join(spoolDir("simone", env), "pending.jsonl"), `${JSON.stringify(row("a"))}\n{torn\n`);
    const r = await flushSpool("simone", async () => ({}), env);
    expect(r).toMatchObject({ sent: 1 });
    expect(r.error).toContain("ACTION_SPOOL_CORRUPT");
  });
  it("sends nothing and says nothing is wrong when there is nothing", async () => {
    expect(await flushSpool("simone", async () => { throw new Error("should not be called"); }, { BOSS_AGENT_ACTIONS_DIR: dir() })).toEqual({ sent: 0, kept: 0, error: null });
  });
});
