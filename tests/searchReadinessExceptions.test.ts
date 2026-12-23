/**
 * Two named exceptions of 23 Dec 2026, each held to the exact addresses in sites.json: links the owner
 * keeps on one page (g3), and two Porch & Party addresses folded into another page by a 301 (j9).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CHECKS, loadChecklist, loadSites, expandCoverage, coverageMet, foldedLanded, fixBriefs, readCoverageTarget, sitemapsUnread } from "../src/shared/boss/searchReadiness/audit.mjs";
// @ts-expect-error — plain .mjs with no types; the functions under test are the ones the runner calls.
import { passPacket, packetText } from "../scripts/ops/site-audit-lib.mjs";

const checklist = loadChecklist();
const sites = loadSites().grid_repos;
const guides = sites.find((s: any) => s.domain === "theindustryguides.com");
const porch = sites.find((s: any) => s.domain === "porchandparty901.com");

const PAGE = "https://theindustryguides.com/dentistry/free-dental-clinics/";
const kept = [
  ...["atlanta-ga", "chicago-il", "dallas-tx", "houston-tx", "los-angeles-ca", "miami-fl"].map((c) => `https://dentistryguides.com/${c}/#free-low-cost-dental-clinics`),
  "https://dentistryguides.com/guides/cost-financing/",
  "https://dentistryguides.com/request-assistance/?utm_source=theindustryguides.com",
];
const others = ["https://a.example.com/", "https://b.example.com/", "https://c.example.com/"];
const g3 = (hrefs: string[], url = PAGE, site: any = guides) => CHECKS.link_concentration!({
  site, host: "theindustryguides.com", portfolio: ["dentistryguides.com", "medicaldentalguides.example"],
  pages: [{ url, final: url, status: 200, html: hrefs.map((h) => `<a href="${h}">x</a>`).join("") }],
});

describe("g3: the eight links kept on one page", () => {
  it("passes the eight as they are, and fails them with no entry", () => {
    expect(g3([...kept, ...others]).status).toBe("pass");
    expect(g3([...kept, ...others], PAGE, { ...guides, accepted_links: [] }).detail).toMatch(/dentistryguides\.com has 8 of 11/);
  });
  it("fails a ninth link, another portfolio domain, and the same links on another page", () => {
    expect(g3([...kept, "https://dentistryguides.com/ninth/", ...others]).detail).toMatch(/dentistryguides\.com has 9 of 12/);
    expect(g3([...kept.map((h) => h.replace("dentistryguides.com", "medicaldentalguides.example")), ...others]).status).toBe("fail");
    expect(g3([...kept, ...others], "https://theindustryguides.com/dentistry/other/").status).toBe("fail");
  });
  it("reaches the repair run: every brief of the site carries the entry, and the pass packet shows it", () => {
    const results = [{ id: "h5", status: "fail", detail: "slow" }, { id: "g3", status: "fail", detail: `${PAGE}: dentistryguides.com has 9 of 12 outbound links` }];
    const briefs = fixBriefs(checklist, [{ site: guides, host: guides.domain, results }]);
    expect(briefs.map((b: any) => b.accepted_links?.[0]?.count)).toEqual([8, 8]);
    const text = packetText(passPacket({ queue: { briefs }, queueFile: "q", repo: guides.repo, briefIds: briefs.map((b: any) => b.id), openWork: { unread: "test" }, repoFor: () => "x" }));
    expect(text).toContain('"to":"dentistryguides.com","count":8');
    // A scoped pass is told to work section 1b only, so the instruction has to sit inside it.
    const prompt = readFileSync("scripts/ops/ahrefs-audit-fix-prompt.md", "utf8");
    const section = prompt.slice(prompt.indexOf("## 1b."), prompt.indexOf("\n## 2"));
    expect(section).toContain("accepted_links");
  });
});

describe("j9: two folded addresses", () => {
  const listed = new Set(["/services/party-decor-memphis"]);
  const to = "https://porchandparty901.com/services/party-decor-memphis";
  const landed = (path: string, res: any, paths = listed) => foldedLanded(porch, { path }, res, paths);
  const ok = { redirected: true, status: 200, final: to };

  it("names exactly the two addresses, each with its PR", () => {
    expect(porch.coverage.folded.map((f: any) => [f.path, f.why.match(/p-n-p #\d+/)?.[0]])).toEqual([
      ["/services/celebration-setups", "p-n-p #297"], ["/services/grazing-tables-memphis", "p-n-p #279"]]);
    const targets = expandCoverage(porch).map((t: any) => t.path);
    for (const f of porch.coverage.folded) expect(targets).toContain(f.path);
  });
  it("holds only while the 301 lands, live and listed, on the page named", () => {
    expect(landed("/services/celebration-setups", ok)).toBe(true);
    expect(landed("/services/celebration-setups", { ...ok, status: 404 })).toBe(false);
    expect(landed("/services/celebration-setups", { ...ok, redirected: false, status: 404 })).toBe(false);
    // A page answering 200 without a redirect is not a fold, whatever address it reports.
    expect(landed("/services/celebration-setups", { ...ok, redirected: false })).toBe(false);
    expect(landed("/services/celebration-setups", { ...ok, final: "https://porchandparty901.com/" })).toBe(false);
    expect(landed("/services/celebration-setups", { ...ok, final: "https://elsewhere.example.com/services/party-decor-memphis" })).toBe(false);
    expect(landed("/services/celebration-setups", ok, new Set())).toBe(false);
    expect(landed("/services/porch-decorating", ok)).toBe(false);
    expect(landed("/services/celebration-setups", { status: null, error: "timed out" })).toBe(false);
  });
  it("j9 passes on a held redirect and still fails a broken one", () => {
    const target = (foldedLandedNow: boolean) => ({ kind: "hub", url: `https://porchandparty901.com/services/celebration-setups`, inSitemap: false, status: `redirect → ${to}`, foldedLanded: foldedLandedNow });
    expect(coverageMet(target(true))).toBe(true);
    expect(CHECKS.hyperlocal_coverage({ coverage: { targets: [target(true)] } }).status).toBe("pass");
    expect(CHECKS.hyperlocal_coverage({ coverage: { targets: [target(false)] } }).status).toBe("fail");
    // The audit fills the flag from the live answer; without that line the two would fail for ever.
    expect(readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8")).toContain("readCoverageTarget(site, t, live[i], sitemapPaths, unreadSitemap)");
  });
});

describe("j9: what did not answer is not missing", () => {
  const site = { domain: "example.com" };
  const listed = new Set(["/a", "/b"]);
  const answer = (status: number | null) => ({ status, final: "https://example.com/b", redirected: false, text: "", ...(status === null ? { error: "timed out" } : {}) });
  const row = (status: number | null, unreadSitemap = false, paths = listed) => {
    const targets = [
      readCoverageTarget(site, { kind: "town", path: "/a" }, answer(200), paths, unreadSitemap),
      readCoverageTarget(site, { kind: "town", path: "/b" }, answer(status), paths, unreadSitemap),
    ];
    return CHECKS.hyperlocal_coverage!({ coverage: { targets } } as any);
  };

  it("a timeout, a server error or a rate limit is not checked; a 404 is missing", () => {
    for (const status of [null, 500, 503, 429]) expect(row(status)).toMatchObject({ status: "not_checked" });
    expect(row(404)).toMatchObject({ status: "fail", detail: expect.stringContaining("1 of 2 coverage pages missing") });
    expect(row(200)).toMatchObject({ status: "pass" });
  });

  it("a live page is not called missing from a sitemap that did not answer", () => {
    for (const status of ["timed out", 500]) {
      const unread = sitemapsUnread(200, { children: [{ status }] });
      expect(unread).toBe(true);
      expect(row(200, unread, new Set())).toMatchObject({ status: "not_checked" });
    }
    expect(sitemapsUnread(null, { children: [] })).toBe(true);
    // A 404 sitemap answered: the pages it should list really are not listed.
    const absent = sitemapsUnread(200, { children: [{ status: 404 }] });
    expect(absent).toBe(false);
    expect(row(200, absent, new Set())).toMatchObject({ status: "fail", detail: expect.stringContaining("2 of 2 coverage pages missing") });
  });

  it("still names the pages that answered 404 beside the ones not read", () => {
    const targets = [null, 404].map((status, i) => readCoverageTarget(site, { kind: "town", path: `/x${i}`, url: `https://example.com/x${i}` }, answer(status), listed, false));
    expect(CHECKS.hyperlocal_coverage!({ coverage: { targets } } as any)).toMatchObject({
      status: "fail", detail: expect.stringMatching(/1 of 2 coverage pages missing.*1 not read/), missing: ["https://example.com/x1"],
    });
  });
});

describe("g3 with nothing read", () => {
  it("is not checked, never a pass", () => {
    const pages = [{ url: "https://example.com/", status: 500, html: "" }, { url: "https://example.com/a", status: null, html: null }];
    expect(CHECKS.link_concentration!({ pages, host: "example.com", portfolio: [], site: {} } as any)).toMatchObject({ status: "not_checked" });
  });
});
