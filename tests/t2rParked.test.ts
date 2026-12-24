/**
 * TIME-2-READ IS PARKED (her words, 5 Dec 2026, time-2-read brain, Settled decisions: "this app is parked until
 * further notice anyway!!!"). One flag, the time-2-read entry's status on business-map.json, stops new work:
 *   - jobs.rows: its 05:20 business loop and Monique's groups duty skip in duty-run.sh (map-gate, exit 10, named);
 *   - jobs.scorecard: its two Scorecard rows are not judged or alarmed on Mondays;
 *   - jobs.outreach: the groups, partner and affiliate sequences send nothing and start no research or prospect
 *     reads (proven on the Worker in tests/boss/t2rGroups, campaign, backlinkOrders and noelleRun);
 *   - Noelle's plans hold it (no outward act), and her backlink requests for it are refused.
 * What keeps running: the live app's own checks and lifecycle emails (dailystory), t2r-numbers (a read of paying
 * subscribers), and every other business. Flipping the entry back to live resumes all of it; each test proves both.
 */
import { describe, expect, it } from "vitest";
import { BUSINESS_MAP, findEntry, pausedBy } from "../src/shared/boss/businessMap.mjs";
import { main as gate } from "../scripts/ops/map-gate.mjs";
import { judgedRows } from "../scripts/ops/scorecard-monday.mjs";
import { noelleHomes } from "../src/shared/boss/growth/cards.mjs";
import SCORECARD from "../src/shared/boss/scorecard/manifest.json";
import SCHEDULE from "../src/shared/boss/schedule/manifest.json";

const HER_WORDS = "this app is parked until further notice anyway!!!";
const t2rLive = () => {
  const m = JSON.parse(JSON.stringify(BUSINESS_MAP));
  m.businesses.find((b: any) => b.key === "time-2-read").status = "live";
  return m;
};
const STOPPED_ROWS = ["business-loop-time-2-read", "t2r-groups"];
const STOPPED_SCORECARD = ["t2r-institutional", "t2r-parent-signups"];
const STOPPED_OUTREACH = ["time2read", "time2read_groups", "time2read_partners"];
const OFF_ON_GITHUB = ["heygetonmylevel-search-loop", "heygetonmylevel-entity-backlink-watch", "heygetonmylevel-search-console-daily", "heygetonmylevel-weekly-outcome-report", "dailystory-search-loop", "dailystory-entity-backlink-watch", "dailystory-search-console-daily"];

describe("the map holds Time-2-Read parked, in her words", () => {
  it("parked until she unparks it, her 5 Dec words as the ruling, and a note that says what stops and what stays live", () => {
    const e = findEntry("time-2-read") as any;
    expect(e).toMatchObject({ status: "parked", until: null, trigger: "she unparks it", ruling: { brain: "time-2-read", date: "2026-12-05", words: HER_WORDS } });
    expect(findEntry("Time2Read")!.key).toBe("time-2-read");
    expect(e.note).toMatch(/^Parked until further notice \(5 Dec 2026\)/);
    expect(e.note).toMatch(/What is live stays live: the app, checkout/);
    expect(e.jobs).toEqual({ schedule: "time-2-read", rows: STOPPED_ROWS, workflows: OFF_ON_GITHUB, scorecard: STOPPED_SCORECARD, outreach: STOPPED_OUTREACH });
  });

  it("every row it stops is a Time-2-Read row on the Schedule and Scorecard; the read-only numbers job is not stopped", () => {
    for (const id of [...STOPPED_ROWS, ...OFF_ON_GITHUB]) expect((SCHEDULE as any).rows.find((r: any) => r.id === id)?.business, id).toBe("time-2-read");
    for (const id of STOPPED_SCORECARD) expect((SCORECARD as any).rows.find((r: any) => r.id === id)?.business, id).toBe("time-2-read");
    expect(pausedBy("rows", "t2r-numbers")).toBeNull();
  });
});

describe("its Mac duties skip, named, before they start", () => {
  it("map-gate: the business loop and the groups duty exit 10 with SKIPPED [PAUSED_BY_OWNER]; live again, 0", async () => {
    const said: string[] = [];
    const log = console.log; console.log = (l: string) => said.push(l);
    try {
      expect(await gate(["business-loop-time-2-read.mjs"])).toBe(10);
      expect(await gate(["t2r-groups.mjs"])).toBe(10);
    } finally { console.log = log; }
    expect(said[0]).toMatch(/^SKIPPED \[PAUSED_BY_OWNER\] business-loop-time-2-read: Time-2-Read \(with heygetonmylevel\) is parked — she unparks it \(business map\)\.$/);
    expect(said[1]).toMatch(/^SKIPPED \[PAUSED_BY_OWNER\] t2r-groups: /);
    expect(await gate(["business-loop-time-2-read.mjs"], { load: async () => ({ pausedBy: (k: any, id: string) => pausedBy(k, id, t2rLive()) }) })).toBe(0);
    expect(await gate(["t2r-groups.mjs"], { load: async () => ({ pausedBy: (k: any, id: string) => pausedBy(k, id, t2rLive()) }) })).toBe(0);
  });

  it("its outreach keys are held while parked and free once live", () => {
    for (const k of STOPPED_OUTREACH) expect(pausedBy("outreach", k)?.line, k).toMatch(new RegExp(`^SKIPPED \\[PAUSED_BY_OWNER\\] ${k}: Time-2-Read`));
    for (const k of STOPPED_OUTREACH) expect(pausedBy("outreach", k, t2rLive()), k).toBeNull();
    expect(pausedBy("outreach", "approvalprep")).toBeNull();
  });
});

describe("the Monday Scorecard leaves its rows out while parked", () => {
  it("parked: neither Time-2-Read row is judged, named; live again: both are", () => {
    const said: string[] = [];
    const ids = judgedRows((SCORECARD as any).rows, BUSINESS_MAP, (l: string) => said.push(l)).map((r: any) => r.id);
    for (const id of STOPPED_SCORECARD) expect(ids).not.toContain(id);
    expect(said.filter((l) => / t2r-/.test(l))).toHaveLength(2);
    const liveIds = judgedRows((SCORECARD as any).rows, t2rLive(), () => {}).map((r: any) => r.id);
    for (const id of STOPPED_SCORECARD) expect(liveIds).toContain(id);
  });
});

describe("Noelle's plans hold it", () => {
  it("parked: her home for Time-2-Read is held with the map's reason; live again: not held", () => {
    expect(noelleHomes(BUSINESS_MAP).find((h: any) => h.key === "time-2-read")?.held).toBe("parked — she unparks it");
    expect(noelleHomes(t2rLive()).find((h: any) => h.key === "time-2-read")?.held).toBeNull();
  });
});
