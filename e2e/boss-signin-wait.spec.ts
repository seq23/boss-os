import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { expectNoSidewaysScroll, PASSCODE, PHONE } from "./support/boss";

/*
 * The sign-in screen after too many wrong passcodes. The addresses are documentation addresses, set
 * on the request the way the edge sets the real one, so this journey spends only its own count and
 * every other journey still signs in.
 */

async function pictures(page: Page, info: TestInfo, name: string) {
  for (const width of [PHONE.width, 320]) {
    await page.setViewportSize({ width, height: PHONE.height });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectNoSidewaysScroll(page);
      // Colours ease over 120ms: without this the dark picture can catch the light button half changed.
      await page.screenshot({ path: info.outputPath(`${name}-${width}-${scheme}.png`), animations: "disabled" });
    }
  }
}

async function signIn(page: Page) {
  await page.getByLabel("Passcode").fill(PASSCODE);
  await page.getByRole("button", { name: "Unlock" }).click();
}

test("sign-in says how long to wait after ten wrong passcodes, and another network still gets in", async ({ page, context }, info) => {
  const crashes: string[] = [];
  page.on("pageerror", (e) => crashes.push(e.message));
  await context.setExtraHTTPHeaders({ "cf-connecting-ip": "192.0.2.77" });
  await page.setViewportSize(PHONE);
  await page.goto("/boss");
  for (let i = 0; i < 10; i++) {
    const wrong = await page.request.post("/api/boss/auth/unlock", { data: { passcode: "not-it" } });
    expect(wrong.status()).toBe(401);
  }

  await signIn(page);
  await expect(page.getByRole("alert")).toHaveText(
    /^Too many wrong passcodes\. Try again in 1[45] minutes\. Devices already signed in keep working\. If this was not you, change the passcode\.$/,
  );
  await pictures(page, info, "signin-wait");

  await context.setExtraHTTPHeaders({ "cf-connecting-ip": "192.0.2.78" });
  await signIn(page);
  await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible();
  expect(crashes).toEqual([]);
});

/*
 * The paused screen is drawn from the server's own words, answered here: filling the real shared count
 * would pause sign-in for the journeys that follow. The limit itself is proven in
 * tests/boss/signInGuard.test.ts.
 */
test("the paused screen fits a phone", async ({ page }, info) => {
  await page.route("**/api/boss/auth/unlock", (route) =>
    route.fulfill({
      status: 429,
      json: {
        ok: false,
        error: "Sign-in is paused",
        hint: "Too many wrong passcodes have come in from several places. Try again in 15 minutes. Devices already signed in keep working. It can take longer while they keep coming.",
      },
    }),
  );
  await page.setViewportSize(PHONE);
  await page.goto("/boss");
  await signIn(page);
  await expect(page.getByRole("alert")).toContainText("Sign-in is paused. Too many wrong passcodes");
  await pictures(page, info, "signin-paused");
});
