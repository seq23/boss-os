/**
 * Search for Agents: is it worth it? (her ask 5 Dec 2026). The weekly per-site line, its pricing, the ChatGPT join,
 * Rule 0's stops, and the risk watch's projected Cloudflare month against her $25 of usage.
 */
import { describe, expect, it } from "vitest";
import {
  AI_SEARCH_FREE_TOKENS_PER_MONTH, liveDailyRate, priceIngestion, projectAiSearchCents, readUsage, searchesByInstance,
} from "../scripts/ops/lib/ai-search-usage.mjs";
import {
  buildWeek, chatgptWeek, isoWeek, mergeStore, pricingGap, runWeek, siteForHost, storeRows, weekWindow,
} from "../scripts/ops/ai-search-week.mjs";
import { cloudflareOverageReading, planRisk } from "../scripts/ops/risk-watch.mjs";
import { lineProblems } from "../src/shared/boss/mail/plain.mjs";
import type { ChatgptNight } from "../scripts/ops/ai-search-week.mjs";

const M = 1_000_000;
const P = "search-for-agents-pp", W = "search-for-agents-wk", K = "search-for-agents-kmp";
const INSTANCES = [
  { id: P, host: "porchandparty901.com", paused: false },
  { id: W, host: "wekeepyouspry.com", paused: false },
  { id: K, host: "keepmyproof.com", paused: true },
];

describe("pricing AI Search ingestion", () => {
  it("the included 5M a month is used up first, in date order, by every site together; then $0.75 per 1M", () => {
    const rows = [
      { date: "2026-12-01", instanceId: K, tokens: 4 * M },
      { date: "2026-12-02", instanceId: P, tokens: 1.5 * M }, { date: "2026-12-02", instanceId: W, tokens: 0.5 * M },
      { date: "2026-12-03", instanceId: P, tokens: 1 * M },
    ];
    const p = priceIngestion(rows, "2026-12-02", "2026-12-03");
    // 2 Dec: 1M of its 2M is past the 5M; P had 75% of the day's tokens.
    expect(p.byInstance[P]!.cents).toBeCloseTo(0.75 * 75 + 75, 6);
    expect(p.byInstance[W]!.cents).toBeCloseTo(0.25 * 75, 6);
    expect(p.byInstance[K]).toBeUndefined(); // 1 Dec is outside the window
    expect(p.cents).toBeCloseTo(150, 6);
    expect(p.tokens).toBe(3 * M);
  });

  it("days before billing began (1 Dec 2026) cost nothing, and each month starts its own 5M", () => {
    const rows = [
      { date: "2026-11-29", instanceId: K, tokens: 9 * M },
      { date: "2026-12-31", instanceId: P, tokens: 6 * M },
      { date: "2027-01-01", instanceId: P, tokens: 1 * M },
    ];
    const p = priceIngestion(rows, "2026-11-28", "2027-01-01");
    expect(p.byInstance[K]!.cents).toBe(0);
    expect(p.byInstance[P]!.cents).toBeCloseTo(75, 6); // 1M past December's 5M; 1 Jan is inside January's
  });

  it("searches served add semantic and full-text, inside the window only", () => {
    const q = [{ date: "2026-12-02", instanceId: P, count: 2 }, { date: "2026-12-02", instanceId: P, count: 3 }, { date: "2026-11-01", instanceId: P, count: 9 }];
    expect(searchesByInstance(q, "2026-12-01", "2026-12-07")).toEqual({ [P]: 5 });
  });

  it("the month is projected from the sites still on, never from sites paused since", () => {
    const ingest = [
      { date: "2026-12-01", instanceId: K, tokens: 6 * M }, // paused since: not in the rate
      { date: "2026-12-04", instanceId: P, tokens: 700_000 },
    ];
    expect(liveDailyRate(INSTANCES, ingest, "2026-12-04")).toBeCloseTo(100_000, 6);
    const pr = projectAiSearchCents(6.7 * M, 100_000, 4, 31);
    expect(pr.projectedTokens).toBeCloseTo(6.7 * M + 2.7 * M, 0);
    expect(pr.soFarCents).toBeCloseTo(1.7 * 75, 6);
  });

  it("a refused or partial analytics answer is a reason, never zero usage", async () => {
    const reply = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });
    const missing = await readUsage("a", "t", "2026-12-01", "2026-12-04", reply({ data: { viewer: { accounts: [{ ing: [], sem: [] }] } } }));
    expect(missing.why).toMatch(/missing/);
    expect(missing.ingest).toBeNull();
    const errs = await readUsage("a", "t", "2026-12-01", "2026-12-04", reply({ data: null, errors: [{ message: "cannot request data older than 4w4d" }] }));
    expect(errs.why).toMatch(/older than/);
    const down = await readUsage("a", "t", "2026-12-01", "2026-12-04", async () => { throw new Error("ECONNRESET"); });
    expect(down.why).toMatch(/unreachable/);
    expect((await readUsage("", "", "a", "b")).why).toMatch(/no account id/);
  });
});

describe("the ChatGPT join", () => {
  const nights: ChatgptNight[] = [
    { night: "2026-12-01", week: "2026-W49", verdict: "PASS", line: "5 checked", sites: { wkys: { week: "2026-W49", asked: { 1: { status: "CHECKED", ours: true }, 2: { status: "CHECKED", ours: false }, 3: { status: "OWED" } } } } },
    { night: "2026-12-02", week: "2026-W49", verdict: "PASS", line: "1 checked", sites: { wkys: { week: "2026-W49", asked: { 2: { status: "CHECKED", ours: true } } } } },
    { night: "2026-12-04", week: "2026-W49", verdict: "COULDNT-CHECK", line: "ChatGPT is signed out in Chrome; 12 site(s) wait", sites: {} },
  ];

  it("counts each question once (a later night's answer wins) and only checked ones", () => {
    expect(chatgptWeek("wkys", "2026-W49", nights)).toEqual({ checked: 2, ours: 2, why: null });
  });

  it("a week with nothing checked says so, with the night's reason, never 0 of 0", () => {
    expect(chatgptWeek("a-player-mode", "2026-W49", nights)).toEqual({ checked: 0, ours: 0, why: "ChatGPT is signed out in Chrome" });
  });

  it("a host joins the site whose first domain it is (aplayermode.com is also a second domain elsewhere)", () => {
    const sites = [{ id: "bhpc", domains: ["billionairehighperformancecoach.com", "aplayermode.com"] }, { id: "a-player-mode", domains: ["aplayermode.com"] }];
    expect(siteForHost("aplayermode.com", sites)?.id).toBe("a-player-mode");
    expect(siteForHost("nosuch.com", sites)).toBeNull();
  });

  it("ISO weeks match chatgpt-searches' names", () => {
    expect(isoWeek("2026-12-06")).toBe("2026-W49");
    expect(isoWeek("2026-11-30")).toBe("2026-W49");
    expect(isoWeek("2027-01-03")).toBe("2026-W53");
    expect(isoWeek("2027-01-04")).toBe("2027-W01");
  });
});

describe("the week", () => {
  const ingest = [
    { date: "2026-12-01", instanceId: K, tokens: 5 * M },
    { date: "2026-12-02", instanceId: P, tokens: 1 * M },
    { date: "2026-12-03", instanceId: W, tokens: 1 * M },
  ];
  const queries = [{ date: "2026-12-03", instanceId: W, count: 1 }];
  const chatgpt = (host: string) => (host === "wekeepyouspry.com" ? { now: { checked: 5, ours: 1, why: null }, last: { checked: 5, ours: 0, why: null } } : { now: { checked: 0, ours: 0, why: null }, last: { checked: 0, ours: 0, why: null } });

  it("one plain line per site still on: searches served, $ this week, ChatGPT now and last week", () => {
    const w = buildWeek({ instances: INSTANCES, ingest, queries, from: "2026-11-30", to: "2026-12-06", chatgpt });
    expect(w.stop).toBeNull();
    expect(w.lines).toEqual([
      expect.stringMatching(/^Search for Agents, Nov 30 to Dec 6: .* AI Search so far this month: \$1\.50 past what the plan includes\.$/),
      "porchandparty901.com: 0 searches served, $0.75 this week (1,000,000 tokens re-read); ChatGPT not checked this week; last week not checked.",
      "wekeepyouspry.com: 1 search served, $0.75 this week (1,000,000 tokens re-read); ChatGPT showed it in 1 of 5 buyer questions; last week 0 of 5.",
    ]);
    for (const l of w.lines) expect(lineProblems(l)).toEqual([]);
  });

  it("a day pricing needs that was never read makes the cost 'not known', never $0.00", () => {
    const w = buildWeek({ instances: INSTANCES, ingest, queries, from: "2026-11-30", to: "2026-12-06", chatgpt, gap: "2026-12-01" });
    expect(w.lines[1]).toContain("$ not known");
    expect(w.lines[0]).toContain("Cost not known");
    expect(w.sites.every((s: { cents: number | null }) => s.cents === null)).toBe(true);
  });

  it("Rule 0: no site on, or no usage row at all, is a named stop", () => {
    expect(buildWeek({ instances: INSTANCES.map((i) => ({ ...i, paused: true })), ingest, queries, from: "2026-11-30", to: "2026-12-06", chatgpt }).stop?.code).toBe("NO_LIVE_SITES");
    expect(buildWeek({ instances: INSTANCES, ingest: [], queries: [], from: "2026-11-30", to: "2026-12-06", chatgpt }).stop?.code).toBe("NO_USAGE_ROWS");
  });

  it("the day store keeps older days Cloudflare no longer answers, and knows which days it never read", () => {
    const old = mergeStore({}, { ingest: [{ date: "2026-12-01", instanceId: P, tokens: 7 }], queries: [], since: "2026-12-01", to: "2026-12-02" });
    const now = mergeStore(old, { ingest: [{ date: "2026-12-04", instanceId: P, tokens: 9 }], queries: [], since: "2026-12-04", to: "2026-12-05" });
    expect(storeRows(now).ingest).toEqual(expect.arrayContaining([{ date: "2026-12-01", instanceId: P, tokens: 7 }, { date: "2026-12-04", instanceId: P, tokens: 9 }]));
    expect(pricingGap(now, "2026-12-04", "2026-12-05")).toBe("2026-12-03");
    expect(pricingGap(now, "2026-12-01", "2026-12-02")).toBeNull();
    // A window in November needs only the billed days (from 1 Dec).
    expect(pricingGap(old, "2026-11-28", "2026-12-02")).toBeNull();
    // A fresh read of a day replaces it, never adds to it.
    const again = mergeStore(now, { ingest: [{ date: "2026-12-04", instanceId: P, tokens: 9 }], queries: [], since: "2026-12-04", to: "2026-12-04" });
    expect(again.ingest["2026-12-04"]![P]).toBe(9);
  });

  it("the window is the 7 complete days before the run, in Central (Monday: Monday to Sunday)", () => {
    expect(weekWindow(Date.parse("2026-12-07T12:05:00Z"))).toEqual({ from: "2026-11-30", to: "2026-12-06" });
    // 23:30 Central on Sunday 6 Dec is already Monday in UTC: still the week to Saturday.
    expect(weekWindow(Date.parse("2026-12-07T05:30:00Z"))).toEqual({ from: "2026-11-29", to: "2026-12-05" });
  });
});

describe("the run, end to end against a fake Cloudflare", () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: "acct", CLOUDFLARE_AI_SEARCH_TOKEN: "tok" };
  const instancesBody = { success: true, result: INSTANCES.map((i) => ({ id: i.id, paused: i.paused, metadata: { search_for_agents: { hostname: i.host } } })) };
  const usageBody = (ing: unknown[]) => ({ data: { viewer: { accounts: [{ ing, sem: [{ count: 2, dimensions: { date: "2026-12-05", instanceId: P } }], ft: [] }] } } });
  const ing = [{ sum: { tokens: 6 * M }, dimensions: { date: "2026-12-02", instanceId: P } }];
  const cloudflare = (gql: unknown, list: unknown = instancesBody) => async (url: string) => new Response(JSON.stringify(String(url).includes("/graphql") ? gql : list), { status: 200 });
  const NOW = Date.parse("2026-12-07T12:05:00Z"); // Monday 06:05 Central
  const base = { env, now: NOW, nights: [], sites: [] };

  it("writes one Notices line per site, the week's record and the day store", async () => {
    const sent: { text: string; key: string }[][] = []; const records: unknown[] = []; const stores: unknown[] = [];
    const r = await runWeek({ ...base, fetchImpl: cloudflare(usageBody(ing)), notices: (l: { text: string; key: string }[]) => (sent.push(l), true), record: (x: unknown) => records.push(x), saveStore: (s: unknown) => stores.push(s) });
    expect(r.code).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.map((l) => l.key)).toEqual(["ai-search-week:head:2026-12-06", "ai-search-week:porchandparty901.com:2026-12-06", "ai-search-week:wekeepyouspry.com:2026-12-06"]);
    expect(sent[0]![1]!.text).toBe("porchandparty901.com: 2 searches served, $0.75 this week (6,000,000 tokens re-read); ChatGPT not read for this site.");
    expect(records).toHaveLength(1);
    expect(stores).toHaveLength(1);
    expect(r.out).toContain("OWED 2 site lines");
    expect(r.out).toContain("OUTPUT 2 site lines");
  });

  it("Cloudflare down or refusing is COULDNT-CHECK (exit 75) with a Notices line, never a week of zeros", async () => {
    for (const fetchImpl of [async () => { throw new Error("ENOTFOUND"); }, cloudflare({ data: null, errors: [{ message: "Authentication error" }] }), cloudflare(usageBody(ing), { success: false, errors: [{ message: "denied" }] })]) {
      const sent: { text: string }[][] = [];
      const r = await runWeek({ ...base, fetchImpl, notices: (l: { text: string }[]) => (sent.push(l), true), record: () => { throw new Error("no record on a failed read"); } });
      expect(r.code).toBe(75);
      expect(sent[0]![0]!.text).toMatch(/could not be read from Cloudflare/);
      expect(r.out).toContain("OWED unknown site lines");
      expect(r.out).toContain("OUTPUT 0 site lines");
    }
  });

  it("no usage row at all is NAMED STOP (exit 3) with a Notices line", async () => {
    const sent: { text: string }[][] = [];
    const empty = { data: { viewer: { accounts: [{ ing: [], sem: [], ft: [] }] } } };
    const r = await runWeek({ ...base, fetchImpl: cloudflare(empty), notices: (l: { text: string }[]) => (sent.push(l), true), record: () => {} });
    expect(r.code).toBe(3);
    expect(r.out.join("\n")).toMatch(/NAMED STOP \[NO_USAGE_ROWS\]/);
    expect(r.out).toContain("OWED unknown site lines");
    expect(sent[0]![0]!.text).toMatch(/no weekly numbers this week/);
  });

  it("a Notices line that cannot be written is NAMED STOP [NOTICE_UNWRITTEN] (exit 8), and no record says it went", async () => {
    const records: unknown[] = [];
    const r = await runWeek({ ...base, fetchImpl: cloudflare(usageBody(ing)), notices: () => false, record: (x: unknown) => records.push(x) });
    expect(r.code).toBe(8);
    expect(r.out).toContain("OWED 2 site lines");
    expect(r.out).toContain("OUTPUT 0 site lines");
    expect(records).toHaveLength(0);
  });

  it("in the week of 4 Jan 2027 it adds the totals since 1 Dec for the keep/stop verdict, from the stored days", async () => {
    const store = mergeStore({}, { ingest: [{ date: "2026-12-01", instanceId: P, tokens: 6 * M }], queries: [{ date: "2026-12-01", instanceId: P, count: 3 }], since: "2026-12-01", to: "2026-12-02" });
    const r = await runWeek({ ...base, now: Date.parse("2027-01-04T12:05:00Z"), store, dry: true, fetchImpl: cloudflare({ data: { viewer: { accounts: [{ ing: [{ sum: { tokens: 100 }, dimensions: { date: "2027-01-02", instanceId: P } }], sem: [], ft: [] }] } } }), notices: () => true, record: () => {} });
    expect(r.code).toBe(0);
    // The run reads 4 Dec to 3 Jan (Cloudflare's 31 days); 3 Dec was never read: no totals, never a short sum.
    expect(r.lines.join("\n")).toMatch(/Keep or stop each Search for Agents site: the totals since Dec 1 cannot be given/);
    const full = mergeStore(store, { ingest: [], queries: [], since: "2026-12-03", to: "2026-12-03" });
    const r2 = await runWeek({ ...base, now: Date.parse("2027-01-04T12:05:00Z"), store: full, dry: true, fetchImpl: cloudflare({ data: { viewer: { accounts: [{ ing: [{ sum: { tokens: 100 }, dimensions: { date: "2027-01-02", instanceId: P } }], sem: [], ft: [] }] } } }), notices: () => true, record: () => {} });
    expect(r2.lines).toContain("Keep or stop porchandparty901.com? Since Dec 1: 3 searches served for $0.75, $0.25 a search.");
    expect(r2.lines).toContain("Keep or stop wekeepyouspry.com? Since Dec 1: 0 searches served for $0.00.");
  });
});

describe("the risk watch counts AI Search in her $30 a month", () => {
  it("projected past $25 of usage alerts; under it is fine; the numbers are in the line", () => {
    // 5 Dec 2026's real read: 14.4M so far after 4 days, the 3 sites still on re-read ~158,700 a day: ~$10.26 of
    // AI Search by 31 Dec, plus Workers AI at $2 so far at the same pace ($15.50).
    const over = cloudflareOverageReading({ aiSearchTokens: 14.4 * M, aiSearchRate: 158_700, workersAiCents: 200, daysDone: 4, daysInMonth: 31 });
    expect(over.state).toBe("alert");
    expect(over.line).toMatch(/heading for about \$25\.\d\d past its \$5 plan this month, over the \$25 your \$30 budget leaves/);
    const under = cloudflareOverageReading({ aiSearchTokens: 14.4 * M, aiSearchRate: 100_000, workersAiCents: 4, daysDone: 4, daysInMonth: 31 });
    expect(under.state).toBe("ok");
    expect(under.line).toContain("inside the $25 your $30 budget leaves");
  });

  it("$25.00 exactly is over; a cent under is not", () => {
    // 5M of AI Search is inside the plan: the whole $25.00 is Workers AI, on the month's last day.
    expect(cloudflareOverageReading({ aiSearchTokens: AI_SEARCH_FREE_TOKENS_PER_MONTH, aiSearchRate: 0, workersAiCents: 2500, daysDone: 31, daysInMonth: 31 }).state).toBe("alert");
    expect(cloudflareOverageReading({ aiSearchTokens: AI_SEARCH_FREE_TOKENS_PER_MONTH, aiSearchRate: 0, workersAiCents: 2499, daysDone: 31, daysInMonth: 31 }).state).toBe("ok");
  });

  it("AI Search unread is a stop (the team's fix), never 'inside your budget'; Workers AI unread is said", () => {
    expect(cloudflareOverageReading({ aiSearchTokens: null, aiSearchRate: null, aiSearchWhy: "analytics refused (403)", workersAiCents: 0, daysDone: 4, daysInMonth: 31 }).state).toBe("stop");
    const partial = cloudflareOverageReading({ aiSearchTokens: 1 * M, aiSearchRate: 0, workersAiCents: null, daysDone: 4, daysInMonth: 31 });
    expect(partial.line).toContain("Workers AI not read");
  });

  it("the alert reaches her as a Decide card in the morning email", () => {
    const line = "Cloudflare is heading for about $25.61 past its $5 plan this month, over the $25 your $30 budget leaves: AI Search about $10.27.";
    const plan = planRisk([{ key: "cloudflare-overage", state: "alert", line }]);
    expect(plan.decide).toHaveLength(1);
    expect(plan.decide[0]!.title).toBe("Cloudflare is heading past your $30 this month");
    expect(plan.decide[0]!.body).toContain(line);
    expect(plan.fixes).toHaveLength(0);
  });
});
