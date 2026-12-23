import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays } from "../src/shared/boss/searchWatch/rules.mjs";
import { advance, emptyState, partlyRead, surgeDays } from "../src/shared/boss/searchWatch/run.mjs";

/** `[days, views a day]` runs from 1 Jan; a zero day has no row, as Google answers. Invented. */
const series = (...runs: [number, number][]) => {
  const out: Record<string, number> = {};
  let day = "2026-01-01";
  for (const [n, v] of runs) for (let i = 0; i < n; i++, day = addDays(day, 1)) if (v) out[day] = v;
  return out;
};
const at = (n: number) => addDays("2026-01-01", n);
const kinds = (r: any) => r.events.map((e: any) => [e.type, e.site ?? null, e.say]);
/** A site that keeps the clock moving: without it, a fallen site would look like late data. */
const steady = series([200, 50]);
const running = (lastDay: number, seen: string[] = []) => ({ ...emptyState(), lastDay: at(lastDay), seen: Object.fromEntries(seen.map((s) => [s, true])) });

describe("one day of the watch", () => {
  it("the first run says each fall still open once, and nothing about one already over", () => {
    const series_ = { open: series([30, 100]), over: series([30, 100], [10, 0], [40, 100]), steady };
    const r = advance(null, series_, at(80));
    expect(r.firstRun).toBe(true);
    expect(kinds(r)).toEqual([["standing", "open", true]]);
    expect(r.events[0]).toMatchObject({ level: "red", pause: true, from: 100 });
    expect(advance(r.state, series_, at(81)).events).toEqual([]);
  });

  it("a second run the same day says nothing and changes nothing", () => {
    const s = { x: series([30, 100]), refused: null, steady };
    const one = advance(running(32), s, at(34));
    expect(kinds(one)).toEqual([["alarm", "x", false], ["raised", "x", true]]);
    const two = advance(one.state, s, at(34));
    expect(two.events).toEqual([]);
    expect(two.state).toEqual(one.state);
  });

  it("days the job missed are judged on the next run, once", () => {
    const r = advance(running(20), { x: series([30, 100]), steady }, at(45));
    expect(kinds(r)).toEqual([["alarm", "x", false], ["raised", "x", true]]);
    expect(r.events[1].day).toBe(at(34));
  });

  it("a site that had views and now answers with no rows is not read, never zero, on every run", () => {
    let state: any = advance(running(39, ["x"]), { x: series([60, 100]), steady }, at(40)).state;
    for (let d = 41; d <= 45; d++) {
      const r = advance(state, { x: {}, steady }, at(d));
      state = r.state;
      expect(r.notRead).toEqual(["x"]);
      expect(r.missing).toEqual([]);
    }
  });

  it("a site on our list that Google never returns is not read, and a dropped one is not counted", () => {
    const r = advance(null, { steady, x: null, old: null }, at(40), { ours: ["steady", "never", "x"], dropped: ["old"] });
    expect(r.notRead).toEqual(["never", "x"]);
    expect(r.missing).toEqual(["never"]);
    expect(r.judged).toBe(1);
  });

  it("stops over a quarter unread, and not at a quarter", () => {
    const part = (unread: number, judged: number) => partlyRead({ notRead: Array(unread).fill("s"), judged });
    expect([part(0, 4), part(1, 3), part(2, 2), part(8, 1), part(9, 27), part(10, 27)]).toEqual([false, false, true, true, false, true]);
  });

  it("a property that is refused or gone from the list is not read", () => {
    const state = running(39, ["x", "gone"]);
    expect(advance(state, { x: null, steady }, at(40)).notRead).toEqual(["gone", "x"]);
  });

  it("nothing read at all judges nothing and keeps the memory", () => {
    const state = running(39, ["x"]);
    const r = advance(state, { x: null }, at(40));
    expect(r).toMatchObject({ judged: 0, events: [], upTo: null });
    expect(r.state).toEqual(state);
  });

  it("late Google data stops the clock instead of reading as a fall", () => {
    const r = advance(running(30), { x: series([30, 100]), y: series([30, 40]) }, at(40));
    expect(r).toMatchObject({ late: true, events: [], upTo: at(31) });
    expect(r.state.lastDay).toBe(at(31));
  });

  it("many sites red together is said once as the data or Google, not as site falls", () => {
    const down = series([30, 100]);
    const s = { a: down, b: down, c: down, steady };
    const one = advance(running(33), s, at(34));
    expect(kinds(one)).toEqual([["outage", null, true]]);
    expect(advance(one.state, s, at(35)).events).toEqual([]);
  });

  it("views shooting up on hundreds of pages is one quiet warning, not one a day", () => {
    const x = series([30, 20], [100, 600]);
    const listed = { x: 195 };
    const one = advance(running(40), { x }, at(41), { listed });
    expect(kinds(one)).toEqual([["surge", "x", true]]);
    expect(advance(one.state, { x }, at(42), { listed }).events).toEqual([]);
    expect(advance(running(40), { x }, at(41), { listed: { x: 90 } }).events).toEqual([]);
    expect(advance(running(40), { x }, at(41), { listed: { x: null } }).events).toEqual([]);
  });

  it("far fewer pages showing is recorded once and never reaches her", () => {
    const s = { x: series([200, 100]) };
    const pages = { x: { now: 17, before: 124 } };
    const one = advance(running(40), s, at(41), { pages });
    expect(kinds(one)).toEqual([["pages_leaving", "x", false]]);
    expect(advance(one.state, s, at(42), { pages }).events).toEqual([]);
  });
});

describe("the replay's quiet warnings", () => {
  it("gives one in four weeks, not one a day", () => {
    const x = series([30, 20], [100, 600]);
    expect(surgeDays(x, at(30), at(50)).map((r) => r.day)).toEqual([at(32)]);
    expect(surgeDays(series([200, 100]), at(50), at(190))).toEqual([]);
  });
});

describe("the whole job, against a made-up Search Console", () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  const run = (unread: number) => {
    const state = mkdtempSync(join(tmpdir(), "gfalls-"));
    try {
      return spawnSync(process.execPath, ["--import", "./tests/fixtures/searchWatch/fake-google.mjs", "scripts/ops/search-watch.mjs", "--today", "2026-12-22", "--state", state], {
        encoding: "utf8", timeout: 60_000,
        env: { PATH: process.env.PATH, FAKE_UNREAD: String(unread), GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "a@b.test", private_key: key }) },
      });
    } finally { rmSync(state, { recursive: true, force: true }); }
  };

  it("stops by name when more than a quarter of the sites are unread, and names them", () => {
    const r = run(20);
    expect(r.stdout).toContain("NAMED STOP [GSC_PARTLY_READ] 20 of ");
    expect(r.stdout).toContain("WOULD SAY Not read today: ");
    expect(r.status).toBe(2);
  });
  it("names one unread site and carries on", () => {
    const r = run(1);
    expect(r.stdout).toContain("WOULD SAY Not read today: ");
    expect(r.stdout).not.toContain("NAMED STOP");
    expect(r.status).toBe(0);
  });
});
