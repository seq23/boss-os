import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll, PHONE, LAPTOP } from "./support/boss";
import { readFileSync } from "node:fs";

// Read, never imported: Playwright's loader refuses a bare JSON import without `with { type: "json" }`.
const manifest = JSON.parse(readFileSync(new URL("../src/shared/boss/emailMap/manifest.json", import.meta.url), "utf8")) as { businesses: unknown[]; rows: { id: string; from: string }[] };

/**
 * THE EMAIL MAP, AS SHE USES IT (owner, 31 Oct 2026: "one Email Map page inside Boss OS, all
 * businesses"). Phone first: the summary, a pull-down for one business, one labelled expander per
 * business, each email readable without opening it, "Show details" with how to pause it.
 */
// 320 px too: the business picker sized itself to its longest name and pushed the page 38 px sideways (28 Nov 2026).
const SMALL_PHONE = { name: "small phone", width: 320, height: 640 } as const;
for (const vp of [SMALL_PHONE, PHONE, LAPTOP]) {
  test.describe(`Email Map (${vp.name})`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: vp.width, height: vp.height }); });

    test("every business, every email; pick one, open a row, read how to pause it", async ({ page }) => {
      await unlock(page);
      await tab(page, "Email Map");
      const map = page.getByTestId("email-map");
      // The count comes from the manifest it renders, never a typed number (8 Nov 2026: a new business made "7" stale and main red).
      await expect(map.getByText(new RegExp(`^${manifest.rows.length} automated emails across ${manifest.businesses.length} businesses: \\d+ go out on their own, \\d+ are sections inside another email, and \\d+ (is|are) switched off`))).toBeVisible();
      await expect(map.locator("details.email-map-business")).toHaveCount(manifest.businesses.length);
      await expect(map.locator(".email-map-card")).toHaveCount(manifest.rows.length);
      await expectNoSidewaysScroll(page);

      await map.getByRole("combobox", { name: "Show: choose a business" }).selectOption("porch-and-party");
      await expect(map.locator("details.email-map-business")).toHaveCount(1);
      const card = page.getByTestId("email-pnp-corporate-outreach");
      await expect(card).toBeVisible();
      await expect(card).toContainText("From Camille");
      await card.getByText("Show details").click();
      await expect(card).toContainText("How to pause it");
      // Details add, never repeat: the card already says when and where (ship review, 27 Nov 2026).
      await expect(card.locator("dt", { hasText: /^(When|Where it runs|To)$/ })).toHaveCount(0);
      // One arrow on the toggle, ours: the browser's triangle is hidden.
      const summary = card.locator("summary", { hasText: "Show details" });
      expect(await summary.evaluate((el) => getComputedStyle(el).listStyleType)).toBe("none");
      expect(await summary.evaluate((el) => getComputedStyle(el, "::after").content)).toContain("▴");
      // The sender comes from the manifest, never typed here (30 Dec 2026: a new sender made the old address stale and main red).
      await expect(card).toContainText(manifest.rows.find((row) => row.id === "pnp-corporate-outreach")!.from);
      await expectNoSidewaysScroll(page);

      await page.locator("main").getByText("This page is built", { exact: false }).scrollIntoViewIfNeeded();
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
      await tab(page, "Team");
      await tab(page, "Email Map");
      await expect(page.getByTestId("back-to-today")).toBeInViewport();
      await expect(map.getByText(/automated emails across/)).toBeInViewport();
    });
  });
}
