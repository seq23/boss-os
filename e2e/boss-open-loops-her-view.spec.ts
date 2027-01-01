import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { unlock, expectNoSidewaysScroll, PHONE } from "./support/boss";
import { provisionLocalD1 } from "./support/provision";

/**
 * Rows are written straight into the local D1 (11 Dec 2026). A NEW row through POST /api/boss/open-loops is read by
 * a model first (`readLoopScope`, #844), and this offline server has no model, so the POST answers 503 by design.
 * These journeys prove the page, not the door: the door's refusal is pinned by the worker unit tests.
 */
let seq = 0;
type Seed = { title: string; owner: string; section: string; finish_line: string; next_date?: string | null; long_build?: boolean; is_check?: boolean; proof_pr?: string; check_result?: string };
function seedLoop(r: Seed): void {
  const q = (v: string | null | undefined) => (v == null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
  const now = Date.now();
  const id = `olp_e2e_${now}_${(seq += 1)}`;
  provisionLocalD1(
    `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, blocked_by, proof_pr, long_build, due_date, link, is_check, check_result, created_at, updated_at) ` +
    `VALUES (${q(id)}, ${q(r.title)}, ${q(r.finish_line)}, NULL, ${q(r.owner)}, ${q(r.next_date ?? null)}, 'personal', ${q(r.section)}, 'open', 'manual', NULL, NULL, ${q(r.proof_pr)}, ${r.long_build ? 1 : 0}, NULL, NULL, ${r.is_check ? 1 : 0}, ${q(r.check_result)}, ${now}, ${now})`,
  );
}

/** The Central day `plus` days from now, as the page counts days. */
const day = (plus: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago" }).format(new Date(Date.now() + plus * 86_400_000));

/** The first screen and the whole page, light and dark, kept with the run's screenshots. */
async function pictures(page: Page, info: TestInfo, name: string): Promise<void> {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: info.outputPath(`loops-${name}-${scheme}-first.png`) });
    await page.screenshot({ path: info.outputPath(`loops-${name}-${scheme}-full.png`), fullPage: true });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/**
 * OPEN LOOPS ON A PHONE. The page opens on what needs her, then what is not working; the agents' rows are behind ONE
 * "Agent work" toggle (owner, 4 Dec 2026: "onluy incl me when i absolutey have to click a button"); checks have
 * their own fold, sorted by day (25 Dec 2026). Counts are never a typed total of the live list.
 */
const SMALL_PHONE = { name: "small phone", width: 320, height: 640 } as const;
for (const vp of [SMALL_PHONE, PHONE]) {
  test.describe(`Open Loops her view (${vp.name})`, () => {
    test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: vp.width, height: vp.height }); });

    test("hers and long builds by default; agent work behind one toggle; far-dated work folds", async ({ page }) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      const make = async (b: { title: string; owner: string; long_build?: boolean; next_date?: string }) =>
        seedLoop({ finish_line: "Live and working", next_date: day(1), section: "not_finished", ...b });
      await make({ title: `E2E her row ${tag}`, owner: "sequoia" });
      await make({ title: `E2E store build ${tag}`, owner: "claude", long_build: true });
      await make({ title: `E2E agent row ${tag}`, owner: "claude" });
      await make({ title: `E2E far row ${tag}`, owner: "claude", next_date: day(40) });
      await page.goto("/boss?tab=loops");
      const loops = page.getByTestId("open-loops");
      await expect(page.getByTestId("open-loops-needs").getByText(`E2E her row ${tag}`)).toBeVisible();
      await expect(loops.getByText(`E2E store build ${tag}`)).toBeVisible();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toHaveCount(0);
      await expectNoSidewaysScroll(page);

      const toggle = page.getByTestId("open-loops-agent-toggle");
      await expect(toggle).toContainText(/Agent work \(\d+\) · Show/);
      await toggle.click();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toBeVisible();
      await expect(toggle).toHaveText("Hide agent work");
      await expect(loops.getByText(`E2E far row ${tag}`)).toBeHidden();
      await page.getByTestId("open-loops-later").locator("summary").first().click();
      await expect(page.getByTestId("open-loops-later").getByText(`E2E far row ${tag}`)).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    test("a failed check is Not working; checks sit by day with the command folded", async ({ page }, info) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      const command = `curl -fsS https://example.test/health-${tag}`;
      const base = { owner: "claude", finish_line: "Live and working" };
      seedLoop({ ...base, title: `Renew the parking permit ${tag}`, owner: "sequoia", section: "not_finished", next_date: day(2) });
      seedLoop({ ...base, title: `Order page answers ${tag}`, section: "not_finished", next_date: day(0), proof_pr: "seq23/example#1", check_result: "failed" });
      seedLoop({ ...base, title: `Signup form ${tag}`, section: "proving", next_date: day(-2), proof_pr: "seq23/example#2" });
      // Three days late is not "late" any more: it reads FAILED under Not working (#1303).
      seedLoop({ ...base, title: `Refund page ${tag}`, section: "proving", next_date: day(-3), proof_pr: "seq23/example#4" });
      seedLoop({ ...base, title: `Nightly copy ${tag}`, section: "not_finished", next_date: day(0), is_check: true });
      seedLoop({ ...base, title: `Health page ${tag}`, section: "not_finished", next_date: day(1), proof_pr: "seq23/example#3", finish_line: `Next-day live check passes: ${command}` });
      await page.goto("/boss?tab=loops");
      const loops = page.getByTestId("open-loops");
      const broken = page.getByTestId("open-loops-broken");
      await expect(broken.getByText(`Order page answers ${tag}`)).toBeVisible();
      await expect(broken.locator(".brain-card", { hasText: `Refund page ${tag}` }).getByText(/^FAILED/)).toBeVisible();
      await expect(page.getByTestId("open-loops-summary")).toContainText(/need[s]? you · \d+ not working · \d+ working on · \d+ checks? \(/);
      await expect(page.getByTestId("open-loops-summary")).toBeInViewport();
      await expect(page.getByRole("heading", { name: /^Needs you \(\d+\)/ })).toBeInViewport();

      const checks = page.getByTestId("open-loops-checks");
      await expect(checks.locator("summary").first()).toContainText(/Checks \(\d+\): .*\d+ today, \d+ tomorrow/);
      await expect(loops.getByText(`Health page ${tag}`)).toBeHidden();
      expect(await loops.innerText()).not.toContain("curl");
      await expectNoSidewaysScroll(page);
      await pictures(page, info, `${vp.width}-closed`);

      await checks.locator("summary").first().click();
      await expect(page.getByTestId("open-loops-checks-late").getByText(`Signup form ${tag}`)).toBeVisible();
      await expect(page.getByTestId("open-loops-checks-late").getByText(`Refund page ${tag}`)).toHaveCount(0);
      await expect(page.getByTestId("open-loops-checks-today").getByText(`Nightly copy ${tag}`)).toBeVisible();
      const tomorrow = page.getByTestId("open-loops-checks-tomorrow");
      await expect(tomorrow.getByText(`Health page ${tag}`)).toBeVisible();
      // Read in this run's own row: both phone widths seed the same PR number into one database.
      await expect(tomorrow.locator(".brain-card", { hasText: `Health page ${tag}` }).getByText("Live check of example #3 is tomorrow.")).toBeVisible();
      expect(await loops.innerText()).not.toContain("curl");
      await expectNoSidewaysScroll(page);
      await pictures(page, info, `${vp.width}-checks`);

      await tomorrow.locator(".brain-card", { hasText: `Health page ${tag}` }).getByTestId("open-loop-how").locator("summary").click();
      await expect(tomorrow.getByText(command, { exact: false })).toBeVisible();
      await expectNoSidewaysScroll(page);
    });

    test("when the list cannot be read it says so, never that nothing is open", async ({ page }) => {
      await unlock(page);
      await page.route("**/api/boss/open-loops", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
      await page.goto("/boss?tab=loops");
      await expect(page.getByTestId("open-loops")).toHaveText("Open loops did not load. Try again in a minute.");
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
      await block.locator(".brain-card", { hasText: title }).getByRole("button", { name: "↑ Bring back" }).click();
      await expect(block.getByText(title)).toHaveCount(0);
      await expect(page.getByTestId("open-loops-needs").getByText(title)).toBeVisible();
      const row = ((await (await page.request.get("/api/boss/open-loops")).json()).data.loops as any[]).find((l) => l.title === title);
      expect(row).toMatchObject({ section: "not_finished", state: "open", group: "needs" });
      expect(row.next_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(errors).toEqual([]);
    });
  });
}
