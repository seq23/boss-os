import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROSTER, businessKit, kitProblems, syncScorecard, LOOP_DUTY } from "../src/shared/boss/businesses/roster.mjs";
import { BUSINESS_SLUGS } from "../src/shared/boss/brains/brain.mjs";
import { shapeProblems } from "../src/shared/boss/scorecard/scorecard.mjs";
import { main, siteUp } from "../scripts/ops/business-loops.mjs";

const repo = join(__dirname, "..");
const sites = JSON.parse(readFileSync(join(repo, "src/shared/boss/searchReadiness/sites.json"), "utf8")).grid_repos;
const scorecard = JSON.parse(readFileSync(join(repo, "src/shared/boss/scorecard/manifest.json"), "utf8"));
const team = ["Simone", "Camille", "Danielle", "Monique", "Imani", "Kendra", "Toni", "Zora", "Noelle"];
const env = (rows = scorecard.rows, extraFiles: string[] = []) => ({
  brainSlugs: BUSINESS_SLUGS, scorecardRows: rows, gridSites: sites, otherNames: team,
  fileExists: (p: string) => extraFiles.includes(p) || existsSync(join(repo, p)),
});

const fake = {
  key: "fake-candles", name: "Fake Candles", brain: "spry",
  owner: { name: "Odessa", title: "General Manager, Fake Candles" },
  grid: ["Time-2-Read"],
  scorecard: { newRow: {
    id: "fake-candles-signups", initiative: "Fake Candles sign-ups", result: "Sign-ups, then repeat visitors", business: "spry",
    first: { label: "sign-ups a week", by: 30, floor: { op: ">=", value: 1 }, reader: "d1", params: { db: "boss-os", sql: "SELECT 1 AS n" } },
    real: { label: "sign-ups a week", by: 60, floor: { op: ">=", value: 3 }, reader: "d1", params: { db: "boss-os", sql: "SELECT 1 AS n" } },
    versionB: { text: "A different first page for the sign-up." },
  } },
};

describe("the business kit (one roster entry per business)", () => {
  it("every business on the real roster has all five parts and the manifest is in step", () => {
    expect(ROSTER.map((e) => e.key)).toEqual(["wkys", "time-2-read", "industry-guides", "youtube", "kdp"]);
    expect(kitProblems(ROSTER, env())).toEqual([]);
    expect(syncScorecard(scorecard, ROSTER)).toEqual(scorecard);
    expect(shapeProblems(scorecard)).toEqual([]);
  });

  it("adding a business is ONE entry: owner, brain, daily loop, scorecard row and playbook all appear", () => {
    const roster = [...ROSTER, fake];
    // Before sync: the entry alone names what is missing, by name.
    const before = kitProblems(roster, env());
    expect(before.some((p) => p.includes("fake-candles-signups is not in the manifest"))).toBe(true);
    expect(before.some((p) => p.includes("no playbook at docs/businesses/fake-candles.md"))).toBe(true);
    // businesses:sync writes the row (and the playbook stub); then the kit is whole.
    const synced = syncScorecard(scorecard, roster, "2026-12-04");
    expect(shapeProblems(synced)).toEqual([]);
    expect(kitProblems(roster, env(synced.rows, ["docs/businesses/fake-candles.md"]))).toEqual([]);
    const kit = businessKit(roster, sites).find((k) => k.key === "fake-candles")!;
    expect(kit.owner).toEqual({ name: "Odessa", title: "General Manager, Fake Candles" });
    expect(kit.brain).toBe("spry");
    expect(kit.loop.duty).toBe(LOOP_DUTY);
    expect(kit.loop.signals).toContainEqual({ kind: "site_up", domain: "time-2-read.com" });
    expect(kit.loop.signals).toContainEqual({ kind: "scorecard", row: "fake-candles-signups" });
    expect(kit.scorecard).toEqual(["fake-candles-signups"]);
    expect(kit.playbook).toBe("docs/businesses/fake-candles.md");
    expect(synced.rows.find((r: { id: string }) => r.id === "fake-candles-signups")!).toMatchObject({ kit: "fake-candles", owner: "Odessa · the daily business loop", jobs: [] });
  });

  it("refuses a West Peek name, a taken name, an unknown brain, a money row and a loop that reads nothing", () => {
    const bad = (over: object) => kitProblems([{ ...fake, ...over }], env(syncScorecard(scorecard, [fake]).rows, ["docs/businesses/fake-candles.md"]));
    expect(bad({ owner: { name: "Parker", title: "x" } }).join()).toMatch(/starts with P or W/);
    expect(bad({ owner: { name: "Simone", title: "x" } }).join()).toMatch(/already taken/);
    expect(bad({ brain: "personal" }).join()).toMatch(/not a business brain/);
    expect(bad({ scorecard: { rows: ["spry-kdp"] } }).join()).toMatch(/judges money/);
    expect(bad({ grid: [], scorecard: { rows: [] } }).join()).toMatch(/no activity scorecard row/);
  });
});

describe("the daily business loop (Rule 0, outages)", () => {
  const rows = scorecard.rows;
  const deps = (over: object = {}) => {
    const written: Record<string, unknown[]> = {};
    return {
      written,
      d: {
        roster: [ROSTER[0]], sites, rows,
        fetch: async () => new Response("ok", { status: 200 }),
        readMetric: async () => ({ raw: 2, error: null }),
        readLeads: async () => ({ ok: true, current: 2, previous: 0 }),
        ctx: {}, loadState: () => ({}), saveState: () => {},
        toMorning: (section: string, add: { lines: unknown[] }) => { written[section] = add.lines; return true; },
        ...over,
      },
    };
  };

  it("a normal run writes one status line per business and exits 0", async () => {
    const { d, written } = deps();
    expect(await main(["--auto"], d)).toBe(0);
    expect((written.business_status as { text: string }[])[0]!.text).toMatch(/^Celeste · We Keep You Spry: wekeepyouspry.com up · .*2 requests in 28 days/);
    expect(written.businesses).toEqual([]);
  });

  it("every source failing is NAMED STOP exit 2, never a quiet day, and says the business could not be read", async () => {
    const { d, written } = deps({
      fetch: async () => { throw new Error("network down"); },
      readMetric: async () => ({ raw: null, error: "NAMED STOP [SOURCE_FAILED] key refused" }),
      readLeads: async () => { throw new Error("Cloudflare refused"); },
    });
    expect(await main(["--auto"], d)).toBe(2);
    expect(JSON.stringify(written.businesses)).toMatch(/BUSINESS_UNREAD/);
    expect(JSON.stringify(written.business_status)).toMatch(/not read/);
    expect(JSON.stringify(written.business_status)).not.toMatch(/ up /);
  });

  it("a site that went down since yesterday is one morning line; a site that answers 5xx is down, an unanswered one is not read", async () => {
    expect((await siteUp("x.test", async () => new Response("", { status: 503 }))).state).toBe("alert");
    expect((await siteUp("x.test", async () => { throw new Error("ECONNRESET"); })).state).toBe("stop");
    const { d, written } = deps({ fetch: async () => new Response("", { status: 503 }), loadState: () => ({ "wkys:up:wekeepyouspry.com": "ok" }) });
    await main(["--auto"], d);
    expect(written.businesses).toEqual([{ key: "wkys:up:wekeepyouspry.com", text: "Celeste · We Keep You Spry: wekeepyouspry.com answers 503 (was fine)." }]);
  });

  it("an unknown business is refused by name", async () => {
    const { d } = deps();
    expect(await main(["--business", "nope"], d)).toBe(2);
  });
});
