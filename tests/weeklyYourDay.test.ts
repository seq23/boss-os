import { describe, expect, it } from "vitest";
import { buildDay } from "../scripts/ops/your-day.mjs";
import { migrationFloors } from "../scripts/ops/lib/schedule.mjs";
import { readFileSync, readdirSync } from "node:fs";

/**
 * THE WEEKLY BRIEFING'S MONDAY BLOCK IN HER MORNING EMAIL (21 Dec 2026): its own titled block with ONE button, left out when
 * nothing was written, never merged into another section. Invented data only: the repo is public.
 */
const NOW = Date.parse("2026-12-21T12:40:00Z"); // Monday 06:40 Central
const base = { diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, paused: new Set() };
const weekly = {
  section: "weekly", at: new Date(NOW).toISOString(), title: "Weekly briefing 004",
  lines: ["Examplecorp's tender priced at a stated discount; verify the source before anything else.", "Internal research, not an offer or a recommendation. Do not forward."],
  link: { label: "Read the weekly briefing →", url: "https://boss.sequoiataylor.com/?view=weekly" },
};

describe("the Monday block", () => {
  it("is its own block, titled for the briefing, with its lines and its one button", () => {
    const e = buildDay({ ...base, morning: { weekly } } as any, NOW);
    expect(e.text).toContain("Weekly briefing 004");
    expect(e.text).toContain("verify the source before anything else");
    expect(e.text).toContain("Do not forward.");
    expect(e.html).toContain("?view=weekly");
    expect(e.html.match(/view=weekly/g)).toHaveLength(1);
  });

  it("is left out when the Worker wrote no lines, and never shows a Weekly title of its own invention", () => {
    const none = buildDay({ ...base, morning: { weekly: { ...weekly, lines: [] } } } as any, NOW);
    expect(none.text).not.toContain("Weekly briefing 004");
    expect(none.html).not.toContain("view=weekly");
    const missing = buildDay({ ...base, morning: {} } as any, NOW);
    expect(missing.text).not.toContain("Weekly briefing");
  });
});

describe("migration 0427 is pinned", () => {
  const dir = new URL("../migrations/", import.meta.url).pathname;
  const file = readdirSync(dir).find((f) => f.startsWith("0427"))!;
  const sql = readFileSync(dir + file, "utf8");

  it("adds the table, the private data policy and the Monday duty, additive only", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS weekly_briefings/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS idx_weekly_for_day ON weekly_briefings\(for_day\)/);
    expect(sql).toMatch(/'weekly_briefings', 'duties', 'CLOUD_SYNC', 'LOCAL_ONLY'/);
    expect(sql).toMatch(/'duty_exec_weekly'[\s\S]*'America\/Chicago',\s*'weekly', 1,/);
    expect(sql).not.toMatch(/\bDROP\b/i);
    expect(sql).toMatch(/schema_version/);
  });

  it("names its output floor on ONE line, the same one the Schedule row states", () => {
    const f = migrationFloors(sql).get("duty_exec_weekly");
    expect(f).toEqual({ floor: 1, runs: 1, metric: "issues delivered", reason: expect.stringContaining("named stop") });
  });
});
