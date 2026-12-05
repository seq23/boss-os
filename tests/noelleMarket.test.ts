import { describe, it, expect } from "vitest";
// @ts-ignore plain ESM module
import { rivalMapLine, rivalsFromBrain, readRival, readMarket, readBusiness, politeFetcher, inAppPurchases, findApp, GATED, FEED_RETRY_MS, sectionOf, sitemapEntries, RIVAL_PART_IDS, MARKET_IDS } from "../scripts/ops/lib/noelle-market.mjs";

// Invented fixtures only: no brain text of hers, no real review words.
const BRAIN = `## Growth\n### Example app\n  - rival map (5 Dec 2026): rivals: Vaultly (apps.apple.com/us/app/id111111), pay-once vaults Boxa and Cratey, Notes Cloud (her words: \"a big rival to EXA\")\n`;
const LOOKUP = { results: [{ trackId: 111111, trackName: "Vaultly: Photo Safe", sellerName: "Vaultly Inc", sellerUrl: "https://vaultly.example", formattedPrice: "Free", averageUserRating: 4.6, userRatingCount: 1200, version: "2.0", currentVersionReleaseDate: "2026-12-01T00:00:00Z", releaseNotes: "Faster sync", trackViewUrl: "https://apps.apple.com/us/app/vaultly/id111111?uo=4" }] };
const review = (id: string, stars: number, words: string) => ({ id: { label: id }, updated: { label: "2026-12-02T10:00:00-07:00" }, "im:rating": { label: String(stars) }, title: { label: `t${id}` }, content: { label: words }, author: { name: { label: "A Person" } } });
const APP_PAGE = `<li><div class="text-pair svelte-x"><span>Vaultly Yearly</span> <span>$29.99</span></div></li><li><div class="text-pair svelte-x"><span>Vaultly Monthly</span> <span>$4.99</span></div></li>`;

type Routes = Record<string, string | number | (() => string | number)>;
function fakeFetch(routes: Routes) {
  const calls: string[] = [];
  const f = async (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).filter((k) => url.startsWith(k)).sort((a, b) => b.length - a.length)[0];
    const v = key === undefined ? 404 : typeof routes[key] === "function" ? (routes[key] as any)() : routes[key];
    if (v instanceof Error) throw v;
    return typeof v === "number" ? new Response("nope", { status: v }) : new Response(v as string, { status: 200 });
  };
  return Object.assign(f, { calls });
}
function vaultlyRoutes(over: Routes = {}): Routes {
  return {
    "https://itunes.apple.com/lookup?id=111111": JSON.stringify(LOOKUP),
    "https://itunes.apple.com/us/rss/customerreviews/id=111111": JSON.stringify({ feed: { entry: [review("r2", 2, "Charged me after the trial"), review("r1", 5, "Love it"), review("r0", 1, "Lost my photos")] } }),
    "https://apps.apple.com/robots.txt": "User-agent: *\nDisallow: /api/\n",
    "https://apps.apple.com/us/app/vaultly/id111111": APP_PAGE,
    "https://vaultly.example/robots.txt": "User-agent: *\nDisallow: /private\nSitemap: https://vaultly.example/sitemap.xml\n",
    "https://vaultly.example/pricing": "<p>Pro $3.99/mo</p>",
    "https://vaultly.example/llms.txt": "# Vaultly\n> Private photo safe\n",
    "https://vaultly.example/sitemap.xml": "<urlset><url><loc>https://vaultly.example/a</loc><lastmod>2026-11-30</lastmod></url><url><loc>https://vaultly.example/b</loc></url></urlset>",
    "https://vaultly.example/": "<title>Vaultly &amp; Co | Hide photos</title><meta name=\"description\" content=\"Hide your photos\"><h1>Your photos, private</h1>",
    ...over,
  };
}
const TODAY = "2026-12-05";
const askReturning = (text: string) => async () => ({ text });

describe("the rival list comes from the brain's rival map", () => {
  it("finds the line; a brain with none is not read", async () => {
    expect(rivalMapLine(BRAIN)?.date).toBe("5 Dec 2026");
    expect(await rivalsFromBrain("## Growth\n- nothing here\n", {})).toEqual({ error: "the business brain has no rival map line" });
  });
  it("a reading model splits the names; a name not in the line and an id not in the line are dropped", async () => {
    const ask = askReturning(JSON.stringify({ rivals: [{ name: "Vaultly", app_id: "111111" }, { name: "Boxa", app_id: "999999" }, { name: "Cratey", app_id: null }, { name: "Invented App", app_id: null }, { name: "EXA", app_id: null }] }));
    const r = await rivalsFromBrain(BRAIN, { ask });
    expect(r.rivals).toEqual([{ name: "Vaultly", appId: "111111" }, { name: "Boxa", appId: null }, { name: "Cratey", appId: null }]);
    expect(r.note).toBeUndefined();
  });
  it("without the model, only rivals written with an App Store id are read, and it says so", async () => {
    const r = await rivalsFromBrain(BRAIN, { ask: async () => ({ text: null, why: "every lane down" }) });
    expect(r.rivals).toEqual([{ name: "Vaultly", appId: "111111" }]);
    expect(r.note).toMatch(/reading lane did not answer.*only the 1 rival/);
  });
});

describe("one rival's week", () => {
  it("first read: every part read with source, URL and date; reviewer names never kept", async () => {
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes()), today: TODAY, pause: async () => {} });
    expect(Object.keys(r.parts).sort()).toEqual([...RIVAL_PART_IDS].sort());
    for (const id of ["site", "price", "reviews", "ai-files", "content"]) {
      expect(r.parts[id].error, id).toBeUndefined();
      expect(r.parts[id].items.length, id).toBeGreaterThan(0);
      for (const row of r.parts[id].rows) { expect(row.url).toMatch(/^https:\/\//); expect(row.date).toMatch(/^\d{4}-\d{2}-\d{2}$/); expect(row.source).toBeTruthy(); }
    }
    expect(r.site).toBe("vaultly.example");
    expect(r.parts.reviews.items.join("\n")).toMatch(/2★.*Charged me after the trial/);
    expect(r.parts.reviews.items.join("\n")).not.toMatch(/Love it|A Person/);
    expect(r.parts.price.items.join("\n")).toMatch(/Vaultly Yearly \$29\.99.*Vaultly Monthly \$4\.99/);
    expect(r.parts.price.items.join("\n")).toMatch(/\$3\.99\/mo/);
    expect(r.parts.content.items[0]).toMatch(/^2 pages listed, 1 dated in the last 7 days \(\/ 1\) \(first read/);
    expect(r.parts["meta-ads"].error).toBe(GATED["meta-ads"].why);
    expect(r.parts["tiktok-cc"].error).toBe(GATED["tiktok-cc"].why);
  });

  it("week over week: a changed title, a new price, a new low review and a new page are each said", async () => {
    const first = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes()), today: "2026-11-28", pause: async () => {} });
    const next = vaultlyRoutes({
      "https://vaultly.example/": "<title>Vaultly | Proof for renters</title><meta name=\"description\" content=\"Hide your photos\">",
      "https://apps.apple.com/us/app/vaultly/id111111": APP_PAGE + `<div class="text-pair svelte-x"><span>Vaultly Lifetime</span> <span>$59.99</span></div>`,
      "https://itunes.apple.com/us/rss/customerreviews/id=111111": JSON.stringify({ feed: { entry: [review("r3", 1, "Paywalled my old photos"), review("r2", 2, "Charged me after the trial")] } }),
      "https://vaultly.example/sitemap.xml": "<urlset><url><loc>https://vaultly.example/a</loc></url><url><loc>https://vaultly.example/b</loc></url><url><loc>https://vaultly.example/guides/move-out-checklist</loc></url><url><loc>https://vaultly.example/guides/deposit-letter</loc></url></urlset>",
    });
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(next), prev: first.snapshot, today: TODAY, pause: async () => {} });
    const all = (id: string) => r.parts[id].items.join("\n");
    expect(all("site")).toContain(`title CHANGED since 2026-11-28: was "Vaultly & Co | Hide photos", now "Vaultly | Proof for renters"`);
    expect(all("price")).toMatch(/NEW Vaultly Lifetime \$59\.99/);
    expect(all("reviews")).toMatch(/Paywalled my old photos/);
    expect(all("reviews")).not.toMatch(/Charged me after the trial/); // seen last week
    expect(all("content")).toMatch(/4 pages listed, 2 new since 2026-11-28 \(\/guides\/ 2\)[\s\S]*new page: https:\/\/vaultly\.example\/guides\/move-out-checklist/);
  });

  it("robots.txt is obeyed: a barred path is not read, and an unreadable robots.txt refuses the site", async () => {
    const barred = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://vaultly.example/robots.txt": "User-agent: *\nDisallow: /\n" })), today: TODAY, pause: async () => {} });
    for (const id of ["site", "ai-files", "content"]) expect(barred.parts[id].error, id).toMatch(/robots\.txt bars/);
    const f = fakeFetch(vaultlyRoutes({ "https://vaultly.example/robots.txt": 503 }));
    const down = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: f, today: TODAY, pause: async () => {} });
    expect(down.parts.site.error).toMatch(/robots\.txt answered 503, so nothing there is read/);
    expect(f.calls.filter((u) => u.startsWith("https://vaultly.example/") && !u.endsWith("robots.txt"))).toEqual([]);
    // Apple's documented review feed is an API, still read.
    expect(down.parts.reviews.error).toBeUndefined();
  });

  it("a robots.txt that 404s means no rules (RFC 9309), so the site is read", async () => {
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://vaultly.example/robots.txt": 404 })), today: TODAY, pause: async () => {} });
    expect(r.parts.site.error).toBeUndefined();
  });

  it("not read, never zero: the App Store down and no site means every part says why", async () => {
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch({ "https://itunes.apple.com/": 503 }), today: TODAY, pause: async () => {} });
    for (const id of RIVAL_PART_IDS) { expect(r.parts[id].error, id).toBeTruthy(); expect(r.parts[id].items, id).toBeUndefined(); }
    expect(r.parts.reviews.error).toMatch(/answered 503/);
  });

  it("an empty review feed is read once more after a pause, then not read, never an empty OK", async () => {
    const waits: number[] = [];
    const f = fakeFetch(vaultlyRoutes({ "https://itunes.apple.com/us/rss/customerreviews/id=111111": JSON.stringify({ feed: {} }) }));
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: f, today: TODAY, pause: async (ms: number) => { waits.push(ms); } });
    expect(r.parts.reviews).toEqual({ error: "Apple's review feed came back empty twice (no US reviews yet, or Apple throttling the feed)" });
    expect(waits).toEqual([FEED_RETRY_MS]);
    expect(f.calls.filter((u) => u.includes("customerreviews"))).toHaveLength(2);
  });

  it("a throttled first answer then a real one is read; a feed of ONE review (an object, not a list) is read", async () => {
    let n = 0;
    const flaky = () => (n++ === 0 ? JSON.stringify({ feed: {} }) : JSON.stringify({ feed: { entry: review("r9", 3, "Fine but pricey") } }));
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://itunes.apple.com/us/rss/customerreviews/id=111111": flaky })), today: TODAY, pause: async () => {} });
    expect(r.parts.reviews.items.join("\n")).toMatch(/3★.*Fine but pricey/);
  });

  it("an App Store search by name never reads a different app", async () => {
    const getText = politeFetcher(fakeFetch({ "https://itunes.apple.com/search": JSON.stringify({ results: [{ trackName: "Calculator Pro", sellerName: "Someone" }] }) }) as any);
    await expect(findApp({ name: "Cratey" }, getText)).rejects.toThrow(/no app named "Cratey" \(its first match was "Calculator Pro"\)/);
  });

  it("reads in-app purchases from the App Store page", () => {
    expect(inAppPurchases(APP_PAGE)).toEqual([{ name: "Vaultly Yearly", price: "$29.99" }, { name: "Vaultly Monthly", price: "$4.99" }]);
  });
});

describe("the market sources", () => {
  const misses = [{ site: "example.com", prompt: "best app to prove a deposit", rivals: ["Vaultly"], cited_sources: ["help.example.org/deposits"], last_missed_week: "2026-W49" }];
  it("autocomplete and AI answers read with citations; the gated ones say why", async () => {
    const f = fakeFetch({ "https://suggestqueries.google.com/robots.txt": 404, "https://suggestqueries.google.com/complete": JSON.stringify(["move out photos", ["move out photos checklist", "move out photos app"]]) });
    const m = await readMarket("example", { fetchImpl: f, today: TODAY, seeds: ["move out photos"], aiMisses: misses, host: "example.com" });
    expect(Object.keys(m).sort()).toEqual([...MARKET_IDS].sort());
    expect(m.autocomplete.items).toHaveLength(2);
    expect(m.autocomplete.rows[0]).toMatchObject({ source: "Google autocomplete", date: TODAY });
    expect(m["ai-answers"].items[0]).toMatch(/best app to prove a deposit.*name Vaultly.*cite help\.example\.org/);
    expect(m["ai-answers"].rows[0].url).toBe("https://help.example.org/deposits");
    for (const id of ["paa", "trends", "reddit", "quora"]) expect(m[id]).toEqual({ error: GATED[id].why });
  });
  it("a network failure, no phrases or no misses are each not read", async () => {
    const down = await readMarket("example", { fetchImpl: async () => { throw new Error("getaddrinfo ENOTFOUND"); }, today: TODAY, seeds: ["x"], aiMisses: null, host: "example.com" } as any);
    expect(down.autocomplete.error).toMatch(/robots\.txt could not be read/);
    expect(down["ai-answers"].error).toMatch(/not in Noelle's context/);
    const none = await readMarket("example", { fetchImpl: fakeFetch({}), today: TODAY, seeds: [], aiMisses: [], host: "example.com" });
    expect(none.autocomplete.error).toBe("no search phrases were given");
    expect(none["ai-answers"].error).toMatch(/no open AI-answer miss is recorded for example\.com/);
    const nohost = await readMarket("example", { fetchImpl: fakeFetch({}), today: TODAY, seeds: [], aiMisses: misses, host: null });
    expect(nohost["ai-answers"].error).toMatch(/no OpenSEO AI-answer tracker/);
  });
});

describe("the whole business", () => {
  it("saves a snapshot only for a rival that read, and passes the brain's error through", async () => {
    const saved: any = {};
    const store = { get: () => ({}), put: (_b: string, v: any) => Object.assign(saved, v) };
    const ask = askReturning(JSON.stringify({ rivals: [{ name: "Vaultly", app_id: "111111" }, { name: "Notes Cloud", app_id: null }] }));
    const out = await readBusiness("example", { brainText: BRAIN, ask, fetchImpl: fakeFetch(vaultlyRoutes({ "https://itunes.apple.com/search": JSON.stringify({ results: [] }) })), store, today: TODAY, seeds: [], aiMisses: [], host: null, pause: async () => {} });
    expect(out.rivals.map((r: any) => r.name)).toEqual(["Vaultly", "Notes Cloud"]);
    expect(out.rivals[0].snapshot).toBeUndefined();
    expect(Object.keys(saved)).toEqual(["Vaultly"]);
    expect(out.rivals[1].parts.reviews.error).toMatch(/no app named "Notes Cloud"/);
    const none = await readBusiness("example", { brainText: "no map", fetchImpl: fakeFetch({}), store, today: TODAY, pause: async () => {} });
    expect(none.rivals).toEqual({ error: "the business brain has no rival map line" });
  });
});

describe("the by-hand command's rule 0", () => {
  it("nothing read is a named stop; one rival part and one market source read is not", async () => {
    // @ts-ignore plain ESM module
    const { summary } = await import("../scripts/ops/noelle-market.mjs");
    const market = { autocomplete: { error: "down" }, "ai-answers": { items: ["x"] } };
    expect(summary("example", { rivals: { error: "the business brain has no rival map line" }, market }).stop).toBe("NAMED STOP [MARKET_READ_EMPTY] example: no rival part read");
    expect(summary("example", { rivals: [{ name: "A", parts: { site: { error: "x" } } }], market: { autocomplete: { error: "down" } } }).stop).toBe("NAMED STOP [MARKET_READ_EMPTY] example: no rival part read; no market source read");
    const ok = summary("example", { rivals: [{ name: "A", site: "a.example", parts: { site: { items: ["t"] }, reviews: { error: "empty" } } }], market });
    expect(ok.stop).toBeNull();
    expect(ok.lines).toEqual(["rival A (a.example) site: 1 read", "rival A (a.example) reviews: not read: empty", "market autocomplete: not read: down", "market ai-answers: 1 read"]);
  });
});

describe("counting a rival's publishing", () => {
  it("counts a page under its section, language folders folded in", () => {
    expect(["https://v.example/ru/guides/a/", "https://v.example/guides/b", "https://v.example/pt-br/guides/c", "https://v.example/about", "https://v.example/en/", "https://v.example/blog/x"].map(sectionOf))
      .toEqual(["/guides/", "/guides/", "/guides/", "/", "/", "/blog/"]);
  });
  it("a price inside a script is not a price on the site", async () => {
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://vaultly.example/": "<title>V</title><script>var x='$50,00'</script><p>Pro $3.99/mo</p>", "https://vaultly.example/pricing": 404 })), today: TODAY, pause: async () => {} });
    expect(r.parts.price.items.join("\n")).toMatch(/prices on the site: \$3\.99\/mo \(/);
  });
});

describe("a rival's sitemap is counted whole or not at all", () => {
  const index = "<sitemapindex><sitemap><loc>https://vaultly.example/s1.xml</loc></sitemap><sitemap><loc>https://vaultly.example/s2.xml</loc></sitemap></sitemapindex>";
  it("reads every child map, lastmod found after hreflang links", async () => {
    expect(sitemapEntries('<url><loc>https://v.example/guides/a/</loc><xhtml:link rel="alternate" hreflang="ru" href="https://v.example/ru/guides/a/"/><lastmod>2026-12-04</lastmod></url>'))
      .toEqual([{ url: "https://v.example/guides/a/", lastmod: "2026-12-04" }]);
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://vaultly.example/sitemap.xml": index, "https://vaultly.example/s1.xml": "<urlset><url><loc>https://vaultly.example/guides/a</loc><lastmod>2026-12-04</lastmod></url></urlset>", "https://vaultly.example/s2.xml": "<urlset><url><loc>https://vaultly.example/ru/guides/b</loc><lastmod>2026-12-03</lastmod></url></urlset>" })), today: TODAY, pause: async () => {} });
    expect(r.parts.content.items[0]).toMatch(/^2 pages listed, 2 dated in the last 7 days \(\/guides\/ 2\)/);
  });
  it("one child map failing makes the count not read, never a partial list that shows as new pages next week", async () => {
    const r = await readRival({ name: "Vaultly", appId: "111111" }, { fetchImpl: fakeFetch(vaultlyRoutes({ "https://vaultly.example/sitemap.xml": index, "https://vaultly.example/s1.xml": "<urlset><url><loc>https://vaultly.example/a</loc></url></urlset>", "https://vaultly.example/s2.xml": 503 })), today: TODAY, pause: async () => {} });
    expect(r.parts.content).toEqual({ error: "vaultly.example/s2.xml answered 503" });
    expect(r.snapshot.urls).toBeUndefined();
  });
});
