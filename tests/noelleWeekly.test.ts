/**
 * Noelle's week (her ruling 5 Dec 2026): one weekly expert run per business, the expert panel, the market read with
 * the rival watch, her narrowed asks, the FYI card and her reply. Fixtures are invented; no brain text.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { buildScorecard, sourceRow, finalize, clipWhole, plainPrompt, panelFor, panelMissing, readVerdict, renderCard, cardText, replyNote, sentence, plainIds, plainTargets, readPlain, applyPlain, CARD_MAX_CHARS, LINE_MAX, NOELLE_MODE, HARD_ASKS, ASK_FIRST_SITES, EXPERT_POV_CARDS, EXPERT_POV_DIR, EXPERT_POV_ADDON, addonPart, expertCardText, DESIGN_CARDS } from "../src/shared/boss/growth/weekly.mjs";
import { addNote, applyStrategy, growthCards } from "../src/shared/boss/growth/cards.mjs";
import { parseRoster, parseChannels } from "../src/shared/boss/growth/roster.mjs";
// @ts-expect-error plain .mjs script, no types
import { runWeek, cardMailArgs, scooterAddress } from "../scripts/ops/noelle-weekly.mjs";
import { sendersFor, employeeMail, throughTheDoor } from "../scripts/ops/notify.mjs";
// @ts-expect-error plain .mjs script, no types
import { tickDecision } from "../scripts/ops/noelle.mjs";
// @ts-expect-error plain .mjs script, no types
import { checkReceipt } from "../scripts/ops/noelle-broker.mjs";

const PLAYBOOK = [
  "### Test App", "- key: test-app", "- strategy: help night-shift workers keep proof of hours", "- customer: hourly workers", "- channels: pinterest [pin] · search [page]",
  "- current bet: 20 sign-ups from search", "- Season: tax season from 15 Jan", "- Sequoia's notes (her words, dated, newest first; inputs, never per-post rules):", "  - 2026-12-01: push Spanish harder",
].join("\n");
const ROSTER = [{ key: "test-app", label: "Test App", tier: "full", channels: parseChannels("pinterest [pin] · search [page]"), problems: [], paused: null }];
const TODAY = "2026-12-06";
const MAP = { businesses: [{ key: "test-co", label: "TEST Co", brain: "b", status: "live", lead: "Noelle", units: [{ key: "test-app", label: "Test App", status: "live", lead: "Noelle" }] }] };
const cardOf = (md: string) => growthCards({ b: { md } }, MAP).find((c: any) => c.key === "test-app")!;
const good = { id: "o1", channel: "search", format: "page", engine: "search-loop", what: "5 Spanish question pages", count: 5, inputs: ["12 autocomplete phrases"] };
const rivalTest = { id: "t1", what: "copy Rival A's free checklist hook", win: "40 checklist downloads from 1,000 visits", read_on: "2026-12-20", kind: "copy-rival", rival_evidence: "Rival A's pricing page: free checklist" };
const PASS = { verdict: "PASS", changes: [], block: [] };
const plan = (over: any = {}) => ({ summary: "s", orders: [good], tests: [rivalTest], strategy: {}, needs_her: [], sided: [], ...over });
const allPass = (draft: any) => Object.fromEntries(panelFor(draft, "test-app").map((p) => [p.id, PASS]));

describe("the scorecard: unread is never blank", () => {
  it("names an empty answer and a failed read 'not read: why', never 0 or blank", () => {
    expect(sourceRow("x", "X", { items: [] })).toMatchObject({ read: false, why: "it answered with nothing" });
    expect(sourceRow("x", "X", { error: "403" })).toMatchObject({ read: false, why: "403" });
    expect(sourceRow("x", "X", undefined)).toMatchObject({ read: false, why: "no reader ran" });
    const sc = buildScorecard({ business: "test-app", today: TODAY, market: { autocomplete: { items: ["a"] } }, rivals: [{ name: "R", parts: { site: { items: ["title: R"] } } }, { name: "S", parts: {} }, { name: "T", parts: {} }] });
    expect(sc.sources.find((s: any) => s.id === "gsc")).toMatchObject({ read: false });
    expect(sc.rivals[1]).toMatchObject({ read: false, why: "no part of it could be read" });
  });
  it("RIVALS_NOT_READ when the rival step reads nothing", () => {
    const sc = buildScorecard({ business: "test-app", today: TODAY, market: { autocomplete: { items: ["a"] } }, rivals: [{ name: "R", parts: {} }] });
    expect(sc.stops.join(" ")).toMatch(/RIVALS_NOT_READ/);
  });
});

describe("one copy of each expert card", () => {
  const ADDON = ["## Boss OS add-on", "- a line for every card", "", "### From cards/growth.md", "- own line one", "- own line two", "", "### From cards/pricing.md", "- price line"].join("\n");
  it("takes only the named card's own lines from the add-on, and nothing for a card it does not name", () => {
    expect(addonPart(ADDON, "growth.md")).toBe("- own line one\n- own line two");
    expect(addonPart(ADDON, "pricing.md")).toBe("- price line");
    expect(addonPart(ADDON, "web-seo.md")).toBe("");
    expect(addonPart("", "growth.md")).toBe("");
  });
  it("puts the shared card first and the repo's own lines after it, under a plain heading", () => {
    expect(expertCardText("# Growth\n\nshared", "- own")).toBe("# Growth\n\nshared\n\n## Boss OS specifics for this card\n- own");
    expect(expertCardText("# Growth\n", "")).toBe("# Growth");
  });
  it("keeps no second copy: panel/ holds none of the expert cards, and every card a pass reads has one home", () => {
    for (const f of EXPERT_POV_CARDS) expect(existsSync(`scripts/ops/noelle/panel/${f}`), `${f} is a second copy`).toBe(false);
    const d = plan({ orders: [good, { ...good, id: "o2", channel: "email" }, { ...good, id: "o3", channel: "app-store" }] });
    const read = new Set(Object.values(DESIGN_CARDS) as string[]);
    for (const b of ["test-app", "keepmyproof", "peace-be-still", "a-player-mode"]) for (const p of panelFor(d, b)) for (const c of p.cards) read.add(c);
    for (const c of read) {
      const home = EXPERT_POV_CARDS.includes(c) ? `${EXPERT_POV_DIR}/${c}` : `scripts/ops/noelle/panel/${c}`;
      expect(existsSync(home), `${c} has no home at ${home}`).toBe(true);
    }
  });
  it("the add-on's per-card parts name only cards that exist in the shared method", () => {
    const names = [...readFileSync(EXPERT_POV_ADDON, "utf8").matchAll(/^### From cards\/(.+)$/gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(existsSync(`${EXPERT_POV_DIR}/${n}`), n).toBe(true);
  });
});

describe("the panel", () => {
  it("has a customer pass and one channel pass per channel; a skipped one is named", () => {
    const d = plan({ orders: [good, { ...good, id: "o2", channel: "pinterest", engine: "pin-queue" }] });
    const ids = panelFor(d, "test-app").map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(["strategy", "customer", "brand", "pricing", "risk", "data", "devil", "channel:search", "channel:pinterest"]));
    const v = allPass(d); delete v.customer;
    expect(panelMissing(d, "test-app", v)).toEqual(["customer"]);
  });
  it("reads PASS or CHANGE; a CHANGE with no change, or prose, is not read", () => {
    expect(readVerdict('{"verdict":"CHANGE","changes":[{"item":"o1","change":"add TikTok"}]}')?.verdict).toBe("CHANGE");
    expect(readVerdict('{"verdict":"CHANGE","changes":[]}')).toBeNull();
    expect(readVerdict("looks good")).toBeNull();
  });
});

describe("finalize: the hard lines", () => {
  const go = (p: any, verdicts?: any) => finalize({ plan: p, verdicts: verdicts ?? allPass(p), business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
  it("a Risk block stops that item only; an unread Risk pass clears nothing", () => {
    const p = plan({ orders: [good, { ...good, id: "o2" }] });
    const v = { ...allPass(p), risk: { verdict: "CHANGE", changes: [{ item: "o2", change: "x" }], block: [{ item: "o2", why: "copies the rival's tagline" }] } };
    const f = go(p, v);
    expect(f.orders.map((o: any) => o.id)).toEqual(["o1"]);
    expect(f.blocked[0]).toMatchObject({ id: "o2", why: "copies the rival's tagline" });
    const none = go(p, { ...allPass(p), risk: null });
    expect(none.orders).toEqual([]); expect(none.tests).toEqual([]);
  });
  it("her yes only for money, a new email type and client sites; a new channel is Noelle's, reported; a new account is one click", () => {
    expect([...HARD_ASKS]).toEqual(["money", "new-email-type", "client-site"]);
    const f = go(plan({ orders: [good, { ...good, id: "o2", hard_ask: "money", what: "boost a pin" }, { ...good, id: "o3", channel: "tiktok", format: "reel", engine: "buffer", new_account: true }] }));
    expect(f.needsHer).toEqual([{ ask: "boost a pin", kind: "money" }]);
    expect(f.orders.map((o: any) => o.id)).toEqual(["o1", "o3"]);
    expect(f.newChannels).toEqual(["tiktok"]);
    expect(f.clicks[0]).toMatch(/sign-up page is ready/);
    const client = finalize({ plan: plan(), verdicts: allPass(plan()), business: "hicks", roster: [], approved: [], today: TODAY });
    expect(client.needsHer[0].kind).toBe("client-site");
  });
  it("client sites wait on her only for Hicks, Horse and WHA; every other friends business is Noelle's call", () => {
    expect([...ASK_FIRST_SITES].sort()).toEqual(["hicks", "horse", "wha"]);
    const friend = (key: string) => [{ key, label: key, tier: "search", channels: parseChannels("search [page]"), problems: [], paused: null }];
    const run = (key: string) => finalize({ plan: plan(), verdicts: allPass(plan()), business: key, roster: friend(key), approved: [], today: TODAY });
    for (const key of ["hicks", "horse"]) expect(run(key).needsHer.map((n: any) => n.kind), key).toEqual(["client-site"]);
    for (const key of ["detox-denver", "cynthia-brown-dds", "wpp-llm", "porch-and-party"]) {
      const f = run(key);
      expect(f.needsHer, key).toEqual([]);
      expect(f.orders.map((o: any) => o.id), key).toEqual(["o1"]);
      expect(f.waitingOnScooter, key).toEqual([]);
    }
  });
  it("WHA gets no growth work at all: nothing planned, nothing ordered, a named stop", () => {
    const f = finalize({ plan: plan(), verdicts: allPass(plan()), business: "wha", roster: [], approved: [], today: TODAY });
    expect([f.orders, f.tests, f.needsHer]).toEqual([[], [], []]);
    expect(f.stops.join(" ")).toMatch(/NO_GROWTH_WORK/);
  });
  it("Top Barz's public-facing work waits on Scooter's yes; the card says so", () => {
    const roster = [{ key: "topbarz", label: "Top Barz", tier: "search", channels: parseChannels("search [page]"), problems: [], paused: null }];
    const f = finalize({ plan: plan(), verdicts: allPass(plan()), business: "topbarz", roster, approved: [], today: TODAY });
    expect(f.orders).toEqual([]); expect(f.tests).toEqual([]); expect(f.needsHer).toEqual([]);
    expect(f.waitingOnScooter.map((x: any) => x.id)).toEqual(["o1", "t1"]);
    const sc = buildScorecard({ business: "topbarz", today: TODAY, market: {}, rivals: [] });
    expect(cardText(renderCard({ label: "Top Barz", business: "topbarz", week: "2026-12-07", final: f, scorecard: sc, verdicts: allPass(plan()) }))).toMatch(/## Waiting on Scooter\n- 5 Spanish question pages: waiting on Scooter's yes/);
  });
  it("Scooter's address comes only from the friends brain's Settled decisions; absent is null, never a guess", () => {
    const md = (settled: string) => `# Friends\n\n## People\n- Scooter: wrong@example.com\n\n## Settled decisions\n${settled}\n\n## Other\n- Scooter other@example.com\n`;
    expect(scooterAddress(md("- 2026-12-04 — Horse's site contact is horse.test@example.com\n- 2026-12-05 — Top Barz yes comes from Scooter (scooter.test@example.com)"))).toBe("scooter.test@example.com");
    expect(scooterAddress(md("- 2026-12-04 — Horse's site contact is horse.test@example.com"))).toBeNull();
    expect(scooterAddress(md("- 2026-12-05 — nothing about him"))).toBeNull();
    expect(scooterAddress(undefined)).toBeNull();
  });
  it("refuses an order that cites no input, and stops a focus week with no rival-tied test", () => {
    const f = finalize({ plan: plan({ orders: [{ ...good, inputs: [] }], tests: [{ ...rivalTest, kind: "own", rival_evidence: null }] }), verdicts: allPass(plan()), business: "keepmyproof", roster: ROSTER, approved: [], today: TODAY });
    expect(f.refused[0].why).toMatch(/cites no input/);
    expect(f.stops.join(" ")).toMatch(/NO_RIVAL_TEST/);
  });
  it("the Data pass's refusal keeps a small-sample Learned line out", () => {
    const p = plan({ strategy: { learned: ["pins win (3 saves)"], why: "w" } });
    const f = go(p, { ...allPass(p), data: { verdict: "CHANGE", changes: [{ item: "learned", change: "too few" }], block: [{ item: "learned", why: "3 saves is noise" }] } });
    expect(f.strategy.learned).toBeUndefined();
    expect(f.refused[0].why).toMatch(/3 saves is noise/);
  });
  it("the Data pass may hold back the whole small-sample strategy change", () => {
    const p = plan({ strategy: { learned: ["pins win"], current_bet: "drop search for pins", channels: "pinterest [pin]", why: "w" } });
    const f = go(p, { ...allPass(p), data: { verdict: "CHANGE", changes: [{ item: "strategy", change: "wait" }], block: [{ item: "strategy", why: "one quiet week of search" }] } });
    expect(f.strategy).toEqual({});
    expect(f.refused).toEqual([{ id: "strategy", what: "drop search for pins", why: expect.stringMatching(/one quiet week of search/) }]);
    // The card says what was proposed and that the plan stays on the playbook's bet (APM review, 5 Dec 2026).
    const t = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: buildScorecard({ business: "test-app", today: TODAY, market: {}, rivals: [] }), verdicts: {}, currentBet: "20 sign-ups from search" }));
    expect(t).toContain("## The plan now\n- The playbook's bet stands: “20 sign-ups from search”");
    // Held back, it is said under the plan with what it means for this week's pieces; no "Strategy" heading of its own
    // (5 Dec 2026 review sr_mxajcn5tr010: "held back the shift" read against pages that still ship).
    expect(t).toContain("- One quiet week of search. The data expert held this edit to the playbook back as too small a sample. Every piece below ships either way\n");
    expect(t).not.toContain("## Strategy");
  });
  it("the Data pass never blocks a test or an order", () => {
    const p = plan();
    const f = go(p, { ...allPass(p), data: { verdict: "CHANGE", changes: [{ item: "t1", change: "longer read" }], block: [{ item: "o1", why: "small" }, { item: "t1", why: "small" }] } });
    expect(f.orders.map((o: any) => o.id)).toEqual(["o1"]);
    expect(f.tests.map((t: any) => t.id)).toEqual(["t1"]);
    expect([...f.refused, ...f.blocked]).toEqual([]);
  });
});

describe("the card and her reply", () => {
  it("shows orders with their inputs, tests, disagreements and TEST marks; her reply files word for word", () => {
    const p = plan({ sided: [{ item: "o1", with: "customer", against: "channel:search", why: "buyers search in Spanish" }] });
    const v = { ...allPass(p), "channel:search": { verdict: "CHANGE", changes: [{ item: "o1", change: "English first" }], block: [] } };
    const f = finalize({ plan: p, verdicts: v, business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    const sc = buildScorecard({ business: "test-app", today: TODAY, market: {}, rivals: [] });
    const card = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: sc, verdicts: v, test: true });
    const t = cardText(card);
    // Pieces, not plans: the list says "(5 of them)", so the subject and line 1 say 5 (5 Dec 2026 review sr_mxajcn5tr010).
    expect(card.subject).toBe("TEST — Test App: 5 to ship, 1 test · Noelle's week");
    // Line 1 and the subject count the same thing; every plan is in the tally once.
    expect(card.happened).toBe("TEST — Test App, week of 7 Dec. Noelle planned 6 things: 5 ship this week and 1 test starts.");
    expect(t).toContain("## Ships in the week of 7 Dec\n- 5 Spanish question pages (5 of them)\n");
    expect(t).toContain("5 Spanish question pages: Noelle went with the customer over the Search expert. Buyers search in Spanish");
    expect(t).not.toMatch(/\b[ot]\d\b|channel:|sided with|…/);
    expect(t).toContain("## What Noelle read\n- Nothing could be read");
    const BIZ = [{ key: "other-app", label: "Other App" }, { key: "test-app", label: "Test App" }];
    const n = replyNote({ subject: `Re: ${card.subject}`, body: "no, push Spanish harder\n\nOn Sun, Dec 6, 2026 at 6:01 PM Simone wrote:\n> Noelle's week" }, BIZ);
    expect(n).toEqual({ business: "test-app", words: "no, push Spanish harder" });
    expect(replyNote({ subject: "Re: hello", body: "x" }, BIZ)).toBeNull();
    expect(replyNote({ subject: "Re: TEST — Noelle\u2019s week: Unknown Co, 2 pieces to ship, 1 test", body: "x" }, BIZ)).toBeNull();
    expect(replyNote({ subject: "Re: TEST — Unknown Co: 2 to ship, 1 test · Noelle\u2019s week", body: "x" }, BIZ)).toBeNull();
    // A reply to a card sent before 5 Dec 2026 (the old subject) still files on its business.
    expect(replyNote({ subject: "Re: TEST — Noelle\u2019s week: Test App, 1 piece to ship, 1 test", body: "older card\n> quoted" }, BIZ)).toEqual({ business: "test-app", words: "older card" });
    expect(replyNote({ subject: "Fwd: Re: Test App: 3 to ship, 0 tests · Noelle's week", body: "new card" }, BIZ)).toEqual({ business: "test-app", words: "new card" });
    const md = `# B\n\n## Growth\n\n${PLAYBOOK}\n\n## Other\n`;
    expect(addNote(md, cardOf(md), n!.words, "2026-12-07", MAP).md).toContain("  - 2026-12-07: no, push Spanish harder");
  });
  it("the card fits one phone screen: each disagreement once, whole sentences only (never '…' or '..'), no item codes", () => {
    const long = "Publish the BetterUp-ends page on the coach site and state the date as a fact from their FAQ without knocking them. Then more detail the engine needs.";
    const orders = ["o1", "o2", "o3"].map((id) => ({ ...good, id, what: long, inputs: ["Search Console: 'ai chief of staff' 48 impressions, 0 clicks, position 62.8", "autocomplete"] }));
    const tests = ["t1", "t2"].map((id) => ({ ...rivalTest, id, what: `${long}.`, win: "5 or more installs from the tagged link, counted in App Store Connect, read at the four-week mark." }));
    const why = "Pinterest is off the playbook, so the order becomes the page. Risk rules still apply.";
    const sided = [...["customer", "devil", "data"].map((w) => ({ item: "o1", with: "strategy", against: w, why })), ...["o2", "o3", "t1", "t2", "strategy"].map((item) => ({ item, with: "own", against: "brand", why }))];
    const p = plan({ summary: "W1 plan: no Pinterest. Two pages ship..", orders, tests, sided });
    const v = { ...allPass(p), ...Object.fromEntries(["strategy", "customer", "devil", "data", "brand", "risk", "channel:search"].map((id) => [id, { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] }])) };
    const f = finalize({ plan: p, verdicts: v, business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    const sc = buildScorecard({ business: "test-app", today: TODAY, market: { gsc: { items: Array(20).fill("q") }, autocomplete: { items: ["a"] } }, rivals: ["A", "B", "C", "D", "E"].map((name) => ({ name, parts: { site: { items: ["x"] } } })) });
    const t = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: sc, verdicts: v, test: true }));
    expect(t.length).toBeLessThanOrEqual(CARD_MAX_CHARS);
    expect(t).not.toMatch(/\.\.|…/);
    expect(t.match(/Noelle went with the strategist over/g)).toHaveLength(1);
    expect(t).toContain(": Noelle went with the strategist over the customer, the devil's advocate and the data expert. Pinterest is off the playbook, so the order becomes the page\n");
    expect(t).not.toMatch(/\bW1\b|\b[ot]\d\b/);
    // The real send path: the mail door sends it as written (it once stripped the "[nw …]" tag her reply needs).
    const card = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: sc, verdicts: v, test: true });
    const simone = sendersFor("Simone")[0] ?? { from: "Simone · Boss OS <simone@example.com>", key: "test-key", reply_to: "simone@example.com", tag: "#simone", name: "Simone" };
    const door = throughTheDoor(simone, employeeMail(simone, cardMailArgs(card, "owner@example.com")));
    expect(door.repaired).toEqual([]);
    expect(door.problems).toEqual([]);
    expect(replyNote({ subject: `Re: ${door.payload.subject}`, body: "more Spanish" }, [{ key: "test-app", label: "Test App" }])).toEqual({ business: "test-app", words: "more Spanish" });
    expect(sentence("Short. Then more.")).toBe("Short");
    expect(sentence("Win: 100 impressions for the o2 URL by 15 Jan. Read on 1.5 weeks.")).toBe("Win: 100 impressions for the URL by 15 Jan");
    expect(plainIds("Run the custom page (o5) against the o6 page")).toBe("Run the custom page against the page");
    // A sentence ends outside quotes: a quoted title with a full stop in it is not cut in two.
    expect(sentence("Guide 'Your coaching ended. Start here.' opens on the date. More.")).toBe("Guide 'Your coaching ended. Start here.' opens on the date");
    expect(sentence("The \"Pay once. Keep it.\" page wins. Then more.")).toBe("The \"Pay once. Keep it.\" page wins");
  });
  it("a line too long for a phone is dropped whole and counted, never cut mid-sentence", () => {
    const ramble = `${"the lawyer worries about the rival's registered mark and the wording of the subtitle and the page name and more ".repeat(3)}end`;
    const final = { summary: "s", orders: [], tests: [], strategy: {}, needsHer: [], clicks: [], newChannels: [], sided: [], stops: [], refused: [],
      blocked: [{ id: "o5", what: "Custom product page", why: ramble }, { id: "o6", what: "Spanish page", why: "uses a rival's mark" }] };
    const t = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {} }));
    expect(ramble.length).toBeGreaterThan(LINE_MAX);
    expect(t).toContain("## Held back\n- Spanish page, held by the lawyer. Uses a rival's mark\n- 1 more line not shown");
    // Any section: a too-long line is left out whole at the fit, counted, the rest kept.
    const s = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {}, shipped: [ramble, "Two Spanish pages went live"] }));
    expect(s).toContain("## Shipped last week\n- Two Spanish pages went live\n- 1 more line not shown");
    expect(t).not.toMatch(/…|registered mark and the wording/);
    // Every plan still counted in line 1, the dropped one too.
    expect(t).toContain("Noelle planned 2 things: 2 are held by the lawyer.");
  });
  it("a card over 2,200 characters is cut to fit: least-needed lines first, every cut counted, what shipped and ships next and the asks kept", () => {
    const words = (i: number) => `Line ${i} says something long enough to matter on a phone screen about this week's work and why it counts for the business`;
    const many = (n: number, f: (i: number) => any) => Array.from({ length: n }, (_, i) => f(i));
    const final = {
      summary: "TEST big week", orders: many(8, (i) => ({ id: `o${i}`, channel: "search", format: "page", count: 1, what: words(i), inputs: ["Search Console"] })),
      tests: many(6, (i) => ({ id: `t${i}`, what: words(i), win: "100 impressions", read_on: "2027-01-15" })),
      strategy: { learned: many(4, words), current_bet: words(1), channels: words(2), why: words(3) },
      needsHer: [{ ask: "TEST boost spend of $20", kind: "money" }], clicks: [], newChannels: [], sided: [], stops: [],
      blocked: many(6, (i) => ({ id: `b${i}`, what: `Blocked piece ${i}`, why: `${words(i)} reason ${i}` })), refused: [],
    };
    const scorecard = { sources: many(12, (i) => ({ label: `Source ${i}`, read: false, why: `reason ${i} ${words(i)}` })), rivals: [], stops: [] };
    const t = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final, scorecard, verdicts: {}, shipped: many(6, words), test: true }));
    expect(t.length).toBeLessThanOrEqual(CARD_MAX_CHARS);
    expect(t).toContain("Noelle planned 20 things: 8 ship this week, 6 tests start and 6 are held by the lawyer.");
    expect(t).toContain("## Shipped last week\n- Line 0");
    expect(t).toContain("## Ships in the week of 7 Dec\n- Line 0 says");
    expect(t).toContain("## Needs you\n- Your yes (money): TEST boost spend of $20");
    expect(t).toMatch(/- \d+ more lines? not shown/);
    // Lines come off the least-needed sections first: What Noelle read is down to one line before any order is cut.
    expect(t).toMatch(/## What Noelle read\n- Nothing could be read\n- \d+ more lines? not shown/);
    expect(t).not.toMatch(/…/);
  });
  it("applies her own strategy edit to Learned, the current bet and channels only", () => {
    const md = `# B\n\n## Growth\n\n${PLAYBOOK}\n- learned: none yet\n\n## Other\n`;
    const e = applyStrategy(md, cardOf(md), { learned: ["Spanish pages got 3x the clicks over 400 impressions"], current_bet: "30 sign-ups from Spanish search" }, "2026-12-07", MAP);
    expect(e.changed.sort()).toEqual(["current bet", "learned"]);
    expect(e.md).toContain("- current bet: 30 sign-ups from Spanish search");
    expect(e.md).toContain("  - 2026-12-07: Spanish pages got 3x the clicks over 400 impressions");
    expect(e.md).toContain("  - 2026-12-01: push Spanish harder");
  });
});

describe("the plain-words pass and setup faults (reviews of 5 Dec 2026)", () => {
  const f0 = () => finalize({ plan: plan({ tests: [{ ...rivalTest, what: "Publish the o2 hub page (o5) for the TEST fixture", win: "100 impressions by 15 Jan" }] }), verdicts: allPass(plan()), business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
  it("takes a good rewrite, and keeps the original for a line with an item code, a new number, fixture talk or the wrong count", () => {
    const f = f0();
    const targets = plainTargets(f);
    expect(targets.map((x: any) => [x.text, Boolean(x.name)])).toEqual([["5 Spanish question pages", false], ["5 Spanish question pages", true], ["Publish the o2 hub page (o5) for the TEST fixture", false], ["100 impressions by 15 Jan", false], ["Publish the o2 hub page (o5) for the TEST fixture", true]]);
    const good5 = readPlain(JSON.stringify({ lines: ["Five Spanish question pages, 5 in all", "Spanish pages", "Publish the hub page", "100 impressions by 15 Jan", "Hub page"] }), targets);
    expect(good5).toEqual({ lines: ["Five Spanish question pages, 5 in all", "Spanish pages", "Publish the hub page", "100 impressions by 15 Jan", "Hub page"], kept: [], read: true });
    const bad = readPlain(JSON.stringify({ lines: ["6 Spanish pages", "A name far too long to be a short name for a plan on a phone card", "Publish the o2 page", "the fixture wins", "Hub page"] }), targets);
    expect(bad.kept).toEqual([0, 1, 2, 3]);
    // A failed sentence keeps its words; a failed name is null (the card names the plan by its first sentence).
    expect(bad.lines).toEqual([targets[0]!.text, null, targets[2]!.text, targets[3]!.text, "Hub page"]);
    expect(readPlain(JSON.stringify({ lines: ["one"] }), targets)).toMatchObject({ read: false, kept: [0, 1, 2, 3, 4] });
    expect(readPlain(null, targets).read).toBe(false);
    const shown = applyPlain(f, targets, good5.lines);
    expect(shown.tests[0].what).toBe("Publish the hub page");
    expect(shown.tests[0].name).toBe("Hub page");
    expect(applyPlain(f, targets, bad.lines).orders[0].name).toBeUndefined();
    expect(f.tests[0].what).toMatch(/o2/);
  });
  it("runWeek puts the card through the pass; a failed pass still sends a card with item codes taken out", async () => {
    const fake = (plainAnswer: any) => async (x: any) => {
      if (x.kind === 3) return { text: JSON.stringify({ seeds: ["q"], rivals: [{ name: "A", site: "a.example" }, { name: "B", site: "b.example" }, { name: "C", site: "c.example" }] }) };
      if (/growth panel/.test(x.instruction)) return { text: JSON.stringify(PASS) };
      if (/Rewrite each line/.test(x.instruction)) return plainAnswer;
      return { text: JSON.stringify(plan({ tests: [{ ...rivalTest, what: "Publish the o2 hub page" }] })) };
    };
    const fetchAny = async (url: string) => ({ ok: true, status: 200, text: async () => (url.includes("suggestqueries") ? JSON.stringify(["q", ["q a"]]) : "<title>R</title>") });
    const ctx = { playbooks: { "test-app": { label: "Test App", text: PLAYBOOK } }, results: [], bets: [] };
    const base = { fetchImpl: fetchAny, context: ctx, roster: ROSTER, today: TODAY, dry: true };
    const ok = await runWeek("test-app", { ...base, ask: fake({ text: JSON.stringify({ lines: ["Five Spanish question pages", "Spanish pages", "Publish the hub page", "40 checklist downloads from 1,000 visits", "Hub page", "20 sign-ups from people who search"] }) }) });
    const t = cardText(ok.card);
    expect(t).toContain("Five Spanish question pages");
    expect(t).not.toMatch(/\bo2\b/);
    // Her playbook's bet goes through the pass too: the card shows the gloss, never her words reworded in the brain.
    expect(t).toContain("The playbook's bet stands: 20 sign-ups from people who search");
    const down = await runWeek("test-app", { ...base, ask: fake({ text: null, why: "no lane" }) });
    expect(cardText(down.card)).toContain("Publish the hub page");
    // No gloss came back: her own words, quoted.
    expect(cardText(down.card)).toContain("The playbook's bet stands: “20 sign-ups from search”");
    expect(cardText(down.card)).toContain("5 Spanish question pages");
    expect(cardText(down.card)).not.toMatch(/\bo2\b/);
    // A pass that never answers is a stop the card says in plain words, never a quiet pass (5 Dec 2026).
    expect(down.stops.join("\n")).toMatch(/NAMED STOP \[PLAIN_NOT_READ\]/);
    expect(cardText(down.card)).toContain("## Stopped\n- The plain-words rewrite did not answer twice, so the card shows Noelle's own words, unedited");
    expect(ok.stops.join("\n")).not.toMatch(/PLAIN_NOT_READ/);
    // One failed answer is retried once: the second answer is used and nothing stops.
    let plainCalls = 0;
    const good = fake({ text: JSON.stringify({ lines: ["Five Spanish question pages", "Spanish pages", "Publish the hub page", "40 checklist downloads from 1,000 visits", "Hub page", "20 sign-ups from people who search"] }) });
    const flaky = async (x: any) => (/Rewrite each line/.test(x.instruction) && (plainCalls += 1) === 1 ? { text: null, why: "lane hiccup" } : good(x));
    const again = await runWeek("test-app", { ...base, ask: flaky });
    expect(plainCalls).toBe(2);
    expect(again.stops.join("\n")).not.toMatch(/PLAIN_NOT_READ/);
    expect(cardText(again.card)).toContain("Five Spanish question pages");
  });
  it("a side Noelle took on a plan that did not go ahead is not shown as a disagreement (it decided nothing)", () => {
    const p = plan({ orders: [good, { ...good, id: "o2", what: "10 quote pins of the executive team" }], sided: [{ item: "o2", with: "strategy", against: "risk", why: "pins are cheap" }, { item: "o1", with: "customer", against: "data", why: "buyers search in Spanish" }] });
    const v = { ...allPass(p), risk: { verdict: "CHANGE", changes: [{ item: "o2", change: "drop" }], block: [{ item: "o2", why: "uses real people's faces" }] }, data: { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] } };
    const f = finalize({ plan: p, verdicts: v, business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    const c = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: v }));
    expect(c).toContain("5 Spanish question pages: Noelle went with the customer over the data expert");
    expect(c).not.toMatch(/went with the strategist over the lawyer/);
    expect(c).toContain("10 quote pins of the executive team, held by the lawyer. Uses real people's faces");
  });
  it("the disagreements shown are the first that fit a phone line; one too long is counted, never cut", () => {
    const longWhy = `${"the customer reads the page on a phone and the strategist wants the date first and the data expert disagrees ".repeat(3)}end`;
    const p = plan({ orders: [good, { ...good, id: "o2", what: "Two English pages" }, { ...good, id: "o3", what: "A French page" }], sided: [{ item: "o1", with: "customer", against: "data", why: longWhy }, { item: "o2", with: "strategy", against: "brand", why: "the brand voice holds either way" }, { item: "o3", with: "strategy", against: "devil", why: "one page is cheap to try" }] });
    const v = { ...allPass(p), data: { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] }, brand: { verdict: "CHANGE", changes: [{ item: "o2", change: "x" }], block: [] }, devil: { verdict: "CHANGE", changes: [{ item: "o3", change: "x" }], block: [] } };
    const f = finalize({ plan: p, verdicts: v, business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    const c = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: v }));
    expect(c).toContain("## Where the experts disagreed\n- Two English pages: Noelle went with the strategist over the brand expert. The brand voice holds either way\n- A French page: Noelle went with the strategist over the devil's advocate. One page is cheap to try\n- And 1 more where Noelle took one expert's side over another\n");
    expect(c).not.toMatch(/strategist wants the date first/);
  });
  it("the channels added to the playbooks on 5 Dec (tiktok, youtube shorts per channel, backlinks) render as plain lines, no setup fault", () => {
    const roster = [{ ...ROSTER[0]!, channels: parseChannels("tiktok [short] · youtube-whisper [short] · youtube-howweknow [short] · backlinks [guide-syndication]") }];
    const orders = [["o1", "tiktok", "short", "buffer"], ["o2", "youtube-whisper", "short", "studio"], ["o3", "youtube-howweknow", "short", "studio"], ["o4", "backlinks", "guide-syndication", "backlinks"]]
      .map(([id, channel, format, engine]) => ({ ...good, id, channel, format, engine, what: `TEST ${channel} piece` }));
    const p = plan({ orders });
    const f = finalize({ plan: p, verdicts: allPass(p), business: "test-app", roster, approved: roster[0]!.channels, today: TODAY });
    expect(f.refused).toEqual([]);
    expect(f.stops.join(" ")).not.toMatch(/SETUP_FAULT/);
    const c = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {} }));
    expect(c).toContain("## Ships in the week of 7 Dec\n- TEST tiktok piece (5 of them)\n- TEST youtube-whisper piece (5 of them)\n- TEST youtube-howweknow piece (5 of them)\n- TEST backlinks piece (5 of them)\n");
  });
  it("only a broken roster or a missing roster entry is a setup fault; a rule saying no is a refusal with its reason", () => {
    const broken = [{ ...ROSTER[0]!, problems: ["channels: unreadable"] }];
    const f = finalize({ plan: plan(), verdicts: allPass(plan()), business: "test-app", roster: broken, approved: [], today: TODAY });
    expect(f.stops.join(" ")).toMatch(/NAMED STOP \[SETUP_FAULT\] test-app: 1 plan\(s\) held by ROSTER_BROKEN/);
    const hand = [{ ...ROSTER[0]!, channels: parseChannels("search [page] (by hand)") }];
    const g = finalize({ plan: plan(), verdicts: allPass(plan()), business: "test-app", roster: hand, approved: [], today: TODAY });
    expect(g.refused[0]?.why).toMatch(/^NOT_APPROVED:/);
    expect(g.stops.join(" ")).not.toMatch(/SETUP_FAULT/);
    const c = cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: g, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {} }));
    expect(c).toContain("1 was refused");
    expect(c).not.toMatch(/setup fault|NOT_APPROVED/);
    expect(c).toMatch(/5 Spanish question pages, refused. Test App's search is done by hand; no agent posts there/);
  });
});

describe("runWeek end to end (fake models and network)", () => {
  const ctx = { playbooks: { "test-app": { label: "Test App", text: PLAYBOOK } }, results: ["test-app pinterest: 120 impressions"], bets: [] };
  const ok = (body: any) => ({ ok: true, status: 200, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
  const fetchAll = async (url: string) => (url.includes("suggestqueries") ? ok(["q", ["q spanish", "q free"]]) : url.includes("/pricing") ? ok("from $9/mo") : url.includes("itunes") ? ok({}) : url.endsWith("/") ? ok("<title>Rival</title>") : ({ ok: false, status: 404, text: async () => "" }));
  const fetchNone = async () => ({ ok: false, status: 403, text: async () => "" });
  const ask = (draft: any) => async (x: any) => {
    if (x.kind === 3) return { text: JSON.stringify({ seeds: ["proof of hours"], rivals: [{ name: "A", site: "a.example" }, { name: "B", site: "b.example" }, { name: "C", site: "c.example" }] }) };
    if (/growth panel/.test(x.instruction)) return { text: JSON.stringify(PASS) };
    return { text: JSON.stringify(draft) };
  };
  it("WHA stops before any model is asked", async () => {
    let asked = 0;
    const r = await runWeek("wha", deps({ ask: async () => { asked++; return { text: "{}" }; } }));
    expect(asked).toBe(0);
    expect(r.stops.join(" ")).toMatch(/NO_GROWTH_WORK/);
  });
  const deps = (over: any = {}) => ({ ask: ask(plan()), fetchImpl: fetchAll, context: ctx, roster: ROSTER, today: TODAY, dry: true, ...over });
  it("a dry run decides the week and writes nothing live", async () => {
    let posted = 0;
    const r = await runWeek("test-app", deps({ post: async () => { posted++; return {}; } }));
    expect(r.final.orders.map((o: any) => o.id)).toEqual(["o1"]);
    expect(posted).toBe(0);
    expect(r.scorecard.rivals.filter((x: any) => x.read).length).toBe(3);
  });
  it("the rival step reading nothing is a stop, never a clean run", async () => {
    const r = await runWeek("test-app", deps({ fetchImpl: fetchNone }));
    expect((r.stops ?? []).join(" ")).toMatch(/RIVALS_NOT_READ/);
  });
  it("a skipped customer pass stops the week before anything is decided", async () => {
    const r = await runWeek("test-app", deps({ skipPass: "customer" }));
    expect(r.final).toBeUndefined();
    expect(r.stops.join(" ")).toMatch(/PANEL_INCOMPLETE.*customer/);
  });
});

describe("the switch (flags, never deletions)", () => {
  // Her ruling 27 Dec 2026 (a full agent like Simone, Wren and Walker) replaces the 5 Dec Sunday-only run:
  // every day has one turn and Sunday's plans the week. Receipts stay off.
  it("receipts are off; every day has one turn and Sunday's is the week", () => {
    expect(NOELLE_MODE).toEqual({ weekly: true, receipts: false });
    const env = { NOELLE_START_AT: "2026-01-01T00:00:00Z" } as any;
    expect(tickDecision({ day: "2026-12-07", now: "20:59", nowMs: Date.parse("2026-12-08T02:59:00Z"), mark: null, env })).toMatchObject({ run: true, kind: "daily" });
    expect(tickDecision({ day: "2026-12-06", now: "20:59", nowMs: Date.parse("2026-12-07T02:59:00Z"), mark: null, env })).toMatchObject({ run: true, kind: "week" });
    expect(tickDecision({ day: "2026-12-07", now: "20:59", nowMs: Date.parse("2026-12-08T02:59:00Z"), mark: { state: "done" }, env })).toMatchObject({ run: false });
    expect(checkReceipt({ argv: ["notice", "test-app", "w"] } as any, null)).toEqual({ argv: ["notice", "test-app", "w"], version: null });
  });
});

describe("Noelle's first card, the 5 Dec 2026 final-review fixes", () => {
  const fin = (over: any) => ({ summary: "s", orders: [], tests: [], strategy: {}, needsHer: [], clicks: [], newChannels: [], sided: [], stops: [], refused: [], blocked: [], ...over });
  const NO_READ = { sources: [], rivals: [], stops: [] };
  it("an expert's change taken over Noelle's own draft is not a disagreement; her plan kept over the lawyer says she overruled the lawyer", () => {
    const orders = [good, { ...good, id: "o2", what: "Two English pages" }];
    const sided = [{ item: "o1", with: "strategy", against: "own", why: "Taken." }, { item: "o2", with: "own", against: "risk", why: "the pages name the rival only to state its end date" }];
    // The Pinterest expert asked for a change and Noelle named no side on it (she may simply have done it): not shown either.
    const v = { strategy: { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] }, risk: { verdict: "CHANGE", changes: [{ item: "o2", change: "x" }], block: [] }, "channel:pinterest": { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] } };
    const t = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final: fin({ orders, sided }), scorecard: NO_READ, verdicts: v }));
    expect(t).toContain("## Where the experts disagreed\n- Two English pages: Noelle kept her plan over the lawyer's change. The pages name the rival only to state its end date\n");
    expect(t).not.toMatch(/her own read|Taken|asked for changes Noelle did not answer/);
  });
  it("a channel expert is named as people write the channel", () => {
    const sided = [{ item: "o1", with: "data", against: "channel:pinterest", why: "one change at a time on this page" }, { item: "o1", with: "customer", against: "channel:app-store", why: "buyers read the first line only" }];
    const v = { data: { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] }, customer: { verdict: "CHANGE", changes: [{ item: "o1", change: "x" }], block: [] } };
    const t = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final: fin({ orders: [good], sided }), scorecard: NO_READ, verdicts: v }));
    expect(t).toContain("Noelle went with the data expert over the Pinterest expert");
    expect(t).toContain("Noelle went with the customer over the App Store expert");
  });
  it("what was read is counted in plain words; sources mid-sentence are lower case; nothing points at an internal list", () => {
    const sc = buildScorecard({ business: "x", today: TODAY, market: { gsc: { items: Array(20).fill("q") }, season: { items: ["1 Jan"] }, notes: { items: ["a", "b"] }, "early-signals": { error: "it answered with nothing" }, paa: { error: "no free reader built yet (Not built)" } }, rivals: [] });
    const t = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final: fin({}), scorecard: sc, verdicts: {} }));
    expect(t).toContain("## What Noelle read\n- 20 Search Console searches, 1 season date and 2 notes from you\n");
    expect(t).toMatch(/Came back empty or failed: [^\n]*our results so far/);
    expect(t).not.toMatch(/Season dates \(1\)|Not built list|^- Read:/m);
  });
  it("every test is named, never trimmed to fit, and the subject leads with the business", () => {
    const words = (i: number) => `Line ${i} says something long enough to matter on a phone screen about this week's work and why it counts for the business`;
    const tests = Array.from({ length: 6 }, (_, i) => ({ id: `t${i}`, what: `Test number ${i}`, win: words(i), read_on: "2027-01-14" }));
    const orders = Array.from({ length: 8 }, (_, i) => ({ ...good, id: `o${i}`, what: words(i) }));
    const scorecard = { sources: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, label: `Source ${i}`, read: false, why: `reason ${i} ${words(i)}` })), rivals: [], stops: [] };
    const card = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: fin({ orders, tests }), scorecard, verdicts: {}, shipped: Array.from({ length: 6 }, (_, i) => words(i)), test: true });
    const t = cardText(card);
    expect(t.length).toBeLessThanOrEqual(CARD_MAX_CHARS);
    for (let i = 0; i < 6; i += 1) expect(t).toContain(`- Test number ${i}. Line ${i}`);
    expect(card.subject).toBe("TEST — Test App: 40 to ship, 6 tests · Noelle's week");
    expect(t).toContain("Noelle reads the result on 14 Jan");
  });
  it("the plain-words pass is told where each line sits: a piece's words follow its name, a test's win has no span of its own", () => {
    const f = finalize({ plan: plan(), verdicts: allPass(plan()), business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    const src = plainPrompt(plainTargets(f)).source;
    expect(src).toMatch(/\[FOLLOWS THE PLAN'S SHORT NAME: never open with what kind of thing it is[^\]]*\] 5 Spanish question pages/);
    expect(src).toMatch(/\[A TEST'S WIN, READ ON 20 Dec: [^\]]*no time span or week number of its own[^\]]*\] 40 checklist downloads/);
    expect(plainPrompt([]).instruction).toMatch(/never point to another line/);
    expect(plainPrompt([]).instruction).toMatch(/the lawyer, the data expert/);
  });
  it("Simone, who routes her reply, is told the card's subject as it is now sent (and the older one)", () => {
    const prompt = readFileSync(new URL("../scripts/ops/simone.mjs", import.meta.url), "utf8");
    expect(prompt).toContain("“<business>: N to ship, N tests · Noelle's week”");
    expect(prompt).toContain("“Noelle's week: <business>, N pieces to ship, N tests”");
    const subject = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: fin({ orders: [good] }), scorecard: NO_READ, verdicts: {} }).subject;
    expect(subject).toBe("Test App: 5 to ship, 0 tests · Noelle's week");
  });
  it("model words are bounded between sentences, never mid-word (a reason once ended 'from a Search')", () => {
    const why = "The shift rests on about 21 impressions and 3 clicks from a single read. It also comes from a Search Console property that may be the wrong one, which the reader fix checks first.";
    expect(clipWhole(why, 120)).toBe("The shift rests on about 21 impressions and 3 clicks from a single read.");
    expect(clipWhole("short", 120)).toBe("short");
    expect(clipWhole("x ".repeat(400), 50).length).toBeLessThanOrEqual(100);
    const p = plan({ strategy: { current_bet: "drop search for pins", why: "w" } });
    const f = finalize({ plan: p, verdicts: { ...allPass(p), data: { verdict: "CHANGE", changes: [], block: [{ item: "strategy", why: `${why} ${why}` }] } }, business: "test-app", roster: ROSTER, approved: ROSTER[0]!.channels, today: TODAY });
    expect(f.refused[0].why).toMatch(/single read\.$|which the reader fix checks first\.$/);
    expect(f.refused[0].why).not.toMatch(/from a Search$/);
  });
});

describe("a disagreement is shown only on the plan the expert judged (5 Dec 2026 recheck)", () => {
  it("an id reused for a different plan does not carry the old plan's disagreement", async () => {
    const { disagreements, judgedSame } = await import("../src/shared/boss/growth/weekly.mjs");
    const draftT1 = { id: "t1", what: "pin board titled 'CEO morning routine' with five quote pins" };
    const finalT1 = { id: "t1", what: "BetterUp-leavers page (o1) against the AI-chief-of-staff page, tagged installs" };
    expect(judgedSame(draftT1, finalT1)).toBe(false);
    expect(judgedSame({ id: "o1", channel: "pinterest", what: "x" }, { id: "o1", channel: "search-pages", what: "x" })).toBe(false);
    expect(judgedSame({ id: "o2", what: "guide on what an ai chief of staff does" }, { id: "o2", what: "guide: what an ai chief of staff does in a founder's week" })).toBe(true);
    const verdicts = { risk: { verdict: "CHANGE", changes: [{ item: "t1", change: "no rival names on the board" }] } };
    const sided = [{ item: "t1 (risk)", with: "own", against: "risk", why: "The board is cut, so the change is moot." }];
    expect(disagreements(verdicts, sided, (id) => id, () => true, () => false)).toEqual([]);
    expect(disagreements(verdicts, sided, (id) => id, () => true, () => true).length).toBe(1);
  });
});

describe("Noelle's first card, the 5 Dec 2026 ship-review fixes (sr_mxajcn5tr010, sr_mxajdnemyh1e)", () => {
  const fin = (over: any) => ({ summary: "s", orders: [], tests: [], strategy: {}, needsHer: [], clicks: [], newChannels: [], sided: [], stops: [], refused: [], blocked: [], ...over });
  const NO_READ = { sources: [], rivals: [], stops: [] };
  const LOCKED = "search-pages [guide] (buyers ask Google first; locked 2026-12-05, expert; kill: under 50 impressions a week by week 8) · pinterest [pin] (planners save ideas; locked 2026-12-05, expert; kill: under 20 saves a week by week 8 TEST)";
  const entryOf = (channels: string, learned = "none yet") => parseRoster(["### Test App", "- key: test-app", "- strategy: TEST", "- customer: TEST", "- offer: TEST", `- channels: ${channels}`, "- current bet: TEST", "- good looks like: TEST", "- kill rule: TEST", "- limits: R-ADV-05", "- season: none", `- learned: ${learned}`, "- sequoia's notes: none yet"].join("\n"), "test-app")[0];
  const card = (over: any = {}) => cardText(renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: fin({ orders: [good] }), scorecard: NO_READ, verdicts: {}, ...over }));

  it("the card states the channels in force, as a statement: what is locked, and what changed this week and why", () => {
    const locked = card({ channels: entryOf(LOCKED) });
    expect(locked).toContain("## Channels\n- Channels locked: search pages and Pinterest. Nothing changed this week\n");
    const dropped = card({ channels: entryOf(LOCKED, "2026-12-04 channel change: drop pinterest — data: \"under 20 saves a week by week 8 TEST\"") });
    expect(dropped).toContain("- Channels locked: search pages and Pinterest. Changed: dropped Pinterest because the numbers said “under 20 saves a week by week 8 TEST”\n");
    // A change before the week's run window is not this week's.
    expect(card({ channels: entryOf(LOCKED, "2026-11-20 channel change: drop pinterest — data: \"under 20 saves a week by week 8 TEST\"") })).toContain("Nothing changed this week");
    const open = card({ channels: entryOf("search-pages [guide] (buyers ask Google first) · youtube-howweknow [short]") });
    expect(open).toContain("- Channels not locked yet, so the playbook's list stands: search pages and YouTube (How We Know). Nothing changed this week\n");
    for (const t of [locked, dropped, open]) expect((t.split("## Channels\n")[1] ?? "").split("\n")[0]).not.toMatch(/\?|on her next run/);
    expect(card()).not.toContain("## Channels");
  });

  it("line 1 and the subject count pieces, so they add up against the list's \"(N of them)\"", () => {
    const orders = [good, { ...good, id: "o2", what: "Blogger summary posts", count: 2 }, { ...good, id: "o3", what: "VA page", count: 1 }];
    const c = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: fin({ orders }), scorecard: NO_READ, verdicts: {} });
    expect(c.subject).toBe("Test App: 8 to ship, 0 tests · Noelle's week");
    expect(c.happened).toBe("Test App, week of 7 Dec. Noelle planned 8 things: 8 ship this week.");
  });

  it("one kind of quote mark; the reply line sits by the sign-off, not as a section of one", () => {
    const f = fin({ orders: [good], blocked: [{ id: "o5", what: "Vault store page", why: "it used 'Private Photo Vault', a rival's mark" }] });
    const c = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: NO_READ, verdicts: {}, currentBet: "TEST bet" });
    const t = cardText(c);
    expect(t).toContain("“Private Photo Vault”, a rival's mark");
    expect(t).not.toMatch(/'Private Photo Vault'/);
    expect(t).not.toContain("## Your reply");
    expect(c.footer).toBe("Reply to push back: your words go into Test App's notes as you wrote them, and Noelle's next run follows them.");
    const sent = employeeMail({ from: "Simone <simone-test@example.com>", key: "x", reply_to: "simone-test@example.com", tag: "#simone", name: "Simone" }, cardMailArgs(c, "owner@example.com"));
    // As sent: the reply line is just above the sign-off, and a heading's lone line is a sentence, not a list of one.
    expect(sent.html.indexOf("Reply to push back")).toBeGreaterThan(sent.html.indexOf("Held back"));
    expect(sent.html.slice(sent.html.indexOf("Reply to push back")).indexOf("— Simone")).toBeGreaterThan(0);
    expect(sent.html).toMatch(/The plan now<\/p><p style="margin:0 0 8px">The playbook's bet stands/);
    expect(sent.text).toMatch(/\nThe plan now\nThe playbook's bet stands/);
    expect(sent.html).toMatch(/Ships in the week of 7 Dec<\/p><p style="margin:0 0 8px">5 Spanish question pages/);
  });

  it("a failed source says what happens next; the plan uses only what was read", () => {
    const sc = buildScorecard({ business: "x", today: TODAY, market: { gsc: { items: ["q"] }, "early-signals": { error: "it answered with nothing" }, paa: { error: "no free reader built yet (Not built)" } }, rivals: [] });
    const t = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final: fin({}), scorecard: sc, verdicts: {} }));
    expect(t).toMatch(/- The plan uses only what was read, and Noelle tries the ones that failed again next Sunday\n/);
    expect(t).toMatch(/- 1 other source \(“People also ask” questions\) can't be read yet: no reader is built for it\n/);
  });

  it("the plain pass is told what each item code is, so 'that page' and 'o9' are named; a slipped answer keeps its words", () => {
    const f = fin({ orders: [good, { ...good, id: "o9", what: "Photo timestamp explainer page", count: 1 }], sided: [{ item: "o2", with: "data", against: "devil", why: "o9 gets summary posts only once it has impressions" }] });
    const src = plainPrompt(plainTargets(f), f).source;
    expect(src).toMatch(/^PLANS \(for understanding only; never print a code\):\no1 = 5 Spanish question pages\no9 = Photo timestamp explainer page\n\nLINES:\n1\. /);
    expect(src).toMatch(/\[WHY NOELLE TOOK ONE EXPERT'S SIDE ON o2 \(see PLANS\): [^\]]*never "that page"/);
    expect(plainPrompt([]).instruction).toMatch(/Begin each answer with its line's number/);
    const targets = [{ at: ["orders", 0, "what"], text: "long reason one" }, { at: ["orders", 0, "why"], text: "long reason two" }];
    // Answer 2 carries number 1: it slipped a line, so it keeps its original words; numbered answers are stripped of their number.
    expect(readPlain(JSON.stringify({ lines: ["1. Reason one", "1. Reason one again"] }), targets as any)).toEqual({ lines: ["Reason one", "long reason two"], kept: [1], read: true });
  });

  it("her playbook's bet is glossed for the card, and an internal label never shows", () => {
    const f = { ...fin({ orders: [good] }), bet: "Focus bet (Divine 9). More pages on the questions already getting seen" };
    const tg = plainTargets(f);
    expect(tg.at(-1)).toMatchObject({ at: ["bet", null, null], text: f.bet });
    expect((tg.at(-1) as any).hint).toMatch(/internal labels such as a group name in brackets/);
    const shown = applyPlain(f, tg, tg.map((t: any, i: number) => (i === tg.length - 1 ? "More pages on the questions people already search" : t.text)));
    const t = cardText(renderCard({ label: "KeepMyProof", business: "keepmyproof", week: "2026-12-07", final: shown, scorecard: NO_READ, verdicts: {}, currentBet: f.bet }));
    expect(t).toContain("The playbook's bet stands: more pages on the questions people already search");
    expect(t).not.toMatch(/Divine 9/);
  });
});

describe("last30days in Noelle's scout (her yes, 16 Dec 2026)", () => {
  it("reads what people said in the last 30 days for the first buyer phrase only, every row with its link and date", async () => {
    // @ts-expect-error plain .mjs script, no types
    const { marketRead, recentTalk } = await import("../scripts/ops/noelle-weekly.mjs");
    const asked: string[] = [];
    const research = async (topic: string) => {
      asked.push(topic);
      return { ok: true, results: [{ source: "hackernews", url: "https://news.ycombinator.com/item?id=1", published: "2026-12-10T08:00:00Z", summary: "Night-shift workers want a timesheet they can prove" }] };
    };
    const fetchImpl = async () => new Response("[\"q\",[]]");
    const m = await marketRead({ business: "test-app", playbookText: PLAYBOOK, context: {}, seeds: ["proof of hours app", "shift log"], fetchImpl, research });
    expect(asked).toEqual(["proof of hours app"]);
    expect(m.last30days.items[0]).toBe("hackernews 2026-12-10: Night-shift workers want a timesheet they can prove (https://news.ycombinator.com/item?id=1)");
    // A long summary is cut, never the link: the scorecard's 240-character row still ends with the source (Codex on #973).
    const long = recentTalk({ ok: true, results: [{ source: "reddit", url: "https://www.reddit.com/r/nursing/comments/abc123/the_thread_title_here/", published: "2026-12-09", summary: "word ".repeat(120) + "\n```page text```" }] });
    const { scorecardText, buildScorecard } = await import("../src/shared/boss/growth/weekly.mjs");
    const kept = scorecardText(buildScorecard({ business: "test-app", today: "2026-12-16", market: { last30days: long }, rivals: [] } as never));
    expect(long.items[0].length).toBeLessThanOrEqual(240);
    expect(kept).toContain("(https://www.reddit.com/r/nursing/comments/abc123/the_thread_title_here/)");
    // A link longer than 160 characters is kept whole too, in the row and on the scorecard (Codex on #977).
    const longUrl = `https://example.com/research/${"segment/".repeat(22)}final?id=42&ref=fixture`;
    expect(longUrl.length).toBeGreaterThan(200);
    const deep = recentTalk({ ok: true, results: [{ source: "hackernews", url: longUrl, published: "2026-12-09", summary: "word ".repeat(80) }] });
    expect(deep.items[0]).toContain(`(${longUrl})`);
    const deepKept = scorecardText(buildScorecard({ business: "test-app", today: "2026-12-16", market: { last30days: deep }, rivals: [] } as never));
    expect(deepKept).toContain(`(${longUrl})`);
    // A 180-character link with a short summary fits whole, as it did before the cut at 160.
    const mid = `https://example.com/${"x".repeat(160)}`;
    expect(recentTalk({ ok: true, results: [{ source: "web", url: mid, summary: "short" }] }).items[0]).toBe(`web: short (${mid})`);
    expect(recentTalk({ ok: false, why: "last30days is not installed on this Mac" })).toEqual({ error: "last30days is not installed on this Mac" });
    expect(recentTalk({ ok: true, results: [] })).toEqual({ error: "nothing was said about it in the last 30 days" });
    const none = await marketRead({ business: "test-app", playbookText: PLAYBOOK, context: {}, seeds: [], fetchImpl, research });
    expect(none.last30days.error).toMatch(/no search phrase/);
  });

  it("a long list of failed sources is named while it fits, our own records first, never dropped whole", async () => {
    const { failedLine, LINE_MAX: max } = await import("../src/shared/boss/growth/weekly.mjs");
    const names = Array.from({ length: 14 }, (_, i) => `a source with a long plain name number ${i}`);
    const l = failedLine([...names, "our results so far"], [...names.map(() => false), true]);
    expect(l.length).toBeLessThanOrEqual(max);
    expect(l).toMatch(/^Came back empty or failed: our results so far, .* and \d+ more$/);
    expect(failedLine(["a", "b"], [false, false])).toBe("Came back empty or failed: a and b");
  });

  it("shows on the scorecard as its own source, named in plain words", () => {
    const sc = buildScorecard({ business: "test-app", label: "Test App", today: TODAY, market: { last30days: { items: ["a", "b"] } }, rivals: [] });
    const row = sc.sources.find((s: any) => s.id === "last30days" || /last 30 days/.test(s.label));
    expect(row).toBeTruthy();
    expect(row.read).toBe(true);
  });
});
