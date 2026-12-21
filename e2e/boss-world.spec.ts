import { test, expect } from "@playwright/test";
/**
 * YOUR WORLD IS THE FIRST SCREEN (her words 21 Dec 2026: "i need an overview of my world when i log in to boss os").
 * "/" opens it with nothing else pressed; a face opens that office with its health strip; Back returns; no sideways scroll at 320.
 */
test("the first screen is her world, a face opens the office, and nothing scrolls sideways at 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/boss");
  await page.getByLabel("Passcode").fill("local-dev-passcode");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("world")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("world-since")).not.toBeEmpty();
  for (const id of ["world-waiting", "world-stopped", "world-moving", "world-offices", "world-businesses"]) await expect(page.getByTestId(id)).toBeVisible();
  // A source that did not read says so; nothing shows an undefined or an empty number.
  await expect(page.getByTestId("world")).not.toContainText(/undefined|NaN|\[object/);
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/world-320.png", fullPage: true });
  await page.locator(".world-office").first().click();
  await expect(page.getByTestId("office-strip")).toContainText("Doing now", { timeout: 15_000 });
  expect(await wide()).toBeLessThanOrEqual(0);
  await page.goBack();
  await expect(page.getByTestId("world")).toBeVisible();
});
