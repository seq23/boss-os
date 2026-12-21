import { describe, it, expect } from "vitest";
import { forYouLead } from "../../src/worker/boss/today/briefing";
import todaySrc from "../../src/worker/boss/routes/today.ts?raw";

describe("for_you_lead: the one strongest line, under one stable name", () => {
  const sec = (bullets: unknown[]) => ({ key: "what_this_means_for_you", heading: "What This Means for You", bullets });
  it("is the first bullet of What This Means for You, whatever order the sections arrive in", () => {
    const sections = [{ key: "top_5_headlines", items: [{ headline: "x" }] }, sec(["  First line. [2]", "Second line."])];
    expect(forYouLead(sections)).toBe("First line. [2]");
  });
  it("skips an empty first bullet, reads an object bullet, and is null with no section or no text", () => {
    expect(forYouLead([sec(["", { text: "Second." }])])).toBe("Second.");
    expect(forYouLead([sec([])])).toBeNull();
    expect(forYouLead([{ key: "top_5_headlines", bullets: ["not for you"] }])).toBeNull();
    expect(forYouLead(undefined as unknown as unknown[])).toBeNull();
  });
  it("the route puts it on the executive_briefing block, from the sections that are shown", () => {
    expect(todaySrc).toMatch(/for_you_lead:\s*forYouLead\(sourcing\.kept\)/);
  });
});
