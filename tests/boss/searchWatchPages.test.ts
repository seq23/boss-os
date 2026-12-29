/**
 * ONE FINDING A SITE FOR PAGES GOOGLE DOES NOT LIST (FEATURE_RULES: Search watch, 28 Dec 2026).
 * POST /api/search-watch/pages keeps one open Systems alarm a site, the same path a search alert takes:
 * Danielle (emp_repo) where there is a repair card, Simone (emp_chief) holding it where there is none and
 * Noelle is off. It never raises for a friend, never reopens a closed row, and never trusts a caller.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { pagesAlarm } from "../../src/worker/boss/routes/searchWatch";
import { ALL_LISTED, PAGES_PREFIX, REPORTED_LISTED } from "../../src/shared/boss/searchWatch/mainPages.mjs";

const E = env as any;
const OWN = "keepmyproof.com";
const CLIENT_OF_HERS = "porchandparty901.com";
const FRIEND = "horselegalguide.com";
const TOLD_ONLY = "wekeepyouspry.com";
const OPENED = "2026-12-28";
const NOW = Date.parse("2026-12-28T11:00:00Z");
const url = (d: string, p: string) => `https://${d}${p}`;
const row = (d: string, opened = OPENED) => E.DB.prepare(`SELECT * FROM system_alarms WHERE alarm_key = ?`).bind(`${PAGES_PREFIX}${d}:${opened}`).first();
const rows = async (d: string) => (await E.DB.prepare(`SELECT COUNT(*) AS n FROM system_alarms WHERE subject_id = ?`).bind(d).first()).n as number;
const raise = (d: string, paths: string[], more: any = {}) =>
  pagesAlarm(E, { action: "raise", domain: d, opened: OPENED, missing: paths.map((p) => url(d, p)), back: [], ...more }, NOW, true);

describe("the finding for a site's main pages", () => {
  it("is Danielle's, one a site, updated in place and closed when all are listed", async () => {
    expect(await raise(OWN, ["/pricing", "/faq"])).toMatchObject({ done: true, why: "opened", owner: "Danielle" });
    const first = await row(OWN);
    expect(first).toMatchObject({ status: "open", owner: "emp_repo", kind: "output_floor", subject_id: OWN });
    expect(first.text).toContain("/pricing, /faq");
    expect(first.task_id).toBeNull();

    expect(await raise(OWN, ["/pricing"], { back: [url(OWN, "/faq")] })).toMatchObject({ done: true, why: "kept" });
    expect(await rows(OWN)).toBe(1);
    expect((await row(OWN)).text).toContain("Listed again since last week: /faq.");

    expect(await pagesAlarm(E, { action: "clear", domain: OWN, opened: OPENED }, NOW, true)).toMatchObject({ done: true, why: "closed" });
    const shut = await row(OWN);
    expect(shut.status).not.toBe("open");
    expect(JSON.stringify(shut)).toContain(ALL_LISTED);
  });

  it("does not close with every page listed while a newer page is not", async () => {
    const d = "approvalprep.com";
    await raise(d, ["/pricing"]);
    expect(await pagesAlarm(E, { action: "clear", domain: d, opened: OPENED, young: 1 }, NOW, true)).toMatchObject({ done: true, why: "closed" });
    const shut = JSON.stringify(await row(d));
    expect(shut).toContain(REPORTED_LISTED);
    expect(shut).not.toContain(ALL_LISTED);
  });

  it("stays closed once closed", async () => {
    await raise(CLIENT_OF_HERS, ["/pricing"]);
    await pagesAlarm(E, { action: "clear", domain: CLIENT_OF_HERS, opened: OPENED }, NOW, true);
    expect(await raise(CLIENT_OF_HERS, ["/pricing"])).toEqual({ done: true, why: "closed" });
    expect((await row(CLIENT_OF_HERS)).status).not.toBe("open");
  });

  it("is held by Simone where the watch changes nothing, and never raised for a friend or a stranger", async () => {
    expect(await raise(TOLD_ONLY, ["/pricing"])).toMatchObject({ done: true, owner: "Simone" });
    expect((await row(TOLD_ONLY)).owner).toBe("emp_chief");
    for (const d of [FRIEND, "nobody.example"]) {
      expect(await raise(d, ["/pricing"])).toMatchObject({ done: false });
      expect(await rows(d)).toBe(0);
    }
  });

  it("refuses a caller's own words, other hosts, huge lists and bad days", async () => {
    const d = "peacebestillapp.com";
    const bad = [
      { missing: ["https://elsewhere.example/x"] },
      { missing: ["click here to win"] },
      { missing: [] },
      { missing: Array.from({ length: 101 }, (_, i) => url(d, `/p${i}`)) },
      { back: ["https://elsewhere.example/x"] },
      { opened: "today" },
      { action: "delete" },
    ];
    for (const more of bad) await expect(raise(d, ["/pricing"], more), JSON.stringify(more).slice(0, 60)).rejects.toThrow("bad");
    expect(await rows(d)).toBe(0);
  });
});
