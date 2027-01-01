/**
 * The runner side of the GitHub lane (the Worker side is tests/boss/agentLane.test.ts): what the dispatched job does
 * with the turn it was given, what it may print in a public log, and who may start it.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
// @ts-expect-error plain script, no types
import { MAC_ONLY, credentialType, dispatchedApi, dispatchedTurn, noelleTurn, outputCount, keepTurn, publicLine, simoneTurn } from "../scripts/ops/agent-turn.mjs";

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const turn = { id: "call_test", lease: 2, turn: "turn-token" };

function recorder() {
  const calls: unknown[][] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    return { ok: true, released: true };
  };
  return { calls, api };
}

describe("the dispatched turn", () => {
  it("takes the lease the Worker holds and never claims a second call", async () => {
    const { calls, api } = recorder();
    await dispatchedApi(api, turn)("POST", "/claim", {});
    expect(calls).toEqual([["POST", "/claimed", { id: "call_test", lease: 2, turn: "turn-token" }]]);
  });

  it("puts work that needs her Mac back for the Mac, with the finished steps, instead of answering", async () => {
    const { calls, api } = recorder();
    const out = await dispatchedApi(api, turn)("POST", "/reply", {
      id: "call_test",
      lease: 2,
      text: `I read the job. The keychain is left.\n${MAC_ONLY}`,
      work: ["read the failing run"],
    });
    expect(out).toEqual({ replied: true });
    expect(calls).toEqual([["POST", "/release", {
      id: "call_test",
      lease: 2,
      code: "MAC_ONLY",
      partial: { text: "I read the job. The keychain is left.", work: ["read the failing run"] },
    }]]);
  });

  it("keeps the legacy Mac handoff red when the release is refused", async () => {
    const api = async () => ({ released: false });
    const out = await dispatchedApi(api, turn)("POST", "/reply", {
      id: "call_test", lease: 2, text: `The keychain is left.\n${MAC_ONLY}`,
    });
    expect(out).toEqual({ replied: false });
  });

  it("sends an answer that only mentions the code word as a normal answer", async () => {
    const { calls, api } = recorder();
    const body = { id: "call_test", lease: 2, text: `Done. The ${MAC_ONLY} stop never fired.` };
    await dispatchedApi(api, turn)("POST", "/reply", body);
    expect(calls).toEqual([["POST", "/reply", body]]);
  });

  it("refuses inputs that are not one turn", () => {
    const env = { AGENT_TURN_ID: "call_test", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "t" };
    expect(dispatchedTurn(env)).toEqual({ id: "call_test", lease: 1, turn: "t" });
    for (const gone of ["AGENT_TURN_ID", "AGENT_TURN_LEASE", "AGENT_TURN_TOKEN"]) expect(dispatchedTurn({ ...env, [gone]: "" })).toBeNull();
    expect(dispatchedTurn({ ...env, AGENT_TURN_LEASE: "1.5" })).toBeNull();
  });
});

describe("the public log", () => {
  it("names a recorded Mac handoff without exposing the turn", () => {
    expect(publicLine("refused", MAC_ONLY)).toBe("NAMED STOP [MAC_ONLY] The turn was handed back to her Mac");
    expect(publicLine("retry", MAC_ONLY)).toBe("retry MAC_ONLY");
  });

  it("carries a state word and a stop code, never text from the turn", () => {
    expect(publicLine("done", "REPLY_SENT")).toBe("done REPLY_SENT");
    expect(publicLine("done", "she asked about the lease on the house")).toBe("done");
    expect(publicLine("she asked about the house", undefined)).toBe("retry");
  });

  it("prints a stop name only when the runner or the launcher writes it, never one a session made up", () => {
    const dir = mkdtempSync(join(tmpdir(), "launcher-"));
    const bin = join(dir, "ai-run");
    writeFileSync(bin, 'stop 78 LAUNCHER_ONLY_STOP "a name only the launcher writes"\n');
    const env = { AI_RUN_BIN: bin };
    const invented = ["WAITING", "ON", "FAKE", "PERSON"].join("_");
    expect(publicLine("retry", invented, undefined, env)).toBe("retry OTHER_STOP");
    expect(publicLine("retry", "LAUNCHER_ONLY_STOP", undefined, env)).toBe("retry LAUNCHER_ONLY_STOP");
    expect(publicLine("retry", "LAUNCHER_ONLY_STOP", undefined, { AI_RUN_BIN: join(dir, "missing") })).toBe("retry OTHER_STOP");
    expect(publicLine("retry", "RUN_EXIT_78", undefined, env)).toBe("retry RUN_EXIT_78");
    expect(publicLine("retry", "RUN_EXIT_4155551234", undefined, env)).toBe("retry OTHER_STOP");
    expect(publicLine("done", "REPLY_SENT", { lane: "claude_seat", cred: "oauth", output: 415555 }, env)).toBe("done REPLY_SENT lane=claude_seat cred=oauth output=999");
  });

  it("the real script ends non-zero with one fixed line when it has no turn", () => {
    const out = join(mkdtempSync(join(tmpdir(), "agent-turn-")), "result");
    const run = spawnSync(process.execPath, [at("scripts/ops/agent-turn.mjs")], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, AGENT_NAME: "simone", AGENT_TURN_RESULT: out },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(readFileSync(out, "utf8")).toBe("retry AGENT_TURN_INPUTS lane=none cred=none output=none\n");
  });

  it("names the credential's kind and never any part of it", () => {
    expect(credentialType({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-invented" })).toBe("oauth");
    expect(credentialType({ CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-api03-invented" })).toBe("api_key");
    expect(credentialType({ CLAUDE_CODE_OAUTH_TOKEN: "something-else" })).toBe("unknown");
    expect(credentialType({})).toBe("none");
    expect(publicLine("retry", "RUN_FAILED", { lane: "her lane", cred: "sk-ant-oat01-invented", output: "three" })).toBe("retry RUN_FAILED lane=none cred=unknown output=none");
    expect(publicLine("done", "REPLY_SENT", { lane: "claude_seat", cred: "oauth" })).toBe("done REPLY_SENT lane=claude_seat cred=oauth");
  });

  it("counts the last OUTPUT line of a session's answer, and none when it wrote none", () => {
    expect(outputCount(JSON.stringify({ type: "result", result: "OUTPUT: 1 done\nmore\nOUTPUT: 4 done" }))).toBe(4);
    expect(outputCount(JSON.stringify({ type: "result", result: "OUTPUT: 0 done" }))).toBe(0);
    expect(outputCount(JSON.stringify({ type: "result", result: "I looked at the mail." }))).toBeNull();
    expect(outputCount(undefined)).toBeNull();
  });

  it("hands Simone's runner the shared lane state, so a sign-in known to be out is not launched", async () => {
    const env = { AGENT_TURN_ID: "tsk_fixture", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-invented-0123456789" };
    const api = async (_m: string, path: string) => path === "/claim" ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : { released: true, replied: true };
    const ran: string[] = [];
    const lanes = ["claude_seat", "codex_seat"].map((lane) => ({ lane, run: async () => { ran.push(lane); return { log: "", successful: true, receipts: ["x"] }; } }));
    const store = { stopOf: async (lane: string) => (lane === "claude_seat" ? "SEAT_TOKEN_REFUSED" : null), mark: async () => {}, clear: async () => {} };
    await simoneTurn(env, {}, { api, lanes, store } as never);
    expect(ran).toEqual(["codex_seat"]);
  });

  it.each([
    ["a session with no closing line", "I looked at the mail.", "retry NO_OUTPUT_LINE lane=claude_seat cred=oauth output=none"],
    ["a session that counted nothing", "OUTPUT: 0 done", "retry NOTHING_DONE lane=claude_seat cred=oauth output=0"],
  ])("says why Simone's turn failed: %s", async (_name, answer, line) => {
    const env = { AGENT_TURN_ID: "tsk_fixture", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "t", CLAUDE_CODE_OAUTH_TOKEN: "sk-ant-oat01-invented-0123456789" };
    const api = async (_m: string, path: string) => path === "/claim" ? { call: { id: "tsk_fixture", lease: 1, roster: [], message: { body: "TEST", context: "" } } } : { released: true };
    const lanes = [{ lane: "claude_seat", run: async () => ({ log: JSON.stringify({ type: "result", result: answer }), successful: true, receipts: [] }) }];
    const facts: Record<string, unknown> = { cred: credentialType(env) };
    const result = await simoneTurn(env, facts as never, { api, lanes } as never);
    expect(publicLine(result.state, result.code, facts as never)).toBe(line);
  });
});

describe("Noelle's GitHub turn", () => {
  const env = { AGENT_TURN_ID: "tk_1", AGENT_TURN_LEASE: "1", AGENT_TURN_TOKEN: "turn-a", CLAUDE_CODE_OAUTH_TOKEN: "seat-token-invented-0123456789", HOME: tmpdir() };
  const call = { task_id: "tk_1", source: "boss_page", title: "t", subject: "Which page first?", body: "What should go up first this week?", try: 1 };
  const context = { today: "2026-12-26", playbooks: { a: { label: "Alpha", held: false, text: "ALPHA-PLAYBOOK" }, b: { label: "Beta", held: true, text: "HELD-PLAYBOOK" } }, businesses: [] };
  const boss = (over: Record<string, any> = {}) => {
    const calls: { path: string; body?: any }[] = [];
    const answers: Record<string, any> = { "/call/claimed": { call }, "/context": context, "/call/reply": { replied: true }, "/call/release": { released: true }, ...over };
    const api = async (_method: string, path: string, body?: any) => {
      calls.push({ path, body });
      if (answers[path] instanceof Error) throw answers[path];
      return answers[path];
    };
    return { api, calls, paths: () => calls.map((c) => c.path) };
  };
  const answer = (out: string, code = 0) => async () => ({ code, out });

  it("answers the leased call on the locked Claude seat and replies with the same turn", async () => {
    const b = boss();
    let asked: any;
    const facts: Record<string, unknown> = {};
    const result = await noelleTurn(env, { api: b.api, facts, runAsImpl: (async (key: string, opts: any) => { asked = { key, ...opts }; return { code: 0, out: "Put the Alpha page up first." }; }) as any });
    expect(result).toEqual({ state: "done", code: "REPLY_SENT" });
    expect(facts).toEqual({ lane: "claude_seat" });
    expect(b.calls[0]).toEqual({ path: "/call/claimed", body: { id: "tk_1", lease: 1, turn: "turn-a" } });
    expect(b.calls.at(-1)).toEqual({ path: "/call/reply", body: { task_id: "tk_1", text: "Put the Alpha page up first.", turn: "turn-a" } });
    expect(asked.key).toBe("growth.noelle");
    expect(asked.env.AI_RUN_CLAUDE_ARGS).toContain("--permission-mode dontAsk");
    expect(asked.env.AI_RUN_CLAUDE_ARGS).toContain("--tools WebSearch ");
    expect(asked.env.AI_RUN_NO_CREDIT).toBe("1");
    expect(asked.env.BOSS_OPEN_LOOPS_TOKEN).toBeUndefined();
    expect(asked.prompt).toContain("What should go up first this week?");
    expect(asked.prompt).toContain("ALPHA-PLAYBOOK");
    expect(asked.prompt).not.toContain("HELD-PLAYBOOK");
    expect(asked.prompt).toContain("# Working rules");
  });

  it("does nothing when the lease is no longer hers", async () => {
    const b = boss({ "/call/claimed": { call: null } });
    expect(await noelleTurn(env, { api: b.api, runAsImpl: answer("x") as any })).toEqual({ state: "idle", code: "NOELLE_CALL_GONE" });
    expect(b.paths()).toEqual(["/call/claimed"]);
  });

  it("tells Boss OS when her seat token is missing, and reads nothing else", async () => {
    const b = boss();
    expect(await noelleTurn({ ...env, CLAUDE_CODE_OAUTH_TOKEN: "" }, { api: b.api })).toEqual({ state: "retry", code: "NO_SEAT_TOKEN" });
    expect(b.paths()).toEqual(["/call/claimed", "/call/release"]);
    expect(String(b.calls.at(-1)!.body.stop)).toContain("NO_SEAT_TOKEN");
  });

  it.each([
    ["a refused token marks her seat", { code: 1, out: "NAMED STOP [SEAT_TOKEN_REFUSED] Claude refused the plan token" }, [["claude_seat", "SEAT_TOKEN_REFUSED"]], []],
    ["an answer clears it", { code: 0, out: "Put the Alpha page up first." }, [], ["claude_seat"]],
    ["a run that timed out does neither mark it dead nor clear it", { code: 1, out: "", timedOut: true }, [["claude_seat", "RUN_TIMED_OUT"]], []],
    ["an empty answer clears nothing", { code: 0, out: "" }, [], []],
    ["an answer that ended on her limit does not clear it", { code: 0, out: "Put the Alpha page up first.", claudeLimit: true }, [["claude_seat", "CLAUDE_LIMIT"]], []],
  ])("writes what the turn learned about the sign-in: %s", async (_name, ran, marked, cleared) => {
    const learned = { marked: [] as string[][], cleared: [] as string[] };
    const store = { mark: async (lane: string, stop: string) => { learned.marked.push([lane, stop]); }, clear: async (lane: string) => { learned.cleared.push(lane); } };
    await noelleTurn(env, { api: boss().api, runAsImpl: (async () => ran) as any, store } as never);
    expect(learned).toEqual({ marked, cleared });
  });

  it("hands a limited run's log to the table, for the real reset time", async () => {
    const seen: unknown[] = [];
    const store = { mark: async () => {}, clear: async () => {}, rateEvent: async (log: unknown) => { seen.push(log); } };
    await noelleTurn(env, { api: boss().api, runAsImpl: (async () => ({ code: 1, out: "the run's own log", claudeLimit: true })) as any, store } as never);
    expect(seen).toEqual(["the run's own log"]);
  });

  it("leaves proof of the status line only when Boss OS took it", async () => {
    const out = join(mkdtempSync(join(tmpdir(), "turn-output-")), "output");
    writeFileSync(out, "");
    const env2 = { AGENT_NAME: "simone", GITHUB_RUN_ID: "7", GITHUB_OUTPUT: out };
    expect(await keepTurn({ turn: async () => false }, env2, "done lane=none cred=none")).toBe(false);
    expect(await keepTurn(null, env2, "done lane=none cred=none")).toBe(false);
    expect(readFileSync(out, "utf8")).toBe("");
    expect(await keepTurn({ turn: async () => true }, env2, "done lane=none cred=none")).toBe(true);
    expect(readFileSync(out, "utf8")).toBe("recorded=true\n");
    const steps = parse(readFileSync(at(".github/workflows/agent-turn.yml"), "utf8")).jobs.turn.steps as any[];
    const proof = steps.find((s) => s.with?.name === "agent-turn-status-recorded");
    expect(proof?.if).toBe(`always() && steps.${steps.find((s) => s.run?.includes("agent-turn.mjs"))?.id}.outputs.recorded == 'true'`);
  });

  it("names a refused token to Boss OS, not a plain failed seat", async () => {
    const b = boss();
    const refused = async () => ({ code: 1, out: "NAMED STOP [SEAT_TOKEN_REFUSED] Claude refused the plan token" });
    expect(await noelleTurn(env, { api: b.api, runAsImpl: refused as any })).toEqual({ state: "retry", code: "SEAT_TOKEN_REFUSED" });
    expect(String(b.calls.at(-1)!.body.stop)).toContain("SEAT_TOKEN_REFUSED");
  });

  it.each([
    ["a failed seat", {}, answer("", 1), "retry", "NOELLE_LANE_FAILED"],
    ["an empty answer", {}, answer("  "), "retry", "NOELLE_LANE_FAILED"],
    ["work that needs her Mac", {}, answer("I need Chrome.\nMAC_ONLY"), "refused", "MAC_ONLY"],
    ["an answer carrying her token", {}, answer(`here: ${env.CLAUDE_CODE_OAUTH_TOKEN}`), "refused", "SECRET_OUTPUT"],
    ["an unread context", { "/context": new Error("409") }, answer("x"), "retry", "GITHUB_TURN_ERROR"],
    ["a reply that was not taken", { "/call/reply": { replied: false } }, answer("x"), "retry", "REPLY_REFUSED"],
  ])("puts the call back after %s", async (_name, over, run, state, code) => {
    const b = boss(over);
    expect(await noelleTurn(env, { api: b.api, runAsImpl: run as any })).toEqual({ state, code });
    const released = b.calls.at(-1)!;
    expect(released.path).toBe("/call/release");
    expect(released.body).toMatchObject({ task_id: "tk_1", turn: "turn-a" });
    expect(released.body.stop).toContain(`NAMED STOP [${code}]`);
    if (code !== "REPLY_REFUSED") expect(b.paths()).not.toContain("/call/reply");
  });

  it("is not reported done when the release itself fails", async () => {
    const b = boss({ "/call/release": new Error("500") });
    expect(await noelleTurn(env, { api: b.api, runAsImpl: answer("MAC_ONLY") as any })).toEqual({ state: "retry", code: "MAC_ONLY" });
  });
});

describe("who may start the job", () => {
  const workflow = parse(readFileSync(at(".github/workflows/agent-turn.yml"), "utf8"));

  it("is dispatch only, so no fork or pull request can reach her seat", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
  });

  it("puts the model order where ai-run reads it, before the turn runs", () => {
    const home = mkdtempSync(join(tmpdir(), "agent-turn-home-"));
    const steps = workflow.jobs.turn.steps;
    const install = steps.findIndex((step: any) => String(step.run ?? "").includes(".boss-os/runtime"));
    expect(install).toBeGreaterThan(-1);
    expect(install).toBeLessThan(steps.findIndex((step: any) => step.name === "Run the turn"));
    // The step's own last lines, run for real against an empty home.
    const run = steps[install].run.slice(steps[install].run.indexOf('mkdir -p "$HOME/.boss-os"'));
    const env = { PATH: process.env.PATH, HOME: home, GITHUB_WORKSPACE: at(".") };
    expect(spawnSync("bash", ["-euo", "pipefail", "-c", run], { env, encoding: "utf8" })).toMatchObject({ status: 0 });
    expect(existsSync(join(home, ".boss-os/runtime/src/shared/models/chains.mjs"))).toBe(true);
  });

  it("gives each agent's call back when its run fails or is cancelled", () => {
    const last = workflow.jobs.turn.steps.filter((step: any) => String(step.if ?? "").includes("failure() || cancelled()"));
    expect(last.map((step: any) => [step.if.match(/inputs\.agent == '(\w+)'/)[1], step.run.match(/api\/boss\/([\w/]*release)/)[1]]))
      .toEqual([["simone", "simone/release"], ["noelle", "growth/noelle/call/release"]]);
  });

  it("runs main's code only, inside the reviewed-main environment", () => {
    const job = workflow.jobs.turn;
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(job.environment).toBe("reviewed-main");
    const own = job.steps.filter((step: any) => String(step.uses ?? "").startsWith("actions/checkout") && !step.with?.repository);
    expect(own.map((step: any) => step.with?.ref)).toEqual(["main"]);
  });
});
