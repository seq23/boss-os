import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outcomeVerdict } from "../src/shared/boss/searchReadiness/search-outcomes.mjs";
import { feedSlips, isSlipping, readableSlips } from "../src/shared/boss/searchReadiness/slip-alarm.mjs";

// THE WEEKLY AUDIT'S SLOW FALL FEEDS THE ONE ALARM (owner, 23 Dec 2026). Verdicts come from the real
// outcomeVerdict over invented daily rows; only the post is a stand-in.
const DAY = 86_400_000;
const T0 = Date.parse("2026-01-01T12:00:00Z");
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Daily views: `before` a day until day 100, `after` from then on. */
const verdictAt = (n: number, before: number, after: number) => {
  const now = T0 + n * DAY;
  const rows = Array.from({ length: n + 1 }, (_, i) => ({ date: iso(T0 + i * DAY), impressions: i < 100 ? before : after, clicks: 0 }));
  return outcomeVerdict({ read: { ok: true, rows, from: iso(T0) } as any, now });
};
const info = (d: string) => ({ tell: d !== "client.test" });
const result = (outcome: any, domain = "own.test", more: any = {}) => ({ site: { domain }, outcome, ...more });
const poster = (answer: any = { done: true, why: "opened", owner: "Noelle" }) => {
  const posts: any[] = [];
  return { posts, post: async (b: any) => { posts.push(b); if (answer instanceof Error) throw answer; return answer; } };
};

describe("what counts as a slow fall in views", () => {
  it("a quarter down two audits running, and a halving; never one week, never clicks alone, never unread", () => {
    expect(isSlipping(verdictAt(140, 10, 6))).toBe(true);
    expect(isSlipping(verdictAt(140, 10, 2))).toBe(true);
    expect(isSlipping(verdictAt(140, 10, 10))).toBe(false);
    expect(isSlipping({ status: "green", slipping_weeks: 1, reasons: [] })).toBe(false);
    expect(isSlipping({ status: "red", slipping_weeks: 0, reasons: [{ rule: "clicks_drop" }] })).toBe(false);
    expect(isSlipping({ status: "not_read", reasons: [] })).toBe(false);
  });
});

describe("week by week", () => {
  it("keeps one opened day and one bar, and never calls two low windows a recovery", async () => {
    const p = poster();
    let memory: any = null;
    for (const n of [133, 140, 147, 175, 200]) ({ memory } = await feedSlips({ memory, siteResults: [result(verdictAt(n, 10, 5))], day: iso(T0 + n * DAY), post: p.post, info }));
    expect(verdictAt(200, 10, 5).status).toBe("green");
    expect(p.posts).toHaveLength(5);
    expect(new Set(p.posts.map((b) => `${b.action} ${b.source} ${b.opened} ${b.from}`)).size).toBe(1);
    // The bar is the previous 28 days as read on the first slipping audit (day 133): 25 days at 10 and 3 at 5.
    expect(p.posts.at(-1)).toMatchObject({ action: "raise", from: 265, to: 140 });
  });

  it("names who owns each raised alarm, and nobody for a refused one", async () => {
    const raised = await feedSlips({ memory: null, siteResults: [result(verdictAt(147, 10, 5))], day: iso(T0 + 147 * DAY), post: poster().post, info });
    expect(Object.values(raised.owners)).toEqual(["Noelle"]);
    const refused = await feedSlips({ memory: null, siteResults: [result(verdictAt(147, 10, 5))], day: iso(T0 + 147 * DAY), post: poster({ done: false, why: "no" }).post, info });
    expect(refused.owners).toEqual({});
  });

  it("closes once views are back, then forgets, so a later slip is new", async () => {
    const p = poster();
    const memory = { version: 1, sites: { "own.test": { opened: "2026-04-01", from: 280 } } };
    const out = await feedSlips({ memory, siteResults: [result(verdictAt(200, 10, 9))], day: "2026-07-20", post: p.post, info });
    expect(p.posts).toEqual([{ action: "clear", source: "slip", domain: "own.test", opened: "2026-04-01" }]);
    expect(out.memory.sites).toEqual({});
  });

  it("an unread site and a site whose audit threw are left as they were", async () => {
    const p = poster();
    const memory = { version: 1, sites: { "own.test": { opened: "2026-04-01", from: 280 }, "b.test": { opened: "2026-04-01", from: 90 } } };
    const out = await feedSlips({ memory, siteResults: [result({ status: "not_read", reasons: [] }), result(undefined, "b.test")], day: "2026-07-20", post: p.post, info });
    expect(p.posts).toEqual([]);
    expect(out.memory.sites).toEqual(memory.sites);
  });

  it("a client's site is never sent", async () => {
    const p = poster();
    await feedSlips({ memory: null, siteResults: [result(verdictAt(140, 10, 5), "client.test")], day: "2026-05-21", post: p.post, info });
    expect(p.posts).toEqual([]);
  });

  it("a refused or thrown post is said by name and kept for next time; a failed close is not forgotten", async () => {
    for (const answer of [{ done: false, why: "Boss OS answered 500" }, new Error("no network")]) {
      const p = poster(answer);
      const up = await feedSlips({ memory: null, siteResults: [result(verdictAt(140, 10, 5))], day: "2026-05-21", post: p.post, info });
      expect(up.did.failed).toBe(1);
      expect(up.lines[0]).toContain("SLIP_ALARM_NOT_SENT");
      const back = await feedSlips({ memory: up.memory, siteResults: [result(verdictAt(200, 10, 10))], day: "2026-07-20", post: p.post, info });
      expect(back.memory.sites["own.test"]?.opened).toBe("2026-05-21");
    }
  });

  it("an unreadable memory is an empty one", () => {
    expect(readableSlips("x").sites).toEqual({});
  });
});

describe("the audit runner", () => {
  const runner = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
  it("sends after a full real run only, and renews Google's sign-in inside the site loop", () => {
    expect(runner).toContain("if (!only && !DRY) { const slips = await sendSlips(boss, siteResults, day); for (const g of gold) g.owner ??= slips.owners[g.domain]; }");
    // The owners reach the morning lines: sendSlips runs before morningLines is built.
    expect(runner.indexOf("await sendSlips(boss, siteResults, day)")).toBeLessThan(runner.indexOf("morningLines(checklist, siteResults"));
    const loop = runner.slice(runner.indexOf("for (const site of sites) {"));
    expect(loop.indexOf("await gscToken()")).toBeGreaterThan(0);
    expect(loop.indexOf("await gscToken()")).toBeLessThan(loop.indexOf("await auditSite("));
  });
});
