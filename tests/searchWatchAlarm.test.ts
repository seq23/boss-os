import { describe, expect, it } from "vitest";
import { respond } from "../src/shared/boss/searchWatch/effects.mjs";
import { addDays } from "../src/shared/boss/searchWatch/rules.mjs";
import { advance, emptyState } from "../src/shared/boss/searchWatch/run.mjs";

// ONE ALARM A FALL (owner, 23 Dec 2026): the watch's memory decides, not the day's event, so a retry, a
// standing fall and a restart never make a second alarm. Every series is invented.
const series = (...runs: [number, number][]) => {
  const out: Record<string, number> = {};
  let day = "2026-01-01";
  for (const [n, v] of runs) for (let i = 0; i < n; i++, day = addDays(day, 1)) if (v) out[day] = v;
  return out;
};
const at = (n: number) => addDays("2026-01-01", n);
const steady = series([300, 50]); // keeps the clock moving, so a fallen site is never mistaken for late data
const SITES: Record<string, any> = {
  "own.test": { tell: true, act: true, repo: "own" },
  "client.test": { kind: "client", tell: false, act: false, repo: "theirs" },
};
const info = (s: string) => SITES[s] ?? { tell: false, act: false, repo: null };

function hands(alarmFn?: (b: any) => Promise<any>) {
  const posts: any[] = [];
  const deps: any = {
    info,
    check: async () => ({ cause: { kind: "unknown", words: "not known yet", short: null, seen: null, unchecked: [] } }),
    publish: async () => ({ done: true, why: "paused" }),
    card: async () => {},
    resubmit: async () => ({ ok: true }),
    save: () => {},
    alarm: async (b: any) => { posts.push(structuredClone(b)); return alarmFn ? alarmFn(b) : { done: true, why: "created" }; },
  };
  return { deps, posts };
}

/** Run the watch for each day in turn, carrying the saved memory from one run to the next. */
async function days(s: Record<string, any>, from: number, to: number, h: ReturnType<typeof hands>, memory: any = null) {
  let state = memory;
  for (let d = from; d <= to; d++) {
    const r = advance(state, s, at(d));
    const out = await respond(r, state, at(d), h.deps);
    state = structuredClone(out.state);
  }
  return state;
}
const raises = (h: ReturnType<typeof hands>) => h.posts.filter((p) => p.action === "raise");
const clears = (h: ReturnType<typeof hands>) => h.posts.filter((p) => p.action === "clear");

const FALL = { "own.test": series([30, 100]), steady };

describe("one alarm a fall", () => {
  it("a fall that stays down for weeks raises once, not once a day", async () => {
    const h = hands();
    await days(FALL, 33, 60, h, { ...emptyState(), lastDay: at(32) });
    expect(raises(h)).toHaveLength(1);
    expect(raises(h)[0]).toMatchObject({ action: "raise", domain: "own.test", from: 100, technical: false });
    expect(raises(h)[0].opened).toMatch(/^2026-/);
  });

  it("the same fall seen again after a restart from the saved memory is still one alarm", async () => {
    const h = hands();
    const mid = await days(FALL, 33, 40, h, { ...emptyState(), lastDay: at(32) });
    await days(FALL, 41, 50, h, JSON.parse(JSON.stringify(mid)));
    expect(raises(h)).toHaveLength(1);
  });

  it("a post that failed is tried again each run, and stops once it went through", async () => {
    let n = 0;
    const h = hands(async () => { n++; if (n === 1) throw new Error("route not deployed"); if (n === 2) return { done: false }; return { done: true, why: "created" }; });
    const state = await days(FALL, 33, 45, h, { ...emptyState(), lastDay: at(32) });
    expect(raises(h)).toHaveLength(3);
    expect(state.alarms["own.test"]).toBeTruthy();
  });

  it("a failed post is never remembered as raised", async () => {
    const h = hands(async () => { throw new Error("down"); });
    const state = await days(FALL, 33, 36, h, { ...emptyState(), lastDay: at(32) });
    expect(state.alarms?.["own.test"]).toBeUndefined();
    expect(raises(h).length).toBeGreaterThan(1);
  });

  it("a client's fall is told, never raised", async () => {
    const h = hands();
    await days({ "client.test": series([30, 100]), steady }, 33, 45, h, { ...emptyState(), lastDay: at(32) });
    expect(h.posts).toEqual([]);
  });

  it("a fall she has not been told of is not alarmed until she is (a half fall, still down a week later)", async () => {
    const h = hands();
    const s = { "own.test": series([30, 100], [200, 50]), steady };
    const early = await days(s, 33, 38, h, { ...emptyState(), lastDay: at(32) });
    expect(early.sites["own.test"]?.item).toBeTruthy(); // the fall is known and recorded
    expect(early.sites["own.test"].item.told).toBe(false);
    expect(raises(h)).toEqual([]);
    await days(s, 39, 60, h, early);
    expect(raises(h)).toHaveLength(1);
  });

  it("a recovery closes its alarm once; a later fall is a new alarm", async () => {
    const h = hands();
    const down = series([30, 100], [10, 3], [200, 100]); // falls on 30, back on 40
    const again = series([30, 100], [10, 3], [60, 100], [150, 3]); // and falls again on 100
    let state = await days({ "own.test": down, steady }, 33, 100, h, { ...emptyState(), lastDay: at(32) });
    expect(raises(h)).toHaveLength(1);
    expect(clears(h)).toHaveLength(1);
    expect(clears(h)[0]).toMatchObject({ action: "clear", domain: "own.test", opened: raises(h)[0].opened });
    expect(state.alarms["own.test"]).toBeUndefined();
    state = await days({ "own.test": again, steady }, 101, 125, h, state);
    expect(raises(h)).toHaveLength(2);
    expect(raises(h)[1].opened).not.toBe(raises(h)[0].opened);
  });

  it("a failed read is not a recovery: the alarm stays open and nothing is posted", async () => {
    const h = hands();
    const state = await days(FALL, 33, 40, h, { ...emptyState(), lastDay: at(32) });
    const before = h.posts.length;
    // Google now answers nothing for the site: it is not read, never zero, never back.
    await days({ "own.test": null, steady }, 41, 50, h, state);
    expect(h.posts.length).toBe(before);
  });

  it("a site that was not read this run never has its alarm closed, even if its fall is missing from the memory", async () => {
    const h = hands();
    const state = await days(FALL, 33, 40, h, { ...emptyState(), lastDay: at(32) });
    expect(state.alarms["own.test"]).toBeTruthy();
    // A memory with the fall wiped (a torn save): only the not-read mark stands between it and a false "views are back".
    const wiped = structuredClone(state);
    wiped.sites["own.test"].item = null;
    const r = advance(wiped, { "own.test": null, steady }, at(41));
    r.state.sites["own.test"].item = null;
    expect(r.notRead).toContain("own.test");
    await respond(r, wiped, at(41), h.deps);
    expect(clears(h)).toHaveLength(0);
    // The same wiped memory on a day it WAS read and is fine is a real recovery: the guard is only for not-read.
    const ok = advance(wiped, { "own.test": series([30, 100], [10, 3], [200, 100]), steady }, at(41));
    ok.state.sites["own.test"].item = null;
    await respond(ok, wiped, at(41), h.deps);
    expect(clears(h)).toHaveLength(1);
  });

  it("a failed clear is tried again and never forgotten", async () => {
    let fail = true;
    const h = hands(async (b) => { if (b.action === "clear" && fail) throw new Error("down"); return { done: true, why: "closed" }; });
    const down = series([30, 100], [10, 3], [200, 100]);
    let state = await days({ "own.test": down, steady }, 33, 70, h, { ...emptyState(), lastDay: at(32) });
    expect(state.alarms["own.test"]).toBeTruthy();
    fail = false;
    state = await days({ "own.test": down, steady }, 71, 72, h, state);
    expect(state.alarms["own.test"]).toBeUndefined();
  });
});

describe("what is never a fall", () => {
  it("Google's two or three day delay: days with no rows yet are not a fall", async () => {
    const h = hands();
    // Real views to day 29, then no rows: on days 30 to 32 that is Google not having them yet.
    const s = { "own.test": series([30, 100]), steady };
    const waiting = await days(s, 31, 32, h, { ...emptyState(), lastDay: at(30) });
    expect(h.posts).toEqual([]);
    expect(waiting.sites["own.test"]?.item ?? null).toBeNull();
    // Days later the same empty days are judged, and only then is it a fall.
    await days(s, 33, 45, h, waiting);
    expect(raises(h)).toHaveLength(1);
  });

  it("a holiday week that comes back is never alarmed", async () => {
    const h = hands();
    await days({ "own.test": series([40, 100], [6, 35], [200, 100]), steady }, 41, 90, h, { ...emptyState(), lastDay: at(40) });
    expect(h.posts).toEqual([]);
  });

  it("a five-view site that drops to nothing is below the floor and raises nothing", async () => {
    const h = hands();
    await days({ "own.test": series([40, 5], [200, 0]), steady }, 41, 85, h, { ...emptyState(), lastDay: at(40) });
    expect(h.posts).toEqual([]);
  });

  it("a read that failed is never counted as zero, so it raises nothing", async () => {
    const h = hands();
    await days({ "own.test": null, steady }, 33, 50, h, { ...emptyState(), lastDay: at(32), seen: { "own.test": true } });
    expect(h.posts).toEqual([]);
  });
});

describe("the alarm is optional and carries the cause", () => {
  it("without the hand the watch does what it did before", async () => {
    const h = hands();
    delete h.deps.alarm;
    await days(FALL, 33, 40, h, { ...emptyState(), lastDay: at(32) });
    expect(h.posts).toEqual([]);
  });

  it("a technical cause is sent so the Worker can name the repair seat", async () => {
    const h = hands();
    h.deps.check = async () => ({ cause: { kind: "technical", words: "a technical fault: the home page answers 500", short: "the home page answers 500", seen: null, unchecked: [] } });
    await days(FALL, 33, 36, h, { ...emptyState(), lastDay: at(32) });
    expect(raises(h)[0]).toMatchObject({ technical: true });
    expect(raises(h)[0].cause).toContain("500");
  });
});
