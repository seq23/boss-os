/**
 * EVERY PER-USE CLOUDFLARE CHARGE IN ONE BILL MONTH (her ruling 1 Jan 2027: $30 a month for everything on
 * Cloudflare, agents and storage included, the $5 plan inside it; domain names are separate).
 *
 * One GraphQL analytics read per dataset per account (read-only keys), priced past what Cloudflare includes, as
 * used so far and as the bill month's end at this pace. Each account has its own included amounts. The second
 * account has no paid plan (docs/AI_AND_ACCOUNTS_MAP.md) and is priced as if it billed: no saved key reads its
 * plan, so it is never assumed free. A dataset that cannot be read makes its product unread, never $0. These are
 * Cloudflare's analytics, not the bill: the two can differ.
 *
 * Nothing is counted twice between AI Search and Workers AI: AI Search's embedding and reranking are inside its
 * own price and are not on the Workers AI bill; the answers it generates are Workers AI and are counted there.
 *
 * Prices, read 1 Jan 2027:
 *   https://developers.cloudflare.com/workers/platform/pricing/  (Workers, KV, Queues, Vectorize, D1, DO, Workers AI)
 *   https://developers.cloudflare.com/durable-objects/platform/pricing/
 *   https://developers.cloudflare.com/containers/pricing/   https://developers.cloudflare.com/r2/pricing/
 *   https://developers.cloudflare.com/ai-search/platform/limits-pricing/
 *   https://developers.cloudflare.com/browser-rendering/pricing/   https://developers.cloudflare.com/images/pricing/
 */
import { workersAiOverageCents } from "../../../src/shared/models/ledger.mjs";
import { AI_SEARCH_CENTS_PER_MILLION, AI_SEARCH_FREE_TOKENS_PER_MONTH, liveDailyRate, readInstances } from "./ai-search-usage.mjs";

const API = "https://api.cloudflare.com/client/v4";
const ROW_LIMIT = 10_000;

/** What no saved key can read; named in every line, never counted as $0. */
export const NEVER_READ = "flat add-on fees, Workers Logs, Stream and Pages Functions CPU time";

const DATASETS = Object.freeze({
  workers: ["workersInvocationsAdaptive", "sum{requests cpuTimeUs} dimensions{date}"],
  pages: ["pagesFunctionsInvocationsAdaptiveGroups", "sum{requests} dimensions{date}"],
  ai: ["aiInferenceAdaptiveGroups", "sum{totalNeurons} dimensions{date}"],
  aisTokens: ["aiSearchIngestionTokensAdaptiveGroups", "sum{tokens} dimensions{date instanceId}"],
  aisImages: ["aiSearchImageProcessingTokensAdaptiveGroups", "sum{tokens} dimensions{date}"],
  aisSemantic: ["aiSearchSemanticQueriesAdaptiveGroups", "count dimensions{date}"],
  aisFulltext: ["aiSearchFulltextQueriesAdaptiveGroups", "count dimensions{date}"],
  aisStore: ["aiSearchStorageAdaptiveGroups", "max{bytes} dimensions{date instanceId}"],
  r2Ops: ["r2OperationsAdaptiveGroups", "sum{requests} dimensions{date actionType storageClass}"],
  r2Store: ["r2StorageAdaptiveGroups", "max{payloadSize metadataSize} dimensions{date bucketName storageClass}"],
  containers: ["containersUsageAdaptiveGroups", "sum{allocatedMemory allocatedDisk cpuTimeSec txBytes} dimensions{date}"],
  doCalls: ["durableObjectsInvocationsAdaptiveGroups", "sum{requests} dimensions{date}"],
  doUse: ["durableObjectsPeriodicGroups", "sum{duration inboundWebsocketMsgCount rowsRead rowsWritten storageReadUnits storageWriteUnits storageDeletes} dimensions{date}"],
  doSqlStore: ["durableObjectsSqlStorageGroups", "max{storedBytes} dimensions{date namespaceId}"],
  doKvStore: ["durableObjectsStorageGroups", "max{storedBytes} dimensions{date}"],
  d1: ["d1AnalyticsAdaptiveGroups", "sum{rowsRead rowsWritten} dimensions{date}"],
  d1Store: ["d1StorageAdaptiveGroups", "max{databaseSizeBytes} dimensions{date databaseId}"],
  kv: ["kvOperationsAdaptiveGroups", "sum{requests} dimensions{date actionType}"],
  kvStore: ["kvStorageAdaptiveGroups", "max{byteCount} dimensions{date namespaceId}"],
  queues: ["queueMessageOperationsAdaptiveGroups", "sum{billableOperations} dimensions{date}"],
  vectorQueries: ["vectorizeV2QueriesAdaptiveGroups", "sum{queriedVectorDimensions} dimensions{date}"],
  vectorStore: ["vectorizeV2StorageAdaptiveGroups", "max{storedVectorDimensions} dimensions{date indexName}"],
  browser: ["browserRenderingBrowserTimeUsageAdaptiveGroups", "sum{totalSessionDurationMs} dimensions{date}"],
  // These rows have no dimensions: date and the count since the 1st of that calendar month.
  images: ["imagesUniqueTransformationsAccumulatedSinceStartOfMonth", "date transformations"],
});

/** One account's rows per dataset for the bill month; a dataset that could not be read whole is null, with why. */
export async function readCloudflareAccount(accountId, token, cycle, fetchImpl = fetch) {
  const rows = {}, why = {};
  for (const [name, [dataset, fields]] of Object.entries(DATASETS)) {
    rows[name] = null;
    if (!accountId || !token) { why[name] = "no account id or token"; continue; }
    const query = `query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){x:${dataset}(limit:${ROW_LIMIT},filter:{date_geq:$s,date_leq:$e}){${fields}}}}}`;
    try {
      const r = await fetchImpl(`${API}/graphql`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { a: accountId, s: cycle.first, e: cycle.today } }) });
      const j = await r.json().catch(() => null);
      const got = j?.data?.viewer?.accounts?.[0]?.x;
      if (!r.ok || (j?.errors ?? []).length || !Array.isArray(got)) why[name] = `analytics refused (${r.status} ${String(j?.errors?.[0]?.message ?? "no account in the answer").slice(0, 80)})`;
      else if (got.length >= ROW_LIMIT) why[name] = "more rows than one read returns";
      else rows[name] = got;
    } catch (e) {
      why[name] = `unreachable (${String(e?.message ?? e).slice(0, 80)})`;
    }
  }
  return { rows, why };
}

const sum = (list, value) => list.reduce((n, r) => n + (Number(value(r)) || 0), 0);
const daysLeft = (cycle) => Math.max(0, cycle.days - cycle.daysDone - 1); // whole days after today
/** A counter: used through today, and the month's end at the complete days' average. */
function pace(list, value, cycle, rate = null) {
  const used = sum(list, value);
  const perDay = rate ?? (cycle.daysDone ? sum(list.filter((r) => r.dimensions.date < cycle.today), value) / cycle.daysDone : 0);
  return { used, projected: used + perDay * daysLeft(cycle) };
}
/**
 * Storage: GB-months from each day's peak per bucket or database. A past day with no row stored nothing; the days
 * still to come (today too, until it has a row) stay at the latest level.
 */
function level(list, bytes, key, cycle) {
  const byDay = new Map();
  for (const r of list) {
    const day = byDay.get(r.dimensions.date) ?? new Map();
    day.set(key(r), Math.max(day.get(key(r)) ?? 0, Number(bytes(r)) || 0));
    byDay.set(r.dimensions.date, day);
  }
  const peaks = [...byDay.keys()].sort().map((d) => sum([...byDay.get(d).values()], (n) => n));
  const total = sum(peaks, (n) => n);
  const toCome = Math.max(0, cycle.days - cycle.daysDone - (byDay.has(cycle.today) ? 1 : 0));
  return { used: total / cycle.days / 1e9, projected: (total + (peaks.at(-1) ?? 0) * toCome) / cycle.days / 1e9 };
}
/** What `units` cost past the `free` ones, at `cents` per `per`; `whole` bills in whole units, rounded up (R2). */
function past(units, free, per, cents, whole = false) {
  const price = (n) => { const over = Math.max(0, n - free) / per; return (whole ? Math.ceil(over) : over) * cents; };
  return { usedCents: price(units.used), projectedCents: price(units.projected) };
}
const both = (parts) => ({ usedCents: sum(parts, (p) => p.usedCents), projectedCents: sum(parts, (p) => p.projectedCents) });

/**
 * Images counts unique transformations per CALENDAR month (5,000 included, then $0.50 a thousand), so each month
 * the bill month touches is priced on its highest count, never the two added together. A month that straddles two
 * bill months can be priced in both, which errs high.
 */
function images(rows, cycle) {
  const months = new Map();
  for (const r of rows) months.set(r.date.slice(0, 7), Math.max(months.get(r.date.slice(0, 7)) ?? 0, Number(r.transformations) || 0));
  const now = cycle.today.slice(0, 7), day = Number(cycle.today.slice(8)), lastDay = Number(cycle.last.slice(8));
  const straddles = cycle.last.slice(0, 7) !== now;
  const perDay = (months.get(now) ?? 0) / day;
  const end = straddles ? new Date(Date.UTC(Number(now.slice(0, 4)), Number(now.slice(5)), 0)).getUTCDate() : lastDay;
  const parts = [...months].map(([month, n]) => past({ used: n, projected: month === now ? n + perDay * (end - day) : n }, 5000, 1000, 50));
  if (straddles) parts.push(past({ used: 0, projected: perDay * lastDay }, 5000, 1000, 50));
  return both(parts);
}

const R2_FREE_ACTIONS = /^(Delete|AbortMultipartUpload)/;
const R2_CLASS_B = /^(Get|Head|UsageSummary)/;

/** product label → [the datasets it needs, its price]. An action Cloudflare adds later is priced as class A. */
const PRODUCTS = Object.freeze({
  "Workers requests and CPU": [["workers", "pages"], (d, c) => both([
    past(pace([...d.workers, ...d.pages], (r) => r.sum.requests, c), 10e6, 1e6, 30),
    past(pace(d.workers, (r) => r.sum.cpuTimeUs / 1000, c), 30e6, 1e6, 2),
  ])],
  "Workers AI": [["ai"], (d, c) => {
    const byDay = {};
    for (const r of d.ai) byDay[r.dimensions.date] = (byDay[r.dimensions.date] ?? 0) + Number(r.sum.totalNeurons || 0);
    const over = Object.entries(byDay).map(([date, n]) => ({ dimensions: { date }, cents: workersAiOverageCents({ [date]: n }) }));
    const p = pace(over, (r) => r.cents, c);
    return { usedCents: p.used, projectedCents: p.projected };
  }],
  "AI Search": [["aisTokens", "aisImages", "aisSemantic", "aisFulltext", "aisStore"], (d, c, { aiSearchRate = null }) => both([
    past(pace(d.aisTokens, (r) => r.sum.tokens, c, aiSearchRate), AI_SEARCH_FREE_TOKENS_PER_MONTH, 1e6, AI_SEARCH_CENTS_PER_MILLION),
    past(pace(d.aisImages, (r) => r.sum.tokens, c), 0, 1e6, 50),
    past(pace(d.aisSemantic, (r) => r.count, c), 1000, 1000, 75),
    past(pace(d.aisFulltext, (r) => r.count, c), 1000, 1000, 10),
    past(level(d.aisStore, (r) => r.max.bytes, (r) => r.dimensions.instanceId, c), 10, 1, 200),
  ])],
  "R2 files": [["r2Ops", "r2Store"], (d, c) => {
    const parts = [];
    for (const infrequent of [false, true]) {
      const inClass = (r) => (r.dimensions.storageClass === "InfrequentAccess") === infrequent;
      const ops = d.r2Ops.filter((r) => inClass(r) && !R2_FREE_ACTIONS.test(r.dimensions.actionType));
      const a = ops.filter((r) => !R2_CLASS_B.test(r.dimensions.actionType)), b = ops.filter((r) => R2_CLASS_B.test(r.dimensions.actionType));
      const stored = level(d.r2Store.filter(inClass), (r) => r.max.payloadSize + r.max.metadataSize, (r) => r.dimensions.bucketName, c);
      parts.push(
        past(pace(a, (r) => r.sum.requests, c), infrequent ? 0 : 1e6, 1e6, infrequent ? 900 : 450, true),
        past(pace(b, (r) => r.sum.requests, c), infrequent ? 0 : 10e6, 1e6, infrequent ? 90 : 36, true),
        // $0.0185 is the higher of the two storage prices Cloudflare lists until 15 Mar 2027.
        past(stored, infrequent ? 0 : 10, 1, infrequent ? 1 : 1.85, true),
      );
    }
    return both(parts);
  }],
  // Included egress and its price differ by region; the smallest included amount and the highest price are used.
  Containers: [["containers"], (d, c) => both([
    past(pace(d.containers, (r) => r.sum.allocatedMemory / 2 ** 30, c), 25 * 3600, 1, 0.00025),
    past(pace(d.containers, (r) => r.sum.cpuTimeSec, c), 375 * 60, 1, 0.002),
    past(pace(d.containers, (r) => r.sum.allocatedDisk / 1e9, c), 200 * 3600, 1, 0.000007),
    past(pace(d.containers, (r) => r.sum.txBytes / 1e9, c), 500, 1, 5),
  ])],
  "Durable Objects": [["doCalls", "doUse", "doSqlStore", "doKvStore"], (d, c) => {
    const calls = pace(d.doCalls, (r) => r.sum.requests, c), sockets = pace(d.doUse, (r) => r.sum.inboundWebsocketMsgCount / 20, c);
    return both([
      past({ used: calls.used + sockets.used, projected: calls.projected + sockets.projected }, 1e6, 1e6, 15),
      past(pace(d.doUse, (r) => r.sum.duration, c), 400_000, 1e6, 1250),
      past(pace(d.doUse, (r) => r.sum.rowsRead, c), 25e9, 1e6, 0.1),
      past(pace(d.doUse, (r) => r.sum.rowsWritten, c), 50e6, 1e6, 100),
      past(pace(d.doUse, (r) => r.sum.storageReadUnits, c), 1e6, 1e6, 20),
      past(pace(d.doUse, (r) => r.sum.storageWriteUnits, c), 1e6, 1e6, 100),
      past(pace(d.doUse, (r) => r.sum.storageDeletes, c), 1e6, 1e6, 100),
      past(level([...d.doSqlStore, ...d.doKvStore], (r) => r.max.storedBytes, (r) => r.dimensions.namespaceId ?? "kv", c), 5, 1, 20),
    ]);
  }],
  D1: [["d1", "d1Store"], (d, c) => both([
    past(pace(d.d1, (r) => r.sum.rowsRead, c), 25e9, 1e6, 0.1),
    past(pace(d.d1, (r) => r.sum.rowsWritten, c), 50e6, 1e6, 100),
    past(level(d.d1Store, (r) => r.max.databaseSizeBytes, (r) => r.dimensions.databaseId, c), 5, 1, 75),
  ])],
  KV: [["kv", "kvStore"], (d, c) => both([
    ...["read", "write", "delete", "list"].map((action) => past(pace(d.kv.filter((r) => r.dimensions.actionType === action), (r) => r.sum.requests, c), action === "read" ? 10e6 : 1e6, 1e6, action === "read" ? 50 : 500)),
    past(level(d.kvStore, (r) => r.max.byteCount, (r) => r.dimensions.namespaceId, c), 1, 1, 50),
  ])],
  Queues: [["queues"], (d, c) => past(pace(d.queues, (r) => r.sum.billableOperations, c), 1e6, 1e6, 40)],
  Vectorize: [["vectorQueries", "vectorStore"], (d, c) => {
    const stored = level(d.vectorStore, (r) => r.max.storedVectorDimensions, (r) => r.dimensions.indexName, c);
    return both([
      past(pace(d.vectorQueries, (r) => r.sum.queriedVectorDimensions, c), 50e6, 1e6, 1),
      // level() reports billions of units; stored dimensions are priced per 100 million.
      past({ used: stored.used * 1e9, projected: stored.projected * 1e9 }, 10e6, 1e8, 5),
    ]);
  }],
  "Browser Rendering": [["browser"], (d, c) => past(pace(d.browser, (r) => r.sum.totalSessionDurationMs / 3_600_000, c), 10, 1, 9)],
  Images: [["images"], (d, c) => images(d.images, c)],
});

/** One account's { rows } → { byProduct: {label: {usedCents, projectedCents}}, unread: [label] }. Pure. */
export function priceCloudflareAccount(rows, cycle, opts = {}) {
  const byProduct = {}, unread = [];
  for (const [label, [needs, price]] of Object.entries(PRODUCTS)) {
    if (needs.some((n) => !Array.isArray(rows?.[n]))) { unread.push(label); continue; }
    byProduct[label] = price(rows, cycle, opts);
  }
  return { byProduct, unread };
}

const NAMES = { main: "main account", cf2: "second account" };

/** Both accounts' priced months → one month: { usedCents, projectedCents, byProduct, unread }. Pure. */
export function addCloudflareAccounts(priced) {
  const byProduct = {}, unread = [];
  let usedCents = 0, projectedCents = 0;
  for (const [account, p] of Object.entries(priced)) {
    for (const [label, c] of Object.entries(p.byProduct)) {
      const row = (byProduct[label] ??= { usedCents: 0, projectedCents: 0 });
      row.usedCents += c.usedCents; row.projectedCents += c.projectedCents;
      usedCents += c.usedCents; projectedCents += c.projectedCents;
    }
    if (p.unread.length === Object.keys(PRODUCTS).length) unread.push(`everything on the ${NAMES[account] ?? account}`);
    else unread.push(...p.unread.map((label) => `${label} (${NAMES[account] ?? account})`));
  }
  return { usedCents, projectedCents, byProduct, unread };
}

/**
 * The bill month for both accounts: `accounts` = { main: {id, token, aiSearchToken}, cf2: {id, token} }.
 * AI Search's pace is what the sites still switched on re-read a day, so a site paused since is not carried.
 */
export async function readCloudflareMonth(accounts, cycle, fetchImpl = fetch) {
  const priced = {}, why = [], raw = {};
  const yesterday = new Date(Date.parse(`${cycle.today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  for (const [account, { id, token, aiSearchToken }] of Object.entries(accounts)) {
    const { rows, why: missed } = await readCloudflareAccount(id, token, cycle, fetchImpl);
    let aiSearchRate = null;
    if (aiSearchToken && rows.aisTokens?.length) {
      const inst = await readInstances(id, aiSearchToken, fetchImpl);
      if (inst.instances) aiSearchRate = liveDailyRate(inst.instances, rows.aisTokens.map((r) => ({ date: r.dimensions.date, instanceId: r.dimensions.instanceId, tokens: r.sum.tokens })), yesterday);
      else { rows.aisTokens = null; missed.aisTokens = inst.why; }
    }
    raw[account] = rows;
    priced[account] = priceCloudflareAccount(rows, cycle, { aiSearchRate });
    const first = Object.values(missed)[0];
    if (first) why.push(`${NAMES[account] ?? account}: ${first}`);
  }
  return { ...addCloudflareAccounts(priced), why, raw };
}

