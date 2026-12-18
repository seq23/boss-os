import { describe, expect, it } from "vitest";
import { BUSINESS_MAP, findEntry } from "../src/shared/boss/businessMap.mjs";
import { heldDutyIds, heldRowIds } from "../src/shared/boss/schedule/heldDuties.mjs";
import SCHEDULE from "../src/shared/boss/schedule/manifest.json";
import { isOverdue } from "../src/worker/boss/duties/cadence";
import { dutyStaleness } from "../src/worker/boss/duties/staleness";

/**
 * A duty the business map holds is PAUSED, not overdue (hostile review 18 Dec 2026): duty-run.sh skips it by name,
 * so its next_due_at never moves; Time-2-Read's loop showed overdue for 12 days. KDP's own loop was not on the map's
 * list at all, so it ran daily and read 0 of 5 sources. The map stays the one switch: live again releases it.
 */
const NOW = Date.parse("2026-12-18T15:00:00Z");
const longAgo = Date.parse("2026-12-06T11:00:00Z");
const duty = (id: string) => ({ id, name: id, cadence: "daily", weekday: null, weekdays: null, local_hour: 5, local_minute: 20, timezone: "America/Chicago", suspended: 0, last_run_at: Date.parse("2026-12-05T11:20:00Z"), created_at: 0 });
const live = (key: string) => { const m = JSON.parse(JSON.stringify(BUSINESS_MAP)); m.businesses.flatMap((b: any) => [b, ...(b.units ?? [])]).find((e: any) => e.key === key).status = "live"; return m; };

describe("map-held duties", () => {
  it("KDP's business loop is on the paused list, with its Schedule duty", () => {
    expect((findEntry("kdp") as any).jobs.rows).toContain("business-loop-kdp");
    expect(heldRowIds()).toContain("business-loop-kdp");
    expect(heldDutyIds().get("duty_business_loop_kdp")).toMatchObject({ rowId: "business-loop-kdp" });
    expect(heldDutyIds().get("duty_business_loop_time_2_read")).toMatchObject({ rowId: "business-loop-time-2-read" });
  });

  it("the paused YouTube collective holds its loop (the duty never ran after 5 Dec and showed overdue)", () => {
    expect(heldDutyIds().get("duty_business_loop_youtube")).toMatchObject({ rowId: "business-loop-youtube" });
    expect(heldDutyIds(SCHEDULE, live("youtube-channels")).has("duty_business_loop_youtube")).toBe(false);
  });

  it("live again: nothing of KDP or Time-2-Read is held", () => {
    const m = live("kdp");
    expect(heldRowIds(SCHEDULE, m).has("business-loop-kdp")).toBe(false);
    expect(heldDutyIds(SCHEDULE, live("time-2-read")).has("duty_business_loop_time_2_read")).toBe(false);
  });

  it("a held duty twelve days behind is not overdue and not stale; a live one is both", () => {
    expect(isOverdue({ id: "duty_business_loop_time_2_read", suspended: 0, next_due_at: longAgo }, NOW)).toBe(false);
    expect(isOverdue({ id: "duty_business_loop_wkys", suspended: 0, next_due_at: longAgo }, NOW)).toBe(true);
    expect(isOverdue({ suspended: 0, next_due_at: longAgo }, NOW)).toBe(true);
    const held = dutyStaleness(duty("duty_business_loop_time_2_read") as any, NOW);
    expect(held.stale).toBe(false);
    expect(held.reason).toMatch(/Held by the business map/);
    expect(dutyStaleness(duty("duty_business_loop_wkys") as any, NOW).stale).toBe(true);
  });
});
