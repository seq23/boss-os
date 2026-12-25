/**
 * PAUSED ON THE PAGE = SWITCHED OFF ON GITHUB (4 Dec 2026). Her pauses (creator-network parked, the two LinkedIn
 * posters until LinkedIn grants page API access, every How We Know loop, Whisper Almanac's Search Console daily) were
 * made with `gh workflow disable`, and the Schedule page and Social Map still showed those jobs running. The Schedule
 * row's `paused` is held to GitHub's live state by `npm run schedule:check` (pausedProblems, read on her Mac); the
 * Social Map's status is held to the Schedule here, in CI (pausedJobProblems). Both pages render the word "Paused".
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cronProblems, launchdPausedProblems, parsePausedList, pausedProblems, PAUSED_LIST, readPausedList, readSchedule } from "../scripts/ops/lib/schedule.mjs";
import { pausedJobProblems, readManifest } from "../scripts/ops/lib/social-map.mjs";
import { reasonsFor } from "../src/shared/boss/switches/model.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { itemPaused, summaryLine, SCHEDULE } from "../src/client/boss/pages/Schedule";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const m = readSchedule(ROOT);
const social = readManifest(ROOT);
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
/** GitHub's live state as of 4 Dec 2026 (gh api repos/seq23/<repo>/actions/workflows: state disabled_manually). */
const OFF_4_DEC: Record<string, string[]> = {
  "creator-network": ["daily-creator-network.yml", "weekly-owner-report.yml"],
  "sprylabs-hpc-site": ["aplayermode-linkedin.yml", "aplayermode-pin-drip.yml"], // pin drip off after the 5 Dec channel review
  // The three posting files after linkedin-posts were switched off with social posting (read from GitHub 23 Dec 2026).
  approvalprep: ["linkedin-posts.yml", "pinterest-refill.yml", "brand-social-posts.yml", "threads-posts.yml"],
  "whisperalmanac-site": ["search-console-daily.yml", "entity-backlink-watch.yml", "post-deploy-live-check.yml", "weekly-outcome-report.yml"],
  "how-we-know": ["entity-backlink-watch.yml", "loop-daily-runway.yml", "loop-demand.yml", "loop-food-author.yml", "loop-fri-measure.yml",
    "loop-fri-publish.yml", "loop-imagery-harvest.yml", "loop-mon-draft.yml", "loop-money-author.yml", "loop-monthly-review.yml",
    "loop-quarterly-taxonomy-refresh.yml", "loop-reach.yml", "loop-repackage.yml", "loop-sat-score.yml", "loop-shorts-cloud.yml",
    "loop-sun-digest.yml", "loop-sun-rank.yml", "loop-upload-cloud.yml", "loop-whisper-author.yml", "search-console-daily.yml", "site-post-deploy-check.yml"],
};
const off = (repo: string) => new Set((OFF_4_DEC[repo] ?? []).map((f) => `.github/workflows/${f}`));

/** Her 23 Dec 2026 ruling (Time-2-Read brain): no search for Time-2-Read, heygetonmylevel included. */
const SEARCH_OFF_23_DEC = ["search-loop", "entity-backlink-watch", "search-console-daily", "weekly-outcome-report"];

describe("a job the business map has parked stays off, with or without its own note", () => {
  const searchOff = new Set(SEARCH_OFF_23_DEC.map((n) => `.github/workflows/${n}.yml`));
  const ids = SEARCH_OFF_23_DEC.map((n) => `heygetonmylevel-${n}`);
  it("each heygetonmylevel search job says why it is off, and the check is quiet once GitHub has them off", () => {
    for (const id of ids) expect(m.rows.find((r: any) => r.id === id)?.paused, id).toBeTruthy();
    expect(pausedProblems(m, "heygetonmylevel", searchOff)).toEqual([]);
  });
  it("the notes deleted to match what runs (23 Dec 2026, #1095) are still caught, by name", () => {
    const bare = clone(m);
    for (const r of bare.rows) if (ids.includes(r.id)) delete r.paused;
    const found = pausedProblems(bare, "heygetonmylevel", new Set());
    expect(found).toHaveLength(ids.length);
    for (const id of ids) expect(found.join("\n")).toContain(`${id}: the business map has Time-2-Read`);
  });
  it("a Mac job the map parks under `rows` is skipped by duty-run.sh, so being installed is not reported", () => {
    const row = clone(m).rows.find((r: any) => r.id === "t2r-groups");
    delete row.paused;
    const jobs = Object.fromEntries(row.trigger.launchd.map((l: string) => [l, []]));
    expect(launchdPausedProblems({ rows: [row] }, jobs, new Map())).toEqual([]);
  });

  it("the Switches page gives the map as the reason for a GitHub job whose own note is gone", () => {
    const row = clone(m).rows.find((r: any) => r.id === "heygetonmylevel-search-console-daily");
    delete row.paused;
    const reasons = reasonsFor(row, { map: BUSINESS_MAP, duties: new Map(), reads: new Map() });
    expect(reasons.map((x: any) => x.from)).toEqual(["Your business map"]);
  });
});

describe("the Schedule's paused rows agree with GitHub", () => {
  it("every workflow she switched off on 4 Dec has a paused row, and no paused row is switched on", () => {
    for (const repo of Object.keys(OFF_4_DEC)) expect(pausedProblems(m, repo, off(repo)), repo).toEqual([]);
    expect(m.rows.filter((r: any) => r.paused).length).toBeGreaterThanOrEqual(26);
  });
  it("a paused row whose workflow runs, and a switched-off workflow shown running, are both caught", () => {
    const running = new Set([...off("approvalprep")].filter((f) => !f.endsWith("linkedin-posts.yml")));
    expect(pausedProblems(m, "approvalprep", running)).toEqual(["approvalprep-linkedin-posts: the Schedule page shows it paused, but approvalprep/.github/workflows/linkedin-posts.yml is switched on on GitHub. Switch it off there; do not delete the note"]);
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
    expect(summaryLine()).toMatch(/\d+ scheduled jobs in all \(\d+ paused\), listed at the bottom\./);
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
    for (const id of ["ap-linkedin", "ap-pinterest", "apm-linkedin", "hwk-youtube", "creator-buffer"]) expect(social.rows.find((r: any) => r.id === id)?.status, id).toBe("paused");
    const wrong = clone(social);
    wrong.rows.find((r: any) => r.id === "ap-linkedin")!.status = "planned";
    expect(pausedJobProblems(m, wrong)).toEqual(["ap-linkedin: every job that posts to it is paused on the Schedule (approvalprep-linkedin-posts), so its status is paused, not planned"]);
    const pinsLive = clone(social);
    pinsLive.rows.find((r: any) => r.id === "ap-pinterest")!.status = "live_auto";
    expect(pausedJobProblems(m, pinsLive)).toEqual(["ap-pinterest: every job that posts to it is paused on the Schedule (approvalprep-pinterest-refill), so its status is paused, not live_auto"]);
    expect(pausedJobProblems({ rows: [] }, social)[0]).toMatch(/cannot see anything/);
  });
});

describe("launchd jobs held on the one paused list (11 Dec 2026)", () => {
  const mini = (paused?: string) => ({ rows: [{ id: "x", paused, trigger: { launchd: ["com.seq.x"] }, slots: [] }] });
  const held = parsePausedList("# comment\ncom.seq.x\tmanual\tbrokerage paused 4 Dec\n\nbad line\n")!;
  it("reads the Mac's paused-list path, distinguishing a missing file from an empty list", () => {
    expect(PAUSED_LIST).toBe(path.join(homedir(), ".config", "paused-jobs.tsv"));
    const dir = mkdtempSync(path.join(tmpdir(), "schedule-paused-"));
    const file = path.join(dir, path.basename(PAUSED_LIST));
    try {
      expect(readPausedList(file)).toBeNull();
      writeFileSync(file, "# no holds\n");
      expect(readPausedList(file)).toEqual(new Map());
      writeFileSync(file, "com.seq.x\tmanual\tbrokerage paused 4 Dec\n");
      expect(readPausedList(file)).toEqual(held);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("reads the list: label, until, why; comments and blank lines skipped", () => {
    expect(held.get("com.seq.x")).toEqual({ until: "manual", why: "brokerage paused 4 Dec" });
    expect(held.size).toBe(1);
    expect(parsePausedList(null)).toBeNull();
  });
  it("a held, absent job passes only when its row says paused", () => {
    expect(launchdPausedProblems(mini("brokerage paused"), {}, held)).toEqual([]);
    expect(launchdPausedProblems(mini(), {}, held)[0]).toMatch(/held on the paused list.*give the row paused/);
  });
  it("an absent job nobody held is still not installed, and an unread list says so", () => {
    expect(launchdPausedProblems(mini("x"), {}, new Map())[0]).toMatch(/not installed on this Mac$/);
    expect(launchdPausedProblems(mini("x"), {}, null)[0]).toMatch(/paused list could not be read/);
  });
  it("a row shown paused while its job is installed and not held is caught", () => {
    expect(launchdPausedProblems(mini("old reason"), { "com.seq.x": [] }, new Map())[0]).toMatch(/shows it paused, but launchd com.seq.x is installed/);
    expect(launchdPausedProblems(mini(), { "com.seq.x": [] }, new Map())).toEqual([]);
  });
  it("a job nobody ever installed passes only while its row says so, says paused, and it stays uninstalled", () => {
    const never = (paused?: string) => ({ rows: [{ ...mini(paused).rows[0]!, notInstalled: true }] });
    expect(launchdPausedProblems(never("never installed: why"), {}, new Map())).toEqual([]);
    expect(launchdPausedProblems(never(), {}, new Map())[0]).toMatch(/not installed on this Mac$/);
    expect(launchdPausedProblems(never("why"), { "com.seq.x": [] }, new Map())[0]).toMatch(/says never installed, but launchd com.seq.x is installed/);
  });
});
