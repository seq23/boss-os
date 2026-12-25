/**
 * THE GROWTH SCOREBOARD (Growth Director, 21 Nov 2026). Behaviour, each proven negatively:
 *   - one counting stack: every measure names a Scorecard reader, and the list fails on a stranger;
 *   - outage: a source that fails is stored "not read: <reason>", never 0, and the Worker refuses a
 *     missing number with no reason; a business with nothing read is "no data";
 *   - no visit floor (review 23 Nov 2026): a few visits is still evidence; only an unread channel is held "no data";
 *   - KeepMyProof's no-analytics promise: no visit or tagged-link reader, and its links are never tagged;
 *   - Porch & Party's requests are counted first; paused businesses carry no measure;
 *   - RevenueCat: a key without the overview permission is "not read" naming the key.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scoreboardProblems, activeMeasures, toReading, readingProblems, summarize } from "../src/shared/boss/growth/scoreboard.mjs";
import { numbersLine } from "../src/shared/boss/growth/ledger.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { tagLink } from "../src/shared/boss/growth/taggedLink.mjs";
import { readAll, report, run } from "../scripts/ops/growth-scoreboard.mjs";
import { READERS } from "../scripts/ops/lib/scorecard-readers.mjs";

const manifest = JSON.parse(readFileSync(new URL("../src/shared/boss/scorecard/manifest.json", import.meta.url), "utf8"));
const clone = () => JSON.parse(JSON.stringify(manifest));

describe("the scoreboard list", () => {
  it("is clean, and counts something for each of the six businesses", () => {
    expect(scoreboardProblems(manifest)).toEqual([]);
    const biz = new Set(activeMeasures(manifest).map((m: any) => m.business));
    for (const b of ["porch-and-party", "keepmyproof", "approvalprep", "dream-wedding", "a-player-mode", "peace-be-still"]) expect(biz.has(b)).toBe(true);
  });
  it("refuses a reader that is not one of the Scorecard's (no sixth counting stack)", () => {
    const m = clone(); m.scoreboard.measures[1].reader = "my-own-counter";
    expect(scoreboardProblems(m).join(" ")).toMatch(/not a Scorecard reader/);
  });
  it("counts Porch & Party's requests first", () => {
    const m = clone(); const pnp = m.scoreboard.measures.filter((x: any) => x.business === "porch-and-party");
    m.scoreboard.measures = [...m.scoreboard.measures.filter((x: any) => x.business !== "porch-and-party"), ...pnp];
    expect(scoreboardProblems(m).join(" ")).toMatch(/Porch & Party's requests must be the first/);
  });
  it("measures nothing for a business the business map holds paused, and measures it again when the map says live", () => {
    const m = clone(); m.scoreboard.measures.push({ ...m.scoreboard.measures[1], id: "hwk-x", business: "how-we-know" });
    expect(activeMeasures(m).some((x: any) => x.id === "hwk-x")).toBe(false);
    expect(activeMeasures(manifest).some((x: any) => ["how-we-know", "whisper-almanac"].includes(x.business))).toBe(false);
    const live = JSON.parse(JSON.stringify(BUSINESS_MAP));
    live.businesses.find((b: any) => b.key === "spry").units.find((u: any) => u.key === "how-we-know").status = "live";
    expect(activeMeasures(m, live).some((x: any) => x.id === "hwk-x")).toBe(true);
    const off = JSON.parse(JSON.stringify(BUSINESS_MAP)); off.businesses.find((b: any) => b.key === "porch-and-party").status = "paused";
    expect(activeMeasures(manifest, off).some((x: any) => x.business === "porch-and-party")).toBe(false);
    expect(summarize(manifest, [], [], null, off).find((b: any) => b.key === "porch-and-party")).toMatchObject({ state: "paused" });
  });
  it("is empty → a named stop, never a quiet green", async () => {
    const m = clone(); m.scoreboard.measures = [];
    expect(scoreboardProblems(m).join(" ")).toMatch(/SCOREBOARD_EMPTY/);
    await expect(readAll(m, {} as any, "2026-11-21")).rejects.toThrow(/NAMED STOP/);
  });
});

describe("KeepMyProof promises no analytics", () => {
  it("has no site-visit or tagged-link measure, and the list refuses one", () => {
    const kmp = manifest.scoreboard.measures.filter((m: any) => m.business === "keepmyproof");
    expect(kmp.length).toBeGreaterThan(0);
    // The one d1 reader it may have counts public AI answers (A1, 22 Nov 2026), never a visitor.
    for (const m of kmp) {
      expect(["revenuecat", "gsc", "none", "d1"]).toContain(m.reader);
      if (m.reader === "d1") { expect(m.kind).toBe("answers"); expect(m.params.sql).toMatch(/FROM ai_answer_reads WHERE site = 'keepmyproof\.com'/); }
    }
    const m = clone(); m.scoreboard.measures.push({ id: "kmp-visits", business: "keepmyproof", kind: "visits", channel: "site", language: "en", label: "x", reader: "d1", params: { db: "keepmyproof", sql: "SELECT 1 AS n" } });
    expect(scoreboardProblems(m).join(" ")).toMatch(/promises no analytics/);
  });
  it("never tags a KeepMyProof link, and tags every other site's", () => {
    expect(() => tagLink("https://keepmyproof.com/es/", { source: "threads", medium: "social", campaign: "x" })).toThrow(/NO_TRACKING_PROMISE/);
    expect(() => tagLink("https://www.keepmyproof.com/", { source: "threads", medium: "social", campaign: "x" })).toThrow(/NO_TRACKING_PROMISE/);
    const u = new URL(tagLink("https://porchandparty901.com/request", { source: "instagram", medium: "social", campaign: "christmas-porch" }));
    expect([u.searchParams.get("utm_source"), u.searchParams.get("utm_medium"), u.searchParams.get("utm_campaign")]).toEqual(["instagram", "social", "christmas-porch"]);
    expect(() => tagLink("https://approvalprep.com/", { source: "Threads!", medium: "social", campaign: "x" })).toThrow();
  });
});

describe("outage: a failed source is 'not read', never 0", () => {
  const m = manifest.scoreboard.measures[0];
  it("stores an error as not read with the reason", () => {
    const r = toReading(m, { raw: null, error: "NAMED STOP [D1_QUERY_FAILED] pnp-admin: no such table" }, "2026-11-21");
    expect(r.value).toBeNull();
    expect(r.unread).toBe("not read: pnp-admin: no such table");
  });
  it("the Worker refuses a missing number with no reason, and a stranger measure", () => {
    expect(readingProblems({ day: "2026-11-21", readings: [{ measure: m.id, business: m.business, value: null }] }, manifest).join(" ")).toMatch(/no "not read" reason/);
    expect(readingProblems({ day: "2026-11-21", readings: [{ measure: "nope", value: 1 }] }, manifest).join(" ")).toMatch(/unknown measure/);
    expect(readingProblems({ day: "2026-11-21", readings: [] }, manifest).join(" ")).toMatch(/no readings/);
    expect(readingProblems({ day: "2026-11-21", readings: [{ measure: m.id, business: m.business, value: 1, unread: "a@b.co" }] }, manifest).join(" ")).toMatch(/address/);
  });
  it("a business with nothing read is 'no data'; holds are per channel; a few visits are evidence, never held", () => {
    const pnp = manifest.scoreboard.measures.filter((x: any) => x.business === "porch-and-party");
    const unread = pnp.map((x: any) => toReading(x, { raw: null, error: "NAMED STOP [KEY_MISSING] gone" }, "2026-11-21"));
    expect(summarize(manifest, unread).find((b: any) => b.key === "porch-and-party").state).toBe("no data");
    const thin = pnp.map((x: any) => toReading(x, { raw: x.kind === "visits" ? 3 : 2 }, "2026-11-21"));
    const s = summarize(manifest, thin).find((b: any) => b.key === "porch-and-party");
    expect(s.state).toBe("read");
    expect(s.totals.requests).toBe(2); // the "all" channel is the total, not the sum of channels
    // The old 50-visit floor held this channel "too little data", so every low-traffic decision was "hold".
    expect(s.channels.find((c: any) => c.kind === "visits").hold).toBeNull();
    expect(s.channels.find((c: any) => c.kind === "visits").value).toBe(3);
    expect(s.channels.find((c: any) => c.measure === "pnp-requests").hold).toBeNull();
    // NEGATIVE: visits unread, money read → the visits channel is "no data", never "too little data", and its total is null, never 0.
    const half = pnp.map((x: any) => toReading(x, x.kind === "visits" ? { raw: null, error: "NAMED STOP [GSC_UNREADABLE] no" } : { raw: 3 }, "2026-11-21"));
    const h = summarize(manifest, half).find((b: any) => b.key === "porch-and-party");
    expect(h.channels.find((c: any) => c.kind === "visits").hold).toBe("no data");
    expect(h.totals.visits).toBeNull();
    const none = pnp.map((x: any) => toReading(x, { raw: x.kind === "visits" ? 0 : 2 }, "2026-11-21"));
    expect(summarize(manifest, none).find((b: any) => b.key === "porch-and-party").channels.find((c: any) => c.kind === "visits").hold).toBeNull();
    expect(summarize(manifest, []).find((b: any) => b.key === "how-we-know").state).toBe("paused");
  });
  it("a stopped job's old reading is 'not read: stale', never this week's number", () => {
    const m = manifest.scoreboard.measures[0];
    const old = [toReading(m, { raw: 5 }, "2026-11-14")];
    const row = summarize(manifest, old, [], "2026-11-21").find((b: any) => b.key === "porch-and-party").channels[0];
    expect(row.value).toBeNull();
    expect(row.unread).toBe("not read: stale since 2026-11-14");
    expect(summarize(manifest, old, [], "2026-11-15").find((b: any) => b.key === "porch-and-party").channels[0].value).toBe(5);
  });
});

const NOW = Date.parse("2026-12-22T18:00:00Z");
const HOUR = 3_600_000;
/** One RevenueCat customer as the v2 list returns it: first seen `ago` days before NOW, back `back` ms later. */
const customer = (ago: number, back = 0, country: string | null = "US", os = "26.5 (Build 23F77)") => ({
  object: "customer", id: "x", project_id: "p", first_seen_at: NOW - ago * 24 * HOUR, last_seen_at: NOW - ago * 24 * HOUR + back,
  last_seen_country: country, last_seen_platform: "iOS", last_seen_platform_version: os,
});
const came = () => customer(0, 2 * HOUR);

describe("people counts leave our own test runs out (RevenueCat)", () => {
  const chart = { segments: [{ display_name: "Test Store (Test Store)", is_total: false }, { display_name: "App (App Store)", is_total: false }, { display_name: "Total", is_total: true }],
    summary: { total: { "Test Store (Test Store)": { "New Customers": 2 }, "App (App Store)": { "New Customers": 9 }, Total: { "New Customers": 11 } } } };
  /** pages: each a customer array, or an HTTP status for that page. */
  const rc = (pages: (any[] | number)[], o: { chart?: any; next?: (n: number) => string; limited?: number } = {}) => {
    const asked: string[] = [], waited: number[] = [];
    let limited = o.limited ?? 0;
    const res = (status: number, body: any) => ({ status, ok: status < 300, headers: { get: () => "3" }, json: async () => body });
    return {
      asked, waited, env: { K: "sk" }, now: NOW, sleep: async (ms: number) => { waited.push(ms); },
      fetch: async (url: string) => {
        asked.push(url);
        if (url.endsWith("/projects")) return res(200, { items: [{ id: "p" }] });
        if (url.includes("/charts/")) return o.chart === undefined ? res(403, {}) : res(200, o.chart);
        if (limited-- > 0) return res(429, {});
        const n = Number(new URL(url).searchParams.get("starting_after") ?? 0);
        const page = pages[n]!;
        if (typeof page === "number") return res(page, {});
        return res(200, { items: page, next_page: n + 1 < pages.length ? (o.next?.(n + 1) ?? `https://api.revenuecat.com/v2/projects/p/customers?limit=100&starting_after=${n + 1}`) : null });
      },
    };
  };
  const read = (c: any, metric = "new_customers") => READERS.revenuecat!({ key: "K", metric }, c);

  it("counts an install that came back or is outside the US, across every page, and says what it left out", async () => {
    const c = rc([[customer(1, 25 * HOUR), customer(2, HOUR), customer(3, 0, "ES")], [customer(4), customer(5, HOUR - 1), customer(6, 0, null), customer(40, 25 * HOUR)]], { chart });
    expect(await read(c)).toEqual({ raw: 3, note: "Test runs left out. Counted: back an hour or more later, or outside the US. From our Test Store builds: 2. Could not separate: 1 (one short US visit)." });
    expect(c.asked.find((u) => u.includes("/charts/"))).toContain("segment=first_app_id&aggregate=total&resolution=0&start_date=2026-11-25&end_date=2026-12-22");
  });
  it("a new Simulator or emulator version does not start counting; a person on the same version still counts", async () => {
    const c = rc([[customer(1, 2000, "US", "99.0 (Build 99Z1)"), customer(1, 0, "US", "android40"), customer(1, 2 * HOUR, "US", "26.5 (Build 23F77)")]]);
    expect(await read(c)).toMatchObject({ raw: 1, note: expect.stringContaining("Could not separate: 2") });
  });
  it("nothing but short US visits is 'could not separate', never 0", async () => {
    await expect(read(rc([[customer(1), customer(2)]]))).rejects.toThrow(/COULD_NOT_SEPARATE.*could not separate 2 new installs/);
    await expect(read(rc([[customer(1), customer(2), customer(3)]], { chart }))).rejects.toThrow(/could not separate 1 new installs.*2 more are from our Test Store builds/);
    // All of them were Test Store builds: no one is left over, so 0 is what was read.
    expect(await read(rc([[customer(1), customer(2)]], { chart }))).toMatchObject({ raw: 0, note: expect.stringContaining("From our Test Store builds: 2.") });
  });
  it("the 28 days are today and the 27 before, and active users go by when last seen", async () => {
    const old = customer(60, 59 * 24 * HOUR);
    const edge = { ...customer(27, 2 * HOUR), first_seen_at: Date.parse("2026-11-25T00:00:00Z"), last_seen_at: Date.parse("2026-11-25T02:00:00Z") };
    const before = { ...edge, first_seen_at: edge.first_seen_at - 3 * HOUR, last_seen_at: edge.first_seen_at - 1 };
    expect(await read(rc([[old, edge, before]]))).toMatchObject({ raw: 1 });
    expect(await read(rc([[old, edge, before]]), "active_users")).toMatchObject({ raw: 2 });
    expect(await read(rc([[]]))).toMatchObject({ raw: 0 });
  });
  it("a list cut short is not read, never a lower number", async () => {
    await expect(read(rc([[came()], 500]))).rejects.toThrow(/REVENUECAT_UNREADABLE.*part of a list/);
    await expect(read(rc([[came()]], { limited: 99 }))).rejects.toThrow(/REVENUECAT_UNREADABLE.*429/);
    await expect(read(rc([403]))).rejects.toThrow(/KEY_REFUSED.*customer_information:customers:read/);
    await expect(read(rc([[{ id: "x" }]]))).rejects.toThrow(/REVENUECAT_SHAPE/);
  });
  it("waits out a rate limit, as long as RevenueCat asks", async () => {
    const c = rc([[came()]], { limited: 2 });
    expect(await read(c)).toMatchObject({ raw: 1 });
    expect(c.waited).toEqual([3000, 3000]);
  });
  it("a next page that loops or leaves RevenueCat stops the read, and the key is not sent there", async () => {
    const away = rc([[came()], [came()]], { next: () => "https://elsewhere.example/v2?starting_after=1" });
    await expect(read(away)).rejects.toThrow(/REVENUECAT_SHAPE/);
    expect(away.asked.every((u) => u.startsWith("https://api.revenuecat.com/"))).toBe(true);
    await expect(read(rc([[came()], [came()]], { next: () => "/v2/projects/p/customers?limit=100" }))).rejects.toThrow(/repeats a page/);
  });
  it("an unreadable chart names none of them as ours; they stay 'could not separate'", async () => {
    const c = rc([[came(), customer(1), customer(2)]]);
    expect(await read(c)).toMatchObject({ raw: 1, note: "Test runs left out. Counted: back an hour or more later, or outside the US. Could not separate: 2 (one short US visit)." });
  });
  it("says they are possible people who may be our own phones, on the row and in the report line", () => {
    const manifest = JSON.parse(readFileSync("src/shared/boss/scorecard/manifest.json", "utf8"));
    const rows = manifest.scoreboard.measures.filter((m: any) => m.kind === "installs" && m.reader === "revenuecat");
    expect(rows.length).toBeGreaterThan(0);
    for (const m of rows) expect(m.label).toMatch(/possible new app users, may include our own phones/);
    expect(numbersLine({ totals: { installs: 2 } })).toBe("2 possible new users (may include our own phones)");
    expect(numbersLine({ totals: { installs: 1 } })).toBe("1 possible new user (may include our own phones)");
  });

  // B14: an app that shows RevenueCat money also has a people row, and it names its store id, so an app
  // not yet in a store says so instead of counting test and review devices.
  it("A Player Mode has a new-user row read from the same RevenueCat project as its money", () => {
    const at = (id: string) => manifest.scoreboard.measures.find((x: any) => x.id === id);
    expect(at("apm-new-users")).toMatchObject({ business: "a-player-mode", kind: "installs", params: { metric: "new_customers", key: at("apm-app-money").params.key, storeId: "com.aplayermode.app" } });
    for (const m of manifest.scoreboard.measures.filter((x: any) => x.reader === "revenuecat" && x.kind === "installs")) expect(m.params.storeId).toBeTruthy();
  });

  it("a reading stored before this is never shown, compared or summed as people; money is as it was", () => {
    const m = manifest.scoreboard.measures.find((x: any) => x.id === "pbs-new-users");
    const money = manifest.scoreboard.measures.find((x: any) => x.reader === "revenuecat" && x.params.metric === "revenue");
    const old = [toReading(m, { raw: 296 }, "2026-12-21"), toReading(money, { raw: 12 }, "2026-12-21")];
    const row = (latest: any[], before: any[], id: string) => summarize(manifest, latest, before, "2026-12-21").flatMap((b: any) => b.channels).find((c: any) => c.measure === id);
    expect(row(old, old, "pbs-new-users")).toMatchObject({ value: null, before: null, unread: "not read: counted before our own test runs were left out" });
    expect(row(old, old, money.id)).toMatchObject({ value: 12, before: 12, note: null });
    const now = [toReading(m, { raw: 2, note: "Test runs left out. Could not separate: 6." }, "2026-12-21")];
    expect(row(now, old, "pbs-new-users")).toMatchObject({ value: 2, before: null, unread: null, note: "Test runs left out. Could not separate: 6." });
  });
});

describe("the RevenueCat reader", () => {
  const ctx = (overview: { status: number; body: any }) => ({
    env: { K: "sk" }, now: Date.now(),
    fetch: async (url: string) => ({
      status: url.endsWith("/projects") ? 200 : overview.status,
      ok: url.endsWith("/projects") ? true : overview.status < 300,
      json: async () => (url.endsWith("/projects") ? { items: [{ id: "proj1" }] } : overview.body),
    }),
  });
  it("reads one overview number", async () => {
    expect(await READERS.revenuecat!({ key: "K", metric: "revenue" }, ctx({ status: 200, body: { metrics: [{ id: "revenue", value: 12.5 }] } }))).toEqual({ raw: 12.5 });
  });
  it("a key without the permission throws a named stop naming the key", async () => {
    await expect(READERS.revenuecat!({ key: "K", metric: "revenue" }, ctx({ status: 403, body: {} }))).rejects.toThrow(/KEY_REFUSED.*K lacks/);
  });
  it("a missing key is KEY_MISSING", async () => {
    await expect(READERS.revenuecat!({ key: "NOPE", metric: "revenue" }, ctx({ status: 200, body: {} }))).rejects.toThrow(/KEY_MISSING/);
  });
  // 23 Nov 2026: KeepMyProof's 39 "new users" were test and review devices while it sat in App Review.
  const store = (apple: number | null, play: number | null) => ({
    env: { K: "sk" }, now: Date.now(),
    fetch: async (url: string) => {
      if (url.includes("itunes.apple.com")) {
        if (apple === null) throw new Error("offline");
        return { ok: true, status: 200, json: async () => ({ resultCount: apple }) };
      }
      if (url.includes("play.google.com")) {
        if (play === null) throw new Error("offline");
        return { ok: play === 200, status: play, json: async () => ({}) };
      }
      if (url.includes("/customers?")) return { ok: true, status: 200, json: async () => ({ items: Array.from({ length: 39 }, () => came()), next_page: null }) };
      return { ok: true, status: 200, json: async () => ({ items: [{ id: "p" }] }) };
    },
  });
  const people = { key: "K", metric: "new_customers", storeId: "com.example.app" };
  it("an app in neither store has no people yet: NOT_IN_STORE, never 39 users", async () => {
    await expect(READERS.revenuecat!(people, store(0, 404))).rejects.toThrow(/NOT_IN_STORE/);
  });
  it("an app live in either store is counted", async () => {
    expect(await READERS.revenuecat!(people, store(1, 404))).toMatchObject({ raw: 39 });
    expect(await READERS.revenuecat!(people, store(0, 200))).toMatchObject({ raw: 39 });
  });
  it("a store that cannot be read is 'couldn't check', never counted", async () => {
    await expect(READERS.revenuecat!(people, store(null, null))).rejects.toThrow(/STORE_UNREADABLE/);
    await expect(READERS.revenuecat!(people, store(0, 503))).rejects.toThrow(/STORE_UNREADABLE/);
  });
  it("money is never gated on the store (sandbox is already out of it)", async () => {
    const c = store(0, 404);
    const f = c.fetch;
    c.fetch = async (u: string) => (u.endsWith("/overview") ? { ok: true, status: 200, json: async () => ({ metrics: [{ id: "revenue", value: 0 }] }) } : f(u)) as any;
    expect(await READERS.revenuecat!({ ...people, metric: "revenue" }, c)).toEqual({ raw: 0 });
  });
  it("every RevenueCat people count names its store id", () => {
    const rc = manifest.scoreboard.measures.filter((m: any) => m.reader === "revenuecat" && ["new_customers", "active_users"].includes(m.params.metric));
    expect(rc.length).toBeGreaterThan(0);
    for (const m of rc) expect(m.params.storeId, m.id).toMatch(/^[a-z0-9]+(\.[a-z0-9]+)+$/);
  });
});

describe("a number nothing can report is neither done nor failed", () => {
  const res = (body: any) => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => body });
  /** A store listing, one project, two short US visits (test runs or people: it cannot tell), an empty overview. */
  const ctx = () => ({
    env: Object.fromEntries(["", "KMP_", "AP_", "DW_", "PBS_"].map((b) => [`REVENUECAT_${b}V2_SECRET_KEY`, "sk"])), now: NOW,
    fetch: async (url: string) => {
      if (url.startsWith("https://itunes.apple.com/")) return res({ resultCount: 1 });
      if (url.endsWith("/projects")) return res({ items: [{ id: "p" }] });
      if (url.endsWith("/metrics/overview")) return res({ metrics: [] });
      if (url.includes("/customers?")) return res({ items: [customer(1), customer(2)], next_page: null });
      throw new Error("not in this test");
    },
  });

  it("is left out of OWED and said as 'cannot report'; a failed read stays owed", async () => {
    const r = await run({ dry: true, now: NOW, ctx: ctx() });
    expect([...r.cannot.keys()]).toEqual(expect.arrayContaining(["apm-new-users", "kmp-new-users", "kmp-heard"]));
    expect(r.cannot.has("kmp-subscriptions")).toBe(false);
    const said: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: string) => { said.push(line); });
    report(r);
    spy.mockRestore();
    const lines = said.join("\n");
    expect(lines).toContain("a-player-mode · apm-new-users: cannot report: could not separate 2 new installs from our test runs");
    expect(lines).toContain(`OWED ${activeMeasures(manifest).length - r.cannot.size} growth readings`);
    expect(lines).toContain(`OUTPUT ${r.read} growth readings (${r.unread - r.cannot.size} not read, ${r.cannot.size} cannot be reported)`);
    expect(r.owed).toBeGreaterThan(r.read);
  });
});

describe("a scoreboard run that stops", () => {
  it("owes an unknown number and did none, never nothing owed", () => {
    const dir = mkdtempSync(join(tmpdir(), "scoreboard-stop-"));
    for (const name of ["gh", "git"]) writeFileSync(join(dir, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    // No network: every fetch fails. No passcode: the run stops before it could record anything.
    const offline = "data:text/javascript,globalThis.fetch=async()=>{throw new Error('offline')}";
    const r = spawnSync(process.execPath, ["--import", offline, "scripts/ops/growth-scoreboard.mjs"], {
      encoding: "utf8", timeout: 60_000, env: { PATH: `${dir}:${process.env.PATH}`, HOME: dir },
    });
    expect(r.status, r.stderr).toBe(3);
    expect(r.stdout.split("\n").filter((l) => /^(OWED|OUTPUT|NOTHING OWED)/.test(l))).toEqual(["OWED unknown growth readings", "OUTPUT 0 growth readings"]);
  });
});
