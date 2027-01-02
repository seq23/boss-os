import { test, expect } from "@playwright/test";
import { unlock, tab, expectNoSidewaysScroll, PHONE } from "./support/boss";

/**
 * THE GROWTH PAGE, AS SHE USES IT (21 Nov 2026). Phone first (Boss OS has one light theme): line 1 says what needs
 * her, one section per business in scoreboard order with Upcoming / Happening / Happened, numbers that
 * were not read say so (never 0), and nothing scrolls sideways. A day's readings are posted first so
 * the page shows real numbers.
 */
for (const scheme of ["light"] as const) {
  test(`Growth page at 390 px (${scheme})`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
    await unlock(page);
    const day = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
    const posted = await page.request.post("/api/boss/growth/readings", { data: { day, readings: [
      { measure: "pnp-requests", business: "porch-and-party", kind: "requests", channel: "all", language: "en", value: 2 },
      // As live: every request channel read as well, so the money is the seventh number on the card.
      ...["untagged", "instagram", "tiktok", "facebook", "google"].map((channel) => ({ measure: `pnp-requests-${channel}`, business: "porch-and-party", kind: "requests", channel, language: "en", value: 1 })),
      { measure: "pnp-money", business: "porch-and-party", kind: "money", channel: "all", language: "en", value: 730 },
      { measure: "pnp-search", business: "porch-and-party", kind: "visits", channel: "google-search", language: "en", value: null, unread: "not read: Search Console refused the key" },
      { measure: "kmp-new-users", business: "keepmyproof", kind: "installs", channel: "store", language: "all", value: 3, unread: "Test runs left out. 7 Test Store installs not counted." },
    ] } });
    expect(posted.status()).toBe(201);
    await tab(page, "Growth");
    await page.getByTestId("growth-tab-week").click();
    const g = page.getByTestId("growth");
    // What needs her is seen before she opens anything (the summary once sat inside the closed metrics fold).
    await expect(g.getByTestId("growth-summary")).toBeVisible();
    await expect(g.getByTestId("growth-summary")).toContainText("this week");
    // The per-business numbers live in the metrics fold (#793): she opens it, as on her phone.
    await g.getByTestId("growth-metrics-details").locator(":scope > summary").click();
    const pnp = g.getByTestId("growth-business-porch-and-party");
    await expect(pnp).toContainText("Upcoming");
    await expect(pnp).toContainText("Happening");
    await expect(pnp).toContainText("Happened");
    await expect(pnp).toContainText("$730");
    await pnp.getByText(/number.* not read ▾/).click();
    await expect(pnp).toContainText("Search Console refused the key");
    // A people count says what was left out of it, beside the number, never under "not read".
    await expect(g.getByTestId("growth-business-keepmyproof")).toContainText("possible new app users, may include our own phones (RevenueCat): 3 · Test runs left out. 7 Test Store installs not counted.");
    await expect(g.getByTestId("growth-business-how-we-know")).toContainText("Paused");
    await expect(g).not.toContainText("NAMED STOP");
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath(`growth-390-${scheme}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

/**
 * THE AI ANSWERS CARD (22 Nov 2026). A week is posted through the real route (POST /api/boss/growth/ai-week,
 * every count recomputed there): KeepMyProof read, ApprovalPrep an honest stop. The card says cited and named
 * out of its buyer questions per engine, kept apart from the 28-day numbers; the stop reads "Not read", never 0.
 * Shot at 390 px and 1280 px, light and dark (Boss OS has one light theme: dark proves nothing breaks).
 */
const ENGINES = ["chatgpt", "gemini", "google_ai_overview"];
function week(host: string) {
  const prompts = [1, 2, 3, 4].map((i) => ({ id: `e2e-p${i}`, text: `buyer question ${i}` }));
  const observations = prompts.flatMap((p, i) => ENGINES.map((e) => ({
    id: `${p.id}-${e}`, prompt_id: p.id, engine: e, status: "answered",
    mentioned: i < 2 && e !== "gemini", cited: i === 0 && e === "chatgpt", rivals: ["rival.example"], sources: ["review-site.example"],
    answer_read: i < 2 && e !== "gemini",
  })));
  // Gems 1 to 4 (5 Dec 2026): every named answer read; ChatGPT picks us on question 1 and gets one fact wrong.
  const answers = observations.filter((o) => o.mentioned).map((o) => ({
    prompt_id: o.prompt_id, engine: o.engine, recommended: o.prompt_id === "e2e-p1" && o.engine === "chatgpt",
    wrong_facts: o.prompt_id === "e2e-p1" && o.engine === "chatgpt" ? [{ claim: "Says the app is already in the App Store.", fact: "TEST fact: coming soon to both stores." }] : [],
    fix: { lane: "contest", source_domain: "review-site.example", page_url: null, why: "the review page carries it" },
  }));
  return {
    site: host, tracker: { prompts, engines: ENGINES },
    run: { id: "e2e-run-1", createdAt: new Date(Date.now() - 2 * 3_600_000).toISOString(), expected: 12, completed: 12, failed: 0 },
    summary_own: { mentions: observations.filter((o) => o.mentioned).length, citations: observations.filter((o) => o.cited).length },
    observations, lanes: [], answers, facts_on_file: true,
    capabilities: { "e2e-p1": "divorce-custody", "e2e-p2": "divorce-custody", "e2e-p3": "work-records" },
    rewrites: [{ prompt_id: "e2e-p3", rewrite: "how to prove unpaid wages", queries: ["proof of unpaid wages"] }],
  };
}
for (const [w, h, size] of [[320, 700, "320"], [390, 844, "390"], [1280, 900, "desktop"]] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test(`Growth AI answers card at ${size} (${scheme})`, async ({ page }, info) => {
      const errors: string[] = [];
      page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: w, height: h });
      await unlock(page);
      const posted = await page.request.post("/api/boss/growth/ai-week", { data: { sites: [
        { host: "keepmyproof.com", block: week("keepmyproof.com"), prefix: "/questions/", strengthened: [] },
        { host: "approvalprep.com", stop: "OPENSEO_NOT_YET" },
      ] } });
      expect(posted.status()).toBe(201);
      await tab(page, "Growth");
      await page.getByTestId("growth-tab-week").click();
      const kmp = page.getByTestId("growth-ai-keepmyproof.com");
      await expect(kmp).toContainText("Cited for 1 of 4 buyer questions, named in 2");
      await expect(kmp).toContainText("ChatGPT: cited 1, named 2 of 4 answered");
      // The four gems: recommended apart from named and cited, per capability, wrong facts and buyer words.
      await expect(kmp).toContainText("Cited for 1 of 4 buyer questions, named in 2, recommended in 1");
      await expect(kmp).toContainText("Gemini: cited 0, named 0 of 4 answered, recommended in 0");
      await expect(page.getByTestId("growth-ai-caps-keepmyproof.com")).toContainText("Divorce and co-parenting records: named in 2, recommended in 1, cited for 1 of 2 questions");
      await expect(page.getByTestId("growth-ai-caps-keepmyproof.com")).toContainText("No question tracked: VA disability claim evidence, Estate and executor records, Move-in and move-out proof, A private vault for papers and photos");
      await expect(page.getByTestId("growth-ai-caps-keepmyproof.com")).toContainText("1 question not about any of these");
      await expect(page.getByTestId("growth-ai-wrong-keepmyproof.com")).toContainText("Wrong facts to fix: 1");
      await expect(kmp).toContainText("ChatGPT on “buyer question 1”: Says the app is already in the App Store. Fix: contest review-site.example.");
      await expect(page.getByTestId("growth-ai-words-keepmyproof.com")).toContainText("Buyer words, for Noelle to apply to the tracker");
      await expect(kmp).toContainText("“buyer question 3” → “how to prove unpaid wages” (searched: proof of unpaid wages)");
      await expect(page.getByTestId("growth-ai-approvalprep.com")).toContainText("Not read:");
      await expect(page.getByTestId("growth")).not.toContainText("NAMED STOP");
      await expectNoSidewaysScroll(page);
      await kmp.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`growth-ai-${size}-${scheme}.png`), fullPage: true });
      expect(errors).toEqual([]);
    });
  }
}

/**
 * THE PLAYBOOK CARDS AND HER NOTE BOX (Noelle plan phase 4, 4 Dec 2026). A TEST business is written into the
 * local e2e database's friends brain through the real brain PUT; the page opens on its card, a marked TEST note
 * is saved through the real route, the card says where it went and shows it first; the Bets tab is the honest
 * empty state. 390 px and 320 px, light and dark (Boss OS has one light theme: dark proves nothing breaks).
 */
const TEST_GROWTH = ["## Growth", "### TEST Business", "- key: test-business", "- strategy: TEST win the January reset searches with one strong page a week",
  "- current bet: TEST 5 sign-ups a week by Fri 1 Jan 2027", "- channels: search pages · Pinterest", "- kill rule: one changed version after a miss, then stop",
  "- sequoia's notes: none yet", ""].join("\n");
for (const [scheme, width] of [["light", 390], ["dark", 390], ["light", 320]] as const) {
  test(`Growth playbooks and note box at ${width} px (${scheme})`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: PHONE.height });
    await unlock(page);
    const brain = await (await page.request.get("/api/boss/brains/friends")).json();
    const md = String(brain.data.body_md).replace(/\n## Growth[\s\S]*$/, "");
    expect((await page.request.put("/api/boss/brains/friends", { data: { body_md: `${md.trim()}\n\n${TEST_GROWTH}`, note: "e2e TEST fixture" } })).status()).toBe(200);
    await tab(page, "Growth");
    const p = page.getByTestId("growth-playbooks");
    await expect(p.getByTestId("growth-playbooks-summary")).toContainText("Noelle grows");
    await p.getByTestId("growth-jump").selectOption("test-business");
    const card = p.getByTestId("growth-card-test-business");
    await expect(card).toContainText("TEST win the January reset searches");
    await expect(card).toContainText("Current bet");
    await expect(card).toContainText("Not written yet: Customer");
    await expect(card).toContainText("No notes yet.");
    // A business whose brain has no playbook says so and offers no box.
    await expect(p.getByTestId("growth-card-keepmyproof")).toContainText(/No playbook written yet in the [\w-]+ brain; the note box opens once it is\./);
    await expect(p.getByTestId("growth-playbooks-summary")).toContainText(/^\d+ businesses Noelle grows/);
    const note = `TEST note ${scheme} ${width}: lead with the January reset`;
    await card.getByTestId("growth-note-input-test-business").fill(note);
    await card.getByTestId("growth-note-save-test-business").click();
    await expect(card.getByTestId("growth-note-saved-test-business")).toContainText("Saved in TEST Business's playbook: the friends brain → Growth → Sequoia's notes, dated");
    await expect(card.getByTestId("growth-notes-test-business").locator("li").first()).toContainText(note);
    const saved = await (await page.request.get("/api/boss/brains/friends")).json();
    expect(saved.data.body_md).toContain(`: ${note}`);
    await expectNoSidewaysScroll(page);
    await card.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath(`growth-playbooks-${width}-${scheme}.png`), fullPage: true });
    await page.getByTestId("growth-tab-bets").click();
    await expect(page.getByTestId("growth-bets-summary")).toHaveText("No bets yet: Noelle writes each bet here when she starts it.");
    await expect(page.getByTestId("growth-bet")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath(`growth-bets-${width}-${scheme}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}

/**
 * THE BETS TAB WITH A REAL BET (Noelle phase 3, 4 Dec 2026). A marked TEST bet is written through her real route
 * (POST /api/boss/growth/noelle/bet, the machine token, a playbook receipt), then the tab shows it in the agreed
 * columns: business, number, floor, start, judge date, "running". 320 px and 390 px, light and dark; runs after the
 * empty-state journeys above (one worker, one local D1, in file order).
 */
for (const [scheme, width] of [["light", 320], ["dark", 320], ["light", 390], ["dark", 390]] as const) {
  test(`Growth Bets tab with a TEST bet at ${width} px (${scheme})`, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: PHONE.height });
    await unlock(page);
    const { data: { token } } = await (await page.request.post("/api/boss/open-loops/intake-token")).json();
    const wrote = await page.request.post("/api/boss/growth/noelle/bet", { headers: { Authorization: `Bearer ${token}` }, data: {
      action: "open", run: "noelle-TEST-e2e", business: "keepmyproof", playbook: "pb:keepmyproof:abcdefabcdef",
      channel: "TEST search pages", number: "TEST sign-ups a week", floor: "TEST 5 a week" } });
    const res = (await wrote.json()).data;
    // the first journey opens it; the rest find it open (one open bet per business), never a second row
    expect(res.written || /BET_OPEN/.test(res.why)).toBe(true);
    await tab(page, "Growth");
    await page.getByTestId("growth-tab-bets").click();
    await expect(page.getByTestId("growth-bets-summary")).toHaveText("1 bet");
    const row = page.getByTestId("growth-bet");
    await expect(row).toHaveCount(1);
    await expect(row.locator("h2")).toHaveText("KeepMyProof · running");
    for (const text of ["TEST search pages", "TEST sign-ups a week", "TEST 5 a week", "Judge date"]) await expect(row).toContainText(text);
    // every line of the card sits inside the screen: nothing of the bet is off to the right
    const box = await row.boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(width);
    await expectNoSidewaysScroll(page);
    await page.screenshot({ path: info.outputPath(`growth-bets-row-${width}-${scheme}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}
