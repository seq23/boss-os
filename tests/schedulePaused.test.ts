/**
 * PAUSED ON THE PAGE = SWITCHED OFF ON GITHUB (4 Dec 2026). Her pauses (creator-network parked, the two LinkedIn
 * posters until LinkedIn grants page API access, every How We Know loop, Whisper Almanac's Search Console daily) were
 * made with `gh workflow disable`, and the Schedule page and Social Map still showed those jobs running. The Schedule
 * row's `paused` is held to GitHub's live state by `npm run schedule:check` (pausedProblems, read on her Mac); the
 * Social Map's status is held to the Schedule here, in CI (pausedJobProblems). Both pages render the word "Paused".
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cronProblems, pausedProblems, readSchedule } from "../scripts/ops/lib/schedule.mjs";
import { pausedJobProblems, readManifest } from "../scripts/ops/lib/social-map.mjs";
import { itemPaused, summaryLine, SCHEDULE } from "../src/client/boss/pages/Schedule";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const m = readSchedule(ROOT);
const social = readManifest(ROOT);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** GitHub's live state as of 4 Dec 2026 (gh api repos/seq23/<repo>/actions/workflows: state disabled_manually). */
const OFF_4_DEC: Record<string, string[]> = {
  "creator-network": ["daily-creator-network.yml", "weekly-owner-report.yml"],
  "sprylabs-hpc-site": ["aplayermode-linkedin.yml"],
  approvalprep: ["linkedin-posts.yml"],
  "whisperalmanac-site": ["search-console-daily.yml", "entity-backlink-watch.yml", "post-deploy-live-check.yml", "weekly-outcome-report.yml"],
  "how-we-know": ["entity-backlink-watch.yml", "loop-daily-runway.yml", "loop-demand.yml", "loop-food-author.yml", "loop-fri-measure.yml",
    "loop-fri-publish.yml", "loop-imagery-harvest.yml", "loop-mon-draft.yml", "loop-money-author.yml", "loop-monthly-review.yml",
    "loop-quarterly-taxonomy-refresh.yml", "loop-reach.yml", "loop-repackage.yml", "loop-sat-score.yml", "loop-shorts-cloud.yml",
    "loop-sun-digest.yml", "loop-sun-rank.yml", "loop-upload-cloud.yml", "loop-whisper-author.yml", "search-console-daily.yml", "site-post-deploy-check.yml"],
};
const off = (repo: string) => new Set((OFF_4_DEC[repo] ?? []).map((f) => `.github/workflows/${f}`));

describe("the Schedule's paused rows agree with GitHub", () => {
  it("every workflow she switched off on 4 Dec has a paused row, and no paused row is switched on", () => {
    for (const repo of Object.keys(OFF_4_DEC)) expect(pausedProblems(m, repo, off(repo)), repo).toEqual([]);
    expect(m.rows.filter((r: any) => r.paused).length).toBe(26);
  });
  it("a paused row whose workflow runs, and a switched-off workflow shown running, are both caught", () => {
    const running = new Set([...off("approvalprep")].filter((f) => !f.endsWith("linkedin-posts.yml")));
    expect(pausedProblems(m, "approvalprep", running)).toEqual(["approvalprep-linkedin-posts: the Schedule page shows it paused, but approvalprep/.github/workflows/linkedin-posts.yml is switched on on GitHub"]);
    const unpaused = clone(m);
    delete unpaused.rows.find((r: any) => r.id === "how-we-know-loop-reach").paused;
    expect(pausedProblems(unpaused, "how-we-know", off("how-we-know"))).toEqual(["how-we-know-loop-reach: how-we-know/.github/workflows/loop-reach.yml is switched off on GitHub, but the Schedule page shows it running; give the row paused (why)"]);
  });
  it("an unread state is a problem, never 'all running'", () => {
    expect(pausedProblems(m, "how-we-know", null)[0]).toMatch(/could not be read from GitHub, so \d+ row\(s\)' paused state is unchecked/);
  });
  it("a paused row's switched-off file is not 'no schedule any more'", () => {
    expect(cronProblems(m, "approvalprep", [], -6).filter((p: string) => p.startsWith("approvalprep-linkedin-posts:"))).toEqual([]);
  });
});

describe("the pages say Paused", () => {
  it("the Schedule summary counts the paused jobs; a week line whose every job is paused is paused, one with a running job is not", () => {
    expect(summaryLine()).toMatch(/\d+ scheduled jobs in all \(26 paused\), listed at the bottom\./);
    expect(itemPaused({ refs: ["how-we-know-loop-mon-draft"] })).toBe(true);
    expect(itemPaused({ refs: ["how-we-know-loop-mon-draft", SCHEDULE.rows.find((r) => !r.paused)!.id] })).toBe(false);
    expect(itemPaused({ refs: [] })).toBe(false);
  });
  it("the Schedule page renders a paused job as Paused, with why and 'Not running'", async () => {
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { createElement } = await import("react");
    const { Schedule } = await import("../src/client/boss/pages/Schedule");
    const html = renderToStaticMarkup(createElement(Schedule));
    const card = html.slice(html.indexOf('data-testid="schedule-job-approvalprep-linkedin-posts"'));
    expect(card.slice(0, 900)).toMatch(/Paused<\/span>.*until LinkedIn grants page API access.*Not running \(was /s);
  });
  it("the Social Map: an account whose every posting job is paused says paused (the LinkedIn pages, the creator Buffer)", () => {
    expect(pausedJobProblems(m, social)).toEqual([]);
    for (const id of ["ap-linkedin", "apm-linkedin", "hwk-youtube", "creator-buffer"]) expect(social.rows.find((r: any) => r.id === id)?.status, id).toBe("paused");
    const wrong = clone(social);
    wrong.rows.find((r: any) => r.id === "ap-linkedin")!.status = "planned";
    expect(pausedJobProblems(m, wrong)).toEqual(["ap-linkedin: every job that posts to it is paused on the Schedule (approvalprep-linkedin-posts), so its status is paused, not planned"]);
    expect(pausedJobProblems({ rows: [] }, social)[0]).toMatch(/cannot see anything/);
  });
});
