import { describe, expect, it } from "vitest";
import { classify, faults, readPage, robotsBlocks } from "../src/shared/boss/searchWatch/cause.mjs";
import { gather, losers } from "../src/shared/boss/searchWatch/gather.mjs";

const fine = () => ({ unchecked: [], robots: { blocked: false }, home: { status: 200, noindex: false, to: null }, sitemap: { ok: true, count: 40 }, pages: [], index: [] });
const page = (o: object) => ({ status: 200, noindex: false, canonical: null, ...o });
const why = (ev: any) => classify("a.test", ev);

describe("the cause, from evidence only", () => {
  it("each fault of ours is technical and named", () => {
    expect(why({ ...fine(), robots: { blocked: true } })).toMatchObject({ kind: "technical", words: expect.stringContaining("robots.txt now blocks Google") });
    expect(faults("a.test", { ...fine(), home: { status: 500 } })).toEqual(["the home page answers 500"]);
    expect(faults("a.test", { ...fine(), home: { status: 200, noindex: true } })).toEqual(["the home page tells Google not to index it"]);
    expect(faults("a.test", { ...fine(), home: { status: 200, to: "https://other.test/" } })).toEqual(["the home page now sends visitors to other.test"]);
    expect(faults("a.test", { ...fine(), sitemap: { ok: false, status: 404 } })).toEqual(["the sitemap answers 404"]);
    expect(faults("a.test", { ...fine(), sitemap: { ok: true, count: 0 } })).toEqual(["the sitemap lists no pages"]);
    const three = (o: object) => [page(o), page(o), page(o), page({})];
    expect(faults("a.test", { ...fine(), pages: three({ status: 404 }) })).toEqual(["3 of the 4 pages that lost most no longer load"]);
    expect(faults("a.test", { ...fine(), pages: three({ noindex: true }) })).toEqual(["3 of the 4 pages that lost most tell Google not to index them"]);
    expect(faults("a.test", { ...fine(), pages: [page({ canonical: "https://other.test/x" })] })).toEqual(["pages name another site as their real address"]);
    const gone = { pageFetchState: "NOT_FOUND", robotsTxtState: "DISALLOWED" };
    expect(faults("a.test", { ...fine(), index: [gone, gone, gone] })).toEqual(["3 of the 3 pages Google checked are blocked", "3 of the 3 pages Google checked could not be fetched"]);
  });
  it("one broken page, its own www address and an indexed 200 page are not a fault", () => {
    const ev = { ...fine(), pages: [page({ status: 404 }), page({ canonical: "https://www.a.test/x" })], index: [{ coverageState: "Submitted and indexed", pageFetchState: "SUCCESSFUL", robotsTxtState: "ALLOWED" }] };
    expect(faults("a.test", ev)).toEqual([]);
    // It does not clear the fall either: it stays a fall with no cause found.
    expect(why(ev)).toMatchObject({ kind: "unknown" });
  });
  it("one search, too many new pages and Google not keeping pages, each only past its line", () => {
    expect(why({ ...fine(), queries: { top: "q", topShare: 0.62 } }).kind).toBe("one_search");
    expect(why({ ...fine(), queries: { top: "q", topShare: 0.59 } }).kind).toBe("unknown");
    expect(why({ ...fine(), published: { recent: 20, total: 40 } }).kind).toBe("new_pages");
    expect(why({ ...fine(), published: { recent: 19, total: 20 } }).kind).toBe("unknown");
    expect(why({ ...fine(), published: { recent: 30, total: 400 } }).kind).toBe("unknown");
    expect(why({ ...fine(), indexed: { checked: 20, out: 6 } }).kind).toBe("google");
    expect(why({ ...fine(), indexed: { checked: 20, out: 5 } }).kind).toBe("unknown");
    expect(why({ ...fine(), indexed: { checked: 9, out: 9 } }).kind).toBe("unknown");
  });
  it("reads robots.txt as Googlebot would, and noindex and canonical from the page or its header", () => {
    expect(robotsBlocks("User-agent: *\nDisallow: /")).toBe(true);
    expect(robotsBlocks("User-agent: *\nDisallow: /admin")).toBe(false);
    expect(robotsBlocks("User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /")).toBe(false);
    expect(robotsBlocks("User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nDisallow:")).toBe(false);
    expect(readPage('<meta content="noindex, follow" name="robots"><link href="https://a.test/" rel="canonical">')).toEqual({ noindex: true, canonical: "https://a.test/" });
    expect(readPage("<p>noindex is a word</p>", { "x-robots-tag": "noindex" }).noindex).toBe(true);
  });
  it("takes the pages that lost the most", () => {
    const row = (u: string, n: number) => ({ keys: [u], impressions: n });
    expect(losers([row("a", 10), row("b", 100), row("c", 5)], [row("c", 9), row("b", 10)], 1)).toEqual(["b"]);
  });
});

const res = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
/** Every outside read the check makes, answered well; `down` makes the ones it matches fail. */
const world = (down: RegExp | null) => async (url: any, init: any = {}) => {
  const u = String(url);
  if (down?.test(u + String(init.body ?? ""))) throw new Error("down");
  if (u.endsWith("robots.txt")) return res("User-agent: *\nAllow: /");
  if (u.endsWith("sitemap.xml")) return res("<urlset><url><loc>https://a.test/x</loc></url></urlset>");
  if (u.endsWith("/sitemaps")) return res({ sitemap: [] });
  if (u.includes("searchAnalytics")) {
    const b = JSON.parse(init.body);
    const n = b.startDate < "2026-12-10" ? 500 : 1;
    return res({ rows: [{ keys: [b.dimensions[0] === "page" ? "https://a.test/x" : "q"], impressions: n }] });
  }
  if (u.includes("index:inspect")) return res({ inspectionResult: { indexStatusResult: { coverageState: "Crawled - currently not indexed" } } });
  if (u.includes("pages.json")) return res({ pages: { x: { published_at: "2026-12-01T00:00:00Z", indexed: false } } });
  if (u.includes("/commits")) return res([{ sha: "abcdef0123", commit: { message: "release\n\nbody" } }]);
  if (u.includes("incidents")) return res([{ begin: "2026-12-09T00:00:00Z", end: "2026-12-20T00:00:00Z", external_desc: "an update" }]);
  return res("<html></html>");
};
const ask = (down: RegExp | null) => gather("a.test", "2026-12-12", { token: "t", siteUrl: "sc-domain:a.test", repo: "o/r", today: "2026-12-20", fetchImpl: world(down) as any });

describe("every outside read, failing", () => {
  it("answered, everything is in the evidence and nothing is unchecked", async () => {
    const ev = await ask(null);
    expect(ev.unchecked).toEqual([]);
    expect(ev).toMatchObject({ robots: { blocked: false }, published: { recent: 1 }, indexed: { checked: 1, out: 1 }, queries: { top: "q" }, commits: [{ sha: "abcdef01", message: "release" }] });
    expect(ev.pages).toHaveLength(1);
    expect(ev.index).toHaveLength(1);
    expect(ev.incidents).toHaveLength(1);
  });
  it.each([
    [/robots\.txt$/, "robots.txt"],
    [/a\.test\/$/, "the home page"],
    [/sitemap\.xml$/, "the sitemap"],
    [/\/sitemaps$/, "Google's sitemap list"],
    [/"page"/, "which pages lost views"],
    [/"query"/, "which searches lost views"],
    [/a\.test\/x$/, "the pages that lost views"],
    [/index:inspect/, "Google's page check"],
    [/pages\.json/, "the page engine's records"],
    [/\/commits/, "what was released around that day"],
    [/incidents/, "Google's status page"],
  ])("%s down is said as not checked, never as fine", async (down, name) => {
    const ev = await ask(down);
    expect(ev.unchecked).toContain(name);
    expect(classify("a.test", ev).unchecked).toContain(name);
  });
  it("a site with no repo on record says so", async () => {
    const ev = await gather("a.test", "2026-12-12", { token: "t", siteUrl: "s", repo: null, today: "2026-12-20", fetchImpl: world(null) as any });
    expect(ev.unchecked).toContain("the repo (none on record)");
  });
});
