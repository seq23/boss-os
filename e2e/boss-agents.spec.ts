import { test, expect } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { unlock, tab, expectNoSidewaysScroll, PHONE, LAPTOP } from "./support/boss";

/**
 * AGENTS MEASURED, AS SHE SEES IT (her words 11 Dec 2026: "a green OK with no output shows amber"). Real local D1 and
 * the real routes: a run reported OK with 0 outputs makes Toni's card say "Look at", never "On track"; a seat with no
 * score says "not scored yet"; Noelle (off) is "Not measured". Shots go to ~/Work/shots/agents-measured when SHOTS=1.
 */
const SHOTS = process.env.SHOTS === "1" ? join(homedir(), "Work", "shots", "agents-measured") : null;
const SMALL = { name: "small", width: 320, height: 640 } as const;

for (const vp of [SMALL, PHONE, LAPTOP]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`Agents (${vp.name}, ${scheme}): OK with nothing made is amber, missing data is not read`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.emulateMedia({ colorScheme: scheme });
      await unlock(page);
      const ran = await page.request.post("/api/boss/duties/ran", { data: {
        local_job: "risk-watch.mjs", outcome: "ok", exit_code: 0, output_count: 0, output_metric: "moves",
        steps: { count: 2, names: ["read accounts", "read mail"] },
      } });
      expect(ran.status()).toBe(201);
      await tab(page, "Agents");
      const cards = page.getByTestId("agent-card");
      await expect(cards.first()).toBeVisible();
      const toni = cards.filter({ hasText: "Toni" });
      await expect(toni.getByTestId("agent-state")).toHaveText("Look at");
      await expect(toni.getByTestId("agent-test")).toContainText("not scored yet");
      await expect(toni.getByTestId("agent-trace")).toContainText("OK, made nothing");
      await expect(toni.getByTestId("agent-trace")).toContainText("read accounts");
      await expect(cards.filter({ hasText: "Noelle" }).getByTestId("agent-state")).toHaveText("Not measured");
      await expect(cards.filter({ hasText: "Parker" }).getByTestId("agent-made")).toContainText("not read");
      await expectNoSidewaysScroll(page);
      if (SHOTS) {
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `agents-${vp.width}-${scheme}.png`), fullPage: true });
      }
    });
  }
}
