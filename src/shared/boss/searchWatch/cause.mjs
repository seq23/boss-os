/**
 * WHY A SITE FELL, from evidence only. `classify` is pure; `gather` reads the live site, Search
 * Console and the repo. A read that fails is listed as "couldn't check", never as fine, and nothing
 * here claims to know Google's reasons: it says what was found. The numbers below came from the brief
 * and the panel, not from a fit: REVIEW WITH THE FALL RULES (20 Feb 2027).
 */
export const CAUSE = Object.freeze({
  sample: 10,                  // pages that lost the most views, plus the home page
  badPages: 3,                 // this many broken, hidden or re-pointed pages is a fault, not an accident
  newPages: { days: 30, min: 20, share: 0.5 }, // published before the fall, against the site's whole size
  notIndexed: { min: 10, share: 0.25 },        // of the engine's checked pages, not in Google's index
  oneSearch: 0.6,              // one search made this share of the views before the fall
  deployDays: 3,
});

export const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** Does robots.txt stop Googlebot from the whole site? Its own group wins over `*`. */
export function robotsBlocks(text) {
  const groups = [];
  let group = null;
  let naming = false;
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!naming) groups.push((group = { agents: [], disallow: [], allow: [] }));
      group.agents.push(value.toLowerCase());
      naming = true;
    } else {
      naming = false;
      if (group && (key === "disallow" || key === "allow")) group[key].push(value);
    }
  }
  const mine = groups.filter((g) => g.agents.includes("googlebot"));
  const used = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  return used.some((g) => g.disallow.includes("/") && !g.allow.includes("/"));
}

/** `noindex` and the canonical address out of a page's head and headers. */
export function readPage(html, headers = {}) {
  const tags = String(html).match(/<(meta|link)\b[^>]*>/gi) ?? [];
  const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(tag)?.[1] ?? "";
  const noindex = /noindex/i.test(headers["x-robots-tag"] ?? "")
    || tags.some((t) => /^(robots|googlebot)$/i.test(attr(t, "name")) && /noindex/i.test(attr(t, "content")));
  const canonical = tags.filter((t) => /^<link/i.test(t) && attr(t, "rel").toLowerCase() === "canonical").map((t) => attr(t, "href"))[0] ?? null;
  return { noindex, canonical };
}

/** The reasons a fault is ours and fixable, in plain words. Empty when none was found. */
export function faults(domain, ev, c = CAUSE) {
  const out = [];
  if (ev.robots?.blocked) out.push("robots.txt now blocks Google");
  const home = ev.home;
  if (home && home.status >= 400) out.push(`the home page answers ${home.status}`);
  if (home && home.noindex) out.push("the home page tells Google not to index it");
  if (home?.to && host(home.to) !== domain) out.push(`the home page now sends visitors to ${host(home.to)}`);
  if (ev.sitemap && !ev.sitemap.ok && ev.sitemap.status) out.push(`the sitemap answers ${ev.sitemap.status}`);
  if (ev.sitemap?.ok && !ev.sitemap.count) out.push("the sitemap lists no pages");
  const pages = ev.pages ?? [];
  const index = ev.index ?? [];
  const many = (n, words) => { if (n >= c.badPages) out.push(`${n} of the ${words}`); };
  many(pages.filter((p) => p.status >= 400).length, `${pages.length} pages that lost most no longer load`);
  many(pages.filter((p) => p.noindex).length, `${pages.length} pages that lost most tell Google not to index them`);
  if (pages.some((p) => p.canonical && host(p.canonical) && host(p.canonical) !== domain)) out.push("pages name another site as their real address");
  many(index.filter((i) => /DISALLOWED/.test(i.robotsTxtState ?? "") || /^BLOCKED/.test(i.indexingState ?? "")).length, `${index.length} pages Google checked are blocked`);
  many(index.filter((i) => /NOT_FOUND|SERVER_ERROR|REDIRECT_ERROR|ACCESS_|BLOCKED/.test(i.pageFetchState ?? "")).length, `${index.length} pages Google checked could not be fetched`);
  return out;
}

/**
 * One cause, the words for it, and what could not be checked. Strongest evidence first. `short` is the
 * same finding in a few words for the first run's one-line-a-site list, null when nothing was found.
 */
export function classify(domain, ev, c = CAUSE) {
  const unchecked = ev.unchecked ?? [];
  const found = (kind, words, short = null) => ({ kind, words, short, unchecked });
  const broken = faults(domain, ev, c);
  if (broken.length) return found("technical", `a technical fault: ${broken.slice(0, 2).join("; ")}`, broken[0]);
  if (ev.queries?.topShare >= c.oneSearch) return found("one_search", `one search, "${ev.queries.top}", had made up ${Math.round(ev.queries.topShare * 100)}% of the views`, `one search had made up ${Math.round(ev.queries.topShare * 100)}% of its views`);
  const n = ev.published;
  if (n && n.recent >= c.newPages.min && n.recent >= c.newPages.share * n.total) return found("new_pages", `${n.recent} of its ${n.total} pages were published in the ${c.newPages.days} days before`, `${n.recent} of its ${n.total} pages were new just before`);
  const x = ev.indexed;
  if (x && x.checked >= c.notIndexed.min && x.out > c.notIndexed.share * x.checked) return found("google", `no fault found on the pages; ${x.out} of ${x.checked} checked pages are not in Google's index`, `${x.out} of ${x.checked} checked pages not in Google's index`);
  return found("unknown", "no cause found yet");
}
