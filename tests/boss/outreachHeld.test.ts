import { describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { screenHold } from "../../src/worker/boss/outreach/brakes";

// 23 Dec 2026: the Outreach screen counted a business the business map holds as sending, because the route read only
// the database pauses. Proven on the real route and the real map.
describe("the Outreach screen says what is held and by which switch", () => {
  it("shows a business the business map holds as paused, naming the map", async () => {
    const { body } = await apiJson("/api/boss/outreach");
    const t2r = (body.data ?? body).businesses.find((b: any) => b.key === "time2read");
    expect(t2r.paused).toBe(true);
    expect(t2r.pause_reason).toContain("Held by the business map:");
    expect(t2r.paused_here).toBe(false);
  });

  it("names every switch holding one business, and none when nothing holds it", () => {
    const both = screenHold({ label: "Guides", status: "paused" }, { paused_at: 1, pause_reason: "bounces.", scorecard_paused_at: 2 });
    expect(both.pause_reason).toBe("Held by the business map: Guides is paused. Held by this sender's pause: bounces. Held by the Scorecard: paused with your approval.");
    expect(screenHold(null, {})).toEqual({ paused: false, pause_reason: null });
  });
});
