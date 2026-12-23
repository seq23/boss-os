/**
 * THE EVIDENCE for cause.mjs, read live. Every read that fails lands in `unchecked` by name; nothing
 * here throws and nothing is assumed fine. Read-only: fetches the public site and repo, asks Search
 * Console. `fetchImpl` is injectable so each outage has a test.
 */
import { addDays, daysBetween } from "./rules.mjs";
import { CAUSE, readPage, robotsBlocks } from "./cause.mjs";
import { inspect, listSitemaps, query } from "./gsc.mjs";

const UA = "Mozilla/5.0 (compatible; BossOS-search-watch/1.0)";

/** One address, redirects followed by hand so where it ended up is known. */
export async function fetchPage(url, fetchImpl = fetch) {
  let at = url;
  try {
    for (let hop = 0; hop < 5; hop++) {
      const r = await fetchImpl(at, { redirect: "manual", headers: { "user-agent": UA }, signal: AbortSignal.timeout(20_000) });
      const to = r.status >= 300 && r.status < 400 ? r.headers.get("location") : null;
      if (to) { at = new URL(to, at).href; continue; }
      const html = await r.text();
      return { ok: true, url, status: r.status, to: at === url ? null : at, text: html, ...readPage(html, { "x-robots-tag": r.headers.get("x-robots-tag") ?? "" }) };
    }
    return { ok: true, url, status: 310, to: at, text: "", noindex: false, canonical: null };
  } catch (e) {
    return { ok: false, url, why: String(e?.message ?? e).slice(0, 100) };
  }
}

const locs = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));

/** The sitemap robots.txt names (else /sitemap.xml), one level of index followed. */
export async function readSitemap(base, robotsText, fetchImpl = fetch) {
  const url = /^\s*sitemap\s*:\s*(\S+)/im.exec(robotsText ?? "")?.[1] ?? `${base}/sitemap.xml`;
  const top = await fetchPage(url, fetchImpl);
  if (!top.ok) return { ok: false, url, why: top.why };
  if (top.status >= 400) return { ok: false, url, status: top.status };
  let urls = locs(top.text);
  if (/<sitemapindex\b/i.test(top.text)) {
    const parts = [];
    for (const child of urls.slice(0, 20)) {
      const c = await fetchPage(child, fetchImpl);
      if (!c.ok || c.status >= 400) return { ok: false, url: child, status: c.status, why: c.why };
      parts.push(...locs(c.text));
    }
    urls = parts;
  }
  return { ok: true, url, count: urls.length, urls };
}

/** Pages that lost the most views between the week before the fall and the last week. */
export function losers(before, after, n) {
  const now = new Map(after.map((r) => [r.keys[0], r.impressions]));
  return before
    .map((r) => ({ url: r.keys[0], lost: r.impressions - (now.get(r.keys[0]) ?? 0) }))
    .filter((r) => r.lost > 0)
    .sort((a, b) => b.lost - a.lost)
    .slice(0, n)
    .map((r) => r.url);
}

/** A repo file or list from GitHub; public repos need no token, the job's own token raises the limit. */
export async function github(path, { fetchImpl = fetch, token, raw = false } = {}) {
  try {
    const r = await fetchImpl(`https://api.github.com/${path}`, {
      headers: { "user-agent": UA, accept: raw ? "application/vnd.github.raw" : "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(20_000),
    });
    if (r.status === 404) return { ok: true, data: null };
    if (!r.ok) return { ok: false, why: `HTTP ${r.status}` };
    return { ok: true, data: await r.json() };
  } catch (e) {
    return { ok: false, why: String(e?.message ?? e).slice(0, 100) };
  }
}

/**
 * Everything about one fallen site. `fellOn` is the day the fall opened; `ctx` is
 * `{ token, siteUrl, repo, githubToken, today, fetchImpl }`.
 */
export async function gather(domain, fellOn, ctx, c = CAUSE) {
  const { token, siteUrl, repo, githubToken, today, fetchImpl = fetch } = ctx;
  const unchecked = [];
  const base = `https://${domain}`;
  const ev = { unchecked, pages: [], index: [] };

  const robots = await fetchPage(`${base}/robots.txt`, fetchImpl);
  if (robots.ok) ev.robots = { blocked: robots.status < 400 && robotsBlocks(robots.text) };
  else unchecked.push("robots.txt");
  const home = await fetchPage(`${base}/`, fetchImpl);
  if (home.ok) ev.home = home;
  else unchecked.push("the home page");
  const sitemap = await readSitemap(base, robots.ok && robots.status < 400 ? robots.text : "", fetchImpl);
  if (sitemap.ok || sitemap.status) ev.sitemap = sitemap;
  else unchecked.push("the sitemap");

  const listed = await listSitemaps(token, siteUrl, { fetchImpl });
  if (listed.ok) ev.submitted = listed.sitemaps;
  else unchecked.push("Google's sitemap list");

  const range = (from, to, dimension) => query(token, siteUrl, { startDate: from, endDate: to, dimensions: [dimension], dataState: "all", rowLimit: 1000 }, { fetchImpl });
  ev.before = addDays(fellOn, -c.started);
  const before = [addDays(fellOn, -c.started - 6), ev.before];
  const was = await range(...before, "page");
  const is = await range(addDays(today, -8), addDays(today, -2), "page");
  if (was.ok && is.ok) {
    // Together: Google's page check takes seconds a page, and many sites can be down on one morning.
    const sample = await Promise.all(losers(was.rows, is.rows, c.sample).map(async (url) => ({
      url, got: await Promise.all([fetchPage(url, fetchImpl), inspect(token, siteUrl, url, { fetchImpl })]),
    })));
    for (const { url, got: [page, seen] } of sample) {
      if (page.ok) ev.pages.push({ ...page, text: undefined });
      if (seen.ok) ev.index.push({ url, ...seen.result });
    }
    if (was.rows.length && !ev.pages.length) unchecked.push("the pages that lost views");
    if (was.rows.length && !ev.index.length) unchecked.push("Google's page check");
  } else unchecked.push("which pages lost views");

  const q = await range(...before, "query");
  if (q.ok) {
    const total = q.rows.reduce((n, r) => n + r.impressions, 0);
    const top = [...q.rows].sort((a, b) => b.impressions - a.impressions)[0];
    // Google leaves rare searches out, so the share is of the searches it does name.
    if (total >= 100 && top) ev.queries = { top: top.keys[0], topShare: top.impressions / total };
  } else unchecked.push("which searches lost views");

  if (repo) {
    const file = await github(`repos/${repo}/contents/data/search-loop/pages.json`, { fetchImpl, token: githubToken, raw: true });
    if (!file.ok) unchecked.push("the page engine's records");
    const records = file.ok && file.data ? Object.values(file.data.pages ?? {}) : [];
    if (records.length) {
      const age = (p) => (p.published_at ? daysBetween(String(p.published_at).slice(0, 10), fellOn) : null);
      const recent = records.filter((p) => age(p) !== null && age(p) >= c.started && age(p) <= c.newPages.days).length;
      ev.published = { recent, total: Math.max(records.length, ev.sitemap?.count ?? 0) };
      const checked = records.filter((p) => typeof p.indexed === "boolean");
      ev.indexed = { checked: checked.length, out: checked.filter((p) => !p.indexed).length };
    }
    const commits = await github(`repos/${repo}/commits?since=${addDays(fellOn, -c.deployDays)}T00:00:00Z&until=${addDays(fellOn, 1)}T00:00:00Z&per_page=50`, { fetchImpl, token: githubToken });
    if (commits.ok && commits.data) ev.commits = commits.data.map((x) => ({ sha: String(x.sha).slice(0, 8), message: String(x.commit?.message ?? "").split("\n")[0].slice(0, 100) }));
    else unchecked.push("what was released around that day");
  } else unchecked.push("the repo (none on record)");

  // Google's own incident feed: kept as evidence, never stated as the cause.
  try {
    const r = await fetchImpl("https://status.search.google.com/incidents.json", { signal: AbortSignal.timeout(20_000) });
    const list = await r.json();
    ev.incidents = list
      .filter((i) => String(i.begin ?? "").slice(0, 10) <= addDays(fellOn, 3) && String(i.end ?? "9999").slice(0, 10) >= addDays(fellOn, -3))
      .map((i) => ({ name: String(i.external_desc ?? "").slice(0, 100), begin: i.begin, end: i.end ?? null }));
  } catch {
    unchecked.push("Google's status page");
  }
  return ev;
}

