/**
 * MAIN PAGES GOOGLE DOES NOT LIST (28 Dec 2026). The daily watch speaks when a site LOSES views, so a
 * page Google never listed was nobody's news. Once a week, inside that run, Google is asked about each
 * selling site's home page and up to 14 pages the home page links to. Rules (FEATURE_RULES: Search watch):
 *   - listed only on Google's PASS; a page that could not be read or asked about is "not checked",
 *     never listed and never missing, and a finding never closes over one;
 *   - a page is reported once it has been live 21 days; with no date anywhere it is new when first
 *     seen, and that day is kept;
 *   - one open finding a site; many sites losing listed pages at once is Google or the data, not them;
 *   - nothing is ever removed, hidden or rewritten: the work is a repair card.
 * Pure apart from the hands passed in; scripts/ops/lib/main-pages.mjs does the reading.
 */
import SITES from "../searchReadiness/sites.json" with { type: "json" };
import BUSINESSES from "../business-map.json" with { type: "json" };
import { mayAutoFix } from "../siteAudit/repoPolicy.mjs";
import { siteInfo } from "./sites.mjs";
import { THRESHOLDS } from "./rules.mjs";

export const MAIN = Object.freeze({ linked: 14, days: 21, outageDays: 7 });
export const PAGES_PREFIX = "output:search-pages:";
export const ALL_LISTED = "Google lists every main page";
export const REPORTED_LISTED = "No reported page is still unlisted; newer pages are not listed yet";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ms = (day) => Date.parse(`${day}T00:00:00Z`);
const bare = (host) => String(host).replace(/^www\./, "");

/** Every site that sells, from the one site list: her own sites and those the search engine publishes for. */
export const sellingSites = (map = SITES) => map.grid_repos
  .filter((r) => (r.group === "divine_9" || r.search_loop) && !map.dropped.some((d) => d.domain === r.domain))
  .map((r) => r.domain);

/**
 * What may be done with a site's missing pages. A client's row whose business is one of hers on the
 * business map is worked like her own; a friend's site is only told to her; a site the watch never acts
 * on is reported with no repair card.
 */
export function workFor(domain, map = SITES, businesses = BUSINESSES.businesses) {
  const row = map.grid_repos.find((r) => r.domain === domain);
  if (!row) return { file: false, card: false, repo: null };
  const client = row.category === "client";
  const hers = !client || businesses.some((b) => b.key !== "friends" && [b.label, ...(b.aliases ?? [])].includes(row.business));
  const card = hers && (client || siteInfo(domain).act) && Boolean(row.repo) && mayAutoFix(row.repo);
  return { file: hers, card, repo: row.repo ?? null };
}

// Paths that are not pages a searcher should find: files, sign-in, buying steps and legal pages.
const NOT_MAIN = /^(log-?in|sign-?(in|up|out)|log-?out|register|account|accounts|my-account|admin|dashboard|cart|checkout|pay|thank-?you|thanks|unsubscribe|privacy(-policy)?|privacidad|terms(-of-(service|use)|-and-conditions)?|terminos|refunds?(-policy)?|disclaimer|cookies?(-policy)?|legal|accessibility|(affiliate-)?disclosure|cdn-cgi|api)(\.html?)?$/i;
const FILE = /\.(xml|pdf|txt|jpe?g|png|webp|avif|svg|gif|ico|json|zip|ics|csv|mp4|mp3|apk|webmanifest|js|css)$/i;

/** One of the site's own pages that could be a main page, with no query or fragment; else null. */
export function sitePage(address, domain) {
  let u;
  try { u = new URL(address); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || bare(u.hostname) !== domain) return null;
  if (FILE.test(u.pathname) || u.pathname.split("/").some((part) => NOT_MAIN.test(part))) return null;
  u.search = "";
  u.hash = "";
  u.protocol = "https:";
  return u.href;
}

/** Google's answer about one address. Only PASS is listed; no answer is not an answer. */
export function answerOf(r) {
  if (!r?.ok) return { state: "unchecked", words: r?.why ?? "not asked" };
  const v = r.result?.verdict;
  const words = String(r.result?.coverageState ?? "").slice(0, 80);
  const crawled = String(r.result?.lastCrawlTime ?? "").slice(0, 10);
  if (v === "PASS") return { state: "listed", words, crawled };
  if (v === "NEUTRAL" || v === "FAIL") return { state: "missing", words: words || "not listed", crawled };
  return { state: "unchecked", words: "Google gave no verdict" };
}

/** The earliest day the page is known to have been live: today when nothing says. */
export const liveSince = (today, ...days) => days.filter((d) => DAY.test(d ?? "") && d <= today).sort()[0] ?? today;
export const oldEnough = (since, today) => ms(today) - ms(since) >= MAIN.days * 86_400_000;

/** The Monday of a day's week: one check a site a week, on whichever day the job gets to it. */
export const weekOf = (day) => new Date(ms(day) - ((new Date(ms(day)).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);

/**
 * One site's answers against what was known. `pages` are `{ url, published?, lastmod?, answer }`; a page
 * that is gone or now noindex is simply not among them.
 */
export function judgeSite(prior = {}, pages, today) {
  const wasMissing = new Map((prior.missing ?? []).map((m) => [m.url, m]));
  const wasListed = new Set(prior.listed ?? []);
  const seen = {};
  const out = { listed: [], missing: [], young: [], unchecked: [], back: [], fresh: [], lost: [], keep: [] };
  for (const p of pages) {
    const a = p.answer;
    const before = prior.seen?.[p.url];
    if (a.state === "listed") {
      out.listed.push(p.url);
      if (wasMissing.has(p.url)) out.back.push(p.url);
      continue;
    }
    const since = liveSince(today, before, p.published, p.lastmod, a.crawled);
    seen[p.url] = since;
    if (a.state === "unchecked") {
      out.unchecked.push({ url: p.url, words: a.words });
      if (wasMissing.has(p.url)) out.missing.push(wasMissing.get(p.url));
      if (wasListed.has(p.url)) out.keep.push(p.url);
      continue;
    }
    if (wasListed.has(p.url)) out.lost.push(p.url);
    if (!wasMissing.has(p.url) && !oldEnough(since, today)) { out.young.push({ url: p.url, words: a.words, since }); continue; }
    out.missing.push({ url: p.url, words: a.words });
    if (!wasMissing.has(p.url)) out.fresh.push(p.url);
  }
  return { ...out, seen };
}

/** Google or the data, not the sites: the views watch's own share, over pages that had been listed. */
export function sharedOutage(judged, total = judged.length) {
  const { share, minRed } = THRESHOLDS.outage;
  const known = judged.filter((j) => j.hadListed);
  const red = known.filter((j) => j.lost.length);
  if (red.length >= minRed && red.length / known.length >= share) return true;
  const answered = judged.filter((j) => j.listed.length + j.missing.length + j.young.length);
  // Nothing at all listed across half the selling sites or more is an answer about Google, not about them.
  return answered.length >= Math.max(minRed, total * share) && answered.every((j) => !j.listed.length);
}

const path = (url) => new URL(url).pathname;

const WHO = (noelleOff) => `Danielle fixes it; ${noelleOff ? "Noelle chases once she is on, Simone while she is off" : "Noelle chases"}.`;

/** The finding's words, kept inside the alarm store's 600 characters. */
export function pagesText({ domain, missing, back = [], card, noelleOff }) {
  const list = (urls, room) => {
    let said = "";
    let n = 0;
    for (const u of urls) {
      const next = said ? `${said}, ${path(u)}` : path(u);
      if (next.length > room) break;
      said = next;
      n += 1;
    }
    return n < urls.length ? `${said} and ${urls.length - n} more` : said;
  };
  const who = card ? WHO(noelleOff) : "Reported only: the watch changes nothing on this site.";
  return `Google does not list ${missing.length} main page${missing.length === 1 ? "" : "s"} on ${domain}: ${list(missing, 300)}.${back.length ? ` Listed again since last week: ${list(back, 80)}.` : ""} ${who}`;
}

export function pagesCard({ domain, repo, pages }) {
  return {
    title: `Google does not list main pages on ${domain}`,
    prompt: `seq23/${repo} — Google does not list these main pages of ${domain}, each live for ${MAIN.days} days or more: ${pages.map((p) => `${p.url} (${p.words})`).join("; ")}. Find why on the live site (links to the page, canonical, robots, sitemap, text that repeats another page) and fix it in this repo. Do not remove, hide or rewrite pages, and do not mark one noindex: that is the owner's call.`,
  };
}

/** The one morning line: sites that got worse, then sites that recovered. Empty means nothing to say. */
export function morningLine({ worse, recovered, newer = [], stuck = [], noelleOff }) {
  const names = (rows) => rows.map((r) => `${r.domain} (${r.count})`).join(", ");
  const ours = worse.filter((w) => w.file && w.card);
  const told = worse.filter((w) => w.file && !w.card);
  const friends = worse.filter((w) => !w.file);
  const parts = [];
  if (ours.length) parts.push(`Google does not list some main pages on ${names(ours)}. ${WHO(noelleOff)}`);
  if (told.length) parts.push(`Not listed, reported only: ${names(told)}.`);
  if (friends.length) parts.push(`Not listed on friends' sites, nothing is changed there: ${names(friends)}.`);
  if (recovered.length) parts.push(`Every main page is listed again on ${recovered.join(", ")}.`);
  // A page too new to report is still not listed, so these sites are never said to have every page listed.
  for (const n of newer) parts.push(`No page reported on ${n.domain} is still unlisted; ${n.count} newer page${n.count === 1 ? " is" : "s are"} under ${MAIN.days} days old and not listed yet.`);
  if (stuck.length) parts.push(`Main pages could not be checked today on ${stuck.map((s) => `${s.domain} (${s.why})`).join(", ")}. Each is tried again daily.`);
  return parts.join(" ");
}

export const emptyMemory = () => ({ version: 1, sites: {}, outageSince: null, line: null });

/**
 * The week's check. Hands: `read(domain, knownUrls)` -> `{ ok, why?, pages }`, `ask(domain, url)` ->
 * the inspect answer, `file(body)` and `card(body)` (both throw on failure). A site not finished (not
 * read, a page not asked, a finding not filed) is not stamped, so tomorrow's run takes it again.
 */
export async function checkMainPages(memory, today, { read, ask, file, card, domains = sellingSites(), deadline = Infinity, now = Date.now, lanes = 8, noelleOff = true }) {
  const mem = memory ?? emptyMemory();
  const week = weekOf(today);
  const out = { memory: structuredClone(mem), report: [], checked: 0, notChecked: [], failed: [], outage: false, late: 0, due: 0, checkedThisWeek: false };
  // The longest unchecked first, so a slow day never leaves the same sites behind.
  const due = domains.filter((d) => mem.sites[d]?.week !== week)
    .sort((a, b) => String(mem.sites[a]?.checked ?? "").localeCompare(String(mem.sites[b]?.checked ?? "")));
  out.due = due.length;
  const judged = [];
  let next = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    while (next < due.length) {
      const domain = due[next++];
      if (now() > deadline) { out.late += 1; continue; }
      const prior = mem.sites[domain] ?? {};
      const known = (prior.missing ?? []).map((m) => m.url);
      const got = await read(domain, known).catch((e) => ({ ok: false, why: String(e?.message ?? e).slice(0, 120) }));
      if (!got.ok) { out.notChecked.push({ domain, why: got.why }); continue; }
      const pages = [];
      let refused = null;
      for (const p of got.pages) {
        let r = refused ?? (p.unread ? { ok: false, why: "the page did not answer" } : await ask(domain, p.url).catch((e) => ({ ok: false, why: String(e?.message ?? e).slice(0, 120) })));
        // Google's allowance is used up or the property is closed to us: ask that site nothing more today.
        if (!r.ok && /\b(403|429)\b/.test(r.why ?? "")) refused = r;
        pages.push({ ...p, answer: answerOf(r) });
      }
      judged.push({ domain, prior, hadListed: Boolean(prior.listed?.length), pages, ...judgeSite(prior, pages, today) });
    }
  }));
  judged.sort((a, b) => domains.indexOf(a.domain) - domains.indexOf(b.domain));
  out.report = judged;
  if (sharedOutage(judged, domains.length)) {
    const since = mem.outageSince ?? today;
    // A week of it is no longer a bad day: it is believed, so a real change is not hidden for ever.
    if (ms(today) - ms(since) < MAIN.outageDays * 86_400_000) {
      out.outage = true;
      out.memory.outageSince = since;
      return { ...out, line: "" };
    }
  }
  out.memory.outageSince = null;

  const worse = [];
  const recovered = [];
  const newer = [];
  for (const j of judged) {
    const { domain, prior } = j;
    const work = workFor(domain);
    let opened = prior.opened ?? null;
    let told = new Set(prior.told ?? []);
    const carded = new Set(prior.carded ?? []);
    let fresh = j.missing.filter((m) => !told.has(m.url));
    try {
      if (j.missing.length) {
        const body = () => ({ action: "raise", domain, opened, missing: j.missing.map((m) => m.url), back: j.back });
        opened ??= today;
        if (work.file) {
          const r = await file(body());
          // Closed by hand stays closed for the pages it named; a page it never named is a new finding.
          if (r?.why === "closed" && fresh.length && opened !== today) { opened = today; await file(body()); }
          const uncarded = j.missing.filter((m) => !carded.has(m.url));
          if (work.card && uncarded.length && !(r?.why === "closed" && !fresh.length)) {
            await card(pagesCard({ domain, repo: work.repo, pages: uncarded }));
            for (const m of uncarded) carded.add(m.url);
          }
        }
        if (fresh.length) worse.push({ domain, count: j.missing.length, file: work.file, card: work.card });
        told = new Set([...told, ...j.missing.map((m) => m.url)]);
      } else if (opened && !j.unchecked.length) {
        if (work.file) await file({ action: "clear", domain, opened, ...(j.young.length ? { young: j.young.length } : {}) });
        if (j.young.length) newer.push({ domain, count: j.young.length });
        else recovered.push(domain);
        opened = null;
        told = new Set();
        carded.clear();
      }
    } catch (e) {
      out.failed.push({ domain, why: String(e?.message ?? e).slice(0, 120) });
      continue;
    }
    if (!j.unchecked.length) out.checked += 1;
    out.memory.sites[domain] = {
      week: j.unchecked.length ? prior.week ?? null : week,
      checked: today,
      listed: [...j.listed, ...j.keep],
      missing: j.missing,
      seen: j.seen,
      opened,
      told: [...told],
      carded: [...carded],
      ...(j.unchecked.length && prior.said ? { said: prior.said } : {}),
    };
  }
  // Sites nothing could be checked on while others could: said once a week each, tried again daily, not a failed run.
  out.checkedThisWeek = domains.some((d) => out.memory.sites[d]?.week === week);
  const blank = (j) => j.pages.length && j.unchecked.length === j.pages.length;
  const unread = [...out.notChecked, ...judged.filter(blank).map((j) => ({ domain: j.domain, why: j.unchecked[0].words }))];
  const stuck = out.checkedThisWeek || judged.some((j) => !blank(j)) ? unread.filter((u) => mem.sites[u.domain]?.said !== week) : [];
  for (const u of stuck) out.memory.sites[u.domain] = { ...out.memory.sites[u.domain], said: week };
  const said = morningLine({ worse, recovered, newer, stuck, noelleOff });
  // A second run the same day says the morning's line again, so it is not wiped before her email.
  const earlier = mem.line?.day === today ? mem.line.text : "";
  const line = [earlier, said].filter(Boolean).join(" ");
  out.memory.line = line ? { day: today, text: line } : null;
  return { ...out, line };
}
