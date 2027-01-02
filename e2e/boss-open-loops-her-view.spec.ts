import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { unlock, expectNoSidewaysScroll, PHONE, LAPTOP } from "./support/boss";
import { provisionLocalD1 } from "./support/provision";

/**
 * Rows that set up a walk are written straight into the local D1 (11 Dec 2026), so each one starts exactly where it
 * needs to. The add and edit walks press Save, which goes through the live route (a row saves at once, no model).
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
/** Every button and every fold that opens showing on the page is a full thumb target (44 px). */
async function expectThumbButtons(page: Page) {
  const buttons = await page.getByTestId("open-loops").locator("button:visible, summary:visible").evaluateAll((els) =>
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

/** The stored row with this title: what Save really wrote, not what the form showed. */
const storedRow = async (page: Page, title: string) =>
  ((await (await page.request.get("/api/boss/open-loops")).json()).data.loops as any[]).find((l) => l.title === title);

/** The page over exactly these rows, so a count is not at the mercy of rows other tests left in the shared database. */
async function onlyRows(page: Page, rows: Record<string, unknown>[]) {
  await page.route("**/api/boss/open-loops", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const res = await route.fetch();
    const body = await res.json();
    body.data.loops = rows.map((r, i) => ({
      id: `count-${i}`, section: "not_finished", finish_line: "Live and working", next_date: day(1), owner: "claude",
      row_type: null, status: "open", business: "personal", long_build: 0, is_check: 0, created_at: day(0), updated_at: day(0), ...r,
    }));
    await route.fulfill({ response: res, json: body });
  });
}

for (const vp of [SMALL_PHONE, PHONE, LAPTOP]) {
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
      // The top line and the heading count the same rows: her view's unsorted ones, not the agents'.
      const unsorted = (await page.getByTestId("open-loops-summary").innerText()).match(/(\d+) not sorted/)?.[1];
      await expect(loops.getByRole("heading", { name: /^Not sorted yet/ })).toHaveText(`Not sorted yet (${unsorted})`);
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

    test("Add a row of hers, then one for Claude, and edit hers to Claude: every Save lands", async ({ page }, info) => {
      await unlock(page);
      const tag = `${vp.width}-${Date.now()}`;
      const editor = page.getByTestId("open-loop-editor");
      const type = page.getByTestId("open-loop-type");
      const who = page.getByTestId("open-loop-who");
      const fill = async (title: string) => {
        await page.getByTestId("open-loops-add").click();
        await editor.getByLabel("What it is").fill(title);
        await editor.getByLabel("Finish line").fill("Live and working");
        await editor.getByLabel("Next date").fill(day(1));
      };
      await page.goto("/boss?tab=loops");

      // Her own row, left as the form opens: Decide, Sequoia.
      const hers = `E2E saved hers ${tag}`;
      await fill(hers);
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
      await pictures(page, info, `${vp.width}-add-hers`);
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      await expect(page.getByTestId("open-loops-needs").getByText(hers)).toBeVisible();
      expect(await storedRow(page, hers)).toMatchObject({ owner: "sequoia", row_type: "decide" });

      // Claude's row: changing Who takes the Type with it, with nothing else to fix.
      const claudes = `E2E saved Claude ${tag}`;
      await fill(claudes);
      await expect(type).toHaveValue("decide");
      await who.selectOption("claude");
      await expect(type).toHaveValue("");
      await expectNoSidewaysScroll(page);
      await pictures(page, info, `${vp.width}-add-claude`);
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      expect(await storedRow(page, claudes)).toMatchObject({ owner: "claude", row_type: null });
      await page.getByTestId("open-loops-agent-toggle").click();
      await expect(page.getByTestId("open-loops").getByText(claudes)).toBeVisible();

      // Her saved Decide row handed to Claude: the same Save, on an existing row.
      const card = page.getByTestId("open-loops-needs").locator(".brain-card", { hasText: hers });
      await card.getByRole("button", { name: /^Edit/ }).click();
      await expect(type).toHaveValue("decide");
      await who.selectOption("claude");
      await expect(type).toHaveValue("");
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor).toHaveCount(0);
      expect(await storedRow(page, hers)).toMatchObject({ owner: "claude", row_type: null });
    });

    test("a refused Save says the real reason in plain words and keeps what she typed", async ({ page }) => {
      await unlock(page);
      await page.goto("/boss?tab=loops");
      await page.getByTestId("open-loops-add").click();
      const editor = page.getByTestId("open-loop-editor");
      const title = `E2E refused ${vp.width}-${Date.now()} ${"x".repeat(200)}`;
      await editor.getByLabel("What it is").fill(title);
      await editor.getByLabel("Finish line").fill("Live and working");
      await editor.getByLabel("Next date").fill(day(1));
      await editor.getByRole("button", { name: "Save" }).click();
      await expect(editor.getByRole("alert")).toHaveText("Not saved: the name needs 1 to 200 characters");
      await expect(editor.getByLabel("What it is")).toHaveValue(title);
      await expectNoSidewaysScroll(page);
      // The refusal itself is the one console error this walk expects.
      blips.splice(0, blips.length, ...blips.filter((b) => !/status of 4\d\d/.test(b)));
    });

    test("Agent work is one count with growth and parked rows in it, and its button shows when only those exist", async ({ page }, info) => {
      await unlock(page);
      const toggle = page.getByTestId("open-loops-agent-toggle");
      const loops = page.getByTestId("open-loops");
      // Only a growth row: nothing is "Not sorted yet", and the button is still there to open it.
      await onlyRows(page, [
        { title: "E2E count her decision", owner: "sequoia", row_type: "decide", next_date: null },
        { title: "E2E count growth row", section: "growth" },
      ]);
      await page.goto("/boss?tab=loops");
      await expect(toggle).toHaveText("Agent work (1) · Show");
      await expect(loops.getByRole("heading", { name: /^Not sorted yet/ })).toHaveCount(0);
      await expect(loops.getByText("E2E count growth row")).toHaveCount(0);
      await toggle.click();
      // Growth rows keep their own closed, counted fold inside the agent work.
      await page.getByTestId("open-loops-growth").locator("summary").click();
      await expect(loops.getByText("E2E count growth row")).toBeVisible();

      // An unsorted agent row and a parked one: both are in the one count.
      await page.unroute("**/api/boss/open-loops");
      await onlyRows(page, [
        { title: "E2E count agent row" },
        { title: "E2E count parked row", section: "parked" },
      ]);
      await page.reload();
      await expect(toggle).toHaveText("Agent work (2) · Show");
      // None of the unsorted rows are hers: the top line and the heading say nothing about them.
      const summary = page.getByTestId("open-loops-summary");
      const heading = loops.getByRole("heading", { name: /^Not sorted yet/ });
      await expect(summary).toHaveText("0 to decide · 0 projects · checks: 0, 0 failed");
      await expect(heading).toHaveCount(0);
      await expectNoSidewaysScroll(page);
      await expectThumbButtons(page);
      await pictures(page, info, `${vp.width}-agent-count`);
      await toggle.click();
      await expect(loops.getByText("E2E count agent row")).toBeVisible();
      // Agent work open: the heading counts what is listed under it; the top line stays hers.
      await expect(heading).toHaveText("Not sorted yet (1)");
      await expect(summary).not.toContainText("not sorted");
      await expect(loops.getByText("E2E count parked row")).toBeVisible();
    });

    test("when every project is waiting on a step, This Friday says so and on what", async ({ page }) => {
      await unlock(page);
      await onlyRows(page, [
        { title: "E2E the step before", owner: "sequoia", row_type: "decide", next_date: null },
        { title: "E2E the held project", owner: "sequoia", row_type: "project", blocked_by: "count-0" },
      ]);
      await page.goto("/boss?tab=loops");
      await expect(page.getByTestId("open-loops-friday")).toHaveText("Nothing to pick yet: every project is waiting on an earlier step. E2E the held project is after E2E the step before.");
      await expect(page.getByTestId("open-loops")).not.toContainText("No projects");
      await expectNoSidewaysScroll(page);
    });

    test("a row of hers waiting on an earlier step is a card she can edit or close", async ({ page }) => {
      await unlock(page);
      await onlyRows(page, [
        { title: "E2E the step before", owner: "sequoia", row_type: "decide", next_date: null },
        { title: "E2E the waiting row", owner: "sequoia", blocked_by: "count-0" },
      ]);
      await page.goto("/boss?tab=loops");
      const fold = page.getByTestId("open-loops-waiting");
      await fold.locator("summary").first().click();
      const card = fold.locator(".brain-card", { hasText: "E2E the waiting row" });
      await expect(card.getByText("Waiting: after E2E the step before.")).toBeVisible();
      await expect(card.getByRole("button", { name: /^Edit/ })).toBeVisible();
      await expect(card.getByRole("button", { name: /Done/ })).toBeVisible();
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
