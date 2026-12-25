/**
 * The runner side of the GitHub lane (the Worker side is tests/boss/agentLane.test.ts): what the dispatched job does
 * with the turn it was given, what it may print in a public log, and who may start it.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
// @ts-expect-error plain script, no types
import { MAC_ONLY, dispatchedApi, dispatchedTurn, dryRun, publicLine } from "../scripts/ops/agent-turn.mjs";

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const turn = { id: "call_test", lease: 2, turn: "turn-token" };

function recorder() {
  const calls: unknown[][] = [];
  const api = async (method: string, path: string, body?: unknown) => {
    calls.push([method, path, body]);
    return { ok: true };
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
  it("carries a state word and a stop code, never text from the turn", () => {
    expect(publicLine("done", "REPLIED")).toBe("done REPLIED");
    expect(publicLine("done", "she asked about the lease on the house")).toBe("done");
    expect(publicLine("she asked about the house", undefined)).toBe("retry");
  });

  it("the real script ends non-zero with one fixed line when it has no turn", () => {
    const out = join(mkdtempSync(join(tmpdir(), "agent-turn-")), "result");
    const run = spawnSync(process.execPath, [at("scripts/ops/agent-turn.mjs")], {
      env: { PATH: process.env.PATH, HOME: process.env.HOME, AGENT_NAME: "simone", AGENT_TURN_RESULT: out },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(readFileSync(out, "utf8")).toBe("retry AGENT_TURN_INPUTS\n");
  });
});

describe("Noelle's dry run", () => {
  const home = mkdtempSync(join(tmpdir(), "noelle-lane-"));

  it("is not ready while the seq-bin launcher is missing", () => {
    expect(dryRun({ home, probe: () => {} })).toEqual({ state: "retry", code: "DRY_RUN_NO_AI_RUN" });
  });

  it("names the missing tool, and is ready only when all three are there", () => {
    mkdirSync(join(home, "bin"));
    writeFileSync(join(home, "bin", "ai-run"), "");
    const without = (missing: string) => (cmd: string) => { if (cmd === missing) throw new Error("not found"); };
    expect(dryRun({ home, probe: without("claude") })).toEqual({ state: "retry", code: "DRY_RUN_NO_CLAUDE" });
    expect(dryRun({ home, probe: without("bwrap") })).toEqual({ state: "retry", code: "DRY_RUN_NO_BWRAP" });
    expect(dryRun({ home, probe: () => {} })).toEqual({ state: "dry-run", code: "LANE_READY" });
  });
});

describe("who may start the job", () => {
  const workflow = parse(readFileSync(at(".github/workflows/agent-turn.yml"), "utf8"));

  it("is dispatch only, so no fork or pull request can reach her seat", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
  });

  it("runs main's code only, inside the reviewed-main environment", () => {
    const job = workflow.jobs.turn;
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(job.environment).toBe("reviewed-main");
    const own = job.steps.filter((step: any) => String(step.uses ?? "").startsWith("actions/checkout") && !step.with?.repository);
    expect(own.map((step: any) => step.with?.ref)).toEqual(["main"]);
  });
});
