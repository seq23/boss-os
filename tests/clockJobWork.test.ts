/**
 * A clock job with no duty tells Boss OS what it owed and did with its slot's end report (25 Dec 2026).
 * The two runners are run for real here (cloud-job.sh and container-job.sh); only R2 and Boss OS are stand-ins.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWork, slotReport } from "../scripts/ops/cloud-slot.mjs";

const scorecard = vi.hoisted(() => ({ reading: {} as { value?: number; error?: string } }));
vi.mock("../scripts/ops/lib/scorecard-readers.mjs", () => ({ macContext: () => ({}), readMetric: async () => scorecard.reading }));
vi.mock("../scripts/ops/lib/duty-kit.mjs", () => ({
  ORIGIN: "https://boss.example",
  bossApi: async () => ({ get: async () => ({ state: null, seats: [] }), post: async () => ({ tokens: {} }) }),
  fixJob: async () => null, loadState: () => ({}), saveState: () => {}, movedReadings: () => [], stateMap: () => ({}),
}));
vi.mock("../src/shared/boss/mail/morning.mjs", () => ({ writeMorningSection: () => {} }));

const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "clock-work-")); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const LINES = "echo 'a private line about someone'; echo 'OWED 3 parts read'; echo 'OUTPUT 2 parts read (1 not read)'";
const COUNTS = { owed_count: 3, output_count: 2, wait_until: null, wait_for: null };

describe("a workflow run (cloud-job.sh)", () => {
  it("keeps only the count lines, and the slot's end report carries them", async () => {
    const dir = tmp();
    writeFileSync(join(dir, "npx"), "#!/bin/sh\nexit 0\n"); // R2 stand-in for the private log
    chmodSync(join(dir, "npx"), 0o755);
    const run = spawnSync("bash", ["scripts/ops/cloud-job.sh", "demo-job", "--state", ",", "--", "bash", "-c", LINES], { // "," = no state; a Mac's bash 3.2 refuses an empty list
      encoding: "utf8",
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir, RUNNER_TEMP: dir, GITHUB_ACTIONS: "true", BOSS_OS_CLOUD_RUN: "1", GITHUB_WORKSPACE: process.cwd() },
    });
    expect(run.status, run.stdout + run.stderr).toBe(0);
    const log = join(dir, "cloud-job-work.log");
    expect(readFileSync(log, "utf8")).toBe("OWED 3 parts read\nOUTPUT 2 parts read (1 not read)\n");
    // The workflow's end step reads that same file.
    expect(readFileSync(".github/workflows/cloud-job.yml", "utf8")).toContain("RUN_LOG: ${{ runner.temp }}/cloud-job-work.log");
    const body = slotReport({ SLOT_KEY: "k", PHASE: "end", OUTCOME: "success" }, await runWork(log)).body;
    expect(body).toEqual({ key: "k", phase: "end", outcome: "ok", work: COUNTS });
  });

  it("a log that is not there is no work record, never a counted zero", async () => {
    expect(await runWork(join(tmp(), "none.log"))).toBeUndefined();
    expect(await runWork(undefined)).toBeUndefined();
    expect(slotReport({ SLOT_KEY: "k", PHASE: "end", OUTCOME: "success" }, undefined).body).not.toHaveProperty("work");
    const quiet = join(tmp(), "quiet.log");
    writeFileSync(quiet, "nothing to say\n");
    expect(await runWork(quiet)).toMatchObject({ owed_count: null, output_count: null });
  });
});

describe("a container run (container-job.sh)", () => {
  it("sends the counts to Boss OS with the end report", async () => {
    const sent: { phase: string; work?: unknown }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        if (req.url?.endsWith("/duties/slot")) sent.push(JSON.parse(body));
        res.writeHead(200, { "set-cookie": "s=1" }).end("{}");
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const code = await new Promise((done) => {
        spawn("bash", ["scripts/ops/container-job.sh"], {
          stdio: "ignore",
          env: {
            PATH: process.env.PATH, HOME: tmp(), BOSS_OS_RUNNER: "container", BOSS_OS_CLOUD_RUN: "1", RUNNER_SKIP_REFRESH: "1",
            BOSS_OS_REPO: process.cwd(), JOB: "demo-job", SLOT_KEY: "demo-job:2026-12-25:06:00", COMMAND: LINES, OUTPUT_FLOOR: "0",
            BOSS_OS_ORIGIN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, BOSS_PASSCODE: "test",
          },
        }).on("close", done);
      });
      expect(code).toBe(0);
      expect(sent.find((s) => s.phase === "end")?.work).toEqual(COUNTS);
    } finally {
      server.close();
    }
  }, 30_000);
});

describe("the scorecard's judging run", () => {
  const judged = async (reading: { value?: number; error?: string }) => {
    scorecard.reading = reading;
    const said: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((...a) => { said.push(a.join(" ")); });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { main } = await import("../scripts/ops/scorecard-monday.mjs");
      const code = await main([]);
      return { code, lines: said.join("\n").split("\n").filter((l) => /^(OWED|OUTPUT) /.test(l)) };
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  };

  it("prints what it owed and what it read, so the cloud run is not stopped for printing no census", async () => {
    const run = await judged({ value: 1 });
    const n = Number(/^OWED (\d+) /.exec(run.lines[0] ?? "")?.[1]);
    expect(n).toBeGreaterThan(0);
    expect(run.lines).toEqual([`OWED ${n} scorecard rows read`, `OUTPUT ${n} scorecard rows read`]);
    expect(run.code).toBe(0);
  });

  it("rows nobody could read are owed and not done", async () => {
    const run = await judged({ error: "NAMED STOP [NO_KEY] no key" });
    const n = Number(/^OWED (\d+) /.exec(run.lines[0] ?? "")?.[1]);
    expect(n).toBeGreaterThan(0);
    expect(run.lines[1]).toBe("OUTPUT 0 scorecard rows read");
  });
});
