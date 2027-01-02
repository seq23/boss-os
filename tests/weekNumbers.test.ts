/**
 * Monday's growth table in the morning email (1 Jan 2027): the real gather over fake sources (every
 * number invented), each source down alone, stale data, the week edges and the clock change, and that
 * no other day adds anything.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error plain .mjs
import { headline, plannedRows, ROWS, weekSection, weekWindows } from "../src/shared/boss/growth/weekNumbers.mjs";
// @ts-expect-error plain .mjs
import { gatherWeekNumbers, weekNumbersFor, d1WeeksSql } from "../scripts/ops/lib/week-numbers.mjs";
import { buildDay } from "../scripts/ops/your-day.mjs";

const MANIFEST = JSON.parse(readFileSync("src/shared/boss/scorecard/manifest.json", "utf8"));
const MONDAY = Date.parse("2027-01-04T13:00:00Z"); // 07:00 Central
const TUESDAY = Date.parse("2027-01-05T13:00:00Z");
const planned: any[] = plannedRows(MANIFEST);
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

const env = {
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_API_TOKEN: "cf",
  GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "a@example.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  ...Object.fromEntries(planned.filter((r) => r.reader === "revenuecat").map((r) => [r.params.key, `rc_${r.params.key}`])),
};

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10));
const at = (iso: string) => Date.parse(iso);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

type Down = "d1" | "google" | "searchQuery" | "cloudflareAnalytics" | "revenuecat" | "salesChart" | "stores" | "lastGood" | "everything";
type Opts = { down?: Down; d1?: (sql: string) => { a: number; b: number; c: number }; customers?: any[]; gsc?: { rows: any[]; metadata?: any }; chart?: (v: any[]) => any[]; hang?: string; seen?: string[] };

const CUSTOMERS = [
  { first_seen_at: at("2026-12-22T15:00:00Z"), last_seen_at: at("2026-12-23T15:00:00Z"), last_seen_country: "US" },
  { first_seen_at: at("2026-12-29T15:00:00Z"), last_seen_at: at("2026-12-30T15:00:00Z"), last_seen_country: "US" },
  { first_seen_at: at("2026-12-30T15:00:00Z"), last_seen_at: at("2026-12-30T15:00:00Z"), last_seen_country: "CA" },
];
const GSC_ROWS = [{ keys: ["2026-12-19"], clicks: 2 }, { keys: ["2026-12-25"], clicks: 3 }, { keys: ["2026-12-26"], clicks: 7 }, { keys: ["2027-01-01"], clicks: 4 }];

function sources(o: Opts = {}) {
  return async (input: any, init: any = {}): Promise<Response> => {
    const url = String(input);
    o.seen?.push(url);
    const down = (k: Down) => o.down === k || o.down === "everything";
    if (o.down === "everything") throw new Error("no network");
    if (o.hang && url.includes(o.hang)) return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal.reason)));
    const body = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
    if (url.includes("/d1/database?")) return json({ success: true, result: [...new Set([...planned.map((r) => r.params.db).filter(Boolean), "boss-os"])].map((name) => ({ name, uuid: `id-${name}` })) });
    if (url.includes("/d1/database/")) {
      if (body.sql.includes("growth_readings")) {
        if (down("lastGood")) return json({ success: false }, 500);
        return json({ success: true, result: [{ results: planned.map((r: any) => ({ measure: r.id, day: "2027-01-01" })) }] });
      }
      if (down("d1")) return json({ success: false, errors: [{ message: "boom" }] }, 500);
      return json({ success: true, result: [{ results: [o.d1?.(body.sql) ?? { a: 12, b: 9, c: 2 }] }] });
    }
    if (url.includes("oauth2.googleapis.com")) return down("google") ? json({}, 400) : json({ access_token: "t" });
    if (url.endsWith("/webmasters/v3/sites")) return json({ siteEntry: planned.flatMap((r: any) => (r.reader === "gsc" ? r.params.sites : [])).map((d: string) => ({ siteUrl: `sc-domain:${d}` })) });
    if (url.includes("/searchAnalytics/query")) return down("searchQuery") ? json({}, 500) : json(o.gsc ?? { rows: GSC_ROWS });
    if (url.includes("/rum/site_info/")) return json({ success: true, result: [{ site_tag: "tag", host: "wekeepyouspry.com" }] });
    if (url.endsWith("/client/v4/graphql")) {
      if (down("cloudflareAnalytics")) return json({}, 500);
      const since = body.variables.f.AND[0].datetime_geq;
      return json({ data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: [{ count: since === "2026-12-28T06:00:00.000Z" ? 6 : 1 }] }] } } });
    }
    if (url.includes("itunes.apple.com")) return down("stores") ? json({}, 500) : json({ resultCount: 1 });
    if (url.includes("play.google.com")) return new Response("", { status: 500 });
    if (url.includes("api.revenuecat.com")) {
      if (down("revenuecat")) return json({}, 500);
      if (url.endsWith("/v2/projects")) return json({ items: [{ id: "p1" }] });
      if (url.includes("/customers?")) return json({ items: o.customers ?? CUSTOMERS, next_page: null });
      if (url.includes("/charts/revenue")) {
        if (down("salesChart")) return json({}, 403);
        const values = days("2026-12-21", 14).flatMap((d) => [0, 1].map((measure) => ({ cohort: at(d) / 1000, measure, value: measure ? (d >= "2026-12-28" ? 2 : 1) : 999, incomplete: false })));
        return json({ measures: [{ display_name: "Revenue" }, { display_name: "Transactions" }], values: o.chart?.(values) ?? values });
      }
    }
    throw new Error(`unexpected ${url}`);
  };
}

const gather = (o: Opts = {}, extra: Record<string, unknown> = {}) => gatherWeekNumbers({ env, now: MONDAY, fetchImpl: sources(o) as any, manifest: MANIFEST, ...extra });
const row = (r: any, id: string): any => r.rows.find((x: any) => x.id === id);
const ofReader = (reader: string, also: (r: any) => boolean = () => true) => planned.filter((r: any) => r.reader === reader && also(r)).map((r: any) => r.id);
const unreadIds = (r: any) => r.rows.filter((x: any) => x.unread).map((x: any) => x.id).sort();
const text = (r: any) => JSON.stringify(weekSection(r));

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("the week edges", () => {
  it("are Central midnights, Monday to Monday, and search ends three days back", () => {
    const w = weekWindows(MONDAY);
    expect(w.edges).toEqual(["2026-12-21", "2026-12-28", "2027-01-04"]);
    expect(w.instants.map((t: number) => new Date(t).toISOString())).toEqual(["2026-12-21T06:00:00.000Z", "2026-12-28T06:00:00.000Z", "2027-01-04T06:00:00.000Z"]);
    expect(w.search).toEqual({ prevStart: "2026-12-19", start: "2026-12-26", end: "2027-01-01" });
  });
  it("keep seven days across the clock change", () => {
    const w = weekWindows(Date.parse("2026-11-02T13:00:00Z"));
    expect(w.instants.map((t: number) => new Date(t).toISOString())).toEqual(["2026-10-19T05:00:00.000Z", "2026-10-26T05:00:00.000Z", "2026-11-02T06:00:00.000Z"]);
  });
  it("cut a database query at instants, and a date column at dates", () => {
    const w = weekWindows(MONDAY);
    const sql = (id: string) => d1WeeksSql(planned.find((r: any) => r.id === id), w);
    expect(sql("pnp-requests")).toContain("'2026-12-28 06:00:00'");
    expect(sql("pnp-requests")).not.toContain(":since");
    expect(sql("pnp-money")).toContain("'2026-12-28 00:00:00'");
    expect(sql("pnp-money")).not.toContain("06:00:00");
  });
});

describe("every source answering", () => {
  it("gives each week's own number", async () => {
    const r = await gather();
    expect(unreadIds(r)).toEqual([]);
    expect(row(r, "pnp-requests")).toMatchObject({ now: 7, before: 3 });
    expect(row(r, "pnp-search")).toMatchObject({ now: 11, before: 5 });
    expect(row(r, "wkys-requests")).toMatchObject({ now: 6, before: 1 });
    expect(row(r, "kmp-new-users")).toMatchObject({ now: 2, before: 1 });
    expect(row(r, "kmp-money")).toMatchObject({ now: 14, before: 7 });
  });
  it("leaves paused businesses out", () => {
    // The same list with one measure moved to a paused business: that row must drop.
    const moved = structuredClone(MANIFEST);
    moved.scoreboard.measures.find((m: any) => m.id === "pnp-requests").business = "how-we-know";
    expect(plannedRows(moved).map((r: any) => r.id)).toEqual(planned.map((r: any) => r.id).filter((id: string) => id !== "pnp-requests"));
  });
  it("counts a person first seen on the Monday midnight in last week only", async () => {
    const edge = at("2026-12-28T06:00:00Z");
    const r = await gather({ customers: [{ first_seen_at: edge, last_seen_at: edge + 7_200_000 }, { first_seen_at: at("2027-01-04T06:00:00Z"), last_seen_at: at("2027-01-04T09:00:00Z") }] });
    expect(row(r, "kmp-new-users")).toMatchObject({ now: 1, before: 0 });
  });
  it("says unsure, never 0, when the only installs could be our own tests", async () => {
    const r = await gather({ customers: [{ first_seen_at: at("2026-12-29T15:00:00Z"), last_seen_at: at("2026-12-29T15:00:00Z"), last_seen_country: "US" }] });
    expect(row(r, "kmp-new-users")).toMatchObject({ unsureNow: true, unsureBefore: false });
    expect(weekSection(r)!.rows!.data.find((d: any) => d.what === "KeepMyProof new app users")).toMatchObject({ now: "unsure", before: "0" });
    expect(weekSection(r)!.note).not.toContain("new app users");
  });
});

describe("each source down alone: the rest is read and that cell says not read", () => {
  const cases: [Down, string[]][] = [
    ["d1", ofReader("d1")],
    ["google", ofReader("gsc")],
    ["searchQuery", ofReader("gsc")],
    ["cloudflareAnalytics", ofReader("leads")],
    ["revenuecat", ofReader("revenuecat")],
    ["salesChart", ofReader("revenuecat", (r) => r.sales)],
    ["stores", ofReader("revenuecat", (r) => r.params.storeId && !r.sales)],
  ];
  it.each(cases)("%s", async (down, ids) => {
    expect(ids.length).toBeGreaterThan(0);
    const r = await gather({ down });
    const unread = unreadIds(r);
    for (const id of ids) expect(unread).toContain(id);
    if (down !== "stores") expect(unread).toEqual([...ids].sort());
    const section = weekSection(r)!;
    for (const id of unread) {
      const x = row(r, id);
      expect(x.now).toBeUndefined();
      const shown = section.rows!.data.find((d: any) => d.what === `${x.name} ${x.label}`);
      expect(shown.now).toMatch(/^not read/);
      expect(shown.before).toBe("not read");
    }
  });

  it("shows the last good date from the daily growth reading, and none where there is no reading of its own", async () => {
    const r = await gather({ down: "d1" });
    expect(row(r, "pnp-requests").lastGood).toBe("2027-01-01");
    expect(weekSection(r)!.rows!.data.find((d: any) => d.what === "Porch & Party booking requests").now).toBe("not read, last good 1 Jan");
    // A key that may not read a week's sales never has: the money reading's date is not this number's.
    expect(row(await gather({ down: "salesChart" }), "kmp-money").lastGood).toBeNull();
    const none = await gather({ down: "d1" }, {});
    expect(none.rows.length).toBe(planned.length);
    const nolast = await gather({ down: "lastGood" });
    expect(unreadIds(nolast)).toEqual([]);
  });

  it("a source that hangs is given up on, and the rest is read", async () => {
    const r = await gather({ hang: "/client/v4/graphql" }, { callMs: 50 });
    expect(unreadIds(r)).toEqual(ofReader("leads"));
    const slow = await gather({ hang: "/client/v4/graphql" }, { callMs: 20_000, rowMs: 300 });
    expect(unreadIds(slow)).toEqual(ofReader("leads"));
  });

  it("with no network at all, the section still builds and holds no number", async () => {
    const r = await gather({ down: "everything" });
    expect(unreadIds(r).length).toBe(planned.length);
    const section = weekSection(r)!;
    expect(section.note).toBe("No growth number could be compared this morning.");
    for (const d of section.rows!.data) expect(`${d.now} ${d.before}`).toMatch(/^not read/);
  });
});

describe("stale data is never shown as this week's", () => {
  it("search days Google has not finished", async () => {
    for (const metadata of [{ firstIncompleteDate: "2027-01-01" }, { first_incomplete_date: "2026-12-30" }]) {
      const r = await gather({ gsc: { rows: GSC_ROWS, metadata } });
      expect(unreadIds(r)).toEqual(ofReader("gsc").sort());
      expect(text(r)).toContain("the source has not finished those days");
    }
    expect(unreadIds(await gather({ gsc: { rows: GSC_ROWS, metadata: { firstIncompleteDate: "2027-01-02" } } }))).toEqual([]);
  });
  it("a sales chart with a day missing or unfinished", async () => {
    const chartCases = [(v: any[]) => v.filter((x) => x.cohort !== at("2027-01-03") / 1000), (v: any[]) => v.map((x) => (x.cohort === at("2027-01-03") / 1000 ? { ...x, incomplete: true } : x))];
    for (const chart of chartCases) {
      const r = await gather({ chart });
      expect(unreadIds(r)).toEqual(ofReader("revenuecat", (x) => x.sales).sort());
    }
  });
});

describe("the words", () => {
  const w = weekWindows(MONDAY);
  const mk = (label: string, now: number, before: number, money = false) => ({ id: label, name: "Synthetic", label, now, before, money });
  it("names the move least likely to be chance, and a money change beside it", () => {
    expect(headline([mk("clicks", 230, 200), mk("requests", 8, 1)])).toBe("Biggest move: Synthetic requests, up from 1 to 8.");
    expect(headline([mk("requests", 1, 8), mk("money in", 250.5, 100, true)])).toBe("Biggest move: Synthetic requests, down from 8 to 1. Money: Synthetic money in, up from $100 to $250.50.");
    expect(headline([mk("requests", 3, 3)])).toBe("Nothing moved: every number matches the week before.");
    expect(headline([mk("requests", 3, 3), { ...mk("clicks", 0, 0), unread: "x" }])).toBe("No change in the numbers that were read.");
  });
  it("says a week with more refunds than payments with the minus before the dollar, in the headline and the table", () => {
    const week = mk("money in, less refunds", -30, 100, true);
    expect(headline([week])).toBe("Biggest move: Synthetic money in, less refunds, down from $100 to -$30.");
    const section = JSON.stringify(weekSection({ windows: w, rows: [week] }));
    expect(section).toContain("-$30");
    expect(section).not.toContain("$-30");
    expect(weekSection({ windows: w, rows: [week] })!.rows!.data).toEqual([expect.objectContaining({ now: "-$30", before: "$100" })]);
    // The Monday row is named the same way as the Growth page: her own weekly Porch & Party email counts payments before refunds.
    expect(ROWS.find((r: any) => r.id === "pnp-money")!.label).toBe("money in, less refunds");
  });
  it("a business with no data is one line, not a wall of zeros", () => {
    const section = weekSection({ windows: w, rows: [mk("requests", 0, 0), mk("clicks", 0, 0)] })!;
    expect(section.rows).toBeNull();
    expect(section.items[0].text).toBe("0 both weeks: Synthetic requests; Synthetic clicks.");
    expect(section.items.at(-1)!.text).toContain("Weeks are Mon 28 Dec to Sun 3 Jan. Search clicks are Sat 26 Dec to Fri 1 Jan");
  });
});

describe("the morning email", () => {
  const data = { diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, morning: {} };

  it("carries the table on a Monday", async () => {
    const out = buildDay({ ...data, weekNumbers: await gather() } as any, MONDAY);
    expect(out.text).toContain("Growth: last week against the week before");
    expect(out.text).toContain("Porch & Party booking requests");
    expect(out.text).toContain("Biggest move:");
  });
  it("adds nothing on a Tuesday, and reads nothing", async () => {
    const result = await gather();
    expect(buildDay({ ...data, weekNumbers: result } as any, TUESDAY).text).not.toContain("Growth: last week");
    const read = vi.fn();
    expect(await weekNumbersFor(false, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
  it("still goes, and says so, when the gather itself breaks", async () => {
    const result = await weekNumbersFor(true, async () => { throw new Error("synthetic"); });
    expect(result).toEqual({ failed: true });
    expect(buildDay({ ...data, weekNumbers: result } as any, MONDAY).text).toContain("Not read: the growth numbers could not be gathered this morning.");
  });
});
