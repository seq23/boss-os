import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// @ts-ignore plain ESM script
import { logLines, tally, run, loadEstimates, minutesText, SECTION, TITLE } from "../scripts/ops/run-log.mjs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";

const manifest = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
const workflow = readFileSync(".github/workflows/job-run-log.yml", "utf8");
const yourDay = readFileSync("scripts/ops/your-day.mjs", "utf8");

const EST = { duty_inbox_tidy: { minutes: 20, why: "x" }, duty_your_day: { minutes: 15, why: "x" }, duty_exec_intel: { minutes: 20, why: "x" } };
const RUNS = [
  { duty_id: "duty_inbox_tidy", local_job: "inbox-tidy.mjs", outcome: "ok", owner: "Simone" },
  { duty_id: "duty_inbox_tidy", local_job: "inbox-tidy.mjs", outcome: "ok", owner: "Simone" },
  { duty_id: "duty_your_day", local_job: "your-day.mjs", outcome: "ok", owner: "Simone" },
  { duty_id: "duty_exec_intel", local_job: null, outcome: "failed", owner: "Camille" },
  { duty_id: "duty_scout", local_job: "scout.mjs", outcome: "ok", owner: "Zora" },
];
const SPEND = [
  { caller: "inbox-tidy", cents: 12 },
  { caller: "duty_exec_intel", cents: 30 },
  { caller: "some-other-script.mjs", cents: 8 },
];

describe("the run and cost log", () => {
  it("counts minutes saved once per duty that ran ok, never for a failed run or a duty with no estimate", () => {
    const t = tally({ runs: RUNS, spend: SPEND, estimates: EST });
    expect(t.agents.map((a: any) => [a.owner, a.runs, a.failed, a.cents, a.minutes])).toEqual([
      ["Simone", 3, 0, 12, 35],
      ["Camille", 1, 1, 30, 0],
      ["Zora", 1, 0, 0, 0],
    ]);
    expect(t).toMatchObject({ untiedCents: 8, unestimated: 1, total: { runs: 5, failed: 1, cents: 50, minutes: 35 } });
  });

  it("puts the day's total first, one line per agent after it, and spend it cannot tie to an agent on its own line", () => {
    const out = logLines({ runs: RUNS, spend: SPEND, estimates: EST });
    expect(out).toMatchObject({ read: 2, unread: 0 });
    expect(out.lines).toEqual([
      "Yesterday: 5 duty runs (1 failed), $0.50 Claude API spend, about 35 min of your time saved (estimate; 1 duty has no estimate yet).",
      "Simone: 3 runs, $0.12, about 35 min saved.",
      "Camille: 1 run (1 failed), $0.30.",
      "Zora: 1 run, $0.00.",
      "Not tied to an agent: $0.08 of Claude API spend.",
    ]);
  });

  it("says a part was not read instead of a quiet zero", () => {
    const out = logLines({ runs: RUNS, spend: null, spendError: "D1 timed out", estimates: EST });
    expect(out).toMatchObject({ read: 1, unread: 1 });
    expect(out.lines[0]).toContain("spend not read (D1 timed out)");
    expect(out.lines[1]).toBe("Simone: 3 runs, about 35 min saved.");
    const noRuns = logLines({ runs: null, runsError: "no answer", spend: [], estimates: EST });
    expect(noRuns.lines).toEqual(["Yesterday: runs not read (no answer), $0.00 Claude API spend, time saved not read."]);
  });

  it("writes hours once past an hour", () => {
    expect(minutesText(35)).toBe("35 min");
    expect(minutesText(60)).toBe("1 h");
    expect(minutesText(155)).toBe("2 h 35 min");
  });

  it("keeps every minute estimate a positive number with a reason, so the email's estimate can be checked", () => {
    const est = loadEstimates();
    expect(Object.keys(est).length).toBeGreaterThanOrEqual(10);
    for (const [id, e] of Object.entries(est) as [string, any][]) {
      expect(id).toMatch(/^duty_/);
      expect(e.minutes).toBeGreaterThan(0);
      expect(String(e.why).length).toBeGreaterThan(10);
    }
  });

  it("is a named stop when nothing at all could be read, and writes its morning section otherwise", async () => {
    const none = async () => ({ runsError: "x", spendError: "x" });
    await expect(run({ reads: none, write: () => {}, estimates: EST })).rejects.toThrow("NAMED STOP [RUN_LOG_NOTHING_READ]");
    const wrote: any[] = [];
    await run({ reads: async () => ({ runs: RUNS, spend: SPEND }), write: (s: string, d: any) => wrote.push([s, d.title, d.lines.length]), estimates: EST });
    expect(wrote).toEqual([[SECTION, TITLE, 5]]);
    const dry: any[] = [];
    await run({ reads: async () => ({ runs: RUNS, spend: SPEND }), write: (s: string) => dry.push(s), dry: true, estimates: EST });
    expect(dry).toEqual([]);
  });

  it("runs in the cloud every morning from Boss OS's own clock, owned by Simone, before the 06:40 email", () => {
    const row = manifest.rows.find((r: any) => r.id === "run-log");
    expect(row).toMatchObject({ system: "github", slots: ["daily 05:45"], emails: false, trigger: { clock: "worker", event: "job-run-log", file: ".github/workflows/job-run-log.yml" } });
    expect(manifest.workerJobs["run-log"]).toMatchObject({ owner: "Simone" });
    expect(workflow).toContain("types: [job-run-log]");
    expect(workflow).not.toMatch(/^\s*schedule:/m);
    expect(MORNING_SECTION_SPECS.find((s: any) => s.name === SECTION)).toBeTruthy();
    expect(yourDay).toContain("ownBlock(m.run_log)");
  });
});
