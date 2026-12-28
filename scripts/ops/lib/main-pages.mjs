/**
 * A selling site's main pages, read from the live home page: the home page and up to 14 pages it links
 * to, each with any date that says how long it has been live. searchWatch/mainPages.mjs holds the rules.
 * A page that could not be read is `unread` ("not checked"); one that is gone, noindex, or moved off
 * the site is not a main page and is left out.
 */
import { getPage, pageFacts } from "./page-reads.mjs";
import { readSitemaps } from "./sitemaps.mjs";
import { MAIN, sitePage } from "../../../src/shared/boss/searchWatch/mainPages.mjs";

// Links that turn out not to be main pages (dead, noindex, moved) still cost a read.
const TRIES = 40;

export async function readMain(domain, known = [], { get = getPage } = {}) {
  const home = await get(`https://${domain}/`);
  if (home.status !== 200) return { ok: false, why: home.status ? `the home page answered ${home.status}` : "the home page did not answer" };
  if (!/text\/html/i.test(home.type)) return { ok: false, why: "the home page is not a web page" };
  const homeUrl = sitePage(home.final, domain);
  if (!homeUrl) return { ok: false, why: "the home page sends visitors off the site" };
  const facts = await pageFacts(home.text, home.final);
  const linked = [...new Set(facts.links.map((l) => sitePage(l, domain)).filter((u) => u && u !== homeUrl))];
  if (!linked.length) return { ok: false, why: "the home page links to no page of its own (an app shell or a broken page)" };

  const robots = await get(`https://${domain}/robots.txt`);
  const map = await readSitemaps(domain, robots.status === 200 ? robots.text : "", get);
  const dated = (url, published) => ({ url, published, lastmod: map.urlLastmod?.[url] ?? null });

  // The home page is always asked about: a selling site's front door is never left out on purpose.
  const pages = [dated(homeUrl, facts.published)];
  const had = new Set([homeUrl]);
  const add = (page) => { if (!had.has(page.url)) { had.add(page.url); pages.push(page); } };
  const readOne = async (url) => {
    const r = await get(url);
    if (r.status === 404 || r.status === 410) return;
    const final = sitePage(r.final, domain);
    if (r.status !== 200) { if (final) add({ ...dated(url, null), unread: true }); return; }
    if (!final || !/text\/html/i.test(r.type)) return;
    const f = await pageFacts(r.text, r.final);
    if (/noindex/i.test(`${f.robots} ${r.robots ?? ""}`)) return;
    // Google lists a page under the address it names as its own.
    const own = f.canonical ? sitePage(f.canonical, domain) : final;
    if (own) add(dated(own, f.published));
  };
  let tried = 0;
  for (const url of linked) {
    if (pages.length > MAIN.linked || tried >= TRIES) break;
    tried += 1;
    await readOne(url);
  }
  // A page already in a finding is read again even when the home page no longer links to it.
  for (const url of known) if (!had.has(url) && sitePage(url, domain)) await readOne(url);
  return { ok: true, pages };
}
