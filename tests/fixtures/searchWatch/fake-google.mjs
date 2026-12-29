// A made-up Search Console for running scripts/ops/search-watch.mjs whole, loaded with `node --import`.
// Every property on the site list answers with flat views, except the first FAKE_UNREAD of them,
// which answer 403. Every home page answers with one link and Google lists it, so the main-page check
// has something to read. Nothing leaves the machine: any other address is refused.
import SITES from "../../../src/shared/boss/searchReadiness/sites.json" with { type: "json" };

const unread = Number(process.env.FAKE_UNREAD ?? 0);
const domains = SITES.grid_repos.map((s) => s.domain);
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const days = (from, to) => {
  const out = [];
  for (let d = Date.parse(from); d <= Date.parse(to); d += 86_400_000) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
};

// One made-up page on one of her sites, for the change watch; FAKE_NOW fixes the clock it reads days by.
const site = "howweknowdeep.com";
const title = process.env.FAKE_PAGE_TITLE;
if (process.env.FAKE_NOW) { const at = Date.parse(process.env.FAKE_NOW); Date.now = () => at; }
const page = (body, type) => new Response(body, { headers: { "content-type": type } });

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith("https://oauth2.googleapis.com/")) return answer({ access_token: "fake" });
  if (u === "https://www.googleapis.com/webmasters/v3/sites") return answer({ siteEntry: domains.map((d) => ({ siteUrl: `sc-domain:${d}`, permissionLevel: "siteFullUser" })) });
  const query = u.match(/sites\/([^/]+)\/searchAnalytics\/query$/);
  if (query) {
    const domain = decodeURIComponent(query[1]).replace("sc-domain:", "");
    if (domains.indexOf(domain) < unread) return answer({}, 403);
    const q = JSON.parse(init.body);
    return answer({ rows: q.dimensions[0] === "date" ? days(q.startDate, q.endDate).map((d) => ({ keys: [d], impressions: 100 })) : [] });
  }
  if (u.endsWith("/sitemaps")) return answer({ sitemap: [] });
  if (u.endsWith("/urlInspection/index:inspect")) return answer({ inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" } } });
  if (/^https:\/\/[^/]+\/$/.test(u)) return page('<a href="/about">About</a>', "text/html");
  if (title && u === `https://${site}/sitemap.xml`) return page(`<urlset><url><loc>https://${site}/a-page</loc></url></urlset>`, "application/xml");
  if (title && u === `https://${site}/a-page`) return page(`<html><head><title>${title}</title></head><body><main><h1>Deep water</h1><p>Words.</p></main></body></html>`, "text/html");
  // Every other site lists one page too, so leaving a client's site out is the watch's own doing.
  const other = title && u.match(/^https:\/\/([^/]+)\/(sitemap\.xml|listed-page)$/);
  if (other) return other[2] === "sitemap.xml" ? page(`<urlset><url><loc>https://${other[1]}/listed-page</loc></url></urlset>`, "application/xml") : page("<title>Same</title><main>Words.</main>", "text/html");
  throw new Error("the fake Google answers nothing else");
};
