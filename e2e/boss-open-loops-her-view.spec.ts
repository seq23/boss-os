import { test, expect } from "@playwright/test";
import { unlock, expectNoSidewaysScroll, PHONE } from "./support/boss";
import { provisionLocalD1 } from "./support/provision";

/**
 * Rows are written straight into the local D1 (11 Dec 2026). A NEW row through POST /api/boss/open-loops is read by
 * a model first (`readLoopScope`, #844), and this offline server has no model, so the POST answers 503 by design.
 * These journeys prove the page, not the door: the door's refusal is pinned by the worker unit tests.
 */
let seq = 0;
function seedLoop(r: { title: string; owner: string; section: string; finish_line: string; next_date?: string | null; long_build?: boolean }): void {
  const q = (v: string | null | undefined) => (v == null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
  const now = Date.now();
  const id = `olp_e2e_${now}_${(seq += 1)}`;
  provisionLocalD1(
    `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, blocked_by, proof_pr, long_build, due_date, link, created_at, updated_at) ` +
    `VALUES (${q(id)}, ${q(r.title)}, ${q(r.finish_line)}, NULL, ${q(r.owner)}, ${q(r.next_date ?? null)}, 'personal', ${q(r.section)}, 'open', 'manual', NULL, NULL, NULL, ${r.long_build ? 1 : 0}, NULL, NULL, ${now}, ${now})`,
  );
}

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
      const make = async (b: { title: string; owner: string; long_build?: boolean }) =>
        seedLoop({ finish_line: "Live and working", next_date: "2999-01-01", section: "not_finished", ...b });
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

    test("needs decision (5 Dec 2026): its own block; Bring back puts the row on the list with today's day", async ({ page }) => {
      const errors: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      page.on("pageerror", (e) => errors.push(String(e)));
      await unlock(page);
      const title = `E2E where does this go ${vp.width}-${Date.now()}`;
      seedLoop({ title, finish_line: "Placed", owner: "sequoia", section: "decide" });
      await page.goto("/boss?tab=loops");
      const block = page.getByTestId("open-loops-decide");
      await expect(page.getByRole("heading", { name: "Needs decision" })).toBeVisible();
      await expect(block.getByText(title)).toBeVisible();
      await expectNoSidewaysScroll(page);
      if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/boss-loops-decide-${vp.width}.png`, fullPage: true });
      await block.locator(".brain-card", { hasText: title }).getByRole("button", { name: "↑ Bring back" }).click();
      await expect(block.getByText(title)).toHaveCount(0);
      await expect(page.getByTestId("open-loops").getByText(title)).toBeVisible();
      const row = ((await (await page.request.get("/api/boss/open-loops")).json()).data.loops as any[]).find((l) => l.title === title);
      expect(row).toMatchObject({ section: "not_finished", state: "open" });
      expect(row.next_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(errors).toEqual([]);
    });
  });
}
