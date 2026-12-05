import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll, PHONE, LAPTOP } from "./support/boss";
import { readFileSync } from "node:fs";
import { mapEntries, findEntry, reasonOf } from "../src/shared/boss/businessMap.mjs";

// Read, never imported: Playwright's loader refuses a bare JSON import without `with { type: "json" }`.
const manifest = JSON.parse(readFileSync(new URL("../src/shared/boss/schedule/manifest.json", import.meta.url), "utf8")) as {
  week: Array<{ day: string; items: Array<{ text: string; emails: boolean }> }>; rows: Array<{ id: string; business: string }>;
};

/**
 * THE SCHEDULE, AS SHE USES IT (owner approved the rebalanced week, 1 Nov 2026). Phone first: one
 * section per day, each line with its time, whose it is, one sentence and "✉ emails you"; Every day,
 * Not shown, and every scheduled job folded away at the bottom.
 */
for (const vp of [PHONE, LAPTOP]) {
  test.describe(`Schedule (${vp.name})`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: vp.width, height: vp.height }); });

    test("seven days, her words, the emails marked; every job at the bottom", async ({ page }) => {
      await unlock(page);
      await tab(page, "Schedule");
      const s = page.getByTestId("schedule");
      await expect(s.locator("details.schedule-day")).toHaveCount(7);
      const wed = page.getByTestId("schedule-day-wed");
      if (!(await wed.getAttribute("open"))) await wed.locator("summary").click();
      const spry = manifest.week.find((d) => d.day === "wed")!.items.find((i) => i.text.includes("Spry Labs weekly"))!;
      const line = wed.locator(".schedule-row", { hasText: "Spry Labs weekly" });
      await expect(line).toContainText((spry as unknown as { time: string }).time); // the time the manifest gives it (10:25 since the Mac's day)
      await expect(line).toContainText("✉ emails you");
      expect(spry.emails).toBe(true);
      await expect(s.locator(".schedule-row")).toHaveCount(manifest.week.reduce((a, d) => a + d.items.length, 0));
      await page.getByTestId("schedule-all-jobs").locator("summary").first().click();
      await expect(s.locator('[data-testid^="schedule-job-"]')).toHaveCount(manifest.rows.length);
      // A paused job's pill is not a job card (its testid once began "schedule-job-" and counted 26 extra cards).
      await expect(s.locator('[data-testid="schedule-paused-job"]')).toHaveCount(manifest.rows.filter((r) => (r as { paused?: string }).paused).length);
      await expectNoSidewaysScroll(page);
    });

    // THE ONE BUSINESS MAP ON HER SCREEN (redo plan item 7): every business, unit, agent and switch the map holds as not
    // live is one line under "Paused, parked or off", in the map's own words, and a job of a paused business says so
    // on its card. Expected text is built from business-map.json, so it follows the map, never a copy of it.
    test("the business map: paused, parked and off in the map's words; a paused business's job says so", async ({ page }, info) => {
      await unlock(page);
      await tab(page, "Schedule");
      const off = mapEntries().filter((e: { status: string }) => e.status !== "live");
      expect(off.length).toBeGreaterThan(0); // the map holds paused work today (brokerage until The Table); never a pass on an empty list
      const nl = page.getByTestId("schedule-not-live");
      await expect(nl.locator("summary")).toContainText(`${off.length} from the business map`);
      await nl.locator("summary").click();
      await expect(nl.locator("li")).toHaveCount(off.length);
      for (const e of off) await expect(nl.locator("li", { hasText: `${e.label}: ${e.status} ${reasonOf(e)}` })).toHaveCount(1);
      const row = manifest.rows.find((r) => findEntry(r.business)?.status !== "live" && findEntry(r.business));
      expect(row, "a scheduled job of a business the map holds as not live").toBeTruthy();
      const e = findEntry(row!.business)!;
      await page.getByTestId("schedule-all-jobs").locator("summary").first().click();
      const card = page.getByTestId(`schedule-job-${row!.id}`);
      await card.evaluate((el) => el.closest("details.schedule-system")?.setAttribute("open", ""));
      await expect(card).toContainText(`· ${e.status} ${reasonOf(e)}`);
      await expectNoSidewaysScroll(page);
      if (vp.width === 390) await nl.screenshot({ path: info.outputPath("schedule-not-live-390.png") });
    });
  });
}
