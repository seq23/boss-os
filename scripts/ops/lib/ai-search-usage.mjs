/**
 * CLOUDFLARE AI SEARCH: WHAT EACH SITE'S "SEARCH FOR AGENTS" SERVED AND COST (5 Dec 2026).
 *
 * Search for Agents gives a site a search endpoint AI agents can call (https://<site>/.well-known/search). Each
 * site is one AI Search instance (`search-for-agents-<zone id>`) that re-crawls the site every 24 hours. Billing
 * began 1 Dec 2026: a Workers Paid account gets 5,000,000 ingestion tokens a month included, then $0.75 per
 * 1,000,000 (https://developers.cloudflare.com/ai-search/platform/limits-pricing/). Queries carry 1,000 semantic +
 * 1,000 full-text a month included; we are far under, so they are counted, not priced.
 *
 * Read with CLOUDFLARE_AI_SEARCH_TOKEN (the only vault token that reads the instances; it can read the account's
 * GraphQL analytics too). Read-only: GET on the instance list, POST only to the GraphQL read endpoint.
 *
 * Every reader returns `{ ... , why }`: `why` is null only when the answer was read whole. A refused or missing
 * dataset is never a zero (an empty dataset is a real zero; a missing one is not).
 */

export const AI_SEARCH_FREE_TOKENS_PER_MONTH = 5_000_000;
/** $0.75 per 1,000,000 ingestion tokens past the monthly included amount. */
export const AI_SEARCH_CENTS_PER_MILLION = 75;
/** "AI Search billing begins on December 1, 2026" (the pricing page): use before it cost nothing. */
export const AI_SEARCH_BILLED_FROM = "2026-12-01";
/** Cloudflare's analytics answer no day older than 4 weeks 4 days and no range wider (probed 5 Dec 2026). */
export const AI_SEARCH_READABLE_DAYS = 31;

const API = "https://api.cloudflare.com/client/v4";

/** Every AI Search instance with its site: [{ id, host, paused }], or why not. */
export async function readInstances(accountId, token, fetchImpl = fetch) {
  if (!accountId || !token) return { instances: null, why: "no account id or AI Search token in the vault run" };
  try {
    const r = await fetchImpl(`${API}/accounts/${accountId}/ai-search/namespaces/default/instances?per_page=100`, { headers: { authorization: `Bearer ${token}` } });
    const j = await r.json().catch(() => null);
    if (!r.ok || j?.success !== true || !Array.isArray(j?.result)) return { instances: null, why: `instance list refused (${r.status} ${String(j?.errors?.[0]?.message ?? "").slice(0, 80)})` };
    const instances = j.result.map((i) => ({
      id: String(i?.id ?? ""),
      host: String(i?.metadata?.search_for_agents?.hostname ?? i?.search_for_agents?.hostname ?? "").toLowerCase(),
      paused: i?.paused === true,
    })).filter((i) => i.id);
    return { instances, why: null };
  } catch (e) {
    return { instances: null, why: `unreachable (${String(e?.message ?? e).slice(0, 80)})` };
  }
}

/**
 * Ingestion tokens and queries per UTC day and instance, `since`..`until` inclusive (YYYY-MM-DD):
 * { ingest: [{date, instanceId, tokens}], queries: [{date, instanceId, count}], why }.
 */
export async function readUsage(accountId, token, since, until, fetchImpl = fetch) {
  if (!accountId || !token) return { ingest: null, queries: null, why: "no account id or AI Search token in the vault run" };
  const f = `limit:10000,filter:{date_geq:$s,date_leq:$e}`;
  const query = `query($a:String!,$s:Date!,$e:Date!){viewer{accounts(filter:{accountTag:$a}){ing:aiSearchIngestionTokensAdaptiveGroups(${f}){sum{tokens} dimensions{date instanceId}} sem:aiSearchSemanticQueriesAdaptiveGroups(${f}){count dimensions{date instanceId}} ft:aiSearchFulltextQueriesAdaptiveGroups(${f}){count dimensions{date instanceId}}}}}`;
  try {
    const r = await fetchImpl(`${API}/graphql`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables: { a: accountId, s: since, e: until } }),
    });
    const j = await r.json().catch(() => null);
    const a = j?.data?.viewer?.accounts;
    if (!r.ok || (j?.errors ?? []).length || !Array.isArray(a) || a.length !== 1) return { ingest: null, queries: null, why: `analytics refused (${r.status} ${String(j?.errors?.[0]?.message ?? "no account in the answer").slice(0, 80)})` };
    const { ing, sem, ft } = a[0];
    if (![ing, sem, ft].every(Array.isArray)) return { ingest: null, queries: null, why: "an AI Search dataset was missing from the analytics answer" };
    const ingest = ing.map((x) => ({ date: x?.dimensions?.date, instanceId: x?.dimensions?.instanceId, tokens: Number(x?.sum?.tokens ?? 0) }));
    const queries = [...sem, ...ft].map((x) => ({ date: x?.dimensions?.date, instanceId: x?.dimensions?.instanceId, count: Number(x?.count ?? 0) }));
    return { ingest, queries, why: null };
  } catch (e) {
    return { ingest: null, queries: null, why: `unreachable (${String(e?.message ?? e).slice(0, 80)})` };
  }
}

/**
 * What the ingestion cost, per instance, for the days `from`..`to`. `rows` must start on the 1st of `from`'s month
 * (the included 5M is used up in date order, per calendar month, by every instance together; days before billing
 * began are free). Each day's billed
 * tokens (those past the month's included amount) are shared among that day's instances by their tokens. Pure.
 * → { byInstance: {id: {tokens, cents}}, tokens, cents }
 */
export function priceIngestion(rows, from, to, { free = AI_SEARCH_FREE_TOKENS_PER_MONTH, centsPerMillion = AI_SEARCH_CENTS_PER_MILLION, billedFrom = AI_SEARCH_BILLED_FROM } = {}) {
  const byDay = new Map();
  for (const r of rows ?? []) {
    if (!r?.date || !r?.instanceId || !(Number(r.tokens) > 0)) continue;
    const d = byDay.get(r.date) ?? new Map();
    d.set(r.instanceId, (d.get(r.instanceId) ?? 0) + Number(r.tokens));
    byDay.set(r.date, d);
  }
  const used = new Map(); // month → tokens used before this day
  const byInstance = {};
  let tokens = 0, cents = 0;
  for (const date of [...byDay.keys()].sort()) {
    const day = byDay.get(date);
    const total = [...day.values()].reduce((s, n) => s + n, 0);
    const month = date.slice(0, 7);
    const before = used.get(month) ?? 0;
    used.set(month, before + total);
    if (date < from || date > to) continue;
    const billed = date < billedFrom ? 0 : Math.max(0, before + total - free) - Math.max(0, before - free);
    for (const [id, n] of day) {
      const c = (billed * (n / total) * centsPerMillion) / 1e6;
      const row = (byInstance[id] ??= { tokens: 0, cents: 0 });
      row.tokens += n; row.cents += c;
      tokens += n; cents += c;
    }
  }
  return { byInstance, tokens, cents };
}

/** Searches served per instance for the days `from`..`to` (semantic + full-text). Pure. */
export function searchesByInstance(rows, from, to) {
  const out = {};
  for (const r of rows ?? []) if (r?.instanceId && r.date >= from && r.date <= to) out[r.instanceId] = (out[r.instanceId] ?? 0) + Number(r.count || 0);
  return out;
}

/**
 * This month's AI Search overage in cents: what is used so far, and the month's end at `ratePerDay` more tokens for
 * each day left. The rate is the caller's (the sites still on, over their last 7 days): a month-to-date average
 * would carry sites paused since. Pure.
 */
export function projectAiSearchCents(tokensSoFar, ratePerDay, daysDone, daysInMonth, { free = AI_SEARCH_FREE_TOKENS_PER_MONTH, centsPerMillion = AI_SEARCH_CENTS_PER_MILLION } = {}) {
  const projected = Number(tokensSoFar) + Math.max(0, Number(ratePerDay)) * Math.max(0, daysInMonth - daysDone);
  return {
    soFarCents: (Math.max(0, Number(tokensSoFar) - free) * centsPerMillion) / 1e6,
    projectedTokens: projected,
    projectedCents: (Math.max(0, projected - free) * centsPerMillion) / 1e6,
  };
}

/** Tokens a day the sites still on re-read: each unpaused instance's tokens over the `days` days to `until`. Pure. */
export function liveDailyRate(instances, ingest, until, days = 7) {
  const live = new Set((instances ?? []).filter((i) => !i.paused).map((i) => i.id));
  const from = new Date(Date.parse(`${until}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const total = (ingest ?? []).filter((r) => live.has(r.instanceId) && r.date >= from && r.date <= until).reduce((n, r) => n + Number(r.tokens || 0), 0);
  return total / days;
}

export const usd = (cents) => `$${(Math.round(cents) / 100).toFixed(2)}`;
