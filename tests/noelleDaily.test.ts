import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
// @ts-ignore plain ESM script
import { dailyLines, bankedPosts, noelleLive, run, yesterdayOf, SECTION } from "../scripts/ops/noelle-daily.mjs";
import { MORNING_SECTION_SPECS, pausedSections } from "../src/shared/boss/mail/morningSections.mjs";

const manifest = JSON.parse(readFileSync("src/shared/boss/schedule/manifest.json", "utf8"));
const charter = readFileSync("scripts/ops/noelle/charter.md", "utf8");
const standing = readFileSync("scripts/ops/noelle/standing.md", "utf8");
const MAP_OFF = { agents: [{ name: "Noelle", status: "off" }], growthFocus: { queueLowBelow: 3 } };
const MAP_ON = { agents: [{ name: "Noelle", status: "live" }], growthFocus: { queueLowBelow: 3 } };

describe("Noelle's daily check (16 Dec 2026 plan, step 1)", () => {
  it("does nothing while the map holds her off, and says so by name", async () => {
    expect(noelleLive(MAP_OFF)).toBe(false);
    const r = await run({ map: MAP_OFF, reads: async () => { throw new Error("must not read"); } });
    expect(r.skipped).toMatch(/^SKIPPED \[NOELLE_OFF\]/);
  });

  it("names low queues, missed posts, wrong facts and the bank; an unread part says not read, never zero", () => {
    const out = dailyLines({
      today: "2026-12-16",
      context: { runs: [{ day: "2026-12-13", state: "done" }], aiWrongFacts: [{ site: "a.com" }, { site: "a.com" }, { site: "b.com" }] },
      calendar: { queues: { "pbs:tiktok": 1, "pbs:instagram": 5 }, unread: { "ap:threads": "no key" }, missed: [{ id: "p1" }] },
      bank: { count: 2 },
      lowBelow: 3,
    });
    expect(out).toMatchObject({ read: 4, unread: 0 });
    expect(out.lines.join("\n")).toMatch(/Queues: 1 of 2 under 3 posts ahead: pbs:tiktok \(1\); 1 not read/);
    expect(out.lines.join("\n")).toMatch(/Yesterday \(2026-12-15\): 1 post did not publish; last run 2026-12-13 done/);
    expect(out.lines.join("\n")).toMatch(/Wrong facts in AI answers to fix: a\.com 2, b\.com 1/);
    expect(out.lines.join("\n")).toMatch(/Next posts banked: 2 LinkedIn posts waiting/);
    const none = dailyLines({ today: "2026-12-16", contextError: "Boss OS refused", calendarError: "no queue", bank: { error: "bad" } });
    expect(none.read).toBe(0);
    expect(none.lines.every((l: string) => /not read/.test(l))).toBe(true);
  });

  it("nothing read at all is a named stop; something read writes the morning section", async () => {
    await expect(run({ map: MAP_ON, switchRead: async () => "", dry: true, reads: async () => ({ today: "2026-12-16", contextError: "x", calendarError: "y", bank: { error: "z" } }) }))
      .rejects.toThrow(/NAMED STOP \[NOELLE_DAILY_NOTHING_READ\]/);
    const written: any[] = [];
    const r = await run({ map: MAP_ON, switchRead: async () => "", write: (s: string, d: any) => written.push([s, d]), reads: async () => ({ today: "2026-12-16", context: { runs: [], aiWrongFacts: [] }, calendarError: "y", bank: { count: 0 } }) });
    // No run yet and no calendar: yesterday's publishing is unknown, so only wrong facts and the bank count as read.
    expect(r.read).toBe(2);
    expect(written[0][0]).toBe(SECTION);
    expect(written[0][1].lines.length).toBe(4);
  });

  it("reads the real post bank and computes yesterday in Central days", () => {
    expect(bankedPosts(undefined, () => ({ posted: [] })).error).toBeUndefined();
    expect(bankedPosts(() => "{").error).toMatch(/could not be read/);
    expect(yesterdayOf("2027-01-01")).toBe("2026-12-31");
  });

  it("a banked post the poster's ledger says went out is not counted; with no ledger the count is not read", () => {
    const bank = () => JSON.stringify({ posts: [{ id: "a" }, { id: "b" }, { id: "c", posted: true }] });
    expect(bankedPosts(bank, () => ({ posted: [{ id: "a" }] }))).toEqual({ count: 1 });
    // NEGATIVE: the ledger lives on the Mac; in the cloud it is absent, so the bank is not read, never "3 waiting".
    expect(bankedPosts(bank, () => null).error).toMatch(/on the Mac/);
    expect(bankedPosts(bank, () => ({})).error).toMatch(/no posted list/);
  });

  it("publishing is only 'every post published' when the Studio channels were read", () => {
    const base = { today: "2026-12-16", context: { runs: [{ day: "2026-12-13", state: "done" }], aiWrongFacts: [] }, bank: { count: 1 } };
    const ok = dailyLines({ ...base, calendar: { queues: { "porch-and-party:instagram": 4 }, unread: {}, missed: [] } });
    expect(ok.lines.join("\n")).toMatch(/Yesterday \(2026-12-15\): every scheduled post published; last run 2026-12-13 done/);
    // NEGATIVE: the calendar failed, so publishing is not read even though her run was.
    const noCal = dailyLines({ ...base, calendarError: "Buffer refused" });
    expect(noCal.lines.join("\n")).toMatch(/Yesterday \(2026-12-15\): publishing not read: Buffer refused; last run 2026-12-13 done/);
    expect(noCal.lines.join("\n")).not.toMatch(/every scheduled post published/);
    // NEGATIVE: a Studio channel unread (its missed list is then empty, not zero).
    const studio = dailyLines({ ...base, calendar: { queues: {}, unread: { "porch-and-party:instagram": "studio db unread" }, missed: [] } });
    expect(studio.lines.join("\n")).toMatch(/publishing not read: studio db unread/);
    expect(studio.lines.join("\n")).not.toMatch(/every scheduled post published/);
  });

  it("runs in the cloud on the Worker clock, never on the Mac, reads only, and its section is hidden while she is off", () => {
    const row = manifest.rows.find((r: any) => r.id === "growth-director-daily");
    expect(row.system).toBe("github");
    expect(row.trigger).toMatchObject({ clock: "worker", event: "job-growth-director-daily", file: ".github/workflows/job-growth-director-daily.yml" });
    expect(row.trigger.launchd).toBeUndefined();
    expect(manifest.workerJobs["growth-director-daily"]).toMatchObject({ owner: "Noelle" });
    const wf = readFileSync(".github/workflows/job-growth-director-daily.yml", "utf8");
    expect(wf).toMatch(/types: \[job-growth-director-daily\]/);
    expect(wf).toMatch(/npm run --silent noelle:daily/);
    expect(wf).not.toMatch(/^\s*schedule:/m);
    expect(row.emails).toBe(false);
    const spec = MORNING_SECTION_SPECS.find((s: any) => s.name === SECTION);
    expect(spec).toMatchObject({ business: "Noelle" });
    expect(pausedSections(MORNING_SECTION_SPECS, MAP_OFF as any).has(SECTION)).toBe(true);
    expect(pausedSections(MORNING_SECTION_SPECS, MAP_ON as any).has(SECTION)).toBe(false);
  });
});

describe("her charter matches her rulings (16 Dec 2026)", () => {
  it("she opens her own accounts; money and binding terms stay hers; no 'No new account' line is left", () => {
    expect(charter).not.toMatch(/No new account/);
    expect(charter).toMatch(/Noelle may open her own accounts/);
    expect(charter).toMatch(/\*\*money\*\*/);
    expect(charter).toMatch(/\*\*terms that bind\s+her\*\*/);
    expect(standing).toMatch(/You open new channels and accounts yourself/);
  });
  it("a daily check, her own work turn every day, her Sunday plan, and her goals", () => {
    expect(charter).not.toMatch(/No daily run/);
    expect(charter).toMatch(/A daily check every morning, your own work turn every day \(her ruling 27 Dec 2026\), and your plan on Sundays/);
    expect(charter).toMatch(/\| Sunday, your run \|/);
    expect(charter).toMatch(/Your goal is to be the catch-all for anything growth/);
    expect(charter).toMatch(/\$500 by 30 Jun 2027, \$2,500 by 30 Sep 2027, \$10,000 by 31 Dec 2027/);
    for (const add of ["Trial reels on every Instagram lane", "Nine-platform cuts", "last30days in your scout"]) expect(charter).toContain(add);
  });
});
