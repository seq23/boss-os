import { describe, expect, it } from "vitest";
import falls from "./fixtures/searchWatch/falls.json";
import { addDays, judge, pageTrend, replay, step, stepAll } from "../src/shared/boss/searchWatch/rules.mjs";
import type { Event, Series } from "../src/shared/boss/searchWatch/rules.mjs";
import { publicName, siteInfo } from "../src/shared/boss/searchWatch/sites.mjs";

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
  it("far fewer pages is leaving; hundreds of new ones is a surge; a young site is neither", () => {
    expect(pageTrend({ now: 17, before: 124 }).trend).toBe("leaving");
    expect(pageTrend({ now: 900, before: 100 }).trend).toBe("surge");
    expect(pageTrend({ now: 2, before: 10 }).trend).toBeNull();
    expect(pageTrend({ now: 260, before: 200 }).trend).toBeNull();
    expect(pageTrend(null)).toEqual({ read: false, trend: null });
  });
});

describe("whose site it is", () => {
  it("hers is named and acted on; a client's is acted on and never named", () => {
    expect(siteInfo("keepmyproof.com")).toMatchObject({ tell: true, act: true });
    expect(siteInfo("horselegalguide.com")).toMatchObject({ kind: "client", tell: false, act: true });
    expect(publicName("horselegalguide.com")).not.toContain("horse");
  });
  it("the two handled elsewhere are never acted on; dropped and unknown sites are neither", () => {
    expect(siteInfo("wekeepyouspry.com")).toMatchObject({ tell: true, act: false });
    expect(siteInfo("virtualagency-os.com").act).toBe(false);
    expect(siteInfo("spryexecutiveos.com")).toMatchObject({ tell: false, act: false });
    expect(siteInfo("nobody.example")).toMatchObject({ kind: "unlisted", tell: false, act: false });
  });
});
