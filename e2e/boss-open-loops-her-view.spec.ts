import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { unlock, expectNoSidewaysScroll, PHONE } from "./support/boss";
import { provisionLocalD1 } from "./support/provision";

/**
 * Rows are written straight into the local D1 (11 Dec 2026). A NEW row through POST /api/boss/open-loops is read by
 * a model first (`readLoopScope`, #844), and this offline server has no model, so the POST answers 503 by design.
 * These journeys prove the page, not the door: the door's refusal is pinned by the worker unit tests.
 */
let seq = 0;
type Seed = { title: string; owner: string; section: string; finish_line: string; next_date?: string | null; long_build?: boolean; is_check?: boolean; proof_pr?: string; check_result?: string; row_type?: "decide" | "project" | "check" };
function seedLoop(r: Seed): void {
  const q = (v: string | null | undefined) => (v == null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
  const now = Date.now();
  const id = `olp_e2e_${now}_${(seq += 1)}`;
  provisionLocalD1(
    `INSERT INTO owner_open_loops (id, title, finish_line, next_step, owner, next_date, business, section, status, source, source_key, blocked_by, proof_pr, long_build, due_date, link, is_check, check_result, created_at, updated_at, row_type) ` +
    `VALUES (${q(id)}, ${q(r.title)}, ${q(r.finish_line)}, NULL, ${q(r.owner)}, ${q(r.next_date ?? null)}, 'personal', ${q(r.section)}, 'open', 'manual', NULL, NULL, ${q(r.proof_pr)}, ${r.long_build ? 1 : 0}, NULL, NULL, ${r.is_check ? 1 : 0}, ${q(r.check_result)}, ${now}, ${now}, ${q(r.row_type)})`,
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
/** Every button showing on the page is a full thumb target (44 px). */
async function expectThumbButtons(page: Page) {
  const buttons = await page.getByTestId("open-loops").locator("button:visible").evaluateAll((els) =>
    els.map((e) => ({ label: e.textContent, height: Math.round(e.getBoundingClientRect().height) })));
  expect(buttons.length).toBeGreaterThan(0);
  expect(buttons.filter((b) => b.height < 44)).toEqual([]);
}

/** The Friday this week's pick is for, as the page counts days (today on a Friday). */
const friday = () => {
  const d = new Date(`${day(0)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((5 - d.getUTCDay() + 7) % 7));
  return d.toISOString().slice(0, 10);
};

const SMALL_PHONE = { name: "small phone", width: 320, height: 640 } as const;
for (const vp of [SMALL_PHONE, PHONE]) {
  test.describe(`Open Loops her view (${vp.name})`, () => {
    // Any console or page error fails the walk; only the test that breaks the read on purpose expects one.
    const blips: string[] = [];
    test.beforeEach(async ({ page }) => {
      blips.length = 0;
      page.on("console", (m) => { if (m.type() === "error") blips.push(m.text()); });
      page.on("pageerror", (e) => blips.push(String(e)));
      await page.setViewportSize({ width: vp.width, height: vp.height });
    });
    test.afterEach(({}, info) => { if (!info.title.startsWith("when the list cannot be read")) expect(blips).toEqual([]); });

    test("Decide, Projects and Checks first; unsorted work and long builds after, agent work behind one toggle", async ({ page }, info) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      const make = async (b: Partial<Seed> & { title: string; owner: string }) =>
        seedLoop({ finish_line: "Live and working", next_date: day(1), section: "not_finished", ...b });
      await make({ title: `E2E her decision ${tag}`, owner: "sequoia", row_type: "decide", next_date: null });
      await make({ title: `E2E her untyped row ${tag}`, owner: "sequoia" });
      await make({ title: `E2E her project ${tag}`, owner: "sequoia", row_type: "project" });
      await make({ title: `E2E store build ${tag}`, owner: "claude", long_build: true });
      await make({ title: `E2E agent row ${tag}`, owner: "claude" });
      await make({ title: `E2E far row ${tag}`, owner: "claude", next_date: day(40) });
      await page.goto("/boss?tab=loops");
      const loops = page.getByTestId("open-loops");
      await expect(page.getByTestId("open-loops-summary")).toContainText(/\d+ to decide · \d+ projects? · checks: \d+, \d+ failed/);
      await expect(page.getByRole("heading", { name: /^Decide \(\d+\)/ })).toBeInViewport();
      const needs = page.getByTestId("open-loops-needs");
      await expect(needs.getByText(`E2E her decision ${tag}`)).toBeVisible();
      await expect(needs.getByText(`E2E her untyped row ${tag}`)).toBeVisible();
      await expect(page.getByTestId("open-loops-projects").getByText(`E2E her project ${tag}`)).toBeVisible();
      await expect(needs.getByText(`E2E her project ${tag}`)).toHaveCount(0);
      await expect(loops.getByText(`E2E store build ${tag}`)).toBeVisible();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toHaveCount(0);
      const headings = (await loops.locator("h2").allInnerTexts()).join("\n");
      expect(headings).toMatch(/Decide[\s\S]*This Friday[\s\S]*Projects[\s\S]*Checks: \d+, \d+ failed[\s\S]*Not sorted yet/i);
      await expectNoSidewaysScroll(page);
      await pictures(page, info, `${vp.width}-view`);

      const toggle = page.getByTestId("open-loops-agent-toggle");
      await expect(toggle).toContainText(/Agent work \(\d+\) · Show/);
      await toggle.click();
      await expect(loops.getByText(`E2E agent row ${tag}`)).toBeVisible();
      await expect(toggle).toHaveText("Hide agent work");
      await expect(loops.getByText(`E2E far row ${tag}`)).toBeHidden();
      await page.getByTestId("open-loops-later").locator("summary").first().click();
      await expect(page.getByTestId("open-loops-later").getByText(`E2E far row ${tag}`)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
    });

    test("Friday: she picks one project, it stays after a reload, and Unpick puts it back", async ({ page }, info) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      // One database for every run: start the week with nothing picked.
      provisionLocalD1(`UPDATE owner_open_loops SET friday_pick = NULL`);
      const title = `E2E Friday project ${tag}`;
      seedLoop({ title, finish_line: "Shipped", owner: "sequoia", section: "not_finished", next_date: day(3), row_type: "project" });
      await page.goto("/boss?tab=loops");
      const block = page.getByTestId("open-loops-friday");
      const choice = block.locator("[data-testid^=friday-choice-]", { hasText: title });
      // Open by itself on a Friday; a tap any other day. Read once the block is on screen: before the list loads
      // nothing is visible, and a tap on a Friday would close it.
      await expect(block).toBeVisible();
      if ((await block.getAttribute("open")) === null) await block.locator("summary").first().click();
      await expect(choice).toBeVisible();
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
      await pictures(page, info, `${vp.width}-friday-choices`);
      await choice.getByRole("button", { name: /^Pick for / }).click();
      await expect(block.getByRole("button", { name: "Unpick" })).toBeVisible();
      await expect(page.getByTestId("open-loops-projects").getByText(title)).toHaveCount(0);
      const stored = async () => ((await (await page.request.get("/api/boss/open-loops")).json()).data.loops as any[]).find((l) => l.title === title).friday_pick;
      expect(await stored()).toBe(friday());
      await page.reload();
      await expect(block.getByText(title)).toBeVisible();
      await pictures(page, info, `${vp.width}-friday-picked`);
      await block.getByRole("button", { name: "Unpick" }).click();
      await expect(page.getByTestId("open-loops-projects").getByText(title)).toBeVisible();
      expect(await stored()).toBe(null);
      await expectNoSidewaysScroll(page);
    });

    test("a new row defaults to Decide and hers; the type can be changed", async ({ page }) => {
      await unlock(page);
      const title = `E2E typed add ${vp.width}-${Date.now()}`;
      await page.goto("/boss?tab=loops");
      await page.getByTestId("open-loops-add").click();
      await expect(page.getByTestId("open-loop-type")).toHaveValue("decide");
      const who = page.getByTestId("open-loop-who");
      await expect(who).toHaveValue("sequoia");
      await page.getByTestId("open-loop-type").selectOption("check");
      await expect(who).toHaveValue("claude");
      await page.getByTestId("open-loop-type").selectOption("project");
      await expect(who).toHaveValue("sequoia");
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
    });

    test("a failed check is shown under Checks; the rest sit folded by day with the command folded", async ({ page }, info) => {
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
      await expect(page.getByTestId("open-loops-summary")).toContainText(/checks: \d+, [1-9]\d* failed/);
      await expect(page.getByTestId("open-loops-summary")).toBeInViewport();
      await expect(page.getByRole("heading", { name: /^Checks: \d+, [1-9]\d* failed/ })).toBeVisible();

      const checks = page.getByTestId("open-loops-checks");
      await expect(checks.locator("summary").first()).toContainText(/Still to be proven \(\d+\) · Show/);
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
      await expect(page.getByTestId("open-loops")).toHaveText("Could not check: open loops did not load. Try again in a minute.");
    });

    test("needs decision (5 Dec 2026): its own block; Bring back puts the row on the list with today's day", async ({ page }) => {
      await unlock(page);
      const title = `E2E where does this go ${vp.width}-${Date.now()}`;
      seedLoop({ title, finish_line: "Placed", owner: "sequoia", section: "decide" });
      await page.goto("/boss?tab=loops");
      const block = page.getByTestId("open-loops-decide");
      await expect(page.getByRole("heading", { name: "Needs decision" })).toBeVisible();
      await expect(block.getByText(title)).toBeVisible();
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
      await block.locator(".brain-card", { hasText: title }).getByRole("button", { name: "↑ Bring back" }).click();
      await expect(block.getByText(title)).toHaveCount(0);
      await expect(page.getByTestId("open-loops-needs").getByText(title)).toBeVisible();
      const row = ((await (await page.request.get("/api/boss/open-loops")).json()).data.loops as any[]).find((l) => l.title === title);
      expect(row).toMatchObject({ section: "not_finished", state: "open", group: "needs" });
      expect(row.next_date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });
}
