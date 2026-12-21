import { test, expect } from "@playwright/test";
import { provisionLocalD1 } from "./support/provision";
import { unlock, expectNoSidewaysScroll } from "./support/boss";

/**
 * THE WEEKLY BRIEFING PAGE (21 Dec 2026): one stored issue, opened the way the Monday email's button opens it, at 320 and 390 px.
 * Invented data only ("Examplecorp" is not a company). It must show the issue's number, what kind of issue it is, her two parts on top,
 * a numbered part, the gap it could not verify and the footer; never sideways scroll; no console error.
 */
const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
const section = (key: string, heading: string) => ({
  key, heading, so_what: "Worth reading before the week starts.", sources: [1],
  items: [{ headline: `Examplecorp item in ${key}`, summary: "Examplecorp priced a tender on 17 December [1].", why_it_matters: "It moves the comparison.", as_of: "2026-12-17" }],
});

for (const width of [320, 390]) {
  test(`the weekly page shows an issue at ${width} px`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    const sections = [section("what_this_means_for_you", "What this means for you"), section("tenders", "7. Tenders")];
    provisionLocalD1(
      `DELETE FROM weekly_briefings; INSERT INTO weekly_briefings (id, for_day, issue_no, window_start, window_end, generated_at, status, headline, summary, sections, gaps, sources, grade, written_by)
       VALUES ('wkb_e2e', '2026-12-21', 4, '2026-12-14', '2026-12-20', 1, 'partial', ${q("Examplecorp priced a tender at a discount.")}, ${q("A short week.")},
       ${q(JSON.stringify(sections))}, ${q(JSON.stringify([{ wanted: "The Examplecorp tender close date", why: "its page does not give one" }]))},
       ${q(JSON.stringify([{ name: "Example Wire", url: "https://news.example.com/a", read_at: "2026-12-21T08:00:00Z" }]))}, NULL, 'a test seat')`,
    );
    await page.setViewportSize({ width, height: 844 });
    await unlock(page);
    await page.goto("/boss?view=weekly");
    await expect(page.getByTestId("weekly-title")).toHaveText("Weekly briefing 004");
    await expect(page.getByTestId("weekly-status")).toContainText("Partial issue");
    await expect(page.getByText("Examplecorp item in tenders")).toBeVisible();
    await expect(page.getByTestId("weekly-gaps")).toContainText("The Examplecorp tender close date");
    await expect(page.getByText("Internal research, not an offer or a recommendation. Do not forward.")).toBeVisible();
    await expect(page.getByTestId("run-weekly-now")).toBeVisible();
    await expectNoSidewaysScroll(page);
    expect(errors, "console errors").toEqual([]);
  });
}
