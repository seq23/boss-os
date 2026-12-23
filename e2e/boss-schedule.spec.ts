import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll, PHONE, LAPTOP } from "./support/boss";
import { readFileSync } from "node:fs";
import { mapEntries, findEntry, reasonOf } from "../src/shared/boss/businessMap.mjs";

// Read, never imported: Playwright's loader refuses a bare JSON import without `with { type: "json" }`.
const manifest = JSON.parse(readFileSync(new URL("../src/shared/boss/schedule/manifest.json", import.meta.url), "utf8")) as {
  week: Array<{ day: string; items: Array<{ text: string; emails: boolean }> }>; rows: Array<{ id: string; business: string; system: string; trigger: { launchd?: string[]; file?: string; clock?: string; wpos?: string; duty?: string } }>;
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
      await tab(page, "On and off");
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
      await tab(page, "On and off");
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

/**
 * ON AND OFF, THE REAL PATH (23 Dec 2026): her Mac's report goes in through the real route, the page shows those two
 * jobs ON and OFF, and every group's counts are the ones the API answers with. A job nobody read is NOT CHECKED.
 */
test("On and off: what her Mac reported is ON and OFF on the page; counts are the API's; phone and laptop, light and dark", async ({ page }, info) => {
  await unlock(page);
  const byLabelOnly = manifest.rows.filter((r) => r.system === "mac" && r.trigger.launchd?.length === 1 && !r.trigger.file && !r.trigger.clock && !r.trigger.wpos && !r.trigger.duty && r.business !== "west-peek" && r.business !== "west-peek-ventures");
  expect(byLabelOnly.length).toBeGreaterThan(1);
  const up = byLabelOnly[0]!;
  const down = byLabelOnly[1]!;
  const sent = await page.request.post("/api/boss/switches/report", {
    data: { launchd: [{ label: up.trigger.launchd![0], loaded: true }, { label: down.trigger.launchd![0], loaded: false }] },
  });
  expect(sent.status(), await sent.text()).toBe(200);
  type View = { totals: { total: number }; groups: { key: string; on: number; off: number; unknown: number }[]; items: { id: string; state: string; group: string }[] };
  const view = ((await (await page.request.get("/api/boss/switches")).json()) as { data: View }).data;
  expect(view.items.find((i) => i.id === up.id)?.state).toBe("on");
  expect(view.items.find((i) => i.id === down.id)?.state).toBe("off");

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/boss?tab=schedule");
      const box = page.getByTestId("onoff");
      await expect(box.getByTestId("onoff-answer")).toContainText("Social posts:");
      expect(view.groups).toHaveLength(6);
      for (const g of view.groups) {
        await expect(box.getByTestId(`onoff-group-${g.key}-count`)).toHaveText(`${g.on} on · ${g.off} off${g.unknown ? ` · ${g.unknown} not checked` : ""}`);
      }
      await expect(box.getByTestId("onoff-counts")).toContainText(`${view.totals.total} of your jobs`);
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: info.outputPath(`onoff-${width}-${scheme}.png`), fullPage: true });
    }
  }
  // Open every group by keyboard: Enter on its summary.
  for (const g of view.groups) {
    const summary = page.getByTestId(`onoff-group-${g.key}`).locator("summary");
    await summary.focus();
    await page.keyboard.press("Enter");
  }
  await expect(page.locator(`[data-job="${up.id}"]`)).toContainText("ON");
  await expect(page.locator(`[data-job="${down.id}"]`)).toContainText("OFF");
  await expectNoSidewaysScroll(page);

  // A filled page, for a person to look at: the red box, an open group, jobs on and off.
  const filled = byLabelOnly.map((r, i) => ({
    label: r.trigger.launchd![0], loaded: i % 3 !== 1,
    ...(i === 0 ? { paused: { until: "2027-01-02", why: "TEST: paused for the launch week." } } : {}),
  }));
  expect((await page.request.post("/api/boss/switches/report", { data: { launchd: filled } })).status()).toBe(200);
  const downGroup = view.items.find((i) => i.id === down.id)!.group;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/boss?tab=schedule");
      const red = page.getByTestId("onoff-said-off").locator(`[data-job="${up.id}"]`);
      // Closed, a red-box job is one line.
      await expect(red).toBeVisible();
      expect((await red.locator("summary").boundingBox())!.height).toBeLessThanOrEqual(48);
      await red.locator("summary").click();
      await expect(red).toContainText("TEST: paused for the launch week.");
      // Opened, each part of the note is its own line, never run together.
      const lines = await red.locator(".brain-card-line, .email-map-count").evaluateAll((els) => els.map((el) => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom })));
      expect(lines.length).toBeGreaterThan(2);
      for (let n = 1; n < lines.length; n++) expect(lines[n]!.top).toBeGreaterThanOrEqual(lines[n - 1]!.bottom - 1);
      await page.getByTestId(`onoff-group-${downGroup}`).locator("summary").click();
      await expect(page.getByTestId(`onoff-group-${downGroup}`).locator(`[data-job="${down.id}"]`)).toContainText("OFF");
      await expectNoSidewaysScroll(page);
      await page.screenshot({ path: info.outputPath(`onoff-filled-${width}-${scheme}.png`), fullPage: true });
    }
  }
});
