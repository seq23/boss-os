import { test, expect } from "@playwright/test";
import { unlock } from "./support/boss";

for (const [name, width, height] of [["phone", 390, 844], ["desktop", 1280, 900]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`outreach ${name} ${scheme}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") problems.push(m.text()); });
      page.on("pageerror", (e) => problems.push(e.message));
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height });
      await unlock(page);
      await page.goto("/boss?tab=team");
      await page.getByRole("button", { name: "Outreach", exact: true }).click();
      await expect(page.getByTestId("outreach-mailbox")).toBeVisible();
      await expect(page.getByTestId("outreach-replies-gap")).toContainText("Replies not read since Dec 8, 2026");
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over).toBeLessThanOrEqual(0);
      await page.getByTestId("outreach-mailbox").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `pics/${name}-${scheme}.png` });
      console.log(`CONSOLE ${name} ${scheme}: ${JSON.stringify(problems)}`);
    });
  }
}
