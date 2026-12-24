/**
 * A briefing's links are the publisher's own page and they open (her ruling 24 Dec 2026). A search redirect is
 * followed to the publisher; a dead link goes, with the lines that rested only on it. All addresses are invented.
 */
import { describe, expect, it } from "vitest";
import { resolveReportLinks } from "../scripts/lib/briefing-links.mjs";

const REDIRECT = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc";
const PUBLISHER = "https://publisher.example.com/story";
const DEAD = "https://gone.example.com/page";
const STUCK = "https://vertexaisearch.cloud.google.com/grounding-api-redirect/stuck";
const WALLED = "https://walled.example.com/pay";

const pages: Record<string, { status: number; url: string }> = {
  [REDIRECT]: { status: 200, url: PUBLISHER },
  [DEAD]: { status: 404, url: DEAD },
  [STUCK]: { status: 200, url: STUCK },
  [WALLED]: { status: 403, url: WALLED },
};
const fetchImpl = async (url: string) => ({ ...(pages[url] ?? { status: 200, url }), body: null }) as any;

const report = () => ({
  headline: "An invented week.",
  sections: [
    { key: "key_events", heading: "Key Events", bullets: ["A kept line [1].", "A dead line [2].", "Both [1, 2].", `Inline ${DEAD}`], sources: [1, 2] },
    { key: "ai", heading: "AI", so_what: "Watch it.", bullets: ["Rests on a redirect that never left [3]."], sources: [3] },
    { key: "gov", heading: "Government", bullets: ["Behind a wall [4]."], sources: [4] },
  ],
  sources: [{ name: "A", url: REDIRECT }, { name: "B", url: DEAD }, { name: "C", url: STUCK }, { name: "D", url: WALLED }],
  gaps: [],
});

describe("the links in an Antigravity briefing", () => {
  it("swaps a redirect for the publisher's address and removes dead links with what rested only on them", async () => {
    const out = await resolveReportLinks(report(), { fetchImpl });
    expect(out.blind).toBe(false);
    expect(out.droppedSources).toBe(2);
    expect(out.report.sources.map((s: any) => s.url)).toEqual([PUBLISHER, WALLED]);
    const [events, ai, gov] = out.report.sections as any[];
    expect(events.bullets).toEqual(["A kept line [1].", "Both [1]."]);
    expect(events.sources).toEqual([1]);
    expect(ai.bullets).toEqual([]);
    expect(gov.bullets).toEqual(["Behind a wall [2]."]);
    expect(JSON.stringify(out.report)).not.toMatch(/vertexaisearch|gone\.example\.com/);
    expect(JSON.stringify(out.report.gaps)).toContain("did not open");
  });

  it("says it could not look when no link answers, and changes nothing", async () => {
    const given = report();
    const out = await resolveReportLinks(given, { fetchImpl: async () => { throw new Error("offline"); } });
    expect(out.blind).toBe(true);
    expect(out.report).toEqual(given);
  });
});
