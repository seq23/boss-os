/**
 * Plan review (src/shared/boss/planReview.mjs): the lesson of 4-5 Dec 2026, seen 19 times. Plans to her
 * carried constraints with no written rule of hers behind them, skipped owned areas in the daily flow and
 * growth, used abbreviations she had to ask about, and went out as strategy with inputs blank.
 * Every plan and map here is an invented TEST fixture (the repo is public).
 */
import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constraintSource, etaHours, itemProblems, ownedBy, reviewPlan, STRATEGY_INPUTS, undefinedAbbreviations } from "../src/shared/boss/planReview.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import RULES from "../src/shared/boss/rules.json" with { type: "json" };

const MAP = {
  agents: [{ name: "Tess", role: "TEST growth", status: "live" }, { name: "Otto", role: "TEST other", status: "live" }],
  businesses: [
    { key: "test-co", label: "TEST Co", status: "live", lead: "Tess", units: [
      { key: "test-app", label: "TEST App", status: "live", lead: "Tess" },
      { key: "test-other", label: "TEST Other", status: "live", lead: "Otto" },
    ] },
    { key: "test-held", label: "TEST Held", status: "paused", lead: "Tess", aliases: ["held"] },
  ],
};
const A_RULE = (RULES as any).rules[0].id as string;

const inputs = STRATEGY_INPUTS.map((k) => `- ${k}: TEST ${k} value`).join("\n");
const GOOD = `# TEST Co growth strategy
Owner: Tess
Kind: strategy

## Constraints
- No paid ads this month (rule: ${A_RULE})
- Pinterest stays manual (her words, 4 Dec 2026: "TEST words")
- Weekly cap of three posts (brain spry, 2026-12-04)
- No health claims (R-WEB-03)

## Daily flow
- Tess: reads the TEST dashboard at 10:00
- test-co: one post a day
- TEST App: one search page a day
- held: paused until she says

## Growth
- Tess: one experiment a week
- test-co: search first
- test-app: store listing refresh
- test-held: none while paused

## Inputs
${inputs}

## Glossary
- KPI: key performance indicator, the one number each area is judged on

Each area's KPI is in the brain. Search Engine Optimization (SEO) leads, then App Store Optimization (ASO).
`;

describe("plan review", () => {
  it("passes a plan that is sourced, complete and defined", () => {
    const r = reviewPlan(GOOD, { map: MAP });
    expect(r.fails).toEqual([]);
    expect(r.questions).toEqual([]);
    expect(r.owner).toBe("Tess");
    expect(r.kind).toBe("strategy");
  });

  it("an unsourced constraint, or one citing a rule that does not exist, is a question for her, not a fail", () => {
    const md = GOOD.replace("- No health claims (R-WEB-03)", "- Only two channels at a time\n- No outreach on Mondays (rule: not-a-real-rule)");
    const r = reviewPlan(md, { map: MAP });
    expect(r.fails).toEqual([]);
    expect(r.questions).toHaveLength(2);
    expect(r.questions.join("\n")).toMatch(/Only two channels/);
    expect(r.questions.join("\n")).toMatch(/not-a-real-rule/);
    expect(constraintSource("TEST (owner, 2026-12-05)")).toBeTruthy();
    expect(constraintSource("TEST, because it seems wise")).toBeNull();
  });

  it("every area the owner leads, and the owner, needs a daily-flow and a growth entry", () => {
    const md = GOOD.replace("- TEST App: one search page a day\n", "").replace("- Tess: one experiment a week\n", "").replace("- test-held: none while paused", "- test-held: TBD");
    const r = reviewPlan(md, { map: MAP });
    expect(r.fails).toHaveLength(3);
    expect(r.fails.join("\n")).toMatch(/TEST App .*daily flow/);
    expect(r.fails.join("\n")).toMatch(/Tess .*growth/);
    expect(r.fails.join("\n")).toMatch(/TEST Held .*growth/);
    // Another agent's unit is not this plan's to cover.
    expect(r.fails.join("\n")).not.toMatch(/TEST Other/);
    expect(reviewPlan(GOOD.replace(/## Growth[\s\S]*?## Inputs/, "## Inputs"), { map: MAP }).fails.join("\n")).toMatch(/no "## Growth" section/);
  });

  it("an owner who is not on the map is undefined; a plan with no owner is asked who owns it", () => {
    expect(reviewPlan(GOOD.replace("Owner: Tess", "Owner: Nobody"), { map: MAP }).fails.join("\n")).toMatch(/not an agent on the business map/);
    expect(reviewPlan(GOOD.replace("Owner: Tess\n", ""), { map: MAP }).questions.join("\n")).toMatch(/Who owns this plan/);
  });

  it("every abbreviation is spelled out once or in the glossary", () => {
    const md = GOOD.replace("Search Engine Optimization (SEO) leads", "SEO leads") + "\nThe CTR and the LTV come later; OK, TEST, NOT, NEVER and AWAITING are words, `CI` and https://x.test/ABC are code.\n";
    expect(undefinedAbbreviations(md)).toEqual(["SEO", "CTR", "LTV"]);
    expect(reviewPlan(md, { map: MAP }).fails).toHaveLength(3);
    expect(undefinedAbbreviations("LP (limited partner) replies first.")).toEqual([]);
    expect(undefinedAbbreviations("## Glossary\n- DAU: TBD\n\nDAU grows.")).toEqual(["DAU"]);
  });

  it("a strategy plan with an empty required input fails, and so does one with no inputs", () => {
    const blank = GOOD.replace("- kill rule: TEST kill rule value", "- kill rule: [MISSING]").replace("- season: TEST season value", "- season:");
    const r = reviewPlan(blank, { map: MAP });
    expect(r.fails).toEqual(['strategy input "kill rule" is empty.', 'strategy input "season" is empty.']);
    expect(reviewPlan(GOOD.replace("- strategy: TEST strategy value\n", ""), { map: MAP }).fails).toEqual(['strategy input "strategy" is empty.']);
    expect(reviewPlan(GOOD.replace("## Glossary", "- budget (required): \n\n## Glossary"), { map: MAP }).fails).toEqual(['strategy input "budget" is empty.']);
    expect(reviewPlan(GOOD.replace(/## Inputs[\s\S]*?## Glossary/, "## Glossary"), { map: MAP }).fails.join("\n")).toMatch(/no "## Inputs" section/);
    // A plan that is not a strategy plan is not held to the strategy inputs.
    expect(reviewPlan(GOOD.replace("Kind: strategy", "Kind: build").replace("growth strategy", "growth").replace(/## Inputs[\s\S]*?## Glossary/, "## Glossary"), { map: MAP }).fails).toEqual([]);
  });

  it("each work item states size and an ETA in hours; an under-one-day item due past tomorrow needs a reason", () => {
    const today = new Date("2026-12-09T15:00:00Z");
    const plan = (items: string) => GOOD + `\n## Items\n${items}\n`;
    const ok = "- Fix the TEST link: size S; ETA 2h; due 2026-12-10\n- Rebuild TEST page: size L; ETA 3 days; due 15 Dec 2026\n- Small TEST tweak: size S; ETA 1h; due 2026-12-14; reason waiting on her yes of 9 Dec 2026";
    expect(reviewPlan(plan(ok), { map: MAP, today }).fails).toEqual([]);
    expect(reviewPlan(GOOD, { map: MAP, today }).fails).toEqual([]); // no Items section: nothing to check
    const r = reviewPlan(plan("- TEST a: ETA 2h\n- TEST b: size S\n- TEST c: size S; ETA 2h; due 2026-12-12\n- TEST d: size S; ETA 2h; due 2026-12-12; reason TBD"), { map: MAP, today });
    expect(r.fails).toHaveLength(4);
    expect(r.fails.join("\n")).toMatch(/TEST a.*no size/);
    expect(r.fails.join("\n")).toMatch(/TEST b.*no ETA in hours/);
    expect(r.fails.join("\n")).toMatch(/TEST c.*due after tomorrow/);
    expect(etaHours("ETA: 2 days")).toBe(48);
    expect(itemProblems("x: size M; ETA 20h", today)).toEqual([]);
    // A date in the item's own name is not its due date.
    expect(itemProblems("Prep TEST for the 20 Dec 2026 launch: size S; ETA 2h; due 10 Dec 2026", today)).toEqual([]);
    expect(itemProblems("Prep TEST for the 1 Dec 2026 recap: size S; ETA 2h; due 20 Dec 2026", today)).toHaveLength(1);
  });

  it("an empty plan is a failure, never a pass over nothing", () => {
    expect(reviewPlan("   ").fails).toHaveLength(1);
  });

  it("reads the live business map: every lead agent owns at least one area", () => {
    const leads = new Set((BUSINESS_MAP.businesses as any[]).flatMap((b) => [b.lead, ...(b.units ?? []).map((u: any) => u.lead)]).filter(Boolean));
    expect(leads.size).toBeGreaterThan(0);
    for (const lead of leads) expect(ownedBy(lead)?.areas.length).toBeGreaterThan(0);
  });

  it("the CLI exits 0 on a clean plan, 1 on a failing one, 2 when nothing was read", () => {
    const dir = mkdtempSync(join(tmpdir(), "plan-review-"));
    const lead = (BUSINESS_MAP.businesses as any[]).find((b) => b.lead)!;
    const areas = ownedBy(lead.lead)!.areas.map((a: any) => `- ${a.key}: TEST`).join("\n");
    const live = `# TEST plan\nOwner: ${lead.lead}\n\n## Daily flow\n- ${lead.lead}: TEST\n${areas}\n\n## Growth\n- ${lead.lead}: TEST\n${areas}\n`;
    writeFileSync(join(dir, "ok.md"), live);
    writeFileSync(join(dir, "bad.md"), live + "\nThe XYZQ grows.\n");
    const run = (...f: string[]) => { try { execFileSync("node", ["scripts/ops/plan-review.mjs", ...f], { stdio: "pipe" }); return 0; } catch (e: any) { return e.status; } };
    expect(run(join(dir, "ok.md"))).toBe(0);
    expect(run(join(dir, "bad.md"))).toBe(1);
    expect(run(join(dir, "missing.md"))).toBe(2);
  });
});
