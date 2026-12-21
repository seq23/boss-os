import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { buildBriefingSteps, gridBlock, lastWeeklyNotes } from "../../src/worker/boss/duties/briefingReader";
import { WEEKLY_QUESTION_COUNT } from "../../src/worker/boss/duties/weeklyBriefing";
import { BRAINS, seedFor } from "../../src/shared/boss/brains/brain.mjs";

/**
 * WHAT THE WEEKLY'S READER GETS (21 Dec 2026, private-data): the deal grid read-only, never the sender, and a failed or
 * old grid said so instead of reading as empty. Every company and phrase below is invented.
 */

const NOW = Date.UTC(2026, 11, 21, 12, 0, 0);
const SENDER = "TESTSENDER-do-not-print";
const day = (back: number) => new Date(NOW - back * 86_400_000).toISOString().slice(0, 10);

async function gridRow(id: string, company: string, receivedBack: number, updatedBack = 0) {
  await env.DB.prepare(
    `INSERT INTO capital_deal_rows (id, company, side, direction, size_usd, size_text, price_text, structure_text, from_text, rainmaker, received_on, parties, updated_at)
     VALUES (?,?,'sell','sell',1000000,'$1.0M','85.00','common',?,1,?,'',?)`,
  ).bind(id, company, SENDER, day(receivedBack), NOW - updatedBack * 86_400_000).run();
}

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM capital_deal_rows`).run();
  await env.DB.prepare(`DELETE FROM weekly_briefings`).run();
  for (const b of BRAINS) await env.DB.prepare(`INSERT OR REPLACE INTO brains (slug, title, body_md, updated_at, updated_by) VALUES (?, ?, ?, ?, 'seed')`).bind(b.slug, b.title, seedFor(b.slug, b.title), NOW).run();
});

describe("the grid block", () => {
  it("lists each order with its size, price and age, and never the sender or the rainmaker flag", async () => {
    await gridRow("g1", "Examplecorp", 2);
    const g = await gridBlock(env as any, NOW);
    expect(g).toContain("Examplecorp | sell | $1.0M | 85.00");
    expect(g).toContain("read-only");
    expect(g).not.toContain(SENDER);
    expect(g).not.toMatch(/rainmaker/i);
  });
  it("marks an order past the stale age as possibly stale", async () => {
    await gridRow("g1", "Samplecorp", 40);
    expect(await gridBlock(env as any, NOW)).toContain("MAY BE STALE");
  });
  it("says mail reading may be paused when the grid was last updated over a week ago", async () => {
    await gridRow("g1", "Examplecorp", 3, 9);
    const g = await gridBlock(env as any, NOW);
    expect(g).toMatch(/9 days ago: mail reading may be paused/);
    expect(g).toContain("Treat no order as live");
  });
  it("says an empty grid with no update time may be paused, never 'no open orders'", async () => {
    const g = await gridBlock(env as any, NOW);
    expect(g).toContain("holds no rows and no update time");
    expect(g).not.toContain("No open orders");
  });
  it("a failed read says it could not be read and never reads as an empty grid", async () => {
    const broken = { DB: { prepare: () => { throw new Error("db down"); } } } as any;
    const g = await gridBlock(broken, NOW);
    expect(g).toContain("could not be read");
    expect(g).not.toMatch(/No open orders|holds no rows/);
  });
});

describe("the last issue's notes", () => {
  it("says it is the first Boss OS wrote when nothing is stored", async () => {
    expect(await lastWeeklyNotes(env as any, "2026-12-28")).toMatch(/issue 004, the first it wrote/);
  });
  it("carries the ranked priorities and gaps of the stored issue, and none of its for-you parts", async () => {
    const sections = [
      { key: "executive_summary", items: [{ headline: "Examplecorp tender", summary: "Priced.", as_of: "2026-12-17", watch_next: "the close" }] },
      { key: "what_this_means_for_you", items: [{ headline: "PERSONAL-MARK", summary: "private" }] },
    ];
    await env.DB.prepare(`INSERT INTO weekly_briefings (id, for_day, issue_no, window_start, window_end, generated_at, status, sections, gaps, sources, summary) VALUES ('w1','2026-12-21',4,'2026-12-14','2026-12-20',?, 'complete', ?, ?, '[]', 'A week.')`)
      .bind(NOW, JSON.stringify(sections), JSON.stringify([{ wanted: "the Sampleco round size" }])).run();
    const n = await lastWeeklyNotes(env as any, "2026-12-28");
    expect(n).toContain("number 004");
    expect(n).toContain("executive_summary (2026-12-17): Examplecorp tender");
    expect(n).toContain("It could not verify: the Sampleco round size");
    expect(n).not.toContain("PERSONAL-MARK");
  });
  it("ignores a failed issue", async () => {
    await env.DB.prepare(`INSERT INTO weekly_briefings (id, for_day, issue_no, window_start, window_end, generated_at, status, sections, gaps, sources) VALUES ('w1','2026-12-21',4,'a','b',?, 'failed','[]','[]','[]')`).bind(NOW).run();
    expect(await lastWeeklyNotes(env as any, "2026-12-28")).toContain("no earlier issue");
  });
});

describe("the weekly's steps", () => {
  it("carry the grid and twelve questions for the weekly, and the daily gets no grid", async () => {
    await gridRow("g1", "Examplecorp", 2);
    const w = await buildBriefingSteps(env as any, "bk_claude_code", NOW, "weekly");
    expect(w!.reader_md).toContain("## Deal grid");
    expect(w!.reader_md).toContain("Examplecorp");
    expect(w!.question_count).toBe(WEEKLY_QUESTION_COUNT);
    expect(w!.reader_md).toContain("for the issue of 2026-12-21");
    const d = await buildBriefingSteps(env as any, "bk_claude_code", NOW);
    expect(d!.reader_md).not.toContain("## Deal grid");
    expect(d!.reader_md).not.toContain("Examplecorp");
  });
  it("go to no free seat, even for the weekly", async () => {
    for (const seat of ["bk_gemini", "bk_workers_ai", "bk_openrouter", ""]) expect(await buildBriefingSteps(env as any, seat, NOW, "weekly"), seat).toBeNull();
  });
  it("are not built when a brain cannot be read (no file means no for-you writing)", async () => {
    await env.DB.prepare(`DELETE FROM brains`).run();
    expect(await buildBriefingSteps(env as any, "bk_claude_code", NOW, "weekly")).toBeNull();
  });
});
