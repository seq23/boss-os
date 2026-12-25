/**
 * THE ONE SEARCH CONSOLE READER for Boss OS's watch and weekly property check (both read-only).
 * Every read answers `{ ok: false, why }` rather than throwing or answering empty: a property that
 * could not be read is "not read", never zero. Dates are Pacific time and a day with no data is
 * omitted by Google (developers.google.com/webmaster-tools/v1/searchanalytics/query).
 */
import { createSign } from "node:crypto";

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const API = "https://www.googleapis.com/webmasters/v3/sites";

export async function gscToken(json, { fetchImpl = fetch, scope = "https://www.googleapis.com/auth/webmasters.readonly" } = {}) {
  try {
    const creds = JSON.parse(json);
    const now = Math.floor(Date.now() / 1000);
    const head = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: creds.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
    const sig = createSign("RSA-SHA256").update(head).sign(creds.private_key, "base64url");
    const r = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${sig}` }),
      signal: AbortSignal.timeout(20_000),
    });
    const j = await r.json();
    return j.access_token ? { ok: true, token: j.access_token } : { ok: false, why: `token refused (HTTP ${r.status})` };
  } catch (e) {
    return { ok: false, why: `no token: ${String(e?.message ?? e).slice(0, 120)}` };
  }
}

async function call(url, token, { fetchImpl = fetch, body, method } = {}) {
  try {
    const r = await fetchImpl(url, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) return { ok: false, why: `HTTP ${r.status}` };
    const text = await r.text();
    return { ok: true, data: text ? JSON.parse(text) : {} };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e).slice(0, 120) };
  }
}

export async function listSites(token, opts) {
  const r = await call(API, token, opts);
  if (!r.ok) return r;
  const sites = (r.data.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl).sort();
  return sites.length ? { ok: true, sites } : { ok: false, why: "no property is shared with the service account" };
}

export async function query(token, siteUrl, body, opts = {}) {
  const r = await call(`${API}/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, token, { ...opts, body });
  return r.ok ? { ok: true, rows: r.data.rows ?? [] } : r;
}

/** `{date: impressions}` for one property, fresh days included. */
export async function dailyViews(token, siteUrl, startDate, endDate, opts) {
  const r = await query(token, siteUrl, { startDate, endDate, dimensions: ["date"], dataState: "all", rowLimit: 500 }, opts);
  return r.ok ? { ok: true, byDate: Object.fromEntries(r.rows.map((x) => [x.keys[0], x.impressions])) } : r;
}

/** One page's impressions over the days asked: {ok, count}. A day with none is not listed by Google. */
export async function pageViews(token, siteUrl, pageUrl, startDate, endDate, opts) {
  const r = await query(token, siteUrl, { startDate, endDate, dimensions: ["date"], dimensionFilterGroups: [{ filters: [{ dimension: "page", operator: "equals", expression: pageUrl }] }], dataState: "all", rowLimit: 500 }, opts);
  return r.ok ? { ok: true, count: r.rows.reduce((n, x) => n + x.impressions, 0) } : r;
}

/** Today in Search Console's own zone, so a day is never judged before Google has closed it. */
export const pacificDay = (date = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(date);

/** How many distinct pages had a view between two days, up to 25,000. */
export async function pagesWithViews(token, siteUrl, startDate, endDate, opts) {
  const r = await query(token, siteUrl, { startDate, endDate, dimensions: ["page"], dataState: "all", rowLimit: 25_000 }, opts);
  return r.ok ? { ok: true, count: r.rows.length } : r;
}

export const siteName = (siteUrl) => siteUrl.replace("sc-domain:", "").replace(/^https?:\/\//, "").replace(/\/$/, "");

/** Google's own record of one address (2,000 a day per property; the watch asks about ten). */
export async function inspect(token, siteUrl, inspectionUrl, opts = {}) {
  const r = await call("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", token, { ...opts, body: { inspectionUrl, siteUrl } });
  return r.ok ? { ok: true, result: r.data.inspectionResult?.indexStatusResult ?? {} } : r;
}

export async function listSitemaps(token, siteUrl, opts) {
  const r = await call(`${API}/${encodeURIComponent(siteUrl)}/sitemaps`, token, opts);
  return r.ok ? { ok: true, sitemaps: r.data.sitemap ?? [] } : r;
}

/** Hand Google the sitemap again. Needs the `webmasters` scope, not the read-only one. */
export async function submitSitemap(token, siteUrl, sitemapUrl, opts = {}) {
  const r = await call(`${API}/${encodeURIComponent(siteUrl)}/sitemaps/${encodeURIComponent(sitemapUrl)}`, token, { ...opts, method: "PUT" });
  return r.ok ? { ok: true } : r;
}
