/** The pages a site lists: robots.txt's sitemaps and /sitemap.xml, one level of index. `get(url)` -> {status, text, error}. */
const locs = (xml) => [...String(xml).matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
const lastmods = (xml) => [...String(xml).matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/gi)].map((m) => m[1]);

export async function readSitemaps(host, robotsText, get) {
  const roots = [...new Set([...(robotsText ?? "").matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]).concat([`https://${host}/sitemap.xml`]))];
  const children = [], urls = new Set(), seen = new Set(), urlLastmod = {}; let any = false;
  const visit = async (u, depth) => {
    if (seen.has(u)) return; seen.add(u);
    const r = await get(u);
    if (r.status !== 200) { children.push({ url: u, status: r.status ?? r.error, count: 0 }); return; }
    any = true;
    if (/<sitemapindex/i.test(r.text)) { if (depth < 2) for (const c of locs(r.text)) await visit(c, depth + 1); return; }
    const l = locs(r.text);
    children.push({ url: u, status: 200, count: l.length, lastmods: lastmods(r.text) });
    for (const x of l) urls.add(x);
    // Each page's own lastmod (the consolidation queue's age floor).
    for (const m of r.text.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
      const loc = locs(m[1])[0], lm = lastmods(m[1])[0];
      if (loc && lm) urlLastmod[loc] = lm;
    }
  };
  for (const r of roots) await visit(r, 0);
  return { ok: any, why: any ? null : "no sitemap answered 200", roots, children, urls, urlLastmod };
}
