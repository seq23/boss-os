import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// @ts-ignore plain ESM script
import { learnLines, sortDuties, run, SECTION, TITLE } from "../scripts/ops/weekly-learn.mjs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";

const manifest = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
const workflow = readFileSync(".github/workflows/job-weekly-learn.yml", "utf8");
const yourDay = readFileSync("scripts/ops/your-day.mjs", "utf8");

const RUNS = [
  { duty_id: "d1", name: "Inbox tidy", owner: "Simone", outcome: "ok", output_count: 12, output_metric: "mails filed" },
  { duty_id: "d1", name: "Inbox tidy", owner: "Simone", outcome: "ok", output_count: 3, output_metric: "mails filed" },
  { duty_id: "d2", name: "Scout", owner: "Zora", outcome: "failed", reason: "token expired" },
  { duty_id: "d3", name: "Hours", owner: "Simone", outcome: "ok", output_count: 0 },
  { duty_id: "d4", name: "Catch-ups", owner: "Simone", outcome: "ok", output_count: 0, output_floor: 0 },
];

describe("Simone's weekly learn", () => {
  it("sorts last week's duties into what worked (most outputs first) and what did not, with the reason", () => {
    const { worked, missed, clean } = sortDuties(RUNS);
    expect(clean.map((d: any) => d.name)).toEqual(["Catch-ups"]);
    expect(worked.map((d: any) => [d.name, d.outputs])).toEqual([["Inbox tidy", 15]]);
    expect(missed.map((d: any) => [d.name, d.why])).toEqual([["Scout", "failed 1 of 1 runs (token expired)"], ["Hours", "ran but made nothing"]]);
  });

  it("writes one line per part, and a part that could not be read says so instead of a quiet zero", () => {
    const out = learnLines({
      duties: RUNS,
      bets: [{ business: "spry", channel: "LinkedIn", verdict: "keep", lesson: "Founder posts beat brand posts" }],
      trying: [{ name: "Tally" }], adoptedError: "D1 timed out",
    });
    expect(out).toMatchObject({ read: 3, unread: 1 });
    expect(out.lines).toEqual([
      "What worked: Simone: Inbox tidy (15 mails filed).",
      "Checks that ran clean and found nothing to do: 1.",
      "What did not: Zora: Scout, failed 1 of 1 runs (token expired); Simone: Hours, ran but made nothing.",
      "Bets judged: spry LinkedIn, keep (Founder posts beat brand posts).",
      "On trial a week or more, keep or drop on the Tools page: Tally.",
      "A week later: not read (D1 timed out).",
    ]);
  });

  it("dates the adoption follow-up from the status change, never from the row's last refresh", () => {
    const src = readFileSync("scripts/ops/weekly-learn.mjs", "utf8");
    expect(src).toMatch(/status = 'adopted' AND status_changed_at > /);
    const mig = readFileSync("migrations/0418_boss_a_tools_status_change_is_dated.sql", "utf8");
    expect(mig).toMatch(/AFTER UPDATE OF status ON tool_suggestions/);
    expect(mig).toMatch(/schema_version/);
  });

  it("never claims an adopted tool saved time before the run and cost log exists", () => {
    const out = learnLines({ duties: [], bets: [], trying: [], adopted: [{ name: "Granola" }] });
    expect(out.lines).toContain("Adopted a week ago, did it help? Granola. Time saved is measured once the run and cost log lands.");
    expect(out.lines[0]).toBe("What worked: no duty ran last week.");
  });

  it("is a named stop when nothing at all could be read, and writes its morning section otherwise", async () => {
    const none = async () => ({ dutiesError: "x", betsError: "x", tryingError: "x", adoptedError: "x" });
    await expect(run({ reads: none, write: () => {} })).rejects.toThrow("NAMED STOP [WEEKLY_LEARN_NOTHING_READ]");
    const wrote: any[] = [];
    await run({ reads: async () => ({ duties: RUNS, bets: [], trying: [], adopted: [] }), write: (s: string, d: any) => wrote.push([s, d.title]) });
    expect(wrote).toEqual([[SECTION, TITLE]]);
    const dry: any[] = [];
    await run({ reads: async () => ({ duties: RUNS, bets: [], trying: [], adopted: [] }), write: (s: string) => dry.push(s), dry: true });
    expect(dry).toEqual([]);
  });

  it("runs in the cloud on Mondays from Boss OS's own clock, owned by Simone, and lands in Monday's email", () => {
    const row = manifest.rows.find((r: any) => r.id === "weekly-learn");
    expect(row).toMatchObject({ system: "github", slots: ["mon 05:25"], emails: false, trigger: { clock: "worker", event: "job-weekly-learn", file: ".github/workflows/job-weekly-learn.yml" } });
    expect(manifest.workerJobs["weekly-learn"]).toMatchObject({ owner: "Simone" });
    expect(workflow).toContain("types: [job-weekly-learn]");
    expect(workflow).not.toMatch(/^\s*schedule:/m);
    expect(MORNING_SECTION_SPECS.find((s: any) => s.name === SECTION)).toMatchObject({ expect: ["Monday"] });
    expect(yourDay).toContain("ownBlock(m.weekly_learn)");
  });
});
