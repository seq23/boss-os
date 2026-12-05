import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll } from "./support/boss";

/**
 * THE PLAYS, AS SHE USES THEM (5 Dec 2026). A TEST playbook with plays is saved into the local a-player-mode brain
 * (the local D1 only), then at 390 and 320 px: the Growth card shows its plays table; the link at the top of Growth
 * opens Noelle's page at its own address with All plays at the top; a status filter narrows it; Back returns to
 * Growth and a reload keeps Noelle's page; her "Open Growth" button goes to Growth. Nothing scrolls sideways.
 */
const GROWTH = ["", "### A Player Mode", "- key: a-player-mode", "- strategy: TEST strategy for the phone check", "- customer: TEST customer", "- offer: TEST offer",
  "- channels: tiktok [reel] · search-pages [guide]", "- plays:",
  `  - TikTok, Reels, Shorts | "Your AI coach picks up": 20s founder-problem clips, TEST coach on Tavus plus Flow b-roll | 3 a week | Flow + Tavus clips, posted by hand | follows, profile taps, app installs | next`,
  "  - Search | TEST question pages | weekly | search loop | impressions, clicks | live",
  "- current bet: TEST bet", "- good looks like: TEST good", "- kill rule: TEST kill", "- limits: R-AI-02", "- season: none dated", "- learned: newest first",
  "- sequoia's notes: none yet", "- languages: en", "- paused: no", ""].join("\n");

for (const width of [390, 320]) {
  test(`plays on Growth and Noelle's page at ${width} px`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.setViewportSize({ width, height: 844 });
    await unlock(page);
    const saved = await page.request.put("/api/boss/brains/a-player-mode", { data: { section: "Growth", text: GROWTH, note: "TEST plays for the phone check" } });
    expect(saved.status()).toBe(200);

    await tab(page, "Growth");
    // Not a focus bet, so its card is one closed row: the jump list opens it (5 Dec 2026).
    await page.getByTestId("growth-jump").selectOption("a-player-mode");
    const card = page.getByTestId("growth-card-a-player-mode");
    await expect(card.getByTestId("plays-a-player-mode")).toContainText("Your AI coach picks up");
    await expect(card.getByTestId("plays-a-player-mode")).toContainText("judged on follows, profile taps, app installs");
    await expectNoSidewaysScroll(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`growth-card-${width}.png`), fullPage: false });

    await page.getByTestId("growth-all-plays-link").getByRole("link").click();
    await expect(page).toHaveURL(/\/boss\?tab=team&agent=emp_growth#all-plays$/);
    const all = page.getByTestId("all-plays");
    await expect(all).toBeVisible();
    await expect(all.getByTestId("plays-group-a-player-mode")).toContainText("TEST question pages");
    // All plays sits at the top of her page, above her duties.
    const allTop = (await all.boundingBox())!.y + (await page.evaluate(() => window.scrollY));
    const dutiesTop = await page.getByText("Her duties (tap one to open)").evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    expect(allTop).toBeLessThan(dutiesTop);
    await page.getByTestId("plays-status-live").click();
    await expect(all.getByTestId("plays-group-a-player-mode")).toContainText("TEST question pages");
    await expect(all.getByTestId("plays-group-a-player-mode")).not.toContainText("Your AI coach picks up");
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath(`all-plays-${width}.png`), fullPage: false });

    // A reload keeps her page; Back returns to Growth.
    await page.reload();
    await expect(page).toHaveURL(/\/boss\?tab=team&agent=emp_growth#all-plays$/);
    await expect(page.getByTestId("all-plays")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\?tab=growth$/);
    await expect(page.getByTestId("growth-autopilot-a-player-mode")).toBeVisible();
    await page.goForward();
    await expect(page.getByTestId("all-plays")).toBeVisible();

    // Her page's Growth button.
    await page.getByTestId("noelle-open-growth").click();
    await expect(page).toHaveURL(/\?tab=growth$/);
    await expect(page.getByTestId("growth-playbooks")).toBeVisible();
    expect(errors).toEqual([]);
  });
}
