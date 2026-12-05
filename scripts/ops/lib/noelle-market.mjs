/**
 * NOELLE'S MARKET AND RIVAL READERS (her ask 5 Dec 2026: "rely on competitor data heavily ... finding out what they
 * are doing and doing it too if it makes sense and finding out what people they are targeting and targeting those too").
 *
 * The weekly scorecard (noelle-weekly, PR #719) takes `market` as { [source id]: { items } | { error } } and each
 * rival as { name, site, parts: { [part id]: { items } | { error } } }. These readers return exactly that, plus
 * `rows` on every read: [{ source, url, date, text }] so the card can cite each line. An unreadable source is
 * { error: "<why>" } (the card prints "not read: <why>"), never zero items and never an empty OK.
 *
 * Rules (her rulings; docs/boss/OPERATIONS.md, "Noelle's market and rival readers"):
 *   - free sources only; robots.txt is obeyed on every page fetch (robots-parser), and a robots.txt that cannot be read
 *     (5xx, network) refuses the fetch;
 *   - Apple's documented public interfaces (the iTunes lookup/search API and the customer-reviews RSS feed) are APIs,
 *     not crawled pages: read at a few calls a business, well under Apple's ~20 a minute;
 *   - nothing past a CAPTCHA, sign-in or bot check: those sources return "not read" with the click only she can make;
 *   - the rival list comes from the business brain's "rival map" line, never from this file.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import robotsParser from "robots-parser";
import { decodeHTML } from "entities";

export const AGENT = "growth-research";
const UA = { "user-agent": `${AGENT}/1.0` }; // a plain, honest name: Apple serves an empty review feed to a browser-like bot string
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const day = (d) => String(d ?? "").slice(0, 10);

/** The scorecard's part and source ids this file fills (PR #719's RIVAL_PARTS and MARKET_SOURCES). */
export const RIVAL_PART_IDS = Object.freeze(["site", "price", "ai-files", "reviews", "meta-ads", "tiktok-cc", "content"]);
export const MARKET_IDS = Object.freeze(["autocomplete", "paa", "trends", "ai-answers", "reddit", "quora"]);

/**
 * Sources that need a click only she can make, or that bar automated reads. Each is the exact "not read: why" the
 * card prints; `click` is what she would do to open it (listed in the PR's Not built).
 */
export const GATED = Object.freeze({
  "meta-ads": {
    why: "Meta's Ad Library API needs her identity confirmed and a developer app on her account, and the web library's terms bar automated collection",
    click: "facebook.com/ID: confirm her identity (government ID + SMS), then developers.facebook.com → My Apps → Create app, and accept the Ad Library API terms. Even then the API returns US commercial ads only when they also ran in the EU.",
  },
  "tiktok-cc": {
    why: "TikTok Creative Center loads its data only inside its own app and TikTok's terms bar automated collection; its Commercial Content API needs an approved application",
    click: "developers.tiktok.com → sign in → Manage apps → apply for the Commercial Content API (research use); approval is TikTok's call.",
  },
  reddit: {
    why: "reddit.com's robots.txt bars every automated reader, and its Data API has needed Reddit's approval since Nov 2025 (no self-service keys)",
    click: "signed in as her Reddit account: support.reddithelp.com → Submit a request → Reddit Data API access, describing a read-only weekly search of a few subreddits; approval is Reddit's call.",
  },
  quora: {
    why: "quora.com's robots.txt bars every automated reader except named search engines",
    click: "none: Quora offers no API; questions reach the card only through the AI-answers citations.",
  },
  paa: {
    why: "Google's results page (google.com/search) is barred to automated readers by its robots.txt, and OpenSEO's results read runs only inside a signed-in Claude session, not this script",
    click: "none for now: the free route is OpenSEO's SERP read from a Claude session (~4 credits a phrase).",
  },
  trends: {
    why: "Google Trends has no public API for a phrase's interest (its API is an invite-only alpha) and its web pages refuse automated reads",
    click: "developers.google.com/search/apis/trends → Apply for the alpha, signed in as her Google account; access is Google's call.",
  },
});
const gated = (id) => ({ error: GATED[id].why });

// ─── Fetching: robots.txt first, always ────────────────────────────────────────────────────────────────────────
/** A fetcher that obeys robots.txt (cached per origin for one run). `api: true` is only for Apple's documented feeds. */
export function politeFetcher(fetchImpl = fetch) {
  const robots = new Map();
  async function rulesFor(origin) {
    if (robots.has(origin)) return robots.get(origin);
    let rules;
    try {
      const res = await fetchImpl(`${origin}/robots.txt`, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(15_000) });
      if (res.status >= 500) rules = { error: `${new URL(origin).host}'s robots.txt answered ${res.status}, so nothing there is read` };
      else if (!res.ok) rules = robotsParser(`${origin}/robots.txt`, ""); // 4xx: no rules (RFC 9309 2.3.1.3)
      else rules = robotsParser(`${origin}/robots.txt`, (await res.text()).slice(0, 500_000));
    } catch (e) {
      rules = { error: `${new URL(origin).host}'s robots.txt could not be read (${clip(e?.message ?? e, 80)}), so nothing there is read` };
    }
    robots.set(origin, rules);
    return rules;
  }
  return async function getText(url, { max = 600_000, api = false } = {}) {
    const u = new URL(url);
    if (!api) {
      const rules = await rulesFor(u.origin);
      if (rules.error) throw new Error(rules.error);
      if (rules.isAllowed(url, AGENT) === false) throw new Error(`${u.host}'s robots.txt bars ${u.pathname}`);
    }
    const res = await fetchImpl(url, { headers: UA, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`${u.host}${u.pathname} answered ${res.status}`);
    return (await res.text()).slice(0, max);
  };
}

/** A cited row and its card line. */
const cite = (source, url, date, text) => ({ source, url, date, text: clip(text, 300) });
const withRows = (rows) => (rows.length ? { items: rows.map((r) => `${r.text} (${r.source}, ${r.url}, ${r.date})`), rows } : null);

// ─── The rival list: the brain's rival map ───────────────────────────────────────────────────────────────────
/** `- rival map (5 Dec 2026): rivals: A (apps.apple.com/…/id123), B, …` → { date, text } or null. */
export function rivalMapLine(brainText) {
  const m = /^\s*-\s*rival map \(([^)]{1,40})\):\s*(?:rivals:\s*)?(.+)$/im.exec(String(brainText ?? ""));
  return m ? { date: m[1].trim(), text: m[2].trim() } : null;
}

/**
 * The rivals named in the brain's map. A reading model splits the prose into names (a model reads meaning); code keeps
 * only names that appear in the line and App Store ids written in it. Without the model, only rivals written with an
 * App Store id are kept (their names cut at the bracket), and `note` says so.
 * → { date, rivals: [{ name, appId }], note? } | { error }
 */
export async function rivalsFromBrain(brainText, { ask, priv = false, max = 5 } = {}) {
  const map = rivalMapLine(brainText);
  if (!map) return { error: "the business brain has no rival map line" };
  const ids = new Set([...map.text.matchAll(/\bid(\d{6,12})\b/g)].map((m) => m[1]));
  // A rival is named in the list itself, never only inside a bracket or a quote (notes like her words "… KMP …"
  // there name our own business, not a rival).
  let bare = map.text;
  for (let i = 0; i < 4; i++) bare = bare.replace(/\([^()]*\)/g, " ");
  bare = bare.replace(/"[^"]*"|“[^”]*”/g, " ").toLowerCase();
  const inLine = (name) => name && bare.includes(name.toLowerCase());
  let named = null, note;
  if (ask) {
    const r = await ask({
      kind: 3, priv,
      instruction: "List every rival business or app this line names, in its order. A group word (\"pay-once vaults\") is not a name; nothing inside brackets or quotes is a rival, and the business this map belongs to (its name or initials) is never one; two names joined by \"and\" are two rivals. For each give its name exactly as written and the App Store id written beside it (the digits after \"id\"), or null. JSON only: {\"rivals\":[{\"name\":\"\",\"app_id\":null}]}",
      source: map.text,
    }).catch((e) => ({ text: null, why: clip(e?.message ?? e, 120) }));
    try {
      const j = JSON.parse(String(r?.text ?? "").match(/\{[\s\S]*\}/)?.[0] ?? "");
      named = (j.rivals ?? []).filter((x) => typeof x?.name === "string" && inLine(x.name.trim()))
        .map((x) => ({ name: clip(x.name, 80), appId: ids.has(String(x.app_id ?? "")) ? String(x.app_id) : null }));
    } catch { note = `the reading lane did not answer (${clip(r?.why ?? "no JSON", 100)})`; }
  } else note = "no reading lane was given";
  if (!named?.length) {
    // Structure only: chunks that carry an App Store link, named by the words before their bracket.
    named = map.text.split(/,\s*(?![^()]*\))/).map((c) => /^(.+?)\s*\([^)]*\bid(\d{6,12})\b[^)]*\)/.exec(c.trim()))
      .filter(Boolean).map((m) => ({ name: clip(m[1], 80), appId: m[2] }));
    if (named.length) note = `${note ?? "the reading lane named no rival"}; read only the ${named.length} rival(s) written with an App Store id`;
  }
  const seen = new Set();
  const rivals = named.filter((r) => !seen.has(r.name.toLowerCase()) && seen.add(r.name.toLowerCase())).slice(0, max);
  if (!rivals.length) return { error: `no rival could be named from the rival map (${note ?? "the line named none"})` };
  return { date: map.date, rivals, ...(note ? { note } : {}) };
}

// ─── One rival ──────────────────────────────────────────────────────────────────────────────────────────────
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Apple's lookup (by id) or search (by name); a search hit must carry the rival's name, never a near miss. */
export async function findApp(rival, getText) {
  if (rival.appId) {
    const j = JSON.parse(await getText(`https://itunes.apple.com/lookup?id=${rival.appId}&country=us`, { api: true }));
    const a = j?.results?.[0];
    if (!a) throw new Error(`the App Store has no app id${rival.appId}`);
    return a;
  }
  const j = JSON.parse(await getText(`https://itunes.apple.com/search?entity=software&country=us&limit=5&term=${encodeURIComponent(rival.name)}`, { api: true }));
  const want = norm(rival.name);
  const a = (j?.results ?? []).find((x) => norm(x.trackName).includes(want) || norm(x.sellerName).includes(want) || want.includes(norm(String(x.trackName).split(/[:\-–|]/)[0])));
  if (!a) throw new Error(`the App Store has no app named "${rival.name}"${j?.results?.[0] ? ` (its first match was "${clip(j.results[0].trackName, 60)}")` : ""}`);
  return a;
}

const siteOf = (sellerUrl) => { try { const u = new URL(sellerUrl); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; } };
function pageFacts(html) {
  const t = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1];
  const d = /<meta[^>]+name=["']description["'][^>]+content=["']([^"']{1,300})/i.exec(html)?.[1]
    ?? /<meta[^>]+content=["']([^"']{1,300})["'][^>]+name=["']description["']/i.exec(html)?.[1];
  const h1 = /<h1[^>]*>([\s\S]{1,300}?)<\/h1>/i.exec(html)?.[1]?.replace(/<[^>]+>/g, " ");
  return { title: clip(decodeHTML(t ?? ""), 160), description: clip(decodeHTML(d ?? ""), 240), h1: clip(decodeHTML(h1 ?? ""), 160) };
}
const pricesIn = (html) => [...new Set(String(html).replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").match(/[$€£]\s?\d{1,4}(?:[.,]\d{2})?(?:\s?\/\s?(?:mo|month|yr|year|week|wk))?/g) ?? [])].slice(0, 10);
/** In-app purchases from the public App Store page: [{ name, price }]. */
export function inAppPurchases(html) {
  const out = [];
  for (const m of String(html).matchAll(/<div class="text-pair[^"]*"><span>([^<]{1,80})<\/span>\s*<span>([$€£][\d.,]{1,10})<\/span>/g)) out.push({ name: clip(decodeHTML(m[1]), 80), price: m[2] });
  return out.filter((x, i, a) => a.findIndex((y) => y.name === x.name && y.price === x.price) === i).slice(0, 12);
}
/** A page's first path folder ("/guides/a" → "/guides/"), or "/" for a top-level page. */
export const sectionOf = (url) => { try { const p = new URL(url).pathname.split("/").filter(Boolean); if (p.length > 2 && /^[a-z]{2}(?:-[a-z]{2,4})?$/i.test(p[0])) p.shift(); // a language folder (/ru/guides/x) counts under its section
    return p.length > 1 ? `/${p[0]}/` : "/"; } catch { return "/"; } };
export const SITEMAP_MAX_BYTES = 50_000_000, SITEMAP_MAX_PAGES = 50_000;
/** <url>/<sitemap> entries of one sitemap file: [{ url, lastmod }]. */
export function sitemapEntries(xml) {
  return [...String(xml).matchAll(/<(url|sitemap)>([\s\S]*?)<\/\1>/g)].map((m) => ({
    url: /<loc>\s*([^<\s]+)\s*<\/loc>/.exec(m[2])?.[1] ?? null, lastmod: /<lastmod>\s*([^<\s]+)\s*<\/lastmod>/.exec(m[2])?.[1] ?? null,
  })).filter((x) => x.url);
}
/**
 * Every page the site's sitemaps list (one level of sitemap index, at most 40 child maps). A partial list would
 * show next week as "new pages", so a child that fails, a file cut at the size limit or a list past the page limit
 * makes the whole read fail with why.
 */
async function sitemapUrls(origin, getText) {
  let maps = [];
  try { maps = (await getText(`${origin}/robots.txt`, { max: 200_000 })).split("\n").map((l) => /^\s*sitemap:\s*(\S+)/i.exec(l)?.[1]).filter(Boolean); } catch { /* fall through */ }
  if (!maps.length) maps = [`${origin}/sitemap.xml`];
  const read = async (u) => {
    const xml = await getText(u, { max: SITEMAP_MAX_BYTES });
    if (xml.length >= SITEMAP_MAX_BYTES) throw new Error(`${u} is over ${SITEMAP_MAX_BYTES / 1e6} MB, so its pages are not counted`);
    return xml;
  };
  const urls = [];
  if (maps.length > 10) throw new Error(`${new URL(origin).host}/robots.txt names ${maps.length} sitemaps; past 10 the count would be partial`);
  for (const m of maps) {
    const xml = await read(m);
    const entries = sitemapEntries(xml);
    if (/<sitemapindex/i.test(xml)) {
      if (entries.length > 40) throw new Error(`${m} lists ${entries.length} sitemaps; past 40 the count would be partial`);
      for (const child of entries) urls.push(...sitemapEntries(await read(child.url)));
    } else urls.push(...entries);
    if (urls.length > SITEMAP_MAX_PAGES) throw new Error(`${new URL(origin).host} lists over ${SITEMAP_MAX_PAGES} pages, so they are not counted`);
  }
  if (!urls.length) throw new Error(`${new URL(origin).host} lists no sitemap pages`);
  return [...new Map(urls.map((u) => [u.url, u])).values()];
}

/**
 * One rival's week: App Store listing and in-app prices, 1-3 star reviews new since last week, the site's offer,
 * its llms.txt and sitemap, each diffed against last week's snapshot. deps: { fetchImpl, store, today, business }.
 * → { name, site, parts, snapshot } (parts per the scorecard; snapshot is what next week diffs against).
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Apple answers an empty review feed when it is busy (seen 5 Dec 2026 after ~20 calls), so an empty feed is read once more after a pause. */
export const FEED_RETRY_MS = 30_000;
export async function readRival(rival, { fetchImpl = fetch, getText = politeFetcher(fetchImpl), prev = null, today, pause = sleep } = {}) {
  const parts = {}, snap = { date: today };
  const tryPart = async (id, fn) => { try { parts[id] = (await fn()) ?? { error: "it answered with nothing" }; } catch (e) { parts[id] = { error: clip(e?.message ?? e, 200) }; } };
  let app = null, appErr = null;
  try { app = await findApp(rival, getText); } catch (e) { appErr = clip(e?.message ?? e, 160); }
  const appUrl = app?.trackViewUrl ? String(app.trackViewUrl).split("?")[0] : null;
  const origin = siteOf(rival.site ? `https://${rival.site}` : app?.sellerUrl);
  const since = prev?.date ? ` since ${prev.date}` : "";

  await tryPart("site", async () => {
    if (!origin) throw new Error(app ? "its App Store listing names no website" : `no website known (${appErr})`);
    const html = await getText(`${origin}/`);
    const f = pageFacts(html); snap.page = f; snap.sitePrices = pricesIn(html);
    const rows = [];
    for (const k of ["title", "description", "h1"]) {
      if (!f[k]) continue;
      const was = prev?.page?.[k];
      rows.push(cite("rival site", `${origin}/`, today, was === undefined ? `${k} (first read): ${f[k]}` : was === f[k] ? `${k} unchanged${since}: ${f[k]}` : `${k} CHANGED${since}: was "${clip(was, 120)}", now "${f[k]}"`));
    }
    if (app?.releaseNotes && app.currentVersionReleaseDate) rows.push(cite("App Store what's new", appUrl, day(app.currentVersionReleaseDate), `version ${app.version}: ${app.releaseNotes}`));
    return withRows(rows);
  });

  await tryPart("price", async () => {
    const rows = [];
    if (app) {
      snap.app = { price: app.formattedPrice ?? null, rating: app.averageUserRating ?? null, ratings: app.userRatingCount ?? null, version: app.version ?? null };
      const was = prev?.app?.price;
      rows.push(cite("App Store listing", appUrl, today, `${app.trackName}: ${app.formattedPrice ?? "?"} to download${was !== undefined && was !== snap.app.price ? ` (CHANGED${since}: was ${was})` : ""}; rated ${Number(app.averageUserRating ?? 0).toFixed(1)} from ${Number(app.userRatingCount ?? 0).toLocaleString("en-US")} ratings`));
      try {
        const iap = inAppPurchases(await getText(appUrl));
        snap.iap = iap.map((x) => `${x.name} ${x.price}`);
        const old = new Set(prev?.iap ?? []);
        if (iap.length) rows.push(cite("App Store in-app purchases", appUrl, today, `in-app: ${snap.iap.map((x) => (prev?.iap && !old.has(x) ? `NEW ${x}` : x)).join("; ")}`));
        const gone = (prev?.iap ?? []).filter((x) => !snap.iap.includes(x));
        if (gone.length) rows.push(cite("App Store in-app purchases", appUrl, today, `dropped${since}: ${gone.join("; ")}`));
      } catch (e) { if (!origin) throw e; }
    }
    if (origin) {
      let html = null;
      try { html = await getText(`${origin}/pricing`); } catch { /* no pricing page: the homepage's prices stand */ }
      const seen = [...new Set([...(snap.sitePrices ?? []), ...(html ? pricesIn(html) : [])])].slice(0, 10);
      snap.prices = seen;
      if (seen.length) rows.push(cite("rival site prices", `${origin}${html ? "/pricing" : "/"}`, today, `prices on the site: ${seen.join(", ")}${prev?.prices && seen.join() !== prev.prices.join() ? ` (CHANGED${since}: was ${prev.prices.join(", ") || "none"})` : ""}`));
    }
    if (!rows.length) throw new Error(appErr ?? "no price on its App Store listing or site");
    return withRows(rows);
  });

  await tryPart("reviews", async () => {
    if (!app) throw new Error(appErr ?? "no App Store app");
    const feedUrl = `https://itunes.apple.com/us/rss/customerreviews/id=${app.trackId}/sortby=mostrecent/json`;
    const feed = async () => [].concat(JSON.parse(await getText(feedUrl, { api: true }))?.feed?.entry ?? []).filter((e) => e?.["im:rating"]?.label && e?.content?.label);
    let entries = await feed();
    if (!entries.length) { await pause(FEED_RETRY_MS); entries = await feed(); }
    if (!entries.length) throw new Error("Apple's review feed came back empty twice (no US reviews yet, or Apple throttling the feed)");
    const seen = new Set(prev?.reviewIds ?? []);
    snap.reviewIds = entries.map((e) => String(e.id?.label)).slice(0, 200);
    const low = entries.filter((e) => Number(e["im:rating"].label) <= 3 && !seen.has(String(e.id?.label)));
    // No reviewer names are kept: only the stars, the date, the title and the words.
    const rows = low.slice(0, 10).map((e) => cite("App Store review", appUrl, day(e.updated?.label), `${e["im:rating"].label}★ "${clip(e.title?.label, 80)}": ${clip(e.content.label, 220)}`));
    if (!rows.length) rows.push(cite("App Store review", appUrl, today, `no new 1-3 star review${since || " in its 50 newest"} (${entries.length} newest read)`));
    return withRows(rows);
  });

  await tryPart("ai-files", async () => {
    if (!origin) throw new Error(app ? "its App Store listing names no website" : `no website known (${appErr})`);
    let txt;
    try { txt = await getText(`${origin}/llms.txt`, { max: 60_000 }); } catch (e) { throw new Error(`no llms.txt (${clip(e?.message, 100)})`); }
    if (/^\s*<(!doctype|html)/i.test(txt)) throw new Error("no llms.txt (the address serves a web page)");
    const lines = txt.split("\n").map((l) => clip(l, 200)).filter(Boolean);
    snap.llms = lines.slice(0, 300);
    const old = new Set(prev?.llms ?? []);
    const added = prev?.llms ? lines.filter((l) => !old.has(l)) : [];
    const rows = [cite("rival llms.txt", `${origin}/llms.txt`, today, `${lines.length} lines${prev?.llms ? `, ${added.length} new${since}` : " (first read)"}; opens: ${lines.slice(0, 2).join(" / ")}`)];
    for (const l of added.slice(0, 6)) rows.push(cite("rival llms.txt", `${origin}/llms.txt`, today, `new line: ${l}`));
    return withRows(rows);
  });

  await tryPart("content", async () => {
    if (!origin) throw new Error(app ? "its App Store listing names no website" : `no website known (${appErr})`);
    const urls = await sitemapUrls(origin, getText);
    snap.urls = urls.map((u) => u.url);
    const old = new Set(prev?.urls ?? []);
    const fresh = prev?.urls ? urls.filter((u) => !old.has(u.url)) : [];
    // A rival that grows by publishing (a guide a day) shows as its section's count: new pages by first path folder.
    const week = new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
    const counted = prev?.urls ? fresh : urls.filter((u) => u.lastmod && day(u.lastmod) > week);
    const bySection = Object.entries(counted.reduce((acc, u) => { const s = sectionOf(u.url); acc[s] = (acc[s] ?? 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1]);
    const sections = bySection.length ? ` (${bySection.slice(0, 6).map(([s, n]) => `${s} ${n}`).join(", ")})` : "";
    const rows = [cite("rival sitemap", origin, today, prev?.urls
      ? `${urls.length} pages listed, ${fresh.length} new${since}${sections}`
      : `${urls.length} pages listed, ${counted.length} dated in the last 7 days${sections} (first read: new pages are counted from next week)`)];
    const newest = (prev?.urls ? fresh : urls.filter((u) => u.lastmod).sort((a, b) => String(b.lastmod).localeCompare(String(a.lastmod)))).slice(0, 8);
    for (const u of newest) rows.push(cite("rival sitemap", u.url, day(u.lastmod) || today, prev?.urls ? `new page: ${u.url}` : `recently changed page: ${u.url}`));
    return withRows(rows);
  });

  parts["meta-ads"] = gated("meta-ads");
  parts["tiktok-cc"] = gated("tiktok-cc");
  return { name: rival.name, site: origin ? new URL(origin).host : null, parts, snapshot: snap };
}

// ─── The market ─────────────────────────────────────────────────────────────────────────────────────────────
/** Google autocomplete through suggestqueries.google.com (no robots.txt there, so nothing bars it). */
export async function readAutocomplete(seeds, { getText, today }) {
  if (!seeds?.length) return { error: "no search phrases were given" };
  const rows = [];
  for (const q of seeds.slice(0, 5)) {
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&hl=en&q=${encodeURIComponent(q)}`;
    const j = JSON.parse(await getText(url));
    for (const s of j?.[1] ?? []) if (typeof s === "string" && s !== q) rows.push(cite("Google autocomplete", url, today, `"${q}" → ${s}`));
  }
  return withRows(rows) ?? { error: "Google suggested nothing for the phrases" };
}

/** The AI answers duty's weekly OpenSEO read (already paid in her plan): open misses on this business's site. */
export function readAiAnswers(business, aiMisses, { host, today }) {
  if (!host) return { error: "this business has no OpenSEO AI-answer tracker" };
  if (!Array.isArray(aiMisses)) return { error: "the AI-answer misses were not in Noelle's context" };
  const mine = aiMisses.filter((m) => m?.site === host);
  if (!mine.length) return { error: `no open AI-answer miss is recorded for ${host} (the AI answers duty may not have run)` };
  return withRows(mine.slice(0, 15).map((m) => cite("OpenSEO AI answers", (m.cited_sources ?? [])[0] ? `https://${String(m.cited_sources[0]).replace(/^https?:\/\//, "")}` : `https://${host}`, m.last_missed_week ?? today,
    `AI answers to "${clip(m.prompt, 140)}" leave us out${(m.rivals ?? []).length ? `; they name ${m.rivals.slice(0, 5).join(", ")}` : ""}${(m.cited_sources ?? []).length ? `; they cite ${m.cited_sources.slice(0, 4).join(", ")}` : ""}`)));
}

/**
 * Every market source these readers own: read, or "not read: why". deps: { getText, today, seeds, aiMisses, host }.
 */
export async function readMarket(business, { fetchImpl = fetch, getText = politeFetcher(fetchImpl), today, seeds, aiMisses, host } = {}) {
  const m = {};
  try { m.autocomplete = await readAutocomplete(seeds, { getText, today }); } catch (e) { m.autocomplete = { error: clip(e?.message ?? e, 200) }; }
  m["ai-answers"] = readAiAnswers(business, aiMisses, { host, today });
  for (const id of ["paa", "trends", "reddit", "quora"]) m[id] = gated(id);
  return m;
}

// ─── Week-over-week memory ──────────────────────────────────────────────────────────────────────────────────
export const STORE_DIR = join(homedir(), ".boss-os", "noelle", "rivals");
/** A file per business: { [rival name]: snapshot }. */
export function fileStore(dir = STORE_DIR) {
  const path = (business) => join(dir, `${business.replace(/[^a-z0-9-]/gi, "")}.json`);
  return {
    get(business) { try { return existsSync(path(business)) ? JSON.parse(readFileSync(path(business), "utf8")) : {}; } catch { return {}; } },
    put(business, v) { mkdirSync(dirname(path(business)), { recursive: true }); writeFileSync(path(business), JSON.stringify(v)); },
  };
}

/**
 * The whole read for one business: rivals from its brain's map, each rival's week, the market sources.
 * → { rivals: [{ name, site, parts }] | { error }, market, note? }. Snapshots are saved only for rivals that read.
 */
export async function readBusiness(business, { brainText, ask, priv = false, fetchImpl = fetch, store = fileStore(), today, seeds, aiMisses, host, pause = sleep } = {}) {
  const getText = politeFetcher(fetchImpl);
  const named = await rivalsFromBrain(brainText, { ask, priv });
  const market = await readMarket(business, { getText, today, seeds, aiMisses, host });
  if (named.error) return { rivals: { error: named.error }, market };
  const prevAll = store.get(business);
  const reads = [];
  // Apple asks for ~20 calls a minute at most: a rival is ~3 of them, so one rival every 10 seconds.
  for (const [i, r] of named.rivals.entries()) { if (i) await pause(10_000); reads.push(await readRival(r, { getText, prev: prevAll[r.name] ?? null, today, pause })); }
  const next = { ...prevAll };
  for (const r of reads) if (Object.values(r.parts).some((p) => !p.error)) next[r.name] = r.snapshot;
  store.put(business, next);
  return { rivals: reads.map(({ snapshot, ...r }) => r), market, ...(named.note ? { note: named.note } : {}) };
}
