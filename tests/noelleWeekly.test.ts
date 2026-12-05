/**
 * Noelle's week (her ruling 5 Dec 2026): one weekly expert run per business, the expert panel, the market read with
 * the rival watch, her narrowed asks, the FYI card and her reply. Fixtures are invented; no brain text.
 */
import { describe, expect, it } from "vitest";
import { buildScorecard, sourceRow, finalize, panelFor, panelMissing, readVerdict, renderCard, cardText, replyNote, clip, CARD_MAX_CHARS, NOELLE_MODE, HARD_ASKS, ASK_FIRST_SITES } from "../src/shared/boss/growth/weekly.mjs";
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
    expect(f.refused).toEqual([{ id: "strategy", why: expect.stringMatching(/one quiet week of search/) }]);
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
    expect(card.subject).toBe("TEST — Noelle's week: Test App, 1 order, 1 test");
    expect(t).toContain("from 12 autocomplete phrases");
    expect(t).toContain("5 Spanish question pages: I went with the customer over the search expert. buyers search in Spanish");
    expect(t).not.toMatch(/\b[ot]\d\b|channel:|sided with/);
    expect(t).toMatch(/not read yet: .*People also ask/);
    const BIZ = [{ key: "other-app", label: "Other App" }, { key: "test-app", label: "Test App" }];
    const n = replyNote({ subject: `Re: ${card.subject}`, body: "no, push Spanish harder\n\nOn Sun, Dec 6, 2026 at 6:01 PM Simone wrote:\n> Noelle's week" }, BIZ);
    expect(n).toEqual({ business: "test-app", words: "no, push Spanish harder" });
    expect(replyNote({ subject: "Re: hello", body: "x" }, BIZ)).toBeNull();
    expect(replyNote({ subject: "Re: TEST — Noelle\u2019s week: Unknown Co, 2 orders, 1 test", body: "x" }, BIZ)).toBeNull();
    const md = `# B\n\n## Growth\n\n${PLAYBOOK}\n\n## Other\n`;
    expect(addNote(md, cardOf(md), n!.words, "2026-12-07", MAP).md).toContain("  - 2026-12-07: no, push Spanish harder");
  });
  it("the card fits one phone screen: each disagreement once, lines cut at a word, no '..'", () => {
    const long = "Publish the BetterUp-ends page on the coach site's Search Loop and state the date as a fact from their FAQ without knocking them. Then more detail the engine needs.";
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
    expect(t).not.toMatch(/\.\./);
    expect(t.match(/I went with the strategist over/g)).toHaveLength(1);
    expect(t).toContain(": I went with the strategist over the customer, the devil's advocate, the data expert. Pinterest is off the playbook, so the order becomes the page\n");
    expect(t).toMatch(/\d+ more not shown, to keep this short/);
    expect(t).not.toMatch(/\bW1\b/);
    // The real send path: the mail door sends it as written (it once stripped the "[nw …]" tag her reply needs).
    const card = renderCard({ label: "Test App", business: "test-app", week: "2026-12-07", final: f, scorecard: sc, verdicts: v, test: true });
    const simone = sendersFor("Simone")[0] ?? { from: "Simone · Boss OS <simone@example.com>", key: "test-key", reply_to: "simone@example.com", tag: "#simone", name: "Simone" };
    const door = throughTheDoor(simone, employeeMail(simone, cardMailArgs(card, "owner@example.com")));
    expect(door.repaired).toEqual([]);
    expect(door.problems).toEqual([]);
    expect(replyNote({ subject: `Re: ${door.payload.subject}`, body: "more Spanish" }, [{ key: "test-app", label: "Test App" }])).toEqual({ business: "test-app", words: "more Spanish" });
    expect(clip("one two three four five six", 12)).toBe("one two…");
    expect(clip("Short. Then more.", 50)).toBe("Short");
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
    expect(t).toContain("## Shipped last week\n- Line 0");
    expect(t).toContain("## Ships in the week of 7 Dec\n- search page x1: Line 0");
    expect(t).toContain("## Needs you\n- Your yes (money): TEST boost spend of $20");
    expect(t).toMatch(/- \d+ more not shown, to keep this short/);
    // Lines come off the least-needed sections first: What I read is down to one line before any order is cut.
    expect(t).toMatch(/## What I read\n- read: nothing\n- 1 more not shown/);
    // "2 more reasons" was itself cut: it counts as 2, so 3 shown-then-cut lines + 2 = 5 more of the 6 reasons.
    expect(t).toMatch(/## Held back\n- Blocked piece 0 held by the lawyer: Line 0[^\n]*\n- 5 more not shown/);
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
  it("daily sessions and receipts are off; Sunday is the week", () => {
    expect(NOELLE_MODE).toEqual({ weekly: true, receipts: false });
    expect(tickDecision({ day: "2026-12-07", now: "20:50", nowMs: Date.parse("2026-12-08T02:50:00Z"), mark: null, env: { NOELLE_START_AT: "2026-01-01T00:00:00Z" } as any })).toMatchObject({ run: false });
    const sun = tickDecision({ day: "2026-12-06", now: "20:59", nowMs: Date.parse("2026-12-07T02:59:00Z"), mark: null, env: { NOELLE_START_AT: "2026-01-01T00:00:00Z" } as any });
    expect(sun.run === false ? sun.why : sun.kind).not.toMatch(/daily sessions are off/);
    expect(checkReceipt({ argv: ["notice", "test-app", "w"] } as any, null)).toEqual({ argv: ["notice", "test-app", "w"], version: null });
  });
});
