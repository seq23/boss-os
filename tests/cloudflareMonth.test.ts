/**
 * Her $30 Cloudflare month (her ruling 1 Jan 2027): every per-use charge on both accounts in one total, one line,
 * one stop. Every reading here is invented. The stop itself (Boss OS's ledger) is in tests/boss/modelLedger.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { cloudflareMonthReading, cloudflareIncludedUse, cloudflareUsageReading, planRisk, readCloudflareUsage, settledTitles, CLOUDFLARE_CARD_TITLE } from "../scripts/ops/risk-watch.mjs";
import { addCloudflareAccounts, priceCloudflareAccount, readCloudflareMonth, type CloudflareRows } from "../scripts/ops/lib/cloudflare-month.mjs";
import { CLOUDFLARE_OVERAGE_CAP_CENTS, cloudflareCycle } from "../src/shared/models/ledger.mjs";

// 12 Jan to 11 Feb 2027: 31 days, 10 complete before today, 20 still to come.
const CYCLE = cloudflareCycle(Date.parse("2027-01-22T12:00:00Z"));
// The bill month's last day: nothing left to project, so used and projected are the same.
const LAST_DAY = cloudflareCycle(Date.parse("2027-02-11T12:00:00Z"));
const DAY = LAST_DAY.today;
const GIB = 2 ** 30;

const row = (values: Record<string, unknown>, dimensions: Record<string, unknown> = {}) => ({ dimensions: { date: DAY, ...dimensions }, ...values });
const sum = (values: Record<string, number>, dimensions = {}) => row({ sum: values }, dimensions);
const max = (values: Record<string, number>, dimensions = {}) => row({ max: values }, dimensions);

/** An Images row as Cloudflare answers it: no dimensions, the count since the 1st of the calendar month. */
const image = (date: string, transformations: number) => ({ date, transformations });

/** Every dataset, nothing used. */
const NOTHING: CloudflareRows = Object.fromEntries(["workers", "pages", "ai", "aisTokens", "aisImages", "aisSemantic", "aisFulltext", "aisStore", "r2Ops", "r2Store", "containers", "doCalls", "doUse", "doSqlStore", "doKvStore", "d1", "d1Store", "kv", "kvStore", "queues", "vectorQueries", "vectorStore", "browser", "images"].map((k) => [k, []]));
const rowsWith = (over: CloudflareRows): CloudflareRows => ({ ...NOTHING, ...over });
const doUse = (values: Record<string, number> = {}) => sum({ duration: 0, inboundWebsocketMsgCount: 0, rowsRead: 0, rowsWritten: 0, storageReadUnits: 0, storageWriteUnits: 0, storageDeletes: 0, ...values });
const op = (actionType: string, requests: number) => sum({ requests }, { actionType, storageClass: "Standard" });
// A storage row on one day of a 31-day month: `gbMonths` is what that one day adds up to.
const bytes = (gbMonths: number) => 31 * gbMonths * 1e9;

/** One day of use past every included amount, on one account. */
const EVERYTHING = rowsWith({
  workers: [sum({ requests: 12e6, cpuTimeUs: 35e9 })],
  pages: [sum({ requests: 1e6 })],
  ai: [sum({ totalNeurons: 110_000 })],
  aisTokens: [sum({ tokens: 15e6 }, { instanceId: "invented" })],
  aisImages: [sum({ tokens: 2e6 })],
  aisSemantic: [row({ count: 3000 })],
  aisFulltext: [row({ count: 3000 })],
  aisStore: [max({ bytes: bytes(12) }, { instanceId: "invented" })],
  r2Ops: [op("PutObject", 3e6), op("GetObject", 12e6), op("DeleteObject", 5e6)],
  r2Store: [max({ payloadSize: bytes(15), metadataSize: 0 }, { bucketName: "invented", storageClass: "Standard" })],
  containers: [sum({ allocatedMemory: (25 * 3600 + 40_000) * GIB, cpuTimeSec: 375 * 60 + 5000, allocatedDisk: (200 * 3600 + 1e6) * 1e9, txBytes: 510e9 })],
  doCalls: [sum({ requests: 2e6 })],
  doUse: [doUse({ duration: 480_000, inboundWebsocketMsgCount: 20e6, rowsRead: 26e9, rowsWritten: 51e6, storageReadUnits: 2e6, storageWriteUnits: 2e6, storageDeletes: 2e6 })],
  doSqlStore: [max({ storedBytes: bytes(6) }, { namespaceId: "invented" })],
  doKvStore: [max({ storedBytes: bytes(1) })],
  d1: [sum({ rowsRead: 26e9, rowsWritten: 51e6 })],
  d1Store: [max({ databaseSizeBytes: bytes(7) }, { databaseId: "invented" })],
  kv: [sum({ requests: 11e6 }, { actionType: "read" }), sum({ requests: 2e6 }, { actionType: "write" })],
  kvStore: [max({ byteCount: bytes(2) }, { namespaceId: "invented" })],
  queues: [sum({ billableOperations: 3e6 })],
  vectorQueries: [sum({ queriedVectorDimensions: 150e6 })],
  vectorStore: [max({ storedVectorDimensions: 31 * 210e6 }, { indexName: "invented" })],
  browser: [sum({ totalSessionDurationMs: 20 * 3_600_000 })],
  images: [image(DAY, 9000)],
});

/** What each of those costs past what Cloudflare includes, in cents, worked by hand from the pricing pages. */
const BY_HAND: Record<string, number> = {
  "Workers requests and CPU": 90 + 10, // 3M requests past 10M at 30c; 5M CPU ms past 30M at 2c
  "Workers AI": 110, // 100,000 neurons past the day's 10,000
  "AI Search": 750 + 100 + 150 + 20 + 400, // 10M tokens past 5M; 2M image tokens; 2,000 semantic and 2,000 full-text; 2 GB past 10
  "R2 files": 900 + 72 + 9.25, // class A, class B, 5 GB-months past 10; deletes are free
  Containers: 10 + 10 + 7 + 50, // memory, CPU, disk, 10 GB of egress
  "Durable Objects": 30 + 100 + 100 + 100 + 20 + 100 + 100 + 40, // requests+sockets, duration, rows, storage units, 2 GB past 5
  D1: 100 + 100 + 150,
  KV: 50 + 500 + 50,
  Queues: 80,
  Vectorize: 100 + 10,
  "Browser Rendering": 90,
  Images: 200,
};

describe("one month of every per-use charge", () => {
  it("each product is priced past its included amount, and all of them are in the one total", () => {
    const priced = priceCloudflareAccount(EVERYTHING, LAST_DAY);
    expect(priced.unread).toEqual([]);
    expect(Object.keys(priced.byProduct).sort()).toEqual(Object.keys(BY_HAND).sort());
    for (const [label, cents] of Object.entries(BY_HAND)) expect(priced.byProduct[label]!.usedCents, label).toBeCloseTo(cents, 6);
    const month = addCloudflareAccounts({ main: priced, cf2: priceCloudflareAccount(rowsWith({ ai: [sum({ totalNeurons: 20_000 })] }), LAST_DAY) });
    const total = Object.values(BY_HAND).reduce((a, b) => a + b, 0) + 11;
    expect(month.usedCents).toBeCloseTo(total, 6);
    expect(month.projectedCents).toBeCloseTo(total, 6);
    expect(month.byProduct["Workers AI"]!.usedCents).toBeCloseTo(121, 6);
  });

  it("an included amount used up exactly costs nothing", () => {
    const priced = priceCloudflareAccount(rowsWith({
      workers: [sum({ requests: 10e6, cpuTimeUs: 30e9 })],
      ai: [sum({ totalNeurons: 10_000 }), sum({ totalNeurons: 10_000 }, { date: "2027-01-16" })],
      aisTokens: [sum({ tokens: 5e6 }, { instanceId: "invented" })],
      aisSemantic: [row({ count: 1000 })],
      r2Ops: [op("PutObject", 1e6), op("GetObject", 10e6)],
      r2Store: [max({ payloadSize: bytes(10), metadataSize: 0 }, { bucketName: "invented", storageClass: "Standard" })],
      containers: [sum({ allocatedMemory: 25 * 3600 * GIB, cpuTimeSec: 375 * 60, allocatedDisk: 200 * 3600 * 1e9, txBytes: 500e9 })],
      doCalls: [sum({ requests: 1e6 })], doUse: [doUse({ duration: 400_000 })],
      d1: [sum({ rowsRead: 25e9, rowsWritten: 50e6 })],
      d1Store: [max({ databaseSizeBytes: bytes(5) }, { databaseId: "invented" })],
      queues: [sum({ billableOperations: 1e6 })],
      browser: [sum({ totalSessionDurationMs: 10 * 3_600_000 })],
      images: [image(DAY, 5000)],
    }), LAST_DAY);
    for (const [label, c] of Object.entries(priced.byProduct)) expect(c.usedCents, label).toBeCloseTo(0, 6);
  });

  it("the month's end is the complete days' pace; today's part day is not averaged", () => {
    const today = sum({ totalNeurons: 1_010_000 }, { date: CYCLE.today });
    const before = Array.from({ length: 10 }, (_, i) => sum({ totalNeurons: 110_000 }, { date: `2027-01-${12 + i}` }));
    const c = priceCloudflareAccount(rowsWith({ ai: [...before, today] }), CYCLE).byProduct["Workers AI"]!;
    expect(c.usedCents).toBeCloseTo(10 * 110 + 1100, 6);
    expect(c.projectedCents).toBeCloseTo(10 * 110 + 1100 + 20 * 110, 6);
  });

  it("storage put up late in the month is not counted for the days before it existed", () => {
    const stored = (date: string) => max({ payloadSize: 62e9, metadataSize: 0 }, { date, bucketName: "invented", storageClass: "Standard" });
    // 20 and 21 Jan, nothing yet for today: 4 GB-months so far, 46 by the month's end (36 past the included 10).
    const before = priceCloudflareAccount(rowsWith({ r2Store: [stored("2027-01-20"), stored("2027-01-21")] }), CYCLE).byProduct["R2 files"]!;
    expect(before.usedCents).toBe(0);
    expect(before.projectedCents).toBeCloseTo(36 * 1.85, 6);
    const withToday = priceCloudflareAccount(rowsWith({ r2Store: [stored("2027-01-20"), stored("2027-01-21"), stored(CYCLE.today)] }), CYCLE).byProduct["R2 files"]!;
    expect(withToday.projectedCents).toBeCloseTo(36 * 1.85, 6);
  });

  it("Images is priced per calendar month: two months inside one bill month are never added together", () => {
    const apart = priceCloudflareAccount(rowsWith({ images: [image("2027-01-31", 4000), image("2027-02-05", 4000)] }), LAST_DAY).byProduct["Images"]!;
    expect(apart).toEqual({ usedCents: 0, projectedCents: 0 });
    // 22 Jan: 6,600 this month at 300 a day is 9,300 by 31 Jan (4,300 past 5,000); February's 11 days stay inside.
    const pacing = priceCloudflareAccount(rowsWith({ images: [image("2027-01-22", 6600), image("2027-01-21", 4400)] }), CYCLE).byProduct["Images"]!;
    expect(pacing.usedCents).toBeCloseTo(80, 6);
    expect(pacing.projectedCents).toBeCloseTo(215, 6);
  });

  it("the bill month runs from the 12th, across a year end", () => {
    expect(cloudflareCycle(Date.parse("2027-01-01T09:00:00Z"))).toMatchObject({ first: "2026-12-12", last: "2027-01-11", label: "12 Dec to 11 Jan", days: 31, daysDone: 20 });
    expect(cloudflareCycle(Date.parse("2027-01-11T23:59:59Z")).first).toBe("2026-12-12");
    expect(cloudflareCycle(Date.parse("2027-01-12T00:00:00Z"))).toMatchObject({ first: "2027-01-12", daysDone: 0 });
  });
});

type Answer = { rows?: Record<string, unknown[]>; refuse?: string[] };
const DATASET_NAMES: Record<string, string> = { workers: "workersInvocationsAdaptive", ai: "aiInferenceAdaptiveGroups", aisTokens: "aiSearchIngestionTokensAdaptiveGroups", containers: "containersUsageAdaptiveGroups", r2Ops: "r2OperationsAdaptiveGroups" };
/** Cloudflare's analytics and AI Search instance list, invented per account id. */
function cloudflare(accounts: Record<string, Answer>, instances: unknown[] | null = []) {
  return vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url).includes("/ai-search/")) {
      return instances ? new Response(JSON.stringify({ success: true, result: instances })) : new Response(JSON.stringify({ success: false }), { status: 403 });
    }
    const { query, variables } = JSON.parse(String(init!.body));
    const name = /x:(\w+)\(/.exec(query)![1]!;
    const answer = accounts[variables.a]!;
    const key = Object.keys(DATASET_NAMES).find((k) => DATASET_NAMES[k] === name);
    // As Cloudflare answers: the Images rows have no dimensions to ask for.
    if (name.startsWith("imagesUnique") && query.includes("dimensions")) return new Response(JSON.stringify({ errors: [{ message: 'unknown field "dimensions"' }] }));
    if (answer.refuse?.includes(name)) return new Response(JSON.stringify({ errors: [{ message: "invented refusal" }] }));
    return new Response(JSON.stringify({ data: { viewer: { accounts: [{ x: (key && answer.rows?.[key]) || [] }] } } }));
  }) as unknown as typeof fetch;
}
const KEYS = { main: { id: "one", token: "t1" }, cf2: { id: "two", token: "t2" } };
const NEURONS = { rows: { ai: [sum({ totalNeurons: 110_000 })] } };
const NOW = Date.parse("2027-02-11T12:00:00Z");
const ENV = { CLOUDFLARE_ACCOUNT_ID: "one", CLOUDFLARE_ANALYTICS_READ_TOKEN: "t1", CF2_ACCOUNT_ID: "two", CF2_WORKERS_AI_TOKEN: "t2" };

describe("the line she opens", () => {
  it("is one total against $30, the $5 plan included, both accounts added", async () => {
    const month = await readCloudflareMonth(KEYS, LAST_DAY, cloudflare({ one: NEURONS, two: NEURONS }));
    const r = cloudflareMonthReading(month, LAST_DAY);
    expect(r.state).toBe("ok");
    expect(r.line).toContain("Cloudflare: $7.20 of your $30 used this bill month (12 Jan to 11 Feb), the $5 plan included, heading for about $7.20, mostly Workers AI.");
    expect(r.line).toMatch(/No saved key reads .*not its bill\./);
    expect(r.line).not.toContain("NOT READ");
  });

  it("a charge that could not be read is named, and the month is never ok or $0", async () => {
    for (const [dataset, label] of [["aiInferenceAdaptiveGroups", "Workers AI"], ["containersUsageAdaptiveGroups", "Containers"]] as const) {
      const month = await readCloudflareMonth(KEYS, LAST_DAY, cloudflare({ one: { ...NEURONS, refuse: [dataset] }, two: NEURONS }));
      expect(month.unread).toEqual([`${label} (main account)`]);
      const r = cloudflareMonthReading(month, LAST_DAY);
      expect(r.state).toBe("stop");
      expect(r.line).toContain("not fully read: at least $");
      expect(r.line).toContain(`NOT READ, so not in that figure: ${label} (main account)`);
      expect(r.line).toContain("invented refusal");
    }
  });

  it("the second account with no saved key is unread, not free; nothing at all read says so for both", async () => {
    const one = await readCloudflareMonth({ main: KEYS.main, cf2: { id: "two", token: undefined } }, LAST_DAY, cloudflare({ one: NEURONS }));
    expect(one.unread).toEqual(["everything on the second account"]);
    expect(cloudflareMonthReading(one, LAST_DAY).state).toBe("stop");
    const none = await readCloudflareMonth(KEYS, LAST_DAY, (async () => { throw new Error("offline"); }) as unknown as typeof fetch);
    expect(none.unread).toEqual(["everything on the main account", "everything on the second account"]);
    expect(cloudflareMonthReading(none, LAST_DAY).state).toBe("stop");
  });

  it("an answer cut at the row limit is unread", async () => {
    const month = await readCloudflareMonth(KEYS, LAST_DAY, cloudflare({ one: { rows: { r2Ops: Array.from({ length: 10_000 }, () => op("GetObject", 1)) } }, two: {} }));
    expect(month.unread).toEqual(["R2 files (main account)"]);
  });

  it("speaks up at $25.00 of usage, used or heading there, and not at $24.99", () => {
    expect(CLOUDFLARE_OVERAGE_CAP_CENTS).toBe(2500);
    const of = (usedCents: number, projectedCents: number, unread: string[] = []) => cloudflareMonthReading({ usedCents, projectedCents, unread }, CYCLE);
    expect(of(2499, 2499).state).toBe("ok");
    expect(of(137, 2500)).toMatchObject({ state: "alert", line: expect.stringContaining("Cloudflare is heading for about $30.00 this bill month (12 Jan to 11 Feb), at or over your $30 (the $5 plan included); $6.37 used so far.") });
    expect(of(2500, 100).state).toBe("alert");
    expect(of(2561, 2561, ["Containers (second account)"]).line).toContain("heading for at least $30.61");
  });

  it("a site paused since is not carried into AI Search's pace, and an instance list that cannot be read leaves it unread", async () => {
    const tokens = (instanceId: string) => Array.from({ length: 7 }, (_, i) => sum({ tokens: 10e6 }, { date: `2027-01-${15 + i}`, instanceId }));
    const answers = { one: { rows: { aisTokens: [...tokens("live"), ...tokens("paused")] } }, two: {} };
    const keys = { main: { ...KEYS.main, aiSearchToken: "s" }, cf2: KEYS.cf2 };
    const month = await readCloudflareMonth(keys, CYCLE, cloudflare(answers, [{ id: "live", paused: false }, { id: "paused", paused: true }]));
    // 140M used less 5M included, then 20 days at the live site's 10M a day.
    expect(month.byProduct["AI Search"]!.projectedCents).toBeCloseTo((140 - 5 + 200) * 75, 6);
    expect((await readCloudflareMonth(keys, CYCLE, cloudflare(answers, null))).unread).toEqual(["AI Search (main account)"]);
  });
});

describe("the card, and what leaves it", () => {
  it("asks her once past the budget, and both the new title and the $10 one are settled only by an ok month", () => {
    const over = cloudflareMonthReading({ usedCents: 2600, projectedCents: 2600 }, CYCLE);
    const plan = planRisk([over]);
    expect(CLOUDFLARE_CARD_TITLE).toBe("Cloudflare is heading past your $30 this month");
    expect(plan.decide.map((d: { title: string }) => d.title)).toEqual([CLOUDFLARE_CARD_TITLE]);
    expect(plan.decide[0]!.body).toContain("your sites, files and databases are never stopped");
    const titles = [CLOUDFLARE_CARD_TITLE, "Cloudflare is heading past your $10 this month"];
    expect(settledTitles({ "cloudflare-overage": "ok" })).toEqual(expect.arrayContaining(titles));
    for (const state of ["stop", "alert"]) for (const title of titles) expect(settledTitles({ "cloudflare-overage": state })).not.toContain(title);
  });

  it("the plan's included use is not read as zero when a dataset is missing", () => {
    const read = cloudflareUsageReading(cloudflareIncludedUse(rowsWith({ workers: null }), CYCLE) as Record<string, number>, { daysDone: 10, daysInMonth: 31 });
    expect(read).toMatchObject({ state: "stop", line: expect.stringContaining("was not in the analytics answer") });
    expect(cloudflareUsageReading(cloudflareIncludedUse(NOTHING, CYCLE) as Record<string, number>, { daysDone: 10, daysInMonth: 31 }).state).toBe("ok");
  });
});

describe("the run that reads it", () => {
  const door = (post = vi.fn(async () => ({}))) => ({ post, boss: async () => ({ post }) });

  it("gives Boss OS the total and what was not read, and says nothing is wrong only when it is", async () => {
    const api = door();
    const [included, month] = await readCloudflareUsage(NOW, { env: ENV, fetchImpl: cloudflare({ one: NEURONS, two: { refuse: ["containersUsageAdaptiveGroups"] } }), boss: api.boss, dry: false });
    expect(api.post).toHaveBeenCalledWith("/model-ledger/cloudflare-month", { cycle: "2027-01-12", usedCents: 110, projectedCents: 110, unread: ["Containers (second account)"] });
    expect(included!.key).toBe("cloudflare-usage");
    expect(month).toMatchObject({ key: "cloudflare-overage", state: "stop" });
  });

  it("a dry run gives Boss OS nothing; a reading Boss OS did not take says so", async () => {
    const api = door();
    await readCloudflareUsage(NOW, { env: ENV, fetchImpl: cloudflare({ one: NEURONS, two: {} }), boss: api.boss, dry: true });
    expect(api.post).not.toHaveBeenCalled();
    const down = door(vi.fn(async () => { throw new Error("500"); }));
    const [, month] = await readCloudflareUsage(NOW, { env: ENV, fetchImpl: cloudflare({ one: NEURONS, two: {} }), boss: down.boss, dry: false });
    expect(month!.line).toContain("Boss OS was not given this reading; its extra AI lane goes off if that lasts 2 days.");
  });
});
