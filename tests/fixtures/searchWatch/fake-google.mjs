// A made-up Search Console for running scripts/ops/search-watch.mjs whole, loaded with `node --import`.
// Every property on the site list answers with flat views, except the first FAKE_UNREAD of them,
// which answer 403. Nothing leaves the machine: any other address is refused.
import SITES from "../../../src/shared/boss/searchReadiness/sites.json" with { type: "json" };

const unread = Number(process.env.FAKE_UNREAD ?? 0);
const domains = SITES.grid_repos.map((s) => s.domain);
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status });
const days = (from, to) => {
  const out = [];
  for (let d = Date.parse(from); d <= Date.parse(to); d += 86_400_000) out.push(new Date(d).toISOString().slice(0, 10));
  return out;
};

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
  throw new Error("the fake Google answers nothing else");
};
