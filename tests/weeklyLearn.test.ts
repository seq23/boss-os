import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// @ts-ignore plain ESM script
import { learnLines, sortDuties, run, testSetLine, correctionsLine, scorecardLines, SCORE_COMMAND, SECTION, TITLE } from "../scripts/ops/weekly-learn.mjs";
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
    expect(out).toMatchObject({ read: 3, unread: 4 });
    expect(out.lines).toEqual([
      "What worked: Simone: Inbox tidy (15 mails filed).",
      "Checks that ran clean and found nothing to do: 1.",
      "What did not: Zora: Scout, failed 1 of 1 runs (token expired); Simone: Hours, ran but made nothing.",
      "Bets judged: spry LinkedIn, keep (Founder posts beat brand posts).",
      "On trial a week or more, keep or drop on the Tools page: Tally.",
      "A week later: not read (D1 timed out).",
      "Agent test sets: not read (no answer).",
      "Your corrections: not read (no answer).",
      "Scorecard lessons: not read (no answer).",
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
    expect(out.lines).toContain("Adopted a week ago, did it help? Granola. Whether it saved time is yours to say: the run log counts duty runs, not time saved.");
    expect(out.lines[0]).toBe("What worked: no duty ran last week.");
  });

  it("is a named stop when nothing at all could be read, and writes its morning section otherwise", async () => {
    const none = async () => ({ dutiesError: "x", betsError: "x", tryingError: "x", adoptedError: "x", scoresError: "x", correctionsError: "x" });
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

  it("names each seat whose test set was never scored, is failing or is stale, with the command that re-scores them", () => {
    const now = Date.UTC(2026, 11, 21, 11);
    const day = 86_400_000;
    const seats = [
      { name: "Kendra", ok: 4, total: 4, scored_at: now - 2 * day },
      { name: "Toni", ok: 3, total: 4, scored_at: now - 1 * day },
      { name: "Zora", ok: 4, total: 4, scored_at: now - 12 * day },
      { name: "Imani", ok: null, total: null, scored_at: null },
    ];
    expect(testSetLine(seats, now)).toBe(`Agent test sets to re-score or fix: Toni, 3 of 4 passed; Zora, last scored 12 days ago; Imani, never scored. On the Mac: ${SCORE_COMMAND}`);
    expect(testSetLine(seats.slice(0, 1), now)).toBe("Agent test sets: the 1 seat passes its brief-gate self-test (oldest score 2 days).");
    expect(testSetLine(seats.slice(0, 1).concat({ name: "Simone", ok: 5, total: 5, scored_at: now - 6 * day }), now)).toBe("Agent test sets: all 2 seats pass their brief-gate self-test (oldest score 6 days).");
    expect(testSetLine([], now)).toBeNull();
    const out = learnLines({ duties: [], bets: [], trying: [], adopted: [], scores: seats.slice(0, 1), corrections: [], scorecard: { rows: {} }, now });
    expect(out).toMatchObject({ read: 7, unread: 0 });
    expect(out.lines.at(-3)).toMatch(/^Agent test sets: the 1 seat passes/);
  });

  it("reads only seats that owe work and are not retired, each with its latest score", () => {
    const src = readFileSync("scripts/ops/weekly-learn.mjs", "utf8");
    expect(src).toMatch(/WHERE e\.owes IS NOT NULL AND COALESCE\(e\.status, ''\) <> 'retired'/);
    expect(src).toMatch(/ORDER BY x\.scored_at DESC LIMIT 1/);
  });

  it("counts her corrections per agent and names each kind that came twice or more, never a note's words", () => {
    expect(correctionsLine([])).toBe("Your corrections last week: none.");
    const rows = [
      { agent: "Noelle", kind: "change", n: 3 },
      { agent: "Noelle", kind: "hold", n: 1 },
      { agent: "Simone", kind: "skip", n: 2 },
      { agent: "Wren", kind: "note", n: 1 },
    ];
    expect(correctionsLine(rows)).toBe("Your corrections last week: 7 (Noelle 4, Simone 2, Wren 1). Same kind twice or more: Noelle change (3); Simone skip (2); make each a rule, a check or a test so it is not corrected again.");
    expect(correctionsLine([{ agent: "Wren", kind: "note", n: 1 }])).toBe("Your corrections last week: 1 (Wren 1).");
    const out = learnLines({ duties: [], bets: [], trying: [], adopted: [], scores: [], corrections: rows });
    expect(out.lines.at(-2)).toMatch(/^Your corrections last week: 7/);
    expect(learnLines({ correctionsError: "D1 timed out" }).lines.at(-2)).toBe("Your corrections: not read (D1 timed out).");
  });

  it("reads last week's corrections as counts only, never the note column", () => {
    const src = readFileSync("scripts/ops/weekly-learn.mjs", "utf8");
    const q = src.match(/SELECT COALESCE\(e\.name, r\.agent\) AS agent[\s\S]*?GROUP BY[^`]*`/)?.[0] ?? "";
    expect(q).toMatch(/FROM owner_rewrite_reasons r/);
    expect(q).toMatch(/r\.created_at >= \$\{weekAgo\}/);
    expect(q).not.toMatch(/note/);
  });

  it("names each version B the Scorecard judged this week, and the pause review's record once it has 10 decisions (16 Dec 2026 panel)", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    const rows = {
      a: { record: { lessons: [{ on: "2026-12-14", channel: "email-outreach", channelLabel: "Email outreach", worked: false, attributable: false }, { on: "2026-11-02", channel: "search", worked: true }], decisions: [], history: [] } },
      b: { record: { lessons: [{ on: "2026-12-14", channel: "search", channelLabel: "Search", worked: true }], decisions: [], history: [] } },
    };
    expect(scorecardLines({ rows }, now)).toEqual(["Scorecard lessons: Email outreach, version B did not lift it (more than one change, so the cause is not known); Search, version B worked."]);
    expect(scorecardLines({ rows: {} }, now)).toEqual(["Scorecard lessons: no version B was judged this week."]);
    const decisions = Array.from({ length: 10 }, (_, i) => ({ on: "2026-09-01", recommended: "pause", chose: i < 4 ? "pause" : "keep", checkOn: "2026-10-31" }));
    const lines = scorecardLines({ rows: { c: { record: { lessons: [], decisions, history: [{ week: "2026-11-02", state: "On track" }] } } } }, now);
    expect(lines[1]).toMatch(/^The pause review: 10 decisions; you agreed with it 4 times; it suggested pausing 10 times; of 6 you kept running and could check 60 days on, it was right 0 times\. It may be time to change or cut it\.$/);
    expect(learnLines({ scorecardError: "D1 timed out" }).lines.at(-1)).toBe("Scorecard lessons: not read (D1 timed out).");
  });

  it("reads the Scorecard's stored state for the lessons, and only that setting", () => {
    const src = readFileSync("scripts/ops/weekly-learn.mjs", "utf8");
    expect(src).toMatch(/SELECT value FROM settings WHERE key = 'scorecard_state'/);
  });
});
