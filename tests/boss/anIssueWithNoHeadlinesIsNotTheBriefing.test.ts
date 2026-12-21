import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { apiJson } from "./helpers";
import { issueStanding } from "../../src/worker/boss/today/briefing";

/**
 * PANEL ITEMS 5 AND 7 (21 Dec 2026): zero headlines is never presented as the briefing; a thin issue from a free model says it is
 * thin; the grader's "Could not verify:" line rides at the top. Invented rows only. WHAT THIS DOES NOT PROVE: the pixels (the proof run's
 * phone screenshots do).
 */
const HEAD = (n: number) => ({ key: "top_5_headlines", heading: "Top 5 Headlines", items: Array.from({ length: n }, (_, i) => ({ headline: `TEST headline ${i + 1}`, as_of: "2026-12-18" })) });

describe("issueStanding", () => {
  it("is incomplete with no headline, a blank headline, or no headlines section at all", () => {
    expect(issueStanding([HEAD(0)], [], { kind: "seat" }).incomplete).toBe(true);
    expect(issueStanding([{ key: "top_5_headlines", items: [{ headline: "  " }] }], [], { kind: "seat" }).incomplete).toBe(true);
    expect(issueStanding([], [], { kind: "seat" }).incomplete).toBe(true);
    expect(issueStanding([HEAD(1)], [], { kind: "seat" })).toMatchObject({ incomplete: false, headline_count: 1, thin_label: null, could_not_verify: null });
  });
  it("labels a free-model issue thin, and never a seat's", () => {
    expect(issueStanding([HEAD(3)], [], { kind: "cloud_rung" }).thin_label).toMatch(/free model.*no reader file/s);
    expect(issueStanding([HEAD(3)], [], { kind: "seat" }).thin_label).toBeNull();
    // An unknown writer is not called thin: nobody is blamed without a record.
    expect(issueStanding([HEAD(3)], [], null).thin_label).toBeNull();
  });
  it("carries the grader's line and no other shortfall as the could-not-verify header", () => {
    const s = issueStanding([HEAD(2)], ["Below the standard today: x.", "Could not verify: question 4 (the number has no source)."], { kind: "seat" });
    expect(s.could_not_verify).toBe("Could not verify: question 4 (the number has no source).");
  });
});

describe("the Today block carries the standing from the real tables", () => {
  beforeEach(async () => { await env.DB.prepare(`DELETE FROM executive_reports`).run(); });
  const file = (id: string, sections: unknown[], writtenBy: unknown, shortfalls: string[]) => env.DB.prepare(
    `INSERT INTO executive_reports (id, day_id, generated_at, status, headline, summary, sections, gaps, sources, watching, shortfalls, corrections, written_by)
     VALUES (?, '2026-01-02', ?, 'partial', 'TEST head', 'TEST summary', ?, '[]', '[]', '[]', ?, '[]', ?)`,
  ).bind(id, Date.now() - 3600_000, JSON.stringify(sections), JSON.stringify(shortfalls), JSON.stringify(writtenBy)).run();
  const content = async () => (await apiJson(`/api/today?blocks=executive_briefing`)).body.data.blocks.find((b: any) => b.key === "executive_briefing").content;

  it("an issue with zero headlines from a free model reads incomplete, thin and unverified", async () => {
    await file("rep_t1", [HEAD(0)], { kind: "cloud_rung", backend_id: "bk_gemini", model: null, label: "TEST free lane" }, ["Could not verify: no grade came back."]);
    const c = await content();
    expect(c.standing).toMatchObject({ incomplete: true, headline_count: 0, could_not_verify: "Could not verify: no grade came back." });
    expect(c.standing.thin_label).toMatch(/free model/);
  });
  it("a seat's issue with headlines is not incomplete and not thin", async () => {
    await file("rep_t2", [HEAD(2)], { kind: "seat", backend_id: "bk_claude_code", model: null, label: "TEST seat" }, []);
    expect((await content()).standing).toMatchObject({ incomplete: false, headline_count: 2, thin_label: null, could_not_verify: null });
  });
});
