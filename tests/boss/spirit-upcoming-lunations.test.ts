import { describe, expect, it } from "vitest";
import { upcomingLunations } from "../../src/worker/boss/spirit/astro";

/*
 * Her words 21 Dec 2026: "i need to prepare for upcoming moon cycles". The eclipse dates below are
 * NASA's published list (eclipse.gsfc.nasa.gov) for 2026-2027, UTC dates.
 */
const NASA_ECLIPSES = new Set([
  "2026-02-17", "2026-03-03", "2026-08-12", "2026-08-28",
  "2027-02-06", "2027-02-20", "2027-07-18", "2027-08-02", "2027-08-17",
]);
const day = (ts: number) => new Date(ts).toISOString().slice(0, 10);

describe("upcoming lunations", () => {
  it("lists the next six new and full moons in order, all in the future, alternating", () => {
    const now = Date.UTC(2026, 11, 21, 18);
    const list = upcomingLunations(now);
    expect(list).toHaveLength(6);
    for (let i = 0; i < list.length; i += 1) {
      expect(list[i]!.at).toBeGreaterThan(now);
      if (i) {
        expect(list[i]!.at).toBeGreaterThan(list[i - 1]!.at);
        expect(list[i]!.kind).not.toBe(list[i - 1]!.kind);
      }
    }
    // The first is the full moon of 24 Dec 2026 (UTC), in Cancer.
    expect(day(list[0]!.at)).toBe("2026-12-24");
    expect(list[0]!.sign).toBe("Cancer");
  });

  it("flags exactly NASA's eclipses across 2026-2027 and no other moon", () => {
    const flagged = new Set<string>();
    const seen = new Set<string>();
    let ts = Date.UTC(2026, 0, 1);
    while (ts < Date.UTC(2028, 0, 1)) {
      for (const m of upcomingLunations(ts, 2)) {
        if (m.at >= Date.UTC(2028, 0, 1) || seen.has(day(m.at))) continue;
        seen.add(day(m.at));
        if (m.eclipse) flagged.add(day(m.at));
      }
      ts += 10 * 86_400_000;
    }
    expect([...flagged].sort()).toEqual([...NASA_ECLIPSES].sort());
  });

  it("names the eclipse in the label", () => {
    const list = upcomingLunations(Date.UTC(2027, 0, 30), 2);
    expect(list[0]!.label).toMatch(/^Solar eclipse · New Moon in Aquarius/);
    expect(list[1]!.label).toMatch(/^Lunar eclipse · Full Moon in Virgo/);
  });
});
