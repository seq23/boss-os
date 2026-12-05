import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { runnerSpec, runnerRowProblems, runnerSecretNames, isContainerEvent } from "../src/shared/boss/schedule/runner.mjs";
import { startOnRunner } from "../src/worker/boss/cron/jobsRunner";
import schedule from "../src/shared/boss/schedule/manifest.json";

const row = (over: Record<string, unknown> = {}, trig: Record<string, unknown> = {}) => ({
  id: "demo-job", slots: ["daily 10:00"], output: { floor: 1 },
  trigger: { clock: "worker", repo: "boss-os", event: "container-demo-job", crons: ["CRON_TZ=America/Chicago 0 10 * * *"],
    command: "npm run --silent demo", secrets: ["DEMO_KEY"], timeout: 10, ...trig },
  ...over,
});
const M = (r = row()) => ({ rows: [r] });
const HELD = { BOSS_PASSCODE: "p", DEMO_KEY: "d", OTHER_JOBS_KEY: "secret-of-another-job" };

describe("the container runner's job table (runner.mjs)", () => {
  it("starts a job with ONLY its own secrets plus the base, from the reviewed row", () => {
    const s = runnerSpec(M(), "demo-job", "demo-job:2026-12-04:10:00", HELD) as { env: Record<string, string>; timeoutMin: number };
    expect(s.env.DEMO_KEY).toBe("d");
    expect(s.env.BOSS_PASSCODE).toBe("p");
    expect(s.env.OTHER_JOBS_KEY).toBeUndefined();
    expect(s.env.COMMAND).toBe("npm run --silent demo");
    expect(s.env.OUTPUT_FLOOR).toBe("1");
    expect(s.timeoutMin).toBe(10);
  });
  it("refuses by name: unknown job, a slot key of another job, a missing secret, a GitHub row", () => {
    expect(runnerSpec(M(), "nope", "nope:x", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_UNKNOWN_JOB") });
    expect(runnerSpec(M(), "demo-job", "other:2026", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_BAD_KEY") });
    expect(runnerSpec(M(), "demo-job", "demo-job:k", { BOSS_PASSCODE: "p" })).toEqual({ stop: expect.stringContaining("RUNNER_SECRET_MISSING") });
    expect(runnerSpec(M(row({}, { event: "job-demo-job" })), "demo-job", "demo-job:k", HELD)).toEqual({ stop: expect.stringContaining("RUNNER_UNKNOWN_JOB") });
  });
  it("row problems: Mac paths, state, no floor, bad timeout are named", () => {
    expect(runnerRowProblems(M(row({}, { command: "bash /Users/x/bin/y" })))[0]).toMatch(/Mac path/);
    expect(runnerRowProblems(M(row({}, { state: "lp" })))[0]).toMatch(/state/);
    expect(runnerRowProblems(M(row({ output: {} })))[0]).toMatch(/floor/);
    expect(runnerRowProblems(M(row({}, { timeout: 90 })))[0]).toMatch(/timeout/);
    expect(runnerRowProblems(M())).toEqual([]);
  });
  it("the live Schedule's container rows are all runnable, and the secret list is their union", () => {
    expect(runnerRowProblems(schedule)).toEqual([]);
    expect(runnerSecretNames(M())).toEqual(["BOSS_PASSCODE", "DEMO_KEY"]);
    expect(isContainerEvent("container-x")).toBe(true);
    expect(isContainerEvent("job-x")).toBe(false);
  });
});

describe("the clock starts container slots through the runner binding (dispatch.ts)", () => {
  const slot = { id: "demo-job", event: "container-demo-job", due_at: 0, key: "demo-job:2026-12-04:10:00" } as never;
  const runner = (status: number, seen: unknown[] = []) => ({
    fetch: async (req: Request) => { seen.push(await req.json()); return new Response(JSON.stringify({ detail: "x" }), { status }); },
  });
  it("sends only job and key; 202 is accepted", async () => {
    const seen: unknown[] = [];
    expect((await startOnRunner(slot, runner(202, seen), 0)).status).toBe("accepted");
    expect(seen).toEqual([{ job: "demo-job", key: "demo-job:2026-12-04:10:00" }]);
  });
  it("no binding is a named refusal, never accepted; 409 waits a tick; 422 is terminal", async () => {
    expect((await startOnRunner(slot, undefined, 0)).status).toBe("no_token");
    expect(await startOnRunner(slot, runner(409), 0)).toMatchObject({ status: "refused", retryAfter: 300_000 });
    const r = await startOnRunner(slot, runner(422), 0);
    expect(r.status).toBe("refused");
    expect(r.retryAfter).toBeUndefined();
  });
  it("a runner that throws is an error with a retry, never accepted", async () => {
    const r = await startOnRunner(slot, { fetch: async () => { throw new Error("down"); } }, 0);
    expect(r).toMatchObject({ status: "error", retryAfter: 60_000 });
  });
});

describe("container-job.sh: Rule 0 inside the container", () => {
  const run = (command: string, floor = "1") => spawnSync("bash", ["scripts/ops/container-job.sh"], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, BOSS_OS_RUNNER: "container", BOSS_OS_CLOUD_RUN: "1",
      RUNNER_SKIP_REFRESH: "1", BOSS_OS_REPO: process.cwd(), JOB: "demo-job", SLOT_KEY: "", COMMAND: command, OUTPUT_FLOOR: floor },
  });
  it("a job that writes nothing goes red: NO_OUTPUT_LINE, exit 9", () => {
    const r = run("echo working; true");
    expect(r.status).toBe(9);
    expect(r.stdout).toContain("NAMED STOP [NO_OUTPUT_LINE]");
  });
  it("a census under the floor goes red; at the floor is green; the job's own failure keeps its code", () => {
    expect(run("echo 'OUTPUT 0 rows'").status).toBe(9);
    expect(run("echo 'OUTPUT 2 rows'").status).toBe(0);
    expect(run("echo 'OUTPUT 5 rows'; exit 3").status).toBe(3);
  });
  it("refuses to run outside the container", () => {
    const r = spawnSync("bash", ["scripts/ops/container-job.sh"], { encoding: "utf8", env: { PATH: process.env.PATH, JOB: "x", COMMAND: "echo OUTPUT 1 x", OUTPUT_FLOOR: "0" } });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain("NOT_A_CONTAINER_RUN");
  });
});
