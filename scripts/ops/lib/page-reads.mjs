/**
 * Today's read of every page her own sites list, for the change watch (searchWatch/edits.mjs).
 * A page is read as three fingerprints: title, heading and words. Menus, header, footer, scripts,
 * forms and the search engine's own "Related questions" block are left out; an engine page (it says
 * so in its generator tag) is the engine's to check. A page or list that does not answer is
 * "unread", never "unchanged" and never "gone".
 */
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { readSitemaps } from "./sitemaps.mjs";

const UA = "Mozilla/5.0 (compatible; site-page-watch)";
const OFF = { enableJavaScriptEvaluation: false, disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true };
// search-loop render.mjs's own markers round the links it adds to an existing page.
const RELATED = ["<!-- search-loop:related -->", "<!-- /search-loop:related -->"];
const NOT_WORDS = "script,style,noscript,template,svg,nav,header,footer,aside,iframe,form,[data-search-loop],.search-loop-related";

const print = (text) => createHash("sha256").update(text.replace(/\s+/g, " ").trim()).digest("hex").slice(0, 16);

function withoutRelated(html) {
  let s = html;
  for (let a = s.indexOf(RELATED[0]); a >= 0; a = s.indexOf(RELATED[0])) {
    const b = s.indexOf(RELATED[1], a);
    if (b < 0) break;
    s = s.slice(0, a) + s.slice(b + RELATED[1].length);
  }
  return s;
}

/** `{engine: true}` for an engine page, else `{parts: {title, heading, body}}`. */
export async function pageParts(html) {
  const win = new Window({ settings: OFF });
  try {
    const doc = new win.DOMParser().parseFromString(withoutRelated(html), "text/html");
    if (doc.querySelector('meta[name="generator"][content="search-loop"]')) return { engine: true };
    const title = doc.querySelector("title")?.textContent ?? "";
    const heading = [...doc.querySelectorAll("h1")].map((h) => h.textContent).join(" | ");
    const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "";
    for (const el of doc.querySelectorAll(NOT_WORDS)) el.remove();
    const mains = doc.querySelectorAll("main");
    const words = (mains.length === 1 ? mains[0] : doc.body)?.textContent ?? "";
    return { canonical, parts: { title: print(title), heading: print(heading), body: print(words) } };
  } finally {
    await win.happyDOM.close();
  }
}

const INLINE = new Set(["A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DFN", "EM", "I", "KBD", "MARK", "Q", "S", "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR"]);

/** A page's links in reading order, what it asks of search engines, the address it names and the day it says it went up. */
export async function pageFacts(html, base) {
  const win = new Window({ settings: OFF });
  try {
    const doc = new win.DOMParser().parseFromString(html, "text/html");
    const links = [];
    for (const a of doc.querySelectorAll("a[href]")) {
      try { links.push(new URL(a.getAttribute("href"), base).href); } catch { /* not an address: links nowhere */ }
    }
    const meta = (selector) => [...doc.querySelectorAll(selector)].map((m) => m.getAttribute("content") ?? "");
    const robots = meta('meta[name="robots" i], meta[name="googlebot" i]').join(" ");
    let canonical = "";
    try { const c = doc.querySelector('link[rel="canonical"]')?.getAttribute("href"); if (c) canonical = new URL(c, base).href; } catch { /* none */ }
    const data = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent).join(" ");
    const stated = [...meta('meta[property="article:published_time"]'), ...[...data.matchAll(/"datePublished"\s*:\s*"([^"]+)"/g)].map((m) => m[1])];
    const published = stated.map((d) => /^\d{4}-\d{2}-\d{2}/.exec(d)?.[0]).filter(Boolean).sort()[0] ?? null;
    return { links, robots, canonical, published };
  } finally {
    await win.happyDOM.close();
  }
}

/** A page's visible words (blocks kept apart) and where its links go, as absolute addresses. */
export async function pageLinks(html, base) {
  const win = new Window({ settings: OFF });
  try {
    const doc = new win.DOMParser().parseFromString(html, "text/html");
    const links = [];
    for (const a of doc.querySelectorAll("a[href]")) {
      try { links.push(new URL(a.getAttribute("href"), base).href); } catch { /* not an address: links nowhere */ }
    }
    for (const el of doc.querySelectorAll("script,style,noscript,template,svg,iframe")) el.remove();
    const out = [];
    const walk = (node) => {
      if (node.nodeType === 3) { out.push(node.textContent); return; }
      const block = node.nodeType === 1 && !INLINE.has(node.tagName);
      if (block) out.push(" ");
      for (const child of node.childNodes) walk(child);
      if (block) out.push(" ");
    };
    if (doc.body) walk(doc.body);
    return { text: out.join("").replace(/\s+/g, " ").trim(), links };
  } finally {
    await win.happyDOM.close();
  }
}

export async function getPage(url, { timeout = 15_000, fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(url, { redirect: "follow", signal: AbortSignal.timeout(timeout), headers: { "user-agent": UA } });
    return { status: r.status, text: await r.text(), final: r.url || url, type: r.headers.get("content-type") ?? "", robots: r.headers.get("x-robots-tag") ?? "" };
  } catch (e) {
    return { status: 0, text: "", final: url, type: "", error: e?.name ?? "error" };
  }
}

const place = (u) => { const x = new URL(u); return `${x.hostname.replace(/^www\./, "")}${x.pathname.replace(/(\/index)?(\.html)?\/*$/, "")}`; };
const FILE = /\.(xml|pdf|txt|jpe?g|png|webp|svg|gif|json|zip|ics|csv)$/i;

export async function readOne(url, site, get) {
  const r = await get(url);
  if (r.status === 404 || r.status === 410) return { url, site, status: "gone" };
  if (r.status !== 200) return { url, site, status: "unread" };
  if (place(r.final) !== place(url)) return { url, site, status: "gone" };
  if (!/text\/html/i.test(r.type)) return { url, site, status: "unread" };
  const page = await pageParts(r.text);
  return page.engine ? { url, site, status: "engine" } : { url, site, status: "ok", parts: page.parts, address: address(url, page.canonical) };
}

/** Google counts a page under its canonical address; one that names another page is not followed. */
function address(url, canonical) {
  try { const c = new URL(canonical, url); return place(c.href) === place(url) ? c.href : url; } catch { return url; }
}

/**
 * Reads the sites' listed pages, and every page with a change still waiting (it may have left the
 * list). `deadline` (ms) stops the reading in time for the job to finish: what is left is unread.
 */
export async function readPages(domains, pending = {}, { get = getPage, deadline = Infinity, now = Date.now, lanes = 6 } = {}) {
  const queue = [];
  const listNotRead = [];
  for (const domain of domains) {
    const robots = await get(`https://${domain}/robots.txt`);
    const map = await readSitemaps(domain, robots.status === 200 ? robots.text : "", get);
    if (!map.ok) listNotRead.push(domain);
    const own = [...map.urls].filter((u) => { try { return new URL(u).hostname.replace(/^www\./, "") === domain && !FILE.test(new URL(u).pathname); } catch { return false; } });
    const waiting = Object.entries(pending).filter(([, p]) => p.site === domain).map(([u]) => u);
    for (const url of new Set([...own, ...waiting])) queue.push([url, domain]);
  }
  const reads = [];
  let next = 0, late = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (next < queue.length) {
      const [url, site] = queue[next++];
      if (now() > deadline) { late += 1; reads.push({ url, site, status: "unread" }); continue; }
      reads.push(await readOne(url, site, get).catch(() => ({ url, site, status: "unread" })));
    }
  }));
  // Sites where most pages did not answer are said, so silence is never read as "nothing changed".
  const half = domains.filter((d) => {
    const mine = reads.filter((r) => r.site === d);
    return mine.length && mine.filter((r) => r.status === "unread").length * 2 > mine.length;
  });
  const notRead = [...new Set([...listNotRead, ...half])];
  return { reads, notRead, late };
}
