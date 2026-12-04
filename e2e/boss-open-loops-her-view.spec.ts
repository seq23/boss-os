import { test, expect } from "@playwright/test";
import { unlock, expectNoSidewaysScroll, PHONE } from "./support/boss";

/**
 * OPEN LOOPS, HER VIEW (owner, 4 Dec 2026: "onluy incl me when i absolutey have to click a button"). At phone
 * width the page opens on her rows and long builds only; the agents' rows are behind ONE "Agent work" toggle.
 * The counts are the rows this spec makes, never a typed total of the live list.
 */
const SMALL_PHONE = { name: "small phone", width: 320, height: 640 } as const;
for (const vp of [SMALL_PHONE, PHONE]) {
  test.describe(`Open Loops her view (${vp.name})`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: vp.width, height: vp.height }); });

    test("hers and long builds by default; agent work behind one toggle", async ({ page }) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      const make = async (b: Record<string, unknown>) => {
        const r = await page.request.post("/api/boss/open-loops", { data: { business: "personal", finish_line: "Live and working", next_date: "2999-01-01", section: "not_finished", ...b } });
        expect(r.status()).toBe(201);
      };
      await make({ title: `E2E her row ${tag}`, owner: "sequoia" });
      await make({ title: `E2E store build ${tag}`, owner: "claude", long_build: true });
      await make({ title: `E2E agent row ${tag}`, owner: "claude" });
      await page.goto("/boss?tab=loops");
      const loops = page.getByTestId("open-loops");
      await expect(loops.getByText(`E2E her row ${tag}`)).toBeVisible();
      await expect(loops.getByText(`E2E store build ${tag}`)).toBeVisible();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toHaveCount(0);
      await expectNoSidewaysScroll(page);

      const toggle = page.getByTestId("open-loops-agent-toggle");
      await expect(toggle).toContainText(/Agent work \(\d+\) · Show/);
      await toggle.click();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toBeVisible();
      await expect(toggle).toHaveText("Hide agent work");
      await expectNoSidewaysScroll(page);
    });
  });
}
