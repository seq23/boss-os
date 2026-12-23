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
  started: 3,                  // a change is before the fall only if dated this many days before it opened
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

/** 410 is a page taken down on purpose. It is never a fault, whatever its error page or Google's check says. */
const GONE = 410;

const isHome = (url) => { try { return new URL(url).pathname === "/"; } catch { return false; } };

/** The home page and many others all gone at once may be a choice or a fault, so it is named as possibly one. */
function allGone(ev, c) {
  const others = (ev.pages ?? []).filter((p) => p.status === GONE && !isHome(p.url)).length;
  return ev.home?.status === GONE && others >= c.badPages ? `the home page and ${others} other pages all answer 410 (gone), a possible fault unless that was on purpose` : null;
}

/** What Google's own page check found broken, out of `total` pages checked. */
function indexFaults(index, total, c) {
  const out = [];
  const many = (n, words) => { if (n >= c.badPages) out.push(`${n} of the ${total} pages Google checked ${words}`); };
  many(index.filter((i) => /DISALLOWED/.test(i.robotsTxtState ?? "") || /^BLOCKED/.test(i.indexingState ?? "")).length, "are blocked");
  many(index.filter((i) => /NOT_FOUND|SERVER_ERROR|REDIRECT_ERROR|ACCESS_|BLOCKED/.test(i.pageFetchState ?? "")).length, "could not be fetched");
  return out;
}

const removedPages = (ev) => new Set((ev.pages ?? []).filter((p) => p.status === GONE).map((p) => p.url));
const stillThere = (ev) => { const gone = removedPages(ev); return (ev.index ?? []).filter((i) => !gone.has(i.url)); };

/** What was taken down on purpose, said apart from the faults. */
export function removed(ev, c = CAUSE) {
  const out = [];
  if (allGone(ev, c)) return out;
  if (ev.home?.status === GONE) out.push("the home page is removed on purpose");
  const n = (ev.pages ?? []).filter((p) => p.status === GONE).length;
  if (n >= c.badPages) out.push(`${n} of the ${ev.pages.length} pages that lost most are removed on purpose`);
  return out;
}

/** The faults there today that are ours and fixable, in plain words. Empty when none was found. */
export function faults(domain, ev, c = CAUSE) {
  const out = [];
  const gone = allGone(ev, c);
  if (gone) out.push(gone); // first, so the two items a line keeps never leave it out
  if (ev.robots?.blocked) out.push("robots.txt now blocks Google");
  const home = ev.home;
  if (home && home.status >= 400 && home.status !== GONE) out.push(`the home page answers ${home.status}`);
  if (home && home.noindex && home.status < 400) out.push("the home page tells Google not to index it");
  if (home?.to && host(home.to) !== domain) out.push(`the home page now sends visitors to ${host(home.to)}`);
  const closed = ev.sitemap?.status === GONE && home?.status === GONE; // its sitemap went with it
  if (ev.sitemap && !ev.sitemap.ok && ev.sitemap.status && !closed) out.push(`the sitemap answers ${ev.sitemap.status}`);
  if (ev.sitemap?.ok && !ev.sitemap.count) out.push("the sitemap lists no pages");
  const pages = ev.pages ?? [];
  // An error page's own tags say nothing about the site, so only pages that answer are read for them.
  const up = pages.filter((p) => !(p.status >= 400));
  const many = (n, words) => { if (n >= c.badPages) out.push(`${n} of the ${words}`); };
  many(pages.filter((p) => p.status >= 400 && p.status !== GONE).length, `${pages.length} pages that lost most no longer load`);
  many(up.filter((p) => p.noindex).length, `${pages.length} pages that lost most tell Google not to index them`);
  if (up.some((p) => p.canonical && host(p.canonical) && host(p.canonical) !== domain)) out.push("pages name another site as their real address");
  const index = stillThere(ev);
  return [...out, ...indexFaults(index, index.length, c)];
}

/**
 * The finding for one fallen site. A CAUSE is named only when the evidence dates it before the fall
 * (`ev.before`): then `words` and `short` say it. Otherwise `words` is "not known yet", `short` is
 * null, and `seen` is what is there today, which is not claimed to be why. `kind` "technical" means a
 * fault to repair is there, named or not.
 */
export function classify(domain, ev, c = CAUSE) {
  const unchecked = ev.unchecked ?? [];
  const found = (kind, words, short) => ({ kind, words, short, seen: null, unchecked });
  const unnamed = (kind, ...seen) => ({ kind, words: "not known yet", short: null, seen: [...removed(ev, c), ...seen].slice(0, 2).join("; ") || null, unchecked });
  // Only Google's check says when: a page it already failed to fetch before the fall was broken then.
  const index = stillThere(ev);
  const dated = indexFaults(index.filter((i) => ev.before && i.lastCrawlTime && i.lastCrawlTime.slice(0, 10) <= ev.before), index.length, c);
  if (dated.length) return { ...found("technical", `a technical fault: ${dated.slice(0, 2).join("; ")}`, dated[0]), seen: allGone(ev, c) };
  const broken = faults(domain, ev, c);
  if (broken.length) return unnamed("technical", ...broken);
  if (ev.queries?.topShare >= c.oneSearch) return found("one_search", `one search, "${ev.queries.top}", had made up ${Math.round(ev.queries.topShare * 100)}% of the views`, `one search had made up ${Math.round(ev.queries.topShare * 100)}% of its views`);
  const n = ev.published;
  if (n && n.recent >= c.newPages.min && n.recent >= c.newPages.share * n.total) return found("new_pages", `${n.recent} of its ${n.total} pages were published in the ${c.newPages.days} days before`, `${n.recent} of its ${n.total} pages were new just before`);
  const x = ev.indexed;
  if (x && x.checked >= c.notIndexed.min && x.out > c.notIndexed.share * x.checked) return unnamed("google", `${x.out} of ${x.checked} checked pages are not in Google's index`);
  return unnamed("unknown");
}
