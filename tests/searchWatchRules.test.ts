import { describe, expect, it } from "vitest";
import falls from "./fixtures/searchWatch/falls.json";
import { addDays, judge, listedPages, pageTrend, replay, risingFast, step, stepAll } from "../src/shared/boss/searchWatch/rules.mjs";
import type { Event, Series } from "../src/shared/boss/searchWatch/rules.mjs";
import { publicName, siteInfo } from "../src/shared/boss/searchWatch/sites.mjs";
import SITES from "../src/shared/boss/searchReadiness/sites.json";

/** `[days, views a day]` runs, from 1 Jan. Invented series. */
const series = (...runs: [number, number][]): Series => {
  const out: Series = {};
  let day = "2026-01-01";
  for (const [n, v] of runs) for (let i = 0; i < n; i++, day = addDays(day, 1)) if (v) out[day] = v;
  return out;
};
const at = (n: number) => addDays("2026-01-01", n);
/** Every event over `days` run days for one site. */
const run = (byDate: Series, days: number) => replay({ x: byDate }, at(14), at(days));
const said = (events: Event[]) => events.filter((e) => e.say);

describe("the falls that already happened (daily views of four real falls, sites not named)", () => {
  const all = (name: keyof typeof falls) => replay({ x: falls[name] as Series }, "2026-10-01", "2026-12-22");
  const first = (events: Event[], f: (e: Event) => boolean) => events.find(f)?.day;

  it("fall a: said on 16 Nov, the day it is red, and stops publishing", () => {
    const e = all("fall-a");
    expect(said(e).map((x) => [x.day, x.level, x.pause])).toEqual([["2026-11-16", "red", true]]);
  });
  it("fall b: said on 29 Nov", () => {
    expect(said(all("fall-b")).map((x) => [x.day, x.level])).toEqual([["2026-11-29", "red"]]);
  });
  it("fall c: known 8 Dec, said once a week later; turning red pauses without a second message", () => {
    const e = all("fall-c");
    expect(first(e, (x) => x.rule === "YELLOW_A")).toBe("2026-12-08");
    expect(said(e).map((x) => [x.day, x.type])).toEqual([["2026-12-15", "still_down"]]);
    expect(e.find((x) => x.day === "2026-12-17" && x.rule === "RED")).toMatchObject({ say: false, pause: true });
  });
  it("fall d: red 4 Dec, and three days of views on 14 to 16 Dec are not a recovery", () => {
    const e = all("fall-d");
    expect(said(e).map((x) => [x.day, x.type])).toEqual([["2026-12-04", "raised"]]);
    expect(e.some((x) => x.type === "recovered" && x.day! > "2026-12-04")).toBe(false);
  });
});

describe("what is not a fall", () => {
  it("unreadable data is not read, keeps what was known and says nothing", () => {
    expect(judge(null, at(40))).toEqual({ read: false });
    const state = { item: null, fired: {} };
    expect(step(state, judge(undefined, at(40)), at(40))).toEqual({ state, events: [] });
    expect(stepAll({}, { x: null }, at(40))).toMatchObject({ events: [], notRead: ["x"] });
  });
  it("the two days Search Console has not finished are never judged", () => {
    // 30 good days, then nothing yet for the last two days before the run.
    expect(judge(series([30, 100]), at(31)).rules).toEqual({});
  });
  it("a missing day inside the judged days counts as zero", () => {
    expect(judge(series([30, 100]), at(34)).rules).toHaveProperty("RED");
  });
  it("a young site with a few views, or one that only grows, raises nothing", () => {
    expect(run(series([20, 0], [10, 4], [5, 0], [10, 6]), 50)).toEqual([]);
    expect(run(series([20, 0], [10, 20], [10, 60], [10, 200]), 50)).toEqual([]);
  });
  it("half the sites going red on one day is the data or Google, and nothing moves", () => {
    const down = series([30, 100], [10, 0]);
    const up = series([40, 100]);
    const r = stepAll({}, { a: down, b: down, c: down, d: up }, at(35));
    expect(r.outage).toEqual({ red: 3, of: 4 });
    expect(r.events).toEqual([]);
    expect(r.states).toEqual({});
    expect(stepAll({}, { a: down, b: up, c: up, d: up }, at(35)).events.map((e) => e.site)).toEqual(["a"]);
  });
});

describe("who hears what, and only once", () => {
  it("a site that falls and stays down is said once", () => {
    expect(said(run(series([30, 100], [60, 0]), 90))).toHaveLength(1);
  });
  it("week against week alone is kept and never said, however long it lasts", () => {
    const e = run(series([30, 200], [30, 115]), 60);
    expect(e.map((x) => x.rule)).toContain("YELLOW_B");
    expect(said(e)).toEqual([]);
    expect(e.some((x) => x.pause)).toBe(false);
  });
  it("the month-long rule alone is never said either", () => {
    const e = run(series([50, 100], [20, 70], [40, 40]), 110);
    expect(e.map((x) => x.rule)).toContain("SLOW");
    expect(said(e).filter((x) => x.rule === "SLOW")).toEqual([]);
  });
  it("a half fall that is back within a week is never said", () => {
    const e = run(series([30, 100], [4, 40], [30, 100]), 64);
    expect(e.map((x) => x.rule)).toContain("YELLOW_A");
    expect(said(e)).toEqual([]);
  });
  it("a half fall still there a week later is said once and does not pause", () => {
    const e = run(series([30, 100], [40, 40]), 70);
    expect(said(e).map((x) => [x.type, x.rule, x.pause])).toEqual([["still_down", "YELLOW_A", false]]);
  });
  it("recovery is said once, and only for a fall she heard about", () => {
    const e = said(run(series([30, 100], [10, 0], [30, 90]), 70));
    expect(e.map((x) => x.type)).toEqual(["raised", "recovered"]);
  });
});

describe("pages showing in search", () => {
  it("far fewer pages is leaving; a young site and a steady one are not", () => {
    expect(pageTrend({ now: 17, before: 124 }).trend).toBe("leaving");
    expect(pageTrend({ now: 2, before: 10 }).trend).toBeNull();
    expect(pageTrend({ now: 260, before: 200 }).trend).toBeNull();
    expect(pageTrend(null)).toEqual({ read: false, trend: null });
  });
});

describe("whose site it is", () => {
  it("hers is named and acted on; a client's is never acted on and never named", () => {
    expect(siteInfo("keepmyproof.com")).toMatchObject({ tell: true, act: true });
    // taken from the site list, so no client's name is written here
    const friend = SITES.grid_repos.find((s) => s.category === "client" && s.domain !== "virtualagency-os.com")!.domain;
    expect(siteInfo(friend)).toMatchObject({ kind: "client", tell: false, act: false });
    for (const s of SITES.grid_repos.filter((x) => x.category === "client")) expect(siteInfo(s.domain).act).toBe(false);
    expect(publicName(friend)).not.toContain(friend.split(".")[0]);
  });
  it("the two handled elsewhere are never acted on; dropped and unknown sites are neither", () => {
    expect(siteInfo("wekeepyouspry.com")).toMatchObject({ tell: true, act: false });
    expect(siteInfo("virtualagency-os.com").act).toBe(false);
    expect(siteInfo("spryexecutiveos.com")).toMatchObject({ tell: false, act: false });
    expect(siteInfo("nobody.example")).toMatchObject({ kind: "unlisted", tell: false, act: false });
  });
});

describe("rising very fast", () => {
  const byDate = (days: Array<[string, number]>) => Object.fromEntries(days.flatMap(([from, v]) => [0, 1, 2, 3, 4, 5, 6].map((i) => [addDays(from, i), v])));
  it("is a week of 100 a day or more, four times the week four weeks earlier", () => {
    const last = "2026-12-19";
    expect(risingFast(byDate([["2026-11-15", 65], ["2026-12-13", 1568]]), last)).toEqual({ from: 65, to: 1568 });
    expect(risingFast(byDate([["2026-11-15", 100], ["2026-12-13", 399]]), last)).toBeNull();
    expect(risingFast(byDate([["2026-11-15", 2], ["2026-12-13", 99]]), last)).toBeNull();
    expect(risingFast(null, last)).toBeNull();
  });

  it("counts the pages in the largest sitemap, and a failed read is not nought", () => {
    const sm = (...n: number[]) => ({ ok: true, sitemaps: n.map((s) => ({ contents: [{ submitted: String(s) }] })) });
    expect(listedPages(sm(35, 195, 92))).toBe(195);
    expect(listedPages({ ok: false })).toBeNull();
  });
});
