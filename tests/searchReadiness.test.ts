/**
 * THE SEARCH READINESS CHECKLIST, ENFORCED (owner, 25 Oct 2026) — the guard.
 *
 * Fails if the manifest loses an item against the page (71 on the pinned page, plus j9), if any grid
 * repo site has no checkable coverage entry, if a site she named drops out of the list, if an
 * automatic item has no check behind it, or if the rendered page and the manifest stop being one
 * definition. Also reads the "Search Readiness" section of docs/boss/FEATURE_RULES.md, so the rule is not only prose.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  loadChecklist, loadSites, CHECKS, applies, expandCoverage, coverageProblems, runChecks, fixBriefs,
  morningLines, summaryLines, haversineMiles, workQueue, queueRunLine, repairLine, definitionChoice, nextFixStatus,
  indexnowKeyFiles, INDEXNOW_KEY_NAME, entityFor, SPRY_LABS_ID, ENTITY_PARENTS,
  siteSection, loopConfigFor, oneActionOf, actionMatches, searchLanes,
  failureSplit, splitLine, currentBriefs, auditHost, socialCardPage, clarityInBundles, MAX_BUNDLES, sitemapRead,
  protectedPin, protectedFinding, passingItems,
} from "../src/shared/boss/searchReadiness/audit.mjs";
import { categoriesFromMap } from "../src/shared/boss/repos/categories.mjs";
import { applyRulings, heldBusiness, RECURRING_CHECKS } from "../src/shared/boss/searchReadiness/verdicts.mjs";
import { mapEntries } from "../src/shared/boss/businessMap.mjs";
import { softMax } from "../scripts/lib/soft-limit.mjs";
import { renderChecklistPage, loadTemplate, standingsSummary, renderStandings } from "../src/shared/boss/searchReadiness/page.mjs";
import { lineProblems } from "../src/shared/boss/mail/plain.mjs";
import { MORNING_SECTIONS } from "../src/shared/boss/mail/morning.mjs";

const checklist = loadChecklist();
const sites = loadSites();

/**
 * The items on the pinned page as published on 25 Oct 2026, less a6 (lastmod from content), which the
 * owner removed on 6 Nov 2026 ("not a failure"). Losing any other one fails.
 */
const PAGE_IDS = [
  ..."a1 a2 a3 a4 a5 a7 a8 a9 a10".split(" "), ..."b1 b2 b3 b4 b5 b6 b7 b8 b9".split(" "),
  ..."c1 c2 c3 c4 c5 c6".split(" "), ..."d1 d2 d3 d4".split(" "), ..."e1 e2 e3 e4 e5 e6 e7 e8".split(" "),
  ..."f1 f2 f3 f4 f5 f6".split(" "), ..."g1 g2 g3 g4 g5".split(" "), ..."h1 h2 h3 h4 h5".split(" "),
  ..."j1 j2 j3 j4 j5 j6 j7 j8".split(" "), ..."i1 i2 i3 i4 i5 i6 i7 i8 i9 i10".split(" "),
];

/** Every site the owner named on 25 Oct 2026. A site falling out of sites.json fails here. */
const REQUIRED_DOMAINS = [
  "time-2-read.com", "theindustryguides.com", "uscisexam.com", "dentistryguides.com", "theaccidentguides.com",
  "neuroevalguides.com", "hormonesivhair.com", "memphisseniorcarehomes.com", "approvalprep.com",
  "weddingplannerfree.com", "weddingbudgetspreadsheet.com", "weddingseatingchartmaker.com", "weddingtimelinetemplate.com",
  "aplayermode.com", "founderoperatorlibrary.com", "memphisvendorlibrary.com", "professionalresourcelibrary.com",
  "howweknowdeep.com", "porchandparty901.com", "virtualagency-os.com", "horselegalguide.com", "hicksconsulting.org",
  "billionairehighperformancecoach.com",
  // 1 Nov 2026: heygetonmylevel is IN search work; the two wave-3 client sites are audited (never shown).
  "levels.time-2-read.com", "detoxdenver.org", "cynthiabrowndds.com",
  // 6 Nov 2026: KeepMyProof (a Spry Labs app, live since 1 Nov; SEO/AEO/GEO first priority) runs the loop.
  "keepmyproof.com",
];

describe("the manifest holds every item on the page", () => {
  it("has the page's 70 items (71 less a6), every page id, plus j9 (hyperlocal coverage)", () => {
    expect(PAGE_IDS).toHaveLength(70);
    expect(checklist.page_item_count).toBe(70);
    const ids = checklist.items.map((i: any) => i.id);
    expect(ids.length).toBeGreaterThanOrEqual(71);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of PAGE_IDS) expect(ids, `item ${id} was lost from the manifest`).toContain(id);
    // The four lessons of 26 Oct 2026, each an automatic check (never prose only); k1-k4 and k6 (31 Oct);
    // the search growth loop's six stages f7-f12 (1 Nov 2026); i11 (3 Nov 2026).
    expect(ids.length).toBeGreaterThanOrEqual(87);
    const lessons = { b10: ["B", "title_names_own_site", "html"], e9: ["E", "clarity_scoped", "html"], h6: ["H", "build_cache_key", "repo"], j10: ["J", "blocked_lead_domains", "repo"] } as const;
    for (const [id, [phase, type, source]] of Object.entries(lessons)) {
      const it = checklist.items.find((i: any) => i.id === id);
      expect(it, `lesson ${id} was lost`).toBeTruthy();
      expect(it.phase).toBe(phase);
      expect(it.check).toMatchObject({ mode: "auto", type, source });
    }
    expect(checklist.items.find((i: any) => i.id === "j10").title_html).toContain("BLOCKED_LEAD_DOMAINS");
    const j9 = checklist.items.find((i: any) => i.id === "j9");
    expect(j9.phase).toBe("J");
    expect(j9.check).toMatchObject({ mode: "auto", type: "hyperlocal_coverage", source: "coverage" });
  });

  it("every item has a why, a how and a check; every automatic check is implemented; manual ones say why and stay few", () => {
    const manual = checklist.items.filter((i: any) => i.check.mode === "manual");
    for (const i of checklist.items) {
      expect(i.why_html.length, i.id).toBeGreaterThan(20);
      expect(i.how_html.length, i.id).toBeGreaterThan(10);
      expect(checklist.phases.map((p: any) => p.id)).toContain(i.phase);
      expect(i.check.applies_to.length, i.id).toBeGreaterThan(0);
      if (i.check.mode === "auto") {
        expect(typeof CHECKS[i.check.type], `${i.id} → ${i.check.type}`).toBe("function");
        expect(["http", "html", "sitemap", "robots", "canonical", "schema", "gsc", "repo", "github", "crawl", "coverage", "psi"]).toContain(i.check.source);
        expect(i.check.how.length).toBeGreaterThan(20);
      } else {
        expect(i.check.mode).toBe("manual");
        expect(i.check.reason.length, i.id).toBeGreaterThan(40);
      }
    }
    softMax("manual checklist items", manual.length, 22); // 19 today; our own list: a warning, never a failure
  });
});

describe("every grid repo site has a coverage manifest", () => {
  it("lists every site she named, none excluded, never anything West Peek", () => {
    const domains = sites.grid_repos.map((s: any) => s.domain);
    for (const d of REQUIRED_DOMAINS) expect(domains, `${d} is missing from sites.json`).toContain(d);
    // levels.time-2-read.com is IN search work since 1 Nov 2026 (reverses the 25 Oct exclusion): audited
    // against its own repo, on the growth loop's wave 2, and named as excluded nowhere.
    const hey = sites.grid_repos.find((s: any) => s.domain === "levels.time-2-read.com");
    expect(hey).toMatchObject({ repo: "heygetonmylevel", category: "side_business", entity_parent: "spry-labs", search_loop: { wave: 2 } });
    expect(sites.excluded.map((e: any) => e.domain)).not.toContain("levels.time-2-read.com");
    for (const d of domains) expect(d).not.toMatch(/westpeek|joinwestpeek/i);
    expect(new Set(domains).size).toBe(domains.length);
  });

  it("every site has a category, a kind and a checkable coverage entry", () => {
    for (const s of sites.grid_repos) {
      expect(["side_business", "client", "own_business"], s.domain).toContain(s.category);
      expect(checklist.kinds, s.domain).toContain(s.kind);
      expect(coverageProblems(s), s.domain).toEqual([]);
      expect(s.repo === null ? s.no_repo_why : s.repo, s.domain).toBeTruthy();
    }
  });

  it("time-2-read.com is audited against its repo, dailystory, never as \"no repo\" (25 Oct 2026)", () => {
    const t = sites.grid_repos.find((s: any) => s.domain === "time-2-read.com");
    expect(t.repo).toBe("dailystory");
    expect(t.no_repo_why).toBeUndefined();
  });

  it("aplayermode.com is audited against the repo that serves its apex, never the app repo (25 Oct 2026)", () => {
    // aplayermode.com/* is answered by workers/aplayermode-com in sprylabs-hpc-site, whose
    // aplayermode/ directory holds the page, its robots.txt, sitemap.xml, llms.txt and its OWN
    // IndexNow key (1cf2f6839abec33933cb3e6ea81027b8.txt, live and 200). seq23/aplayer-mode is the
    // Expo app and the API, on app. and api. only. Pointing the repo-side items at it wrote six
    // briefs — e3, e4, e5, i3, i6, i8 — for files that were never missing. The mapping was corrected
    // on 25 Oct and nothing pinned it, so this is the pin: a revert fails here.
    const a = sites.grid_repos.find((s: any) => s.domain === "aplayermode.com");
    expect(a.repo).toBe("sprylabs-hpc-site");
    expect(a.repo).not.toBe("aplayer-mode");
    expect(a._repo_why, "the correction keeps its reason, so it is not undone as a typo").toMatch(/workers\/aplayermode-com/);
  });

  it("the two hyperlocal sites are seeded in full: towns in the radius, neighborhoods, anchors, service × town", () => {
    const senior = sites.grid_repos.find((s: any) => s.domain === "memphisseniorcarehomes.com");
    const pnp = sites.grid_repos.find((s: any) => s.domain === "porchandparty901.com");
    for (const s of [senior]) {
      expect(s.kind).toBe("hyperlocal");
      for (const t of s.coverage.towns) expect(haversineMiles(s.coverage.center, t)).toBeLessThanOrEqual(s.coverage.radius_miles);
      const kinds = new Set(expandCoverage(s).map((t: any) => t.kind));
      for (const k of ["service_town", "neighborhood", "anchor"]) expect(kinds, s.domain).toContain(k);
    }
    expect(senior.coverage.towns.length).toBeGreaterThanOrEqual(20);
    expect(senior.coverage.anchors.filter((a: any) => a.type === "hospital").length).toBeGreaterThanOrEqual(10);
    expect(senior.coverage.neighborhoods.length).toBeGreaterThanOrEqual(10);
    const paths = expandCoverage(senior).map((t: any) => t.path);
    expect(paths).toContain("/oakland-tn/");
    expect(paths).toContain("/midtown-memphis-tn/");
    expect(paths).toContain("/methodist-le-bonheur-germantown-hospital/");
    expect(paths).toContain("/memory-care-germantown-tn/");
    // The generator's own care-type slugs; a folded town keeps its town page but no service pages.
    expect(paths).toContain("/tunica-ms/");
    expect(paths).not.toContain("/assisted-living-tunica-ms/");
    expect(paths.filter((p: string) => /^\/(assisted-living|memory-care)-/.test(p)).length).toBe(28);
    // Porch & Party folded its locality pages into the service hubs with 301s (p-n-p #180, 4 Nov 2026):
    // its coverage is the hubs the towns now land on, never the folded /areas/ matrix.
    expect(pnp.kind).toBe("hyperlocal");
    for (const t of pnp.coverage.towns) expect(haversineMiles(pnp.coverage.center, t)).toBeLessThanOrEqual(pnp.coverage.radius_miles);
    const pnpTargets = expandCoverage(pnp);
    expect(pnpTargets.map((t: any) => t.kind).every((k: string) => k === "hub")).toBe(true);
    expect(pnpTargets.map((t: any) => t.path)).toEqual(expect.arrayContaining(["/areas/", "/services/celebration-setups", "/services/hotel-room-decor-memphis"]));
    expect(pnpTargets.map((t: any) => t.path)).not.toContain("/areas/cordova-tn-grazing-tables");
    expect(coverageProblems(pnp)).toEqual([]);
  });

  it("a hyperlocal site may drop neighborhoods and anchors only when it says they were folded and names the hubs", () => {
    const base = { domain: "x.com", coverage: { model: "hyperlocal", why: "a hyperlocal test site with five towns", center: { lat: 35, lng: -90 }, radius_miles: 35, towns: Array.from({ length: 5 }, (_, i) => ({ name: `T${i}`, slug: `t${i}`, lat: 35, lng: -90, services: [], services_why: "folded into the service hubs with 301s" })), services: [{ name: "S", slug: "s" }], url_patterns: { service_town: "/areas/{town}-{service}" } } };
    expect(coverageProblems(base)).toEqual(expect.arrayContaining(["hyperlocal needs neighborhoods", "hyperlocal needs local anchors (hospitals, venues)"]));
    const folded = { ...base, coverage: { ...base.coverage, folded_why: "folded into the service hubs with 301s, p-n-p #180, 4 Nov 2026" } };
    expect(coverageProblems(folded)).toContain("a folded hyperlocal site names the hubs its places now land on (hubs)");
    const withHubs = { ...folded, coverage: { ...folded.coverage, hubs: [{ name: "Areas", path: "/areas/" }] } };
    expect(coverageProblems(withHubs)).toEqual([]);
    expect(expandCoverage(withHubs)).toEqual([{ kind: "hub", name: "Areas", path: "/areas/" }]);
  });

  it("a town that narrows its services must say why", () => {
    const senior = sites.grid_repos.find((s: any) => s.domain === "memphisseniorcarehomes.com");
    const bad = JSON.parse(JSON.stringify(senior));
    bad.coverage.towns[0].services = [];
    delete bad.coverage.towns[0].services_why;
    expect(coverageProblems(bad).join(" ")).toMatch(/services_why/);
  });

  it("the generator's guide sites read their own city list", () => {
    const g = sites.grid_repos.find((s: any) => s.domain === "dentistryguides.com");
    expect(g.coverage.model).toBe("repo_cities");
    const out = expandCoverage(g, [{ slug: "albany-ny", status: "live", marketLabel: "Albany, NY" }, { slug: "x-tx", status: "planned" }]);
    expect(out).toEqual([{ kind: "town", name: "Albany, NY", path: "/albany-ny/" }]);
    expect(() => expandCoverage(g, null)).toThrow(/city file/);
  });

  it("the Spry Labs download page is protected, with its hash and buy link", () => {
    for (const d of ["billionairehighperformancecoach.com"]) {
      const s = sites.grid_repos.find((x: any) => x.domain === d);
      expect(s.protected_pages[0]).toMatchObject({ path: "/download", pin_file: expect.stringMatching(/pin\.json$/), buy_link: expect.stringMatching(/^https:\/\/sprylabs\.gumroad\.com\//) });
      expect(s.protected_pages[0].rule).toMatch(/single-page change/);
    }
  });
});

// ─── The checks themselves, on fixtures ───────────────────────────────────────

const page = (url: string, body: string, head = "") => ({ url, status: 200, html: `<html><head>${head}</head><body>${body}</body></html>`, headers: {}, fromSitemap: true });
const site = sites.grid_repos.find((s: any) => s.domain === "memphisseniorcarehomes.com");
const baseCtx = (over: any = {}) => ({
  site, host: "memphisseniorcarehomes.com", home: page("https://memphisseniorcarehomes.com/", "<h1>x</h1>"), pages: [], files: {},
  robots: { status: 200, type: "text/plain", text: "User-agent: *\nAllow: /\nSitemap: https://memphisseniorcarehomes.com/sitemap.xml" },
  sitemap: { ok: true, children: [], urls: new Set<string>() }, portfolio: [], now: Date.parse("2026-10-25T12:00:00Z"), ...over,
});

describe("checks catch what they guard", () => {
  it("an empty child sitemap fails a5 — the memphisseniorcarehomes.com shape", () => {
    const r = CHECKS.sitemap_valid(baseCtx({ sitemap: { ok: true, urls: new Set(["https://memphisseniorcarehomes.com/a/"]), children: [
      { url: "https://memphisseniorcarehomes.com/sitemap-core.xml", status: 200, count: 1 },
      { url: "https://memphisseniorcarehomes.com/sitemap-cities.xml", status: 200, count: 0 }] } }));
    expect(r.status).toBe("fail");
    expect(r.detail).toMatch(/sitemap-cities\.xml is empty/);
  });

  it("robots that blocks an AI crawler fails a4; one that allows them passes", () => {
    const params = { ai_agents: ["GPTBot", "ClaudeBot"] };
    expect(CHECKS.robots_ok(baseCtx(), params).status).toBe("pass");
    expect(CHECKS.robots_ok(baseCtx({ robots: { status: 200, type: "text/plain", text: "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\nSitemap: https://x/s.xml" } }), params).detail).toMatch(/GPTBot is disallowed/);
  });

  it("a missing coverage page fails j9 and is listed by URL", () => {
    const r = CHECKS.hyperlocal_coverage(baseCtx({ coverage: { targets: [
      { kind: "town", url: "https://memphisseniorcarehomes.com/memphis-tn/", inSitemap: true, status: 200 },
      { kind: "anchor", url: "https://memphisseniorcarehomes.com/memphis-va-medical-center/", inSitemap: false, status: 404 }] } }));
    expect(r.status).toBe("fail");
    expect(r.missing).toEqual(["https://memphisseniorcarehomes.com/memphis-va-medical-center/"]);
  });

  it("a whole coverage kind absent is called a url_pattern mismatch, not a coverage gap", () => {
    // memphisseniorcarehomes.com, 25-26 Oct 2026: service_town was
    // /{town}/{service}/ on a site that serves flat /{service}-{town}/, so j9
    // reported "54 of 106 coverage pages missing" when 20 were live and the
    // real gap was 34, and two passes were sent to build existing pages.
    const towns = Array.from({ length: 6 }, (_, i) => ({
      kind: "town", url: `https://memphisseniorcarehomes.com/town-${i}-tn/`, inSitemap: true, status: 200,
    }));
    const serviceTowns = Array.from({ length: 6 }, (_, i) => ({
      kind: "service_town", url: `https://memphisseniorcarehomes.com/town-${i}-tn/memory-care/`, inSitemap: false, status: 404,
    }));
    const r = CHECKS.hyperlocal_coverage(baseCtx({ coverage: { targets: [...towns, ...serviceTowns] } }));
    expect(r.status).toBe("fail");
    expect(r.detail).toMatch(/url_patterns\.service_town does not match this site/);
    expect(r.detail).not.toMatch(/coverage pages missing/);
    expect(r.evidence!.join(" ")).toMatch(/read the real URL shape off the live site/);
    // It still lists them, so the brief keeps its URLs.
    expect(r.missing).toHaveLength(6);
  });

  it("a real coverage gap is still reported as a count, not as a pattern mismatch", () => {
    // The same shape with the kind only PARTLY missing is a genuine gap: this
    // is memphisseniorcarehomes.com after the pattern was corrected, where 17
    // of 28 towns had no care-type pages built.
    const towns = Array.from({ length: 6 }, (_, i) => ({
      kind: "town", url: `https://memphisseniorcarehomes.com/town-${i}-tn/`, inSitemap: true, status: 200,
    }));
    const serviceTowns = Array.from({ length: 6 }, (_, i) => ({
      kind: "service_town", url: `https://memphisseniorcarehomes.com/memory-care-town-${i}-tn/`, inSitemap: i < 2, status: i < 2 ? 200 : 404,
    }));
    const r = CHECKS.hyperlocal_coverage(baseCtx({ coverage: { targets: [...towns, ...serviceTowns] } }));
    expect(r.status).toBe("fail");
    expect(r.detail).toMatch(/4 of 12 coverage pages missing/);
    expect(r.detail).not.toMatch(/does not match this site/);
  });

  it("memphisseniorcarehomes.com expands service_town to the flat URLs the site serves", () => {
    // The guard above reports the mismatch; this pins the corrected pattern, so
    // reintroducing a nested one fails here rather than in a weekly brief.
    const site = loadSites().grid_repos.find((s: any) => s.domain === "memphisseniorcarehomes.com");
    expect(site!.coverage.url_patterns.service_town).toBe("/{service}-{town}/");
    const paths = expandCoverage(site).filter((t: any) => t.kind === "service_town").map((t: any) => t.path);
    expect(paths).toContain("/memory-care-memphis-tn/");
    expect(paths).toContain("/assisted-living-germantown-tn/");
    for (const p of paths) expect(p, `${p} must be a flat single-segment path`).toMatch(/^\/[a-z0-9-]+\/$/);
  });

  it("a canonical pointing elsewhere fails a2", () => {
    const ctx = baseCtx({ pages: [page("https://memphisseniorcarehomes.com/a/", "<h1>A</h1>", '<link rel="canonical" href="https://other.com/a/">')] });
    expect(CHECKS.canonical_self(ctx).status).toBe("fail");
  });

  // 26 Oct 2026: a2 called three correct sites broken. weddingbudgetspreadsheet.com,
  // weddingseatingchartmaker.com and weddingtimelinetemplate.com each answer 308 at /
  // to their one money page, whose canonical is itself - which is right. Our fetches
  // follow redirects, so the money page's HTML arrived under the request URL
  // `https://host/` and the check compared the canonical against the URL it asked for
  // rather than the URL the HTML came from.
  it("a / that 308s to a page whose canonical is itself passes a2", () => {
    const served = "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet";
    const redirected = { ...page("https://weddingbudgetspreadsheet.com/", "<h1>Budget</h1>", `<link rel="canonical" href="${served}">`), final: served, redirected: true };
    const r = CHECKS.canonical_self(baseCtx({ host: "weddingbudgetspreadsheet.com", pages: [redirected] }));
    expect(r.status).toBe("pass");
  });

  it("a / that 308s to a page canonicalised somewhere else still fails a2, and the detail names both URLs", () => {
    const served = "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet";
    const redirected = { ...page("https://weddingbudgetspreadsheet.com/", "<h1>Budget</h1>", '<link rel="canonical" href="https://other.com/x/">'), final: served, redirected: true };
    const r = CHECKS.canonical_self(baseCtx({ host: "weddingbudgetspreadsheet.com", pages: [redirected] }));
    expect(r.status).toBe("fail");
    expect(r.detail).toContain("https://weddingbudgetspreadsheet.com/ → " + served);
    expect(r.detail).toContain("https://other.com/x/");
  });

  it("a repo serving several hosts passes e3 on the key that answers on THIS host", () => {
    // sprylabs-hpc-site's shape: one key at the root for two hosts, a second under aplayermode/ for
    // the third, because an IndexNow key is valid only on the host that serves it. Reading only the
    // first key reported "no IndexNow key file" on a host whose key was live (25 Oct 2026).
    const root = "200dca426298c70aabc048344605cccae8dabc0b460f1b3e21eb6e857ef83af1";
    const own = "1cf2f6839abec33933cb3e6ea81027b8";
    const repo = { ok: true, indexnowKey: root, indexnowKeys: [root, own] };
    const served = CHECKS.indexnow_key!(baseCtx({ repo, files: {
      [`/${root}.txt`]: { status: 404, text: "" },
      [`/${own}.txt`]: { status: 200, text: own },
    } }) as any);
    expect(served.status).toBe("pass");
    expect(served.detail).toContain(own);
    const none = CHECKS.indexnow_key!(baseCtx({ repo, files: {
      [`/${root}.txt`]: { status: 404, text: "" },
      [`/${own}.txt`]: { status: 404, text: "" },
    } }) as any);
    expect(none.status).toBe("fail");
    expect(none.detail).toMatch(/no IndexNow key file answers on this host/);
    expect(none.missing).toHaveLength(2);
    // A repo with no key file at all still fails for that reason.
    expect(CHECKS.indexnow_key!(baseCtx({ repo: { ok: true, indexnowKeys: [] } }) as any).detail)
      .toMatch(/no IndexNow key file in the repo/);
  });

  it("an IndexNow key may be a UUID, and only a file whose body is its own key counts", () => {
    // porchandparty901.com's key IS a UUID: 5f1f13a4-...-9c2d90c3b7d2.txt, committed at the root of
    // p-n-p, served 200 with its key inside, submitted by that repo's deploy lane and guarded by
    // that repo's own validator. The detector was lowercase hex with no dashes, so it did not match,
    // and e3 and i8 failed every run with "no IndexNow key file in the repo" - two fix briefs a week
    // against a site that had one all along (26 Oct 2026). IndexNow's rule is 8-128 characters of
    // a-z, A-Z, 0-9 and dashes.
    const uuid = "5f1f13a4-3d84-4d13-8ed9-9c2d90c3b7d2";
    const hex = "200dca426298c70aabc048344605cccae8dabc0b460f1b3e21eb6e857ef83af1";
    const nested = "aplayermode/1cf2f6839abec33933cb3e6ea81027b8";
    const tree: Record<string, string> = {
      [`${uuid}.txt`]: `${uuid}\n`,
      [`${hex}.txt`]: hex,
      [`${nested}.txt`]: nested.split("/").pop()!,
      "indexnow.txt": "indexnow",
      // Allowing dashes is not enough on its own: these are all 8-128 characters of the same
      // alphabet, and only the body test tells them apart from a key.
      "llms-full.txt": "# everything about the site",
      "llms.txt": "# llms",
      "robots.txt": "User-agent: *",
      "apple-touch-icon.txt": "not a key",
    };
    expect(indexnowKeyFiles(Object.keys(tree), (f: string) => tree[f])).toEqual([
      `${uuid}.txt`, `${hex}.txt`, `${nested}.txt`, "indexnow.txt",
    ]);
    // The UUID the regression was about matches by name as well.
    expect(INDEXNOW_KEY_NAME.test(`${uuid}.txt`)).toBe(true);
    // A key file whose body is NOT its key is not a key file: that is exactly how a search engine
    // verifies ownership, so a repo that fails it would fail verification too.
    expect(indexnowKeyFiles([`${uuid}.txt`], () => "something else")).toEqual([]);
    // Too short to be a key at all.
    expect(INDEXNOW_KEY_NAME.test("short.txt")).toBe(false);
    // With no reader, the name shape is all there is, and the caller is told as much in the comment.
    expect(indexnowKeyFiles([`${uuid}.txt`, "robots.txt"], undefined)).toEqual([`${uuid}.txt`]);
    // And the check itself passes once such a key answers on the host.
    const r = CHECKS.indexnow_key!(baseCtx({
      repo: { ok: true, indexnowKeys: [uuid] },
      files: { [`/${uuid}.txt`]: { status: 200, text: `${uuid}\n` } },
    }) as any);
    expect(r.status).toBe("pass");
    expect(r.detail).toContain(uuid);
  });

  it("aplayermode.com is mapped to the repo that serves it, not to the app repo", () => {
    // The apex is answered by workers/aplayermode-com in sprylabs-hpc-site; seq23/aplayer-mode is
    // the Expo app and the API (app./api. hosts). The wrong mapping failed six repo-side items
    // (e3, e4, e5, i3, i6, i8) against a repo that never served this host (25 Oct 2026).
    const apm = sites.grid_repos.find((s: any) => s.domain === "aplayermode.com");
    expect(apm.repo).toBe("sprylabs-hpc-site");
    expect(apm._repo_why).toMatch(/workers\/aplayermode-com/);
    // Every grid site's repo is one the audit can read: a repo name no other site uses is fine,
    // but a site must never name a repo that holds no site at all.
    for (const s of sites.grid_repos as any[]) expect(typeof s.repo === "string" && s.repo.length > 0).toBe(true);
  });

  it("a protected page is left out of cosmetic items, and its failure brief carries the rule", () => {
    // spryexecutiveos.com is sunsetting (7 Nov 2026), its briefs never worked; BHPC carries the same page.
    const spry = sites.grid_repos.find((s: any) => s.domain === "billionairehighperformancecoach.com");
    const bare = page("https://billionairehighperformancecoach.com/download", "<h1>Buy</h1><img src=a.png>");
    const ctx = { ...baseCtx({ site: spry, host: "billionairehighperformancecoach.com", pages: [bare], protectedPaths: ["/download"] }) };
    const results = runChecks(checklist, ctx);
    expect(results.find((r: any) => r.id === "b8").status).not.toBe("fail");
    const briefs = fixBriefs(checklist, [{ site: spry, host: "billionairehighperformancecoach.com", results: [{ id: "a2", status: "fail", detail: "https://billionairehighperformancecoach.com/download has no canonical", evidence: ["https://billionairehighperformancecoach.com/download has no canonical"] }] }]);
    expect(briefs[0].protected[0]).toMatchObject({ path: "/download", buy_link: expect.stringContaining("gumroad") });
    expect(briefs[0]).toMatchObject({ repo: "sprylabs-hpc-site", item_id: "a2", disposition: "fix" });
  });

  it("b2 and c1 on the Spry Labs download page are accepted exceptions: only that page, only those two checks (26 Oct 2026)", () => {
    for (const domain of ["billionairehighperformancecoach.com"]) {
      const s = sites.grid_repos.find((x: any) => x.domain === domain);
      const exc = s.protected_pages.find((p: any) => p.path === "/download").accepted_exceptions.map((x: any) => x.item);
      expect(exc).toEqual(["b2", "c1"]);
      const bare = page(`https://${domain}/download`, "<title>Buy</title><h1>Buy</h1>");
      const other = page(`https://${domain}/about`, "<title>About</title><h1>About</h1>");
      const status = (pages: any[], id: string) => runChecks(checklist, baseCtx({ site: s, host: domain, pages, protectedPaths: [] })).find((r: any) => r.id === id)?.status;
      // The download page alone: b2 and c1 do not fail; every other check still runs on it.
      expect(status([bare], "b2")).not.toBe("fail");
      expect(status([bare], "c1")).not.toBe("fail");
      expect(status([bare], "a2")).toBe("fail");
      // Another page on the same site still fails b2 and c1: the exception is that page only.
      expect(status([bare, other], "b2")).toBe("fail");
      expect(status([bare, other], "c1")).toBe("fail");
    }
    // No other site, and no other page, carries an exception.
    const all = sites.grid_repos.flatMap((x: any) => (x.protected_pages ?? []).filter((p: any) => p.accepted_exceptions?.length).map((p: any) => `${x.domain}${p.path}`));
    expect(all.sort()).toEqual(["billionairehighperformancecoach.com/download"]);
  });

  it("b1: an owner-ruled title passes the length band only on its path and only word for word (13 Nov 2026)", () => {
    const s = sites.grid_repos.find((x: any) => x.domain === "approvalprep.com");
    const ruled = s.owner_titles[0].title;
    expect(ruled.length).toBeGreaterThan(65);
    const status = (pages: any[]) => runChecks(checklist, baseCtx({ site: s, host: "approvalprep.com", pages })).find((r: any) => r.id === "b1")?.status;
    expect(status([page("https://approvalprep.com/", `<title>${ruled}</title><h1>x</h1>`)])).toBe("pass");
    // Any other wording on the homepage is measured again.
    expect(status([page("https://approvalprep.com/", `<title>${ruled} Today</title><h1>x</h1>`)])).toBe("fail");
    // The same title on another path is not ruled, and it is also a duplicate.
    expect(status([page("https://approvalprep.com/", `<title>${ruled}</title><h1>x</h1>`), page("https://approvalprep.com/about", `<title>${ruled}</title><h1>x</h1>`)])).toBe("fail");
    // A site without the ruling still fails the same 72-character title.
    expect(runChecks(checklist, baseCtx({ pages: [page("https://memphisseniorcarehomes.com/", `<title>${ruled}</title><h1>x</h1>`)] })).find((r: any) => r.id === "b1")?.status).toBe("fail");
    // No other site carries an owner-ruled title.
    expect(sites.grid_repos.filter((x: any) => x.owner_titles?.length).map((x: any) => x.domain)).toEqual(["approvalprep.com"]);
  });

  it("every applicable automatic item gets a verdict line (nothing silently skipped)", () => {
    const results = runChecks(checklist, baseCtx());
    const want = checklist.items.filter((i: any) => applies(i, site)).map((i: any) => i.id);
    expect(results.map((r: any) => r.id)).toEqual(want);
    for (const r of results) {
      expect(["pass", "fail", "not_checked", "no_repo", "manual", "skipped"]).toContain(r.status);
      // A skip is never silent: it is only the search loop's "not adopted yet", said with its wave.
      if (r.status === "skipped") expect(r.detail, r.id).toMatch(/^Search loop: not adopted yet/);
    }
  });
});

describe("the morning email section", () => {
  it("is a registered section and its lines pass the plain-email gate", () => {
    expect(MORNING_SECTIONS).toContain("grid_repos");
    const results = [
      { site: site, results: [{ id: "j9", status: "fail", detail: "x", missing: ["a", "b"] }, { id: "a5", status: "fail", detail: "y" }] },
      { site: sites.grid_repos[0], results: [{ id: "a1", status: "pass", detail: "ok" }] },
    ];
    const lines = morningLines(checklist, results, { queued: 2 });
    expect(lines[0]).toMatch(/We checked all 2 grid repo sites/);
    expect(lines.join(" ")).toMatch(/Industry Guides \(memphisseniorcarehomes\.com\) is missing 2/);
    expect(lines.join(" ")).toMatch(/Danielle fixes these every Tuesday: no repair run on record yet, 2 left\./);
    expect(lines.join(" ")).not.toMatch(/Thursday/);
    for (const l of lines) expect(lineProblems(l), l).toEqual([]);
  });
});

describe("the page and the manifest are one definition", () => {
  it("renders every item and its check from the manifest", () => {
    const html = renderChecklistPage(checklist, loadTemplate());
    for (const i of checklist.items) expect(html, i.id).toContain(`data-id="${i.id}"`);
    expect((html.match(/class="item"/g) ?? []).length).toBe(checklist.items.length);
    expect((html.match(/class="check(?: manual)?"/g) ?? []).length).toBe(checklist.items.length);
    expect(html).not.toMatch(/<!--PHASE:/);
  });
});

describe("the run measures with the branch's definition, never a stale checkout's (26 Oct 2026)", () => {
  // Her checkout runs the audit under launchd and nothing updates it. On 26 Oct it sat at #147
  // while main held the corrected aplayermode.com → sprylabs-hpc-site mapping, so the run measured
  // the apex against the Expo app repo and wrote five fix briefs (e3, e4, e5, i3, i6) for files
  // that were present all along in the repo that serves that host. Stale definitions invent work.
  const stale = JSON.stringify({ grid_repos: [{ domain: "aplayermode.com", repo: "aplayer-mode" }] });
  const fixed = JSON.stringify({ grid_repos: [{ domain: "aplayermode.com", repo: "sprylabs-hpc-site" }] });

  it("prefers origin's copy when the checkout has drifted, and says so", () => {
    const c = definitionChoice({ local: stale, remote: fixed, path: "sites.json" });
    expect(c.source).toBe("origin");
    expect(c.stale).toBe(true);
    expect(JSON.parse(c.text!).grid_repos[0].repo).toBe("sprylabs-hpc-site");
    expect(c.why).toMatch(/differs from origin/);
  });

  it("is quiet when the checkout matches origin", () => {
    const c = definitionChoice({ local: fixed, remote: fixed, path: "sites.json" });
    expect(c).toMatchObject({ source: "checkout", stale: false });
  });

  it("measures with the checkout, marked unverified, when origin cannot be read (offline)", () => {
    const c = definitionChoice({ local: fixed, remote: null, path: "sites.json" });
    expect(c).toMatchObject({ source: "checkout", stale: false, unverified: true });
    expect(c.text).toBe(fixed);
  });

  it("never measures with half-written JSON: a broken copy is not a definition", () => {
    expect(definitionChoice({ local: fixed, remote: "{ not json", path: "sites.json" }))
      .toMatchObject({ source: "checkout", unverified: true });
    expect(definitionChoice({ local: "{ not json", remote: fixed, path: "sites.json" }))
      .toMatchObject({ source: "origin", stale: true });
    expect(definitionChoice({ local: "", remote: "", path: "sites.json" }))
      .toMatchObject({ source: "none", text: null });
  });

  it("the runner reads both definition files from origin and records which it used", () => {
    const runner = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
    expect(runner).toMatch(/definitionChoice/);
    expect(runner).toMatch(/CHECKLIST_PATH/);
    expect(runner).toMatch(/SITES_PATH/);
    // The results and the queue carry the definition, so a brief can be traced to what made it.
    expect(runner).toMatch(/definition: defs\.source/);
    expect(runner.match(/definition: defs\.source/g)!.length).toBeGreaterThanOrEqual(2);
  });

});

describe("the scheduled audit runs current code (26 Oct 2026)", () => {
  // definitionChoice fixes the DATA. The CODE is loaded before any of it can run, and the launchd
  // job (com.seq.boss-sites-audit) runs npm run sites:audit in her own checkout, which nothing
  // updated: it sat at #147. sites:audit now fast-forwards that checkout first — and only that.
  const sh = readFileSync("scripts/ops/self-update-checkout.sh", "utf8");

  it("sites:audit fast-forwards before it measures", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["sites:audit"]).toContain("scripts/ops/self-update-checkout.sh");
    expect(pkg.scripts["sites:audit"]).toContain("search-readiness-audit.mjs");
    expect(pkg.scripts["sites:audit"].indexOf("self-update-checkout"))
      .toBeLessThan(pkg.scripts["sites:audit"].indexOf("search-readiness-audit"));
  });

  it("it is a fast-forward on the default branch of a clean tree, and nothing else", () => {
    expect(sh).toContain("merge --ff-only");
    expect(sh).toContain("git status --porcelain");          // dirty tree: left alone
    expect(sh).toContain("merge-base --is-ancestor");        // strict fast-forward only
    expect(sh).toMatch(/not \$DEFAULT; left alone/);         // never a branch switch
    // Her checkout is never rewritten, rebased, stashed or committed into by this script.
    for (const forbidden of ["reset --hard", "git rebase", "git stash", "git commit", "checkout -B", "push"]) {
      expect(sh, `${forbidden} must never appear in the self-update step`).not.toContain(forbidden);
    }
  });

  it("every refusal exits 0, so the audit always runs", () => {
    expect(sh.match(/exit 0/g)!.length).toBeGreaterThanOrEqual(7);
    expect(sh).not.toMatch(/exit [1-9]/);
  });
});

describe("the fix queue is worked to empty, then weekly on Tuesday (owner, 25 Oct 2026)", () => {
  const prot = [{ path: "/download", rule: "PROTECTED" }];
  const briefs = [
    { repo: "a", disposition: "fix" }, { repo: "a", disposition: "fix" }, { repo: "b", disposition: "fix" },
    { repo: "sprylabs-hpc-site", disposition: "fix", protected: prot },
    { repo: null, disposition: "no_repo" },
  ];
  it("plans every workable brief by repo, and never plans a protected or no_repo one", () => {
    const w = workQueue(briefs);
    expect(w).toMatchObject({ total: 5, workable: 3, protected: 1, no_repo: 1 });
    expect(w.repos).toEqual([{ repo: "a", n: 2 }, { repo: "b", n: 1 }]);
    expect(w.repos.map((r) => r.repo)).not.toContain("sprylabs-hpc-site");
  });
  it("hands a pass at most 10 briefs of one repo — 61 in one pass ran out of turns and landed nothing", () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: `sr-x-${i}`, repo: "big", disposition: "fix" }));
    const w = workQueue([...many, { id: "p", repo: "big", disposition: "fix", protected: prot }]);
    expect(w.chunks.map((c) => c.ids.length)).toEqual([10, 10, 3]);
    expect(w.chunks.flatMap((c) => c.ids)).toEqual(many.map((b) => b.id));
    expect(w.chunks.every((c) => c.repo === "big")).toBe(true);
    const driver = readFileSync("scripts/ops/search-readiness-fix.sh", "utf8");
    expect(driver).toMatch(/SR_SCOPE_REPO="\$rr" SR_SCOPE_BRIEFS="\$ids" bash scripts\/ops\/ahrefs-audit-fix\.sh/);
    expect(driver).toMatch(/CHUNK \/\{print \$2" "\$3" "\$4\}/);
    expect(readFileSync("scripts/ops/ahrefs-audit-fix.sh", "utf8")).toMatch(/SR_SCOPE_BRIEFS/);
  });
  it("NEGATIVE: an empty queue plans nothing — the driver names that stop rather than passing silently", () => {
    expect(workQueue([]).repos).toEqual([]);
    expect(workQueue(undefined as any).workable).toBe(0);
  });
  it("the Monday email says it in her words: \"Danielle fixes these every Tuesday: N fixed last week, M left\"", () => {
    const line = repairLine({ fixed: 230 }, 12);
    expect(line).toBe("Danielle fixes these every Tuesday: 230 fixed last week, 12 left.");
    expect(lineProblems(line)).toEqual([]);
    const site = sites.grid_repos[0];
    const lines = morningLines(checklist, [{ site, results: [{ id: "a5", status: "fail", detail: "y" }] }], { queued: 12, lastRepair: { fixed: 230 } });
    expect(lines).toContain("Danielle fixes these every Tuesday: 230 fixed last week, 12 left.");
    expect(queueRunLine({ started: 242, fixed: 230, left: 12, protectedLeft: 2, noRepo: 13 })).toMatch(/Spry Labs download page/);
    // 13 Dec 2026: a finished fix waiting for the hand read is neither live nor "still to do".
    expect(queueRunLine({ started: 12, fixed: 0, left: 12, waiting: 12 })).toBe("Search fixes today: 0 of 12 fixed and live. 12 more fixed and waiting for the hand read before they go live.");
    expect(queueRunLine({ started: 12, fixed: 0, left: 12, waiting: 5 })).toContain("7 still to do;");
    const st = nextFixStatus(null, { started: 12, fixed: 0, left: 12, waiting: 5, done: true, at: "2026-12-15T10:00:00Z" });
    expect(repairLine(st, 12, Date.parse("2026-12-21T10:00:00Z"))).toBe("Danielle fixes these every Tuesday: 0 fixed last week, 12 left. Her last run left 5 more fixed and waiting for the hand read.");
  });
  it("the line sums the week's runs and the run in progress, never a stale file's count (26 Oct 2026: '0 fixed' mid-run while 129 were fixed)", () => {
    const at = (iso: string) => ({ at: iso });
    let st = nextFixStatus({ at: "2026-10-19T10:00:00Z", fixed: 0 }, { started: 139, fixed: 83, left: 56, ...at("2026-10-26T05:56:00Z") });
    expect(repairLine(st, 17, Date.parse("2026-10-26T10:01:00Z"))).toBe("Danielle fixes these every Tuesday: 83 fixed last week, 17 left. Danielle is fixing them now.");
    st = nextFixStatus(st, { started: 139, fixed: 129, left: 10, protectedLeft: 4, done: true, ...at("2026-10-26T10:36:00Z") });
    expect(repairLine(st, 10, Date.parse("2026-10-26T11:00:00Z"))).toBe("Danielle fixes these every Tuesday: 129 fixed last week, 10 left.");
    expect(repairLine(st, 10, Date.parse("2026-11-03T11:00:00Z"))).toBe("Danielle fixes these every Tuesday: 0 fixed last week, 10 left.");
  });
  it("launchd only ticks and asks the duty row; the audit stays Monday; the fixer takes a one-repo scope", () => {
    const installer = readFileSync("scripts/ops/install-agent-launchd.sh", "utf8");
    const block = installer.slice(installer.indexOf('SRF_LABEL="com.seq.boss-sr-fix"'), installer.indexOf("\nSRFEOF\n", installer.indexOf('SRF_LABEL="com.seq.boss-sr-fix"')));
    expect(block).toContain("duty-run.sh search-readiness-fix.sh --only-if-due -- bash $REPO/scripts/ops/search-readiness-fix.sh");
    expect(block, "a Weekday in the plist is a second clock").not.toMatch(/Weekday/);
    // Tuesday 06:30 Central since the approved week (1 Nov 2026), the duty row's own time (0327).
    expect(block).toMatch(/<key>Hour<\/key><integer>22<\/integer><key>Minute<\/key><integer>15<\/integer>/); // the Mac\'s day: heavy work at night
    expect(readFileSync("migrations/0327_boss_the_rebalanced_week.sql", "utf8")).toMatch(/local_hour = 6, local_minute = 30, next_due_at = \(unixepoch\(date\('now', '\+1 day', 'weekday 2'\)\) \+ 12 \* 3600 \+ 30 \* 60\) \* 1000\n WHERE id = 'duty_search_readiness_repair'/);
    const audit = installer.slice(installer.indexOf('SR_LABEL="com.seq.boss-sites-audit"'), installer.indexOf("\nSREOF\n", installer.indexOf('SR_LABEL="com.seq.boss-sites-audit"')));
    expect(audit).toMatch(/<key>Weekday<\/key><integer>1<\/integer><key>Hour<\/key><integer>5<\/integer><key>Minute<\/key><integer>40<\/integer>/);
    expect(readFileSync("migrations/0373_boss_the_macs_day.sql", "utf8")).toMatch(/local_hour = 22, local_minute = 15,[^\n]*WHERE id = 'duty_search_readiness_repair'/);
    expect(readFileSync("scripts/ops/ahrefs-audit-fix.sh", "utf8")).toMatch(/SR_SCOPE_REPO/);
    const driver = readFileSync("scripts/ops/search-readiness-fix.sh", "utf8");
    expect(driver).toMatch(/fixed nothing; stopping/);
  });
});

describe("known limits and one page counted once (25 Oct 2026)", () => {
  const html = (t: string) => `<html><head><title>${t}</title></head><body>x</body></html>`;
  it("a page sampled twice is not a duplicate title; two different pages with one title still are", () => {
    const t = "Time2Read - Interactive Reading Adventures for Kids";
    const same = CHECKS.title_band!({ pages: [
      { url: "https://time-2-read.com/", status: 200, html: html(t) },
      { url: "https://time-2-read.com", status: 200, html: html(t) },
    ] } as any);
    expect(same.status).toBe("pass");
    const two = CHECKS.title_band!({ pages: [
      { url: "https://time-2-read.com/", status: 200, html: html(t) },
      { url: "https://time-2-read.com/about", status: 200, html: html(t) },
    ] } as any);
    expect(two.status).toBe("fail");
    expect(two.detail).toMatch(/on 2 pages \(https:\/\/time-2-read\.com\/, https:\/\/time-2-read\.com\/about\)/);
  });

  /*
   * 31 Oct 2026. Deduplicating on the REQUESTED url fixed only half of 25 Oct. Our fetches follow
   * redirects, so a host whose / answers 308 to its one money page hands the same HTML back twice
   * under two different request urls. weddingbudgetspreadsheet.com was briefed for a duplicate title
   * on https://weddingbudgetspreadsheet.com/ and .../wedding-budget-spreadsheet - one page, the
   * first a 308 to the second - while its own crawl of all 25 urls found no duplicate title at all.
   * canonical_self has read `final` since 26 Oct 2026; these two checks now do too.
   */
  it("a 308 root and its target are one page, not a duplicate title", () => {
    const t = "Wedding Budget Spreadsheet: What to Track + Paid Product Preview";
    const one = CHECKS.title_band!({ pages: [
      { url: "https://weddingbudgetspreadsheet.com/", final: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", redirected: true, status: 200, html: html(t) },
      { url: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", final: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", status: 200, html: html(t) },
    ] } as any);
    expect(one.status).toBe("pass");
    // The page is reported by the url that answered, never the one that only redirected.
    const short = CHECKS.title_band!({ pages: [
      { url: "https://weddingbudgetspreadsheet.com/", final: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", redirected: true, status: 200, html: html("Too short") },
    ] } as any);
    expect(short.status).toBe("fail");
    expect(short.detail).toContain("https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet");
    // Two genuinely different pages sharing a title are still a duplicate.
    const real = CHECKS.title_band!({ pages: [
      { url: "https://weddingbudgetspreadsheet.com/a", final: "https://weddingbudgetspreadsheet.com/a", status: 200, html: html(t) },
      { url: "https://weddingbudgetspreadsheet.com/b", final: "https://weddingbudgetspreadsheet.com/b", status: 200, html: html(t) },
    ] } as any);
    expect(real.status).toBe("fail");
    expect(real.detail).toMatch(/on 2 pages/);
    // A record with no redirect information still falls back to its requested url.
    const legacy = CHECKS.title_band!({ pages: [
      { url: "https://time-2-read.com/about", status: 200, html: html("Too short") },
    ] } as any);
    expect(legacy.detail).toContain("https://time-2-read.com/about");
  });

  it("b10 judges a 308 root once, by the url that answered", () => {
    const ctx = {
      host: "weddingbudgetspreadsheet.com",
      portfolio: ["weddingbudgetspreadsheet.com", "weddingplannerfree.com"],
      home: { html: html("Wedding Budget Spreadsheet") },
      pages: [
        { url: "https://weddingbudgetspreadsheet.com/", final: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", redirected: true, status: 200, html: html("A page that names nobody") },
        { url: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", final: "https://weddingbudgetspreadsheet.com/wedding-budget-spreadsheet", status: 200, html: html("A page that names nobody") },
      ],
    };
    const r = CHECKS.title_names_own_site!(ctx as any);
    expect(r.status).toBe("fail");
    // One complaint, about the url that served the HTML - not two about one page.
    expect(r.evidence!.length).toBe(1);
    expect(r.evidence![0]).toContain("/wedding-budget-spreadsheet");
  });
  it("i1/i2: the private authority network passes with its ruling quoted; every other private repo or deploy step still fails", () => {
    const abn = sites.grid_repos.filter((s: any) => s.repo === "authority-backlink-network");
    expect(abn.length).toBe(3);
    const deployWf = { name: "deploy-publications.yml", text: "npx --yes wrangler@4.131.1 pages deploy . --project-name x" };
    for (const s of abn) {
      const pub = CHECKS.repo_public!({ site: s, repo: { ok: true, visibility: "PRIVATE", workflows: [] } } as any);
      expect(pub.status).toBe("pass");
      expect(pub.detail).toContain(s.repo_private_why);
      expect(CHECKS.no_deploy_step!({ site: s, repo: { ok: true, workflows: [deployWf] } } as any).status).toBe("pass");
      // A second deploy workflow is not covered by the ruling.
      expect(CHECKS.no_deploy_step!({ site: s, repo: { ok: true, workflows: [deployWf, { ...deployWf, name: "other.yml" }] } } as any).status).toBe("fail");
    }
    // The exemption is a ruling with a reason, held by exactly these three sites.
    const priv = sites.grid_repos.filter((s: any) => s.repo_private_why || s.deploy_direct_upload);
    expect(priv.map((s: any) => s.domain).sort()).toEqual(["founderoperatorlibrary.com", "memphisvendorlibrary.com", "professionalresourcelibrary.com"]);
    for (const s of priv) expect(String(s.repo_private_why).length).toBeGreaterThan(40);
    const other = sites.grid_repos.find((s: any) => s.domain === "time-2-read.com");
    expect(CHECKS.repo_public!({ site: other, repo: { ok: true, visibility: "PRIVATE", workflows: [] } } as any).status).toBe("fail");
    expect(CHECKS.no_deploy_step!({ site: other, repo: { ok: true, workflows: [deployWf] } } as any).status).toBe("fail");
  });
  it("a site marked clarity: false passes the Clarity check with its reason; any other site still needs Clarity", () => {
    const hwk = sites.grid_repos.find((s: any) => s.domain === "howweknowdeep.com");
    expect(hwk.clarity).toBe(false);
    const off = CHECKS.clarity!({ site: hwk, home: { html: "<html></html>" }, files: {} } as any);
    expect(off.status).toBe("pass");
    expect(off.detail).toMatch(/YouTube/);
    const cbd = sites.grid_repos.find((s: any) => s.domain === "cynthiabrowndds.com");
    expect(cbd.clarity).toBe(false);
    const dental = CHECKS.clarity!({ site: cbd, home: { html: "<html></html>" }, files: {} } as any);
    expect(dental.status).toBe("pass");
    expect(dental.detail).toMatch(/no form and no sale/);
    const kmp = sites.grid_repos.find((s: any) => s.domain === "keepmyproof.com");
    expect(kmp.clarity).not.toBe(false);
    expect(CHECKS.clarity!({ site: kmp, home: { html: "<html></html>" }, files: {} } as any).status).toBe("fail");
    // The exemption is a ruling with a reason, never a flag someone reached for to clear an item:
    // every exempt site is named here AND has to say why, in a sentence long enough to be one.
    const exempt = sites.grid_repos.filter((s: any) => s.clarity === false);
    expect(exempt.map((s: any) => s.domain).sort()).toEqual(["cynthiabrowndds.com", "dentistryguides.com", "hormonesivhair.com", "howweknowdeep.com", "memphisseniorcarehomes.com", "neuroevalguides.com", "theaccidentguides.com", "time-2-read.com", "uscisexam.com", "whisperalmanac.com"]);
    for (const s of exempt) {
      expect(typeof s.clarity_why).toBe("string");
      expect(s.clarity_why.length).toBeGreaterThan(40);
      expect(CHECKS.clarity!({ site: s, home: { html: "<html></html>" }, files: {} } as any).detail).toContain(s.clarity_why);
    }
  });
  it("time-2-read.com is marked off (under-18 site): with no tag anywhere, e6/i8 and e9 pass and show the reason", () => {
    const t2r = sites.grid_repos.find((s: any) => s.domain === "time-2-read.com");
    expect(t2r.clarity).toBe(false);
    const page = { url: "https://time-2-read.com/signup/", status: 200, html: '<html><body><form action="/api/lead"><input name=email></form></body></html>' };
    for (const check of [CHECKS.clarity!, CHECKS.clarity_scoped!]) {
      const r = check({ site: t2r, host: t2r.domain, home: { url: "https://time-2-read.com/", html: "<html></html>" }, files: {}, pages: [page] } as any);
      expect(r.status).toBe("pass");
      expect(r.detail).toContain(t2r.clarity_why);
    }
  });
  it("a tag the site's own bundle injects is found: the mark fails on it, and an unread bundle is never clean", async () => {
    // time-2-read.com, 22 Nov 2026: the page HTML had no Clarity tag; the app's bundle wrote one in for signed-out visitors.
    const html = '<html><head><script src="https://cdn.other.example/lib.js"></script><script type="module" src="/assets/index-a1.js"></script>'
      + '<script src="/assets/vendor-b2.js"></script></head><body><div id="root"></div></body></html>';
    const bundles: Record<string, string> = {
      "https://x.example/assets/index-a1.js": 'function boot(){render(App)}',
      "https://x.example/assets/vendor-b2.js": 'if(!user){const e=document.createElement("script");e.async=!0,e.src="https://www.clarity.ms/tag/abc",document.head.appendChild(e)}',
    };
    const asked: string[] = [];
    const get = async (u: string) => { asked.push(u); return u in bundles ? { status: 200, text: bundles[u] } : { status: 404, text: "" }; };
    const found = await clarityInBundles(html, "https://x.example/", get);
    expect(found).toEqual({ loader: "https://x.example/assets/vendor-b2.js", unread: [] });
    expect(asked).not.toContain("https://cdn.other.example/lib.js"); // another host's script is not this site's bundle
    // A clean bundle reads clean; one that does not answer is unread, never clean.
    expect(await clarityInBundles('<script src="/assets/index-a1.js"></script>', "https://x.example/", get)).toEqual({ loader: null, unread: [] });
    const down = async () => { throw new Error("ECONNRESET"); };
    expect(await clarityInBundles('<script src="/assets/index-a1.js"></script>', "https://x.example/", down)).toEqual({ loader: null, unread: ["https://x.example/assets/index-a1.js"] });
    expect(await clarityInBundles('<script src="/a.js"></script>', "https://x.example/", async () => ({ status: 500, text: "" }))).toEqual({ loader: null, unread: ["https://x.example/a.js"] });
    // The read is bounded: a page with many scripts costs at most MAX_BUNDLES fetches.
    asked.length = 0;
    await clarityInBundles(Array.from({ length: 30 }, (_, i) => `<script src="/s${i}.js"></script>`).join(""), "https://x.example/", get);
    expect(asked.length).toBe(MAX_BUNDLES);
    // What the audit hands the checks: the bundle's URL fails the mark; an unread bundle fails it too.
    const site = { domain: "x.example", clarity: false, clarity_why: "removed: not for this audience, in her words" };
    const quiet = { url: "https://x.example/", status: 200, html };
    for (const check of [CHECKS.clarity!, CHECKS.clarity_scoped!]) {
      const hit = check({ site, host: "x.example", home: quiet, files: { __clarity_loader: found.loader }, pages: [quiet] } as any);
      expect(hit.status).toBe("fail");
      expect(hit.detail).toContain("https://x.example/assets/vendor-b2.js");
      const unread = check({ site, host: "x.example", home: quiet, files: { __bundles_unread: ["https://x.example/assets/index-a1.js"] }, pages: [quiet] } as any);
      expect(unread.status).toBe("fail");
      expect(unread.detail).toContain("https://x.example/assets/index-a1.js");
    }
  });
  it("a clarity: false mark with no reason fails, and so does one over a page that still loads Clarity", () => {
    const tag = '<script async src="https://www.clarity.ms/tag/abc"></script>';
    const quiet = { url: "https://x.example/", status: 200, html: "<html></html>" };
    for (const check of [CHECKS.clarity!, CHECKS.clarity_scoped!]) {
      for (const why of [undefined, "", "   "]) {
        const r = check({ site: { domain: "x.example", clarity: false, clarity_why: why }, host: "x.example", home: quiet, files: {}, pages: [quiet] } as any);
        expect(r.status).toBe("fail");
        expect(r.detail).toMatch(/no clarity_why/);
      }
      const site = { domain: "x.example", clarity: false, clarity_why: "removed: not for this audience, in her words" };
      const onHome = check({ site, host: "x.example", home: { url: "https://x.example/", html: `<html>${tag}</html>` }, files: {}, pages: [] } as any);
      expect(onHome).toMatchObject({ status: "fail" });
      expect(onHome.detail).toMatch(/still loads: https:\/\/x\.example\//);
      const onPage = check({ site, host: "x.example", home: quiet, files: {}, pages: [quiet, { url: "https://x.example/buy/", status: 200, html: `<html>${tag}</html>` }] } as any);
      expect(onPage.status).toBe("fail");
      expect(onPage.detail).toMatch(/x\.example\/buy\//);
      expect(check({ site, host: "x.example", home: quiet, files: { __clarity_loader: true }, pages: [quiet] } as any).status).toBe("fail");
      const clean = check({ site, host: "x.example", home: quiet, files: {}, pages: [quiet] } as any);
      expect(clean.status).toBe("pass");
      expect(clean.detail).toContain(site.clarity_why);
    }
  });
  it("a known limit stays in the queue with its reason and is never workable", () => {
    const site = sites.grid_repos.find((s: any) => s.domain === "time-2-read.com");
    expect(site.known_limits.map((k: any) => k.item).sort()).toEqual(["a1", "a9"]);
    const results = ["a1", "a9", "b1", "e6", "i8", "i10"].map((id) => ({ id, status: "fail", detail: "x" }));
    const briefs = fixBriefs(checklist, [{ site, host: site.domain, results }]);
    const by = Object.fromEntries(briefs.map((b: any) => [b.item_id, b]));
    for (const id of ["a1", "a9"]) { expect(by[id].disposition).toBe("known_limit"); expect(by[id].known_limit.length).toBeGreaterThan(20); }
    // A failing b1 or e6/i8 is never a known limit: handed to the queue, it is fix work.
    for (const id of ["b1", "e6", "i8"]) expect(by[id].disposition).toBe("fix");
    expect(workQueue(briefs)).toMatchObject({ total: 6, workable: 4 });
  });

  it("levels.time-2-read.com's a9 is a dated known limit, like time-2-read.com's on the same Lovable host (7 Nov 2026)", () => {
    const site = sites.grid_repos.find((s: any) => s.domain === "levels.time-2-read.com");
    const a9 = site.known_limits.find((k: any) => k.item === "a9");
    expect(a9.review_after).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const results = [{ id: "a9", status: "fail", detail: "200 on a made-up path" }];
    expect(fixBriefs(checklist, [{ site, host: site.domain, results }], { now: Date.parse("2026-11-07T12:00:00Z") })[0].disposition).toBe("known_limit");
    expect(fixBriefs(checklist, [{ site, host: site.domain, results }], { now: Date.parse(a9.review_after) + 86400000 })[0].disposition).toBe("fix");
  });

  it("a known limit set from a measurement or a dated decision expires on review_after and is worked again (26 Oct 2026)", () => {
    const dent = sites.grid_repos.find((s: any) => s.domain === "dentistryguides.com");
    expect(dent.known_limits.map((k: any) => k.item).sort()).toEqual(["a3", "j9"]);
    for (const k of dent.known_limits) expect(k.review_after).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const results = [{ id: "j9", status: "fail", detail: "50 missing" }];
    const before = fixBriefs(checklist, [{ site: dent, host: dent.domain, results }], { now: Date.parse("2026-10-26T12:00:00Z") });
    expect(before[0].disposition).toBe("known_limit");
    const after = fixBriefs(checklist, [{ site: dent, host: dent.domain, results }], { now: Date.parse("2027-01-10T12:00:00Z") });
    expect(after[0].disposition).toBe("fix");
  });
});

// ─── The four lessons of 26 Oct 2026, each caught by its check ─────────────────

describe("the 26 Oct 2026 lessons catch what they guard", () => {
  const html = (title: string, body = "x", head = "") => `<html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;
  const at = (url: string, h: string) => ({ url, status: 200, html: h });
  const CLARITY = '<script src="https://www.clarity.ms/tag/abc"></script>';
  const kmp = sites.grid_repos.find((s: any) => s.domain === "keepmyproof.com");

  it("e9: Clarity on an article with no form fails; on the form page only, it passes — and e6 accepts the form page", () => {
    const article = at("https://keepmyproof.com/blog/a/", html("Story time for kids at KeepMyProof", "<p>words</p>" + CLARITY));
    const form = at("https://keepmyproof.com/signup/", html("Sign up for KeepMyProof reading", '<form action="/api/lead"><input name=email></form>' + CLARITY));
    const bad = CHECKS.clarity_scoped!({ site: kmp, pages: [article, form] } as any);
    expect(bad.status).toBe("fail");
    expect(bad.detail).toMatch(/blog\/a/);
    expect(CHECKS.clarity_scoped!({ site: kmp, pages: [form, at("https://keepmyproof.com/x/", html("Plain page for KeepMyProof readers"))] } as any).status).toBe("pass");
    expect(CHECKS.clarity!({ site: kmp, home: { html: "<html></html>" }, files: {}, pages: [form] } as any).status).toBe("pass");
    const buy = at("https://x.com/p/", html("Buy it", '<a href="https://sprylabs.gumroad.com/l/x">Buy</a>' + CLARITY));
    expect(CHECKS.clarity_scoped!({ site: kmp, pages: [buy] } as any).status).toBe("pass");
  });

  /*
   * 28 Oct 2026, horselegalguide.com: e6/i8 and e9 were jointly unsatisfiable on a site with no form
   * and no buy link. The homepage is sampled, so Clarity there failed e9 and Clarity nowhere failed
   * e6 — whatever the repo did, one check was red. Seven other grid sites carried the same pair of
   * briefs. e9 is the owner's ruling ("Clarity only where visitors fill a form or buy", 25 Oct 2026),
   * so e6 yields to it: a sample with no such page is correctly without Clarity. An unknown sample
   * still fails, so a site that was never crawled cannot pass by accident.
   */
  it("e6 and e9 are never both red: a site with no form or buy page passes e6, an unknown sample still fails", () => {
    const plain = (p: string) => at(`https://horselegalguide.com${p}`, html("Equine law at Horse Legal Guide", '<a href="https://wisecovington.com">Learn more</a>'));
    const noMoneyStep = [plain("/"), plain("/boarding/")];
    for (const homeHtml of ["<html></html>", html("Equine law at Horse Legal Guide", "x", CLARITY)]) {
      const ctx = { site: { domain: "horselegalguide.com" }, home: { html: homeHtml }, files: {}, pages: noMoneyStep } as any;
      expect(CHECKS.clarity!(ctx).status).toBe("pass");
      expect(CHECKS.clarity_indexnow).toBeTypeOf("function");
    }
    // A form anywhere in the sample puts the demand back: that site must carry Clarity on it.
    const withForm = [plain("/"), at("https://horselegalguide.com/ask/", html("Ask Horse Legal Guide", '<form action="/api/lead"><input name=email></form>'))];
    expect(CHECKS.clarity!({ site: { domain: "horselegalguide.com" }, home: { html: "<html></html>" }, files: {}, pages: withForm } as any).status).toBe("fail");
    // No sample at all is not evidence of a site without a money step.
    expect(CHECKS.clarity!({ site: { domain: "horselegalguide.com" }, home: { html: "<html></html>" }, files: {} } as any).status).toBe("fail");
    expect(CHECKS.clarity!({ site: { domain: "horselegalguide.com" }, home: { html: "<html></html>" }, files: {}, pages: [] } as any).status).toBe("fail");
  });

  it("b10: a subdomain site goes by its whole host or its declared name, never its first word", () => {
    const portfolio = ["time-2-read.com", "levels.time-2-read.com", "dentistryguides.com"];
    const ctx = (host: string, title: string, declared: string | null) => ({ host, portfolio,
      home: { html: `<html><head>${declared ? `<meta property="og:site_name" content="${declared}">` : ""}</head></html>` }, pages: [at(`https://${host}/a/`, html(title))] }) as any;
    // A sibling's library page about reading levels names no other site.
    expect(CHECKS.title_names_own_site!(ctx("dentistryguides.com", "Reading levels | Dentistryguides", null)).status).toBe("pass");
    expect(CHECKS.title_names_own_site!(ctx("dentistryguides.com", "Practice | Time-2-Read Dentistryguides", null)).detail).toMatch(/names time2read/);
    expect(CHECKS.title_names_own_site!(ctx("levels.time-2-read.com", "Reading levels", "HeyGetOnMyLevel")).detail).toMatch(/does not name the site/);
    expect(CHECKS.title_names_own_site!(ctx("levels.time-2-read.com", "Reading levels | HeyGetOnMyLevel", "HeyGetOnMyLevel")).status).toBe("pass");
  });

  it("b10: a title naming a sibling site fails, one naming neither fails, one naming its own site passes", () => {
    const ctx = (title: string) => ({ host: "dentistryguides.com", home: { html: html("Dentistry Guides") }, portfolio: ["dentistryguides.com", "theaccidentguides.com", "uscisexam.com"],
      pages: [at("https://dentistryguides.com/a/", html(title))] }) as any;
    expect(CHECKS.title_names_own_site!(ctx("Medicaid dental coverage | Dentistry Guides")).status).toBe("pass");
    const sib = CHECKS.title_names_own_site!(ctx("Medicaid dental coverage | The Accident Guides"));
    expect(sib.status).toBe("fail");
    expect(sib.detail).toMatch(/names theaccidentguides/);
    expect(CHECKS.title_names_own_site!(ctx("Medicaid dental coverage")).detail).toMatch(/does not name the site/);
    // A short name counts only when the homepage declares it as the WebSite's alternateName.
    const short = (alt: unknown) => ({ host: "billionairehighperformancecoach.com", portfolio: ["billionairehighperformancecoach.com", "aplayermode.com"],
      home: { html: `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: "Billionaire High Performance Coach", ...(alt ? { alternateName: alt } : {}) })}</script></head></html>` },
      pages: [at("https://billionairehighperformancecoach.com/g/", html("Execution scaffolding Glossary | BHPC"))] }) as any;
    expect(CHECKS.title_names_own_site!(short("BHPC")).status).toBe("pass");
    expect(CHECKS.title_names_own_site!(short(["BHPC OS", "BHPC"])).status).toBe("pass");
    expect(CHECKS.title_names_own_site!(short(null)).detail).toMatch(/does not name the site/);
  });

  it("h6: a build cache keyed on a subset fails; one keyed on git ls-files minus only the workflows passes; no build cache passes", () => {
    const wf = (key: string) => ({ name: "validate.yml", text: `jobs:\n  b:\n    steps:\n      - uses: actions/cache@v4\n        with:\n          path: .build-cache\n          key: ${key}\n` });
    const repo = (workflows: any[], scripts: Record<string, string> = {}) => ({ repo: { ok: true, workflows, files: Object.keys(scripts), show: (f: string) => scripts[f] ?? null } }) as any;
    expect(CHECKS.build_cache_key!(repo([wf("b-${{ hashFiles('src/**', 'package-lock.json') }}")])).status).toBe("fail");
    expect(CHECKS.build_cache_key!(repo([wf("b-${{ hashFiles('**', '!.github/workflows/**') }}")])).status).toBe("pass");
    const hash = `listing="$(git ls-files -s | grep -Ev '\\s\\.github/workflows/' | sort)"`;
    expect(CHECKS.build_cache_key!(repo([wf("b-${{ steps.key.outputs.key }}")], { ".github/scripts/build_input_hash.sh": hash })).status).toBe("pass");
    const narrow = `listing="$(git ls-files -s | grep -Ev '\\s(\\.github/workflows|artifacts)/' | sort)"`;
    expect(CHECKS.build_cache_key!(repo([wf("b-${{ steps.key.outputs.key }}")], { ".github/scripts/build_input_hash.sh": narrow })).status).toBe("fail");
    // Workflows are the one exclusion: a key that hashes them too is not this rule (a restored tree must never carry them).
    expect(CHECKS.build_cache_key!(repo([wf("b-${{ steps.key.outputs.key }}")], { ".github/scripts/build_input_hash.sh": 'git ls-files -s | sort | sha256sum' })).status).toBe("fail");
    expect(CHECKS.build_cache_key!(repo([{ name: "ci.yml", text: "      - uses: actions/cache@v4\n        with:\n          path: ~/.npm\n          key: npm-${{ hashFiles('package-lock.json') }}\n" }])).detail).toMatch(/no workflow restores a cached build/);
  });

  it("j10: a lead endpoint is known by what it does: one that takes an email and reads no setting fails", () => {
    const repo = (files: Record<string, string | null>) => ({ repo: { ok: true, files: Object.keys(files), show: (f: string) => files[f] ?? null } }) as any;
    const takes = "export async function onRequestPost({ request, env }) { const { email } = await request.json(); }";
    for (const [file, text] of [
      ["functions/api/request-assistance.js", takes],
      // Neither name says "lead", "quote" or "contact".
      ["functions/api/sample.js", takes],
      ["functions/_lib/request-submit.mjs", "export async function submit(request) { const form = await request.formData(); return form.get('email'); }"],
      ["worker/index.ts", "app.post('/x', async (c) => { const b = await c.req.parseBody(); return save(b.email); });"],
      ["api/join.py", "def join():\n    email = request.form['email']"],
    ]) {
      const out = CHECKS.blocked_lead_domains!(repo({ [file!]: text! }));
      expect([file, out.status, out.detail]).toEqual([file, "fail", `no lead endpoint reads BLOCKED_LEAD_DOMAINS (${file})`]);
    }
    const set = CHECKS.blocked_lead_domains!(repo({ "functions/api/request-assistance.js": `${takes}\nconst b = blockedDomainFor(email, env.BLOCKED_LEAD_DOMAINS);` }));
    expect([set.status, set.detail]).toEqual(["pass", "the lead endpoint reads BLOCKED_LEAD_DOMAINS (functions/api/request-assistance.js)"]);
    // A comment that names the setting is not reading it.
    expect(CHECKS.blocked_lead_domains!(repo({ "functions/api/lead.js": `// TODO: read BLOCKED_LEAD_DOMAINS\n${takes}` })).status).toBe("fail");
  });

  it("j10: a quote, a mailto helper, a comment, an admin route and a webhook are not lead endpoints", () => {
    const repo = (files: Record<string, string>) => ({ repo: { ok: true, files: Object.keys(files), show: (f: string) => files[f] ?? null } }) as any;
    for (const [file, text] of [
      ["functions/api/quote.js", "export const onRequestGet = ({ request }) => Response.json({ quote: pick(request.url) });"],
      ["lib/contactMessage.ts", "export const contactMailto = (email: string) => `mailto:${email}`;"],
      ["lib/app-metrics.ts", "/** No task, email or amount. */\nexport const reach = (req: Request) => req.body !== null;"],
      ["functions/_lib/admin-edit.mjs", "export async function edit(request) { const { email } = await request.json(); }"],
      ["functions/api/stripe-webhook.js", "export async function onRequestPost({ request }) { const raw = await request.text(); verify(raw); const email = JSON.parse(raw).email; }"],
      ["scripts/banned-hosts.mjs", "export const banned = ['one.example', 'two.example'];"],
    ]) {
      const out = CHECKS.blocked_lead_domains!(repo({ [file!]: text! }));
      expect([file, out.status, out.detail]).toEqual([file, "pass", "no lead endpoint in this repo"]);
    }
  });

  it("j10: a hardcoded list fails, and a server file that was not read is never taken as no endpoint", () => {
    const repo = (files: Record<string, string | null>) => ({ repo: { ok: true, files: Object.keys(files), show: (f: string) => files[f] ?? null } }) as any;
    for (const file of ["functions/api/lead.js", "lib/blocked.mjs"]) {
      const hard = CHECKS.blocked_lead_domains!(repo({ [file]: "const BLOCKED_DOMAINS = ['junk.example', 'spam.example']; // by email domain" }));
      expect([file, hard.status]).toEqual([file, "fail"]);
      expect(hard.detail).toMatch(/written into public code/);
    }
    expect(CHECKS.blocked_lead_domains!(repo({ "functions/api/sample.js": null })).status).toBe("not_checked");
    expect(CHECKS.blocked_lead_domains!(repo({ "src/index.js": "x" })).status).toBe("pass");
    expect(CHECKS.blocked_lead_domains!(repo({ "lib/contactMessage.ts": "export const contactMailto = (to: string) => `mailto:${to}`;" })).status).toBe("pass");
  });

  it("i11: a committed password hash, a fallback password, or a paid call with no rate limit fails; gated code passes", () => {
    const repo = (files: Record<string, string>) => ({ repo: { ok: true, files: Object.keys(files), show: (f: string) => files[f] ?? null } }) as any;
    const hash = CHECKS.paid_routes_gated!(repo({ "worker/admin_runtime.mjs": `const ADMIN_PASSWORD_HASH = '${"ab".repeat(32)}';` }));
    expect(hash.status).toBe("fail");
    expect(hash.detail).toMatch(/password hash is committed/);
    expect(CHECKS.paid_routes_gated!(repo({ "functions/api/admin-auth.ts": "const expected = env.ADMIN_PASSWORD || 'letmein';" })).detail).toMatch(/hardcoded fallback/);
    const open = CHECKS.paid_routes_gated!(repo({ "functions/api/tts.js": "await fetch('https://api.elevenlabs.io/v1/text-to-speech/x', {})" }));
    expect(open.status).toBe("fail");
    expect(open.detail).toMatch(/no rate limit/);
    const gated = repo({ "functions/api/tts.js": "await fetch('https://api.elevenlabs.io/v1/text-to-speech/x', {})", "functions/_lib/guard.js": "if (await rateLimit(env, user.id, 20)) return json({}, 429);" });
    expect(CHECKS.paid_routes_gated!(gated).status).toBe("pass");
    expect(CHECKS.paid_routes_gated!(repo({ "functions/api/form.js": "const to = env.LEAD_TO;" })).status).toBe("pass");
    expect(CHECKS.paid_routes_gated!(repo({ "index.html": "<p>hi</p>" })).detail).toMatch(/no server code/);
    expect(CHECKS.paid_routes_gated!({ repo: { ok: false, why: "clone failed" } } as any).status).toBe("not_checked");
  });
});

describe("the page shows where every site stands, counted from the results file", () => {
  it("one row per site, and the summary counts are computed, never typed", () => {
    const results = { day: "2026-10-26", sites: [
      { site: { domain: "a.com", repo: "ra" }, results: [{ id: "a1", status: "pass" }, { id: "b1", status: "fail" }, { id: "a10", status: "not_checked" }, { id: "d1", status: "manual" }], failing: ["b1"] },
      { site: { domain: "b.com", repo: "rb" }, results: [{ id: "a1", status: "pass" }], failing: [] },
    ] };
    expect(standingsSummary(results)).toMatchObject({ sites: 2, checks: 3, failing: 1, notChecked: 1 });
    const out = renderChecklistPage(checklist, loadTemplate(), { results });
    expect(out).toContain('id="standings"');
    expect(out).toContain('data-standings="2/3/1"');
    expect((out.match(/<tr data-site=/g) ?? []).length).toBe(2);
    expect(out).toMatch(/<b>b1<\/b> Title 30/);
    expect(renderChecklistPage(checklist, loadTemplate())).not.toContain('id="standings"');
  });
});

describe("K · authority and entity: the grid-wide gate (31 Oct 2026, authority audit)", () => {
  const AUTH = { k1: ["entity_json", "repo"], k2: ["same_as_not_self", "schema"], k3: ["same_as_resolves", "http"], k4: ["parent_organization", "schema"], k6: ["entity_watch_green", "github"] } as const;
  const SPRY = "https://billionairehighperformancecoach.com/spry-labs#organization";
  const ld = (...nodes: any[]) => `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": nodes })}</script></head><body>x</body></html>`;
  const page = (url: string, html: string) => ({ url, final: url, status: 200, html });
  const repo = (files: Record<string, any>, extra: any = {}) => ({ ok: true, files: Object.keys(files), show: (f: string) => (f in files ? (typeof files[f] === "string" ? files[f] : JSON.stringify(files[f])) : null), workflows: [], ...extra });
  const ctxOf = (o: any) => ({ host: o.site.domain, pages: [], files: {}, portfolio: sites.grid_repos.map((x: any) => x.domain), now: Date.parse("2026-10-31T12:00:00Z"), ...o }) as any;

  it("five automatic items, every one implemented, in their own phase (a1–a6 were taken by Host and crawl; k5 removed 6 Nov 2026)", () => {
    expect(checklist.phases.map((p: any) => p.id)).toContain("K");
    for (const [id, [type, source]] of Object.entries(AUTH)) {
      const it = checklist.items.find((i: any) => i.id === id);
      expect(it, `authority item ${id} was lost`).toBeTruthy();
      expect(it.phase).toBe("K");
      expect(it.check).toMatchObject({ mode: "auto", type, source });
      expect(typeof CHECKS[type]).toBe("function");
    }
  });

  it("every grid site names its entity_parent; friends' businesses are client and Porch & Party is never Spry Labs", () => {
    for (const s of sites.grid_repos) expect(ENTITY_PARENTS, s.domain).toContain(s.entity_parent);
    for (const s of sites.grid_repos.filter((x: any) => x.category === "client")) expect(s.entity_parent, s.domain).toBe("client");
    const by = Object.fromEntries(sites.grid_repos.map((x: any) => [x.domain, x]));
    // WPP-llm is a friends' site since 7 Nov 2026 (Scooter's agency site; personal brain); Porch &
    // Party since 10 Nov 2026 (friends & clients, personal brain).
    for (const d of ["horselegalguide.com", "hicksconsulting.org", "virtualagency-os.com", "porchandparty901.com"]) expect(by[d].entity_parent).toBe("client");
    // Every side business names Spry Labs as its parent EXCEPT the three authority-network
    // publications, whose parent claim the owner withdrew on 11 Oct 2026 (and which
    // authority-backlink-network's validate_no_parent_company.py refuses to republish). A side
    // business may read "own" only as one of those three, and only with entity_parent_why on the
    // row saying which decision made it true — so nothing else can quietly opt out.
    const noParent = ["founderoperatorlibrary.com", "memphisvendorlibrary.com", "professionalresourcelibrary.com"];
    // Owner, 10 Nov 2026: the authority backlink network is a support system, NOT a Spry Labs
    // business, so its three publications are own_business and every side business is Spry Labs'.
    for (const s of sites.grid_repos.filter((x: any) => x.category === "side_business")) {
      expect(s.entity_parent, s.domain).toBe("spry-labs");
    }
    for (const d of noParent) expect(by[d], d).toMatchObject({ category: "own_business", group: "support", entity_parent: "own" });
    for (const d of noParent) {
      expect(by[d].repo).toBe("authority-backlink-network");
      expect(by[d].entity_parent_why, d).toMatch(/11 Oct 2026/);
      expect(by[d].entity_parent_why, d).toMatch(/validate_no_parent_company/);
      // k1 finds the entity file only where the row names it: these are data/entities/<domain>.json.
      expect(by[d].entity_file, d).toBe(`data/entities/${d}.json`);
    }
    expect(sites.grid_repos.filter((x: any) => x.entity_parent === "own" && x.category === "side_business")).toEqual([]);
    expect(sites.grid_repos.filter((x: any) => x.group === "support").map((x: any) => x.domain).sort()).toEqual(noParent);
    expect(sites.grid_repos.filter((x: any) => x.ymyl).map((x: any) => x.domain).sort()).toEqual(["approvalprep.com", "cynthiabrowndds.com", "dentistryguides.com", "detoxdenver.org", "hormonesivhair.com", "horselegalguide.com", "memphisseniorcarehomes.com", "neuroevalguides.com", "theaccidentguides.com", "uscisexam.com"]);
    expect(SPRY_LABS_ID).toBe(SPRY);
  });

  it("k4 reaches every site; `flag:ymyl` still reaches only the YMYL sites", () => {
    expect(applies({ check: { applies_to: ["flag:ymyl"] } }, { kind: "guide", ymyl: true })).toBe(true);
    expect(applies({ check: { applies_to: ["flag:ymyl"] } }, { kind: "guide" })).toBe(false);
    expect(applies(checklist.items.find((i: any) => i.id === "k4"), { kind: "brand" })).toBe(true);
  });

  it("entityFor finds a site keyed under sites, a per-site file by its url, or a recorded entity_file; never a stranger's file", () => {
    const r = repo({ "config/entity.json": { "@id": SPRY, name: "Spry Labs", url: "https://billionairehighperformancecoach.com/spry-labs", own_hosts: ["billionairehighperformancecoach.com", "aplayermode.com"], sites: { "aplayermode.com": { name: "A Player Mode", sameAs: [] } } },
      "data/entity/dentistry/entity.json": { name: "The Dentistry Guides", url: "https://dentistryguides.com/", sameAs: [] } });
    expect(entityFor(r, { domain: "aplayermode.com" })).toMatchObject({ path: "config/entity.json", node: { name: "A Player Mode" } });
    expect(entityFor(r, { domain: "www.dentistryguides.com" })).toMatchObject({ path: "data/entity/dentistry/entity.json" });
    expect(entityFor(r, { domain: "theaccidentguides.com" })).toBeNull();
    expect(entityFor(repo({ "data/entities/org_schema.json": { name: "H", sameAs: [] } }), { domain: "h.org", entity_file: "data/entities/org_schema.json" })).toMatchObject({ node: { name: "H" } });
  });

  it("k1: no entity file fails; one without a sameAs list fails; a whole one passes", () => {
    const site = { domain: "a.com" };
    expect(CHECKS.entity_json!(ctxOf({ site, repo: repo({ "README.md": "x" }) })).status).toBe("fail");
    expect(CHECKS.entity_json!(ctxOf({ site, repo: repo({ "entity.json": { name: "A", url: "https://a.com/" } }) })).detail).toMatch(/no sameAs list/);
    expect(CHECKS.entity_json!(ctxOf({ site, repo: repo({ "entity.json": { name: "A", url: "https://a.com/", sameAs: [], profiles_pending: [] } }) })).status).toBe("pass");
    expect(CHECKS.entity_json!(ctxOf({ site, repo: { ok: false, noRepo: true, why: "none" } })).status).toBe("no_repo");
  });

  it("k2: sameAs on the site's own host or a sibling own_host fails; external profiles pass; nothing at all is said, never passed", () => {
    const site = { domain: "a.com" };
    const ent = repo({ "entity.json": { name: "A", url: "https://a.com/", own_hosts: ["a.com", "b.com"], sameAs: ["https://www.pinterest.com/a/"] } });
    expect(CHECKS.same_as_not_self!(ctxOf({ site, repo: ent, pages: [page("https://a.com/", ld({ "@type": "Organization", sameAs: ["https://a.com/about"] }))] })).status).toBe("fail");
    expect(CHECKS.same_as_not_self!(ctxOf({ site, repo: ent, pages: [page("https://a.com/", ld({ "@type": "Organization", sameAs: ["https://b.com/"] }))] })).detail).toMatch(/b\.com/);
    expect(CHECKS.same_as_not_self!(ctxOf({ site, repo: ent, pages: [page("https://a.com/", ld({ "@type": "Organization", sameAs: ["https://www.pinterest.com/a/"] }))] })).status).toBe("pass");
    expect(CHECKS.same_as_not_self!(ctxOf({ site, repo: repo({}), pages: [page("https://a.com/", ld({ "@type": "Organization" }))] })).status).toBe("not_checked");
  });

  it("k3: one resolving external profile passes; none listed or all dead fails; only login-walled ones is unverifiable, never a pass", () => {
    const site = { domain: "a.com" };
    const run = (probes: any) => CHECKS.same_as_resolves!(ctxOf({ site, files: { __same_as: probes } }));
    expect(run([{ url: "https://www.pinterest.com/a/", status: 200 }]).status).toBe("pass");
    expect(run([]).status).toBe("fail");
    expect(run([{ url: "https://www.youtube.com/@gone", status: 404 }]).status).toBe("fail");
    expect(run([{ url: "https://www.instagram.com/a", status: 429 }]).status).toBe("not_checked");
    expect(run([{ url: "https://www.instagram.com/a", status: 404 }]).status).toBe("fail");
    expect(CHECKS.same_as_resolves!(ctxOf({ site })).status).toBe("not_checked");
  });

  it("k4: a side business pointing at Spry Labs (directly or through a grid parent) passes; none fails; a client naming Spry Labs fails", () => {
    const spry = { domain: "weddingplannerfree.com", entity_parent: "spry-labs" };
    const file = { brand: { "@id": "https://weddingplannerfree.com/#organization", parentOrganization: SPRY }, sites: { "weddingplannerfree.com": { name: "W", sameAs: [], parentOrganization: "https://weddingplannerfree.com/#organization" } } };
    const chained = ld({ "@type": "Organization", "@id": "https://weddingplannerfree.com/#organization", name: "DWB", parentOrganization: { "@id": SPRY } }, { "@type": "WebSite", publisher: { "@id": "https://weddingplannerfree.com/#organization" } });
    expect(CHECKS.parent_organization!(ctxOf({ site: spry, repo: repo({ "data/seo/entity.json": file }), pages: [page("https://weddingplannerfree.com/", chained)] })).status).toBe("pass");
    const guide = { domain: "dentistryguides.com", entity_parent: "spry-labs" };
    const viaHub = ld({ "@type": "Organization", name: "D", parentOrganization: { "@id": "https://theindustryguides.com/#organization" } });
    expect(CHECKS.parent_organization!(ctxOf({ site: guide, repo: repo({ "entity.json": { name: "D", url: "https://dentistryguides.com/", sameAs: [], parentOrganization: { "@id": "https://theindustryguides.com/#organization" } } }), pages: [page("https://dentistryguides.com/", viaHub)] })).status).toBe("pass");
    const orphan = CHECKS.parent_organization!(ctxOf({ site: guide, repo: repo({ "entity.json": { name: "D", url: "https://dentistryguides.com/", sameAs: [] } }), pages: [page("https://dentistryguides.com/", ld({ "@type": "Organization", name: "D" }))] }));
    expect(orphan.status).toBe("fail");
    expect(orphan.detail).toMatch(/no parentOrganization/);
    const client = { domain: "horselegalguide.com", entity_parent: "client" };
    expect(CHECKS.parent_organization!(ctxOf({ site: client, repo: repo({}), pages: [page("https://horselegalguide.com/", ld({ "@type": "Organization", name: "H", parentOrganization: { "@id": SPRY } }))] })).detail).toMatch(/never name Spry Labs/);
    expect(CHECKS.parent_organization!(ctxOf({ site: client, repo: repo({}), pages: [page("https://horselegalguide.com/", ld({ "@type": "Organization", name: "H" }))] })).status).toBe("pass");
    expect(CHECKS.parent_organization!(ctxOf({ site: { domain: "x.com" }, repo: repo({}) })).detail).toMatch(/no entity_parent/);
  });

  it("k5 is gone (owner, 6 Nov 2026: \"I'm never getting a real reviewer… do not check for that\"): a YMYL site with no reviewer fails nothing and stops nothing", () => {
    expect(checklist.items.map((i: any) => i.id)).not.toContain("k5");
    expect(checklist.items.some((i: any) => i.check.type === "ymyl_reviewer")).toBe(false);
    expect((CHECKS as any).ymyl_reviewer).toBeUndefined();
    const site = { domain: "dentistryguides.com", repo: "local-guides-generator", category: "side_business", kind: "guide", ymyl: true, entity_parent: "spry-labs" };
    const noReviewer = page("https://dentistryguides.com/guides/x/", ld({ "@type": "MedicalWebPage", name: "x", author: { "@type": "Organization", name: "The Dentistry Guides editorial desk" } }));
    const results = runChecks(checklist, ctxOf({ site, repo: repo({ "README.md": "x" }), pages: [page("https://dentistryguides.com/", ld({ "@type": "Organization", name: "D" })), noReviewer] }));
    expect(results.length).toBeGreaterThan(20);
    expect(results.filter((r: any) => r.named_stop)).toEqual([]);
    expect(results.map((r: any) => r.id)).not.toContain("k5");
    for (const r of results.filter((x: any) => x.status === "fail")) expect(String(r.detail), r.id).not.toMatch(/reviewer/i);
    const briefs = fixBriefs(checklist, [{ site, host: site.domain, results }]);
    expect(briefs.filter((b: any) => b.disposition === "named_stop")).toEqual([]);
  });

  it("k6: no watch, no schedule, a red or stale newest run fails; a green run this week passes", () => {
    const site = { domain: "a.com" };
    const wf = (text: string) => [{ name: "entity-backlink-watch.yml", text }];
    const good = "on:\n  schedule:\n    - cron: '0 7 * * 1'\n  workflow_dispatch:\n";
    const run = (workflows: any[], runs?: any) => CHECKS.entity_watch_green!(ctxOf({ site, repo: repo({}, { workflows, entityWatchRuns: runs }) }));
    expect(run([]).detail).toMatch(/no entity-backlink-watch workflow/);
    expect(run(wf("on:\n  workflow_dispatch:\n"), {}).detail).toMatch(/no schedule/);
    expect(run(wf(good), { "entity-backlink-watch.yml": null }).detail).toMatch(/never run/);
    expect(run(wf(good), { "entity-backlink-watch.yml": { conclusion: "failure", status: "completed", createdAt: "2026-10-30T07:00:00Z" } }).status).toBe("fail");
    expect(run(wf(good), { "entity-backlink-watch.yml": { conclusion: "success", status: "completed", createdAt: "2026-10-01T07:00:00Z" } }).detail).toMatch(/days ago/);
    expect(run(wf(good), { "entity-backlink-watch.yml": { conclusion: "success", status: "completed", createdAt: "2026-10-30T07:00:00Z" } }).status).toBe("pass");
    expect(run(wf(good)).status).toBe("not_checked");
    expect(CHECKS.entity_watch_green!(ctxOf({ site, repo: repo({}, { workflows: [{ name: "entity_backlink_watch.yml", text: good }], entityWatchRuns: { "entity_backlink_watch.yml": { conclusion: "success", createdAt: "2026-10-31T07:00:00Z" } } }) })).status).toBe("pass");
  });
});

describe("F · the search growth loop on every selling site (owner, 1 Nov 2026)", () => {
  const LOOP = { f2: ["publish_straight_away", "github"], f7: ["loop_discovery_weekly", "github"], f8: ["loop_pace", "github"], f9: ["one_action_every_page", "html"], f10: ["loop_checks_248", "github"], f11: ["ai_measured", "github"], f12: ["search_loop_adopted", "repo"] } as const;
  const NOW = Date.parse("2026-11-04T12:00:00Z");
  const site = { domain: "approvalprep.com", repo: "approvalprep", kind: "brand", category: "side_business", search_loop: { wave: 1 } };
  // The real contract (seq23/search-loop @v1 README; adopter seq23/sprylabs-hpc-site, 1 Nov 2026).
  const CALLER = "on:\n  schedule:\n    - cron: \"41 11 * * *\"\n  workflow_dispatch:\njobs:\n  search-loop:\n    uses: seq23/search-loop/.github/workflows/search-loop.yml@v1\n    with:\n      engine_ref: v1\n";
  const CONFIG = (over: any = {}) => JSON.stringify({ schema: "search-loop-config-v1", site: "approvalprep.com", base_url: "https://approvalprep.com", site_name: "ApprovalPrep", action: { label: "Start", url: "https://approvalprep.com/checkout/" }, cap: { start_pages: 20, max_per_day: 10 }, menu_pages_need_approval: false, health_gate: "none", ...over });
  const week = (over: any = {}) => ({ schema: "search-loop-week-v1", site: "approvalprep.com", generated_at: "2026-11-02T12:00:00Z", state: "running", published: 21, indexed: 38, pace: 10, ai_visitors: 4, ai_bot_hits: 90, conversions: 2, wins: 2, undone: 1, merged: 0, held_by_cap: 2, redirected: [{ query: "approval letter template", strengthen: "https://approvalprep.com/letter-of-explanation/" }], cap: { max_live_pages: 24, live: 22, room: 2, why: "impressions rose 18% (28 days against the 28 before): +10%" }, notes: [], run_url: "x", ...over });
  const repo = (o: any = {}) => {
    const files: Record<string, string> = { "search-loop.config.json": CONFIG(), ...(o.files ?? {}) };
    for (const k of Object.keys(files)) if (files[k] === null) delete files[k];
    return { ok: true, files: Object.keys(files), show: (f: string) => files[f] ?? null, workflows: o.workflows ?? [{ name: "search-loop.yml", text: CALLER }], loopWeeks: "weeks" in o ? o.weeks : [week()] };
  };
  const page = (path: string, body: string) => ({ url: `https://approvalprep.com${path}`, final: `https://approvalprep.com${path}`, status: 200, html: `<html><body>${body}</body></html>` });
  const ctx = (o: any = {}) => ({ site: o.site ?? site, host: "approvalprep.com", pages: [], files: {}, portfolio: [], now: NOW, repo: repo(o), ...o.ctx }) as any;
  const run = (type: string, o: any = {}) => CHECKS[type]!(ctx(o));

  it("the Monday report shows each site's hit rate per lane, and an unreadable lane says not read, never 0 (engine v1.6.0)", () => {
    // The engine's lanes block (seq23/search-loop src/report.mjs lanesBlock, src/compete.mjs laneStats).
    const lanes = { ratio: { can_be_one: 2, striking: 1 }, can_be_one: { pages: 7, measured: 5, top3: 3, hit_rate: 0.6 }, striking: { pages: 6, measured: 4, top3: 1, hit_rate: 0.25 }, weights: {}, weight_changes: [], competition: "x" };
    const rowFor = (w: any) => ({ site, results: [], lanes: searchLanes(ctx({ weeks: [w] })) });
    const good = rowFor(week({ lanes }));
    expect(good.lanes?.line).toBe("Can be #1 now: 3 of 5 pages reached Google's top 3 · Striking distance: 1 of 4");
    const lines = morningLines(checklist, [good], {});
    expect(lines).toContain("approvalprep.com: Can be #1 now: 3 of 5 pages reached Google's top 3 · Striking distance: 1 of 4.");
    for (const l of lines) expect(lineProblems(l), l).toEqual([]);
    // A missing lane field, and a lane with nothing measured yet: "not read", never a 0.
    const missing = searchLanes(ctx({ weeks: [week({ lanes: { ...lanes, striking: { pages: 6, top3: 1 } } })] }))!.line;
    expect(missing).toMatch(/^Can be #1 now: 3 of 5 pages reached Google's top 3 · Striking distance: not read: /);
    const none = searchLanes(ctx({ weeks: [week({ lanes: { ...lanes, can_be_one: { pages: 2, measured: 0, top3: 0, hit_rate: "not read: no page in this lane has reached its 2-week check yet" } } })] }))!.line;
    expect(none).toMatch(/^Can be #1 now: not read: no page in this lane has reached its 2-week check yet · Striking distance: 1 of 4 pages reached Google's top 3$/);
    for (const l of [missing, none]) expect(l).not.toMatch(/\b0 of\b|: 0\b/);
    // An engine older than v1.6.0 (Horse v1.4.0, Hicks v1.5.0) has no lanes block yet.
    const older = rowFor(week());
    expect(older.lanes?.line).toBe("lanes start with engine v1.6");
    expect(morningLines(checklist, [older], {})).toContain("approvalprep.com: lanes start with engine v1.6.");
    // No report read: said, never 0.
    expect(searchLanes(ctx({ weeks: undefined }))!.line).toMatch(/not read/);
    // The site's row on the checklist page carries the same line.
    expect(renderStandings({ day: "2026-11-02", sites: [good] }, checklist)).toContain("Can be #1 now: 3 of 5 pages reached Google's top 3");
  });

  it("every stage is an item in phase F, automatic, implemented, and reaches only the selling sites", () => {
    for (const [id, [type, source]] of Object.entries(LOOP)) {
      const it = checklist.items.find((i: any) => i.id === id);
      expect(it, `loop item ${id} was lost`).toBeTruthy();
      expect(it.phase).toBe("F");
      expect(it.check).toMatchObject({ mode: "auto", type, source, applies_to: ["flag:search_loop"] });
      expect(typeof CHECKS[type]).toBe("function");
    }
  });

  it("a site that has not adopted the engine is said (wave N), never failed, and makes no fix brief", () => {
    const c = { site, host: "approvalprep.com", pages: [page("/guide/", "<a href='/elsewhere/'>x</a>")], files: {}, portfolio: [], now: NOW, repo: { ok: true, files: [], show: () => null, workflows: [], loopWeeks: [] } } as any;
    const res = runChecks(checklist, c).filter((r: any) => Object.keys(LOOP).includes(r.id));
    expect(res.map((r: any) => r.id).sort()).toEqual(Object.keys(LOOP).sort());
    for (const r of res) expect(r, r.id).toMatchObject({ status: "skipped", detail: "Search loop: not adopted yet (wave 1)" });
    const briefs = fixBriefs(checklist, [{ site, host: "approvalprep.com", results: res }], { now: NOW });
    expect(briefs.filter((b: any) => Object.keys(LOOP).includes(b.item_id))).toEqual([]);
    // Once the config exists the stages judge, and brief: a missing caller is a fail with a brief.
    const adopted = { ...c, repo: repo({ workflows: [], weeks: [] }) };
    const res2 = runChecks(checklist, adopted).filter((r: any) => Object.keys(LOOP).includes(r.id));
    expect(res2.filter((r: any) => r.status === "fail").map((r: any) => r.id)).toEqual(expect.arrayContaining(["f7", "f9", "f12"]));
    expect(fixBriefs(checklist, [{ site, host: "approvalprep.com", results: res2 }], { now: NOW }).some((b: any) => b.item_id === "f12")).toBe(true);
    // And a site that runs every stage passes every one.
    const good = { ...c, pages: [page("/guide/", "<a href='/checkout/'>Buy</a>")], repo: repo() };
    for (const r of runChecks(checklist, good).filter((r: any) => Object.keys(LOOP).includes(r.id))) expect(r.status, `${r.id}: ${r.detail}`).toBe("pass");
  });

  it("f2: publishing is on unless the engine says off or stopped; an unread report is never a pass", () => {
    expect(run("publish_straight_away").status).toBe("pass");
    expect(run("publish_straight_away", { weeks: [week({ state: "slow" })] }).status).toBe("pass");
    expect(run("publish_straight_away", { weeks: [week({ state: "off", pace: 0 })] }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: [week({ state: "stopped", notes: ["NAMED STOP [NOTHING_DONE] x"] })] }).detail).toMatch(/NOTHING_DONE/);
    expect(run("publish_straight_away", { weeks: [week({ state: "frozen" })] }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: [week({ published: null })] }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: [week({ schema: undefined })] }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: [] }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: [week({ generated_at: "2026-10-20T12:00:00Z" })] }).status).toBe("fail");
    expect(run("publish_straight_away", { files: { "search-loop.config.json": CONFIG({ mode: "off" }) } }).status).toBe("fail");
    expect(run("publish_straight_away", { weeks: undefined }).status).toBe("not_checked");
  });

  it("a mode the config records as off on purpose is said with its reason, never a fail; off with no recorded reason still fails (f2, 23 Dec 2026)", () => {
    const off = (over: any, o: any = {}) => run("publish_straight_away", { ...o, files: { "search-loop.config.json": CONFIG({ mode: "off", ...over }) } });
    for (const key of ["mode_reason", "_mode_why", "mode_note"]) {
      const r = off({ [key]: "Paused until the brand is rebuilt." });
      expect(r, key).toMatchObject({ status: "skipped", offOnPurpose: true });
      expect(r.detail, key).toBe('Off on purpose: search-loop.config.json sets mode "off" and says why: Paused until the brand is rebuilt.');
    }
    expect(off({ mode_reason: "x".repeat(600) }).detail.length).toBeLessThan(340);
    for (const over of [{}, { mode_reason: "   " }, { mode_note: true }]) {
      expect(off(over), JSON.stringify(over)).toMatchObject({ status: "fail", detail: expect.stringContaining("records no reason") });
    }
    // A recorded reason excuses the switch only: the same note on a running engine that stopped still fails.
    expect(run("publish_straight_away", { files: { "search-loop.config.json": CONFIG({ mode_reason: "slow" }) }, weeks: [week({ state: "stopped" })] }).status).toBe("fail");

    // The finding filed before the reason was recorded is retired, as a pass would retire it.
    const rows = [{ site, results: [{ id: "f2", ...off({ mode_reason: "Paused." }) }] }];
    expect(passingItems(rows)).toContainEqual({ project: `checklist:${site.domain}`, item: "f2" });
    // Seen: in the site's row with its reason, and in the run's summary line.
    expect(summaryLines(rows)[0]).toContain("no site problem; off on purpose (f2)");
    const html = renderStandings({ day: "2026-12-23", sites: rows }, checklist);
    // The row names the item (f2), then says it is off on purpose and why.
    expect(html).toMatch(/data-off-on-purpose><b>f2<\/b> Off on purpose: [^<]*Paused\./);
  });

  it("a known limit shows the day it is measured again beside the failing item, and says nothing once that day has come (j9)", () => {
    const limited = { domain: "known.example", repo: "known", category: "side_business", known_limits: [{ item: "j9", review_after: "2027-01-11" }] };
    const rows = [{ site: limited, results: [{ id: "j9", status: "fail", detail: "2 pages redirect", missing: [] }, { id: "a1", status: "fail", detail: "y" }] }];
    const at = (day: string) => Date.parse(`${day}T12:00:00Z`);
    expect(summaryLines(rows, { now: at("2026-12-23") })[0]).toContain("; j9: known limit until 2027-01-11");
    expect(summaryLines(rows, { now: at("2027-01-12") })[0]).not.toContain("known limit");
    const page = renderStandings({ day: "2026-12-23", sites: rows }, checklist);
    expect(page.match(/\(known limit until 2027-01-11\)/g)).toHaveLength(1);
    expect(renderStandings({ day: "2027-01-12", sites: rows }, checklist)).not.toContain("known limit until");
  });

  describe("new pages paused by ruling (her ruling, 23 Dec 2026): a pause reads as paused, a broken engine or a page that still goes out never does", () => {
    const paused = { ...site, new_pages_paused: "2026-11-01" };
    const ledger = (...days: string[]) => ({ "data/search-loop/pages.json": JSON.stringify({ schema: "search-loop-pages-v1", pages: days.map((d, i) => ({ url: `https://approvalprep.com/questions/q${i}/`, published_at: d })) }) });
    const OFF = CONFIG({ mode: "off" });
    const judged = (id: "f2" | "f8", o: any = {}) => {
      const type = id === "f2" ? "publish_straight_away" : "loop_pace";
      const result = run(type, { site: paused, ...o, files: { ...ledger(), ...(o.files ?? {}) } });
      return applyRulings([{ id, ...result }], { site: paused, checklist, now: NOW })[0];
    };
    const stoppedWeek = week({ state: "stopped", published: 0, notes: ["NAMED STOP [NO_FREE_MODEL] every free lane refused"], cap: undefined });
    const fullWeek = week({ published: 0, held_by_cap: 7 });
    const offWeek = week({ state: "off", published: 0, pace: 0, cap: undefined });

    it("an engine that is off, or full under a cap judged on real numbers, reads as paused", () => {
      for (const id of ["f2", "f8"] as const) expect(judged(id, { weeks: [offWeek], files: { "search-loop.config.json": OFF } }), id).toMatchObject({ status: "skipped", paused: true });
      expect(judged("f2", { files: { "search-loop.config.json": OFF } })).toMatchObject({ status: "skipped", paused: true });
      expect(run("publish_straight_away", { site: paused, weeks: [fullWeek], files: ledger() }).status).toBe("pass");
      expect(judged("f8", { weeks: [week({ published: 0, held_by_cap: 7, cap: { max_live_pages: 5, why: "x" } })] })).toMatchObject({ status: "skipped", paused: true });
    });

    it("a crashed, frozen, stale or unread engine still fails, with the config on or off", () => {
      for (const files of [{}, { "search-loop.config.json": OFF }]) {
        expect(judged("f2", { weeks: [stoppedWeek], files })).toMatchObject({ status: "fail", detail: expect.stringContaining("NO_FREE_MODEL") });
        expect(judged("f8", { weeks: [stoppedWeek], files }).status).toBe("fail");
        expect(judged("f2", { weeks: [week({ state: "frozen" })], files }).status).toBe("fail");
        expect(judged("f2", { weeks: [], files }).status).toBe("fail");
        expect(judged("f2", { weeks: undefined, files }).status).toBe("not_checked");
      }
      const unreadCap = week({ published: 0, held_by_cap: 74, cap: { max_live_pages: 20, live: 20, room: 0, why: "held at 20: no Search Console numbers to judge results (HTTP 403); the cap never grows without data" } });
      expect(judged("f2", { weeks: [unreadCap] })).toMatchObject({ status: "fail", detail: expect.stringContaining("403") });
      expect(judged("f8", { weeks: [unreadCap] }).status).toBe("fail");
    });

    it("a page published after the ruling day fails and is not paused; the ruling day itself is not a breach", () => {
      for (const config of [CONFIG(), OFF]) {
        const out = judged("f2", { weeks: [offWeek], files: { "search-loop.config.json": config, ...ledger("2026-11-01", "2026-11-02") } });
        expect(out).toMatchObject({ status: "fail", breach: true, evidence: ["https://approvalprep.com/questions/q1/"] });
        expect(out.detail).toContain("1 new page went out after Sun 1 Nov 2026");
      }
      expect(judged("f2", { weeks: [offWeek], files: { "search-loop.config.json": OFF, ...ledger("2026-11-01", "2026-10-20") } })).toMatchObject({ status: "skipped", paused: true });
      // Holding the whole business does not excuse it either.
      const breach = [{ id: "f2", status: "fail", detail: "x", breach: true }];
      expect(applyRulings(breach, { site: { ...paused, business: "Held" }, checklist, find: () => ({ status: "paused", ruling: { date: "2026-11-01" } }), now: NOW })).toEqual(breach);
    });

    it("an unread page list is not checked, never paused; a site with no pause never reads the list", () => {
      for (const list of [null, "not json", "{}"]) {
        const out = judged("f2", { weeks: [offWeek], files: { "search-loop.config.json": OFF, "data/search-loop/pages.json": list } });
        expect(out, String(list)).toMatchObject({ status: "not_checked" });
        expect(out.paused).toBeUndefined();
      }
      expect(run("publish_straight_away", { files: { "data/search-loop/pages.json": null } }).status).toBe("pass");
    });
  });

  it("f7: discovery is scheduled and $0", () => {
    expect(run("loop_discovery_weekly").status).toBe("pass");
    expect(run("loop_discovery_weekly", { workflows: [{ name: "x.yml", text: CALLER.replace(/  schedule:\n    - cron: "41 11 \* \* \*"\n/, "") }] }).status).toBe("fail");
    expect(run("loop_discovery_weekly", { workflows: [{ name: "x.yml", text: CALLER + "    secrets:\n      key: ${{ secrets.DATAFORSEO_KEY }}\n" }] }).status).toBe("fail");
    expect(run("loop_discovery_weekly", { workflows: [] }).status).toBe("fail");
  });

  it("f7 and f12 accept an immutable pin to the shared reusable workflow", () => {
    const pin = "00894c9ac41385d33297eee905a6ced10b32acc7";
    const caller = { name: "search-loop.yml", text: CALLER.replace("@v1", `@${pin} # reviewed pin`) };
    const workflows = [caller];
    expect(run("loop_discovery_weekly", { workflows }).status).toBe("pass");
    expect(run("search_loop_adopted", { workflows }).status).toBe("pass");
    const malformed = { ...caller, text: caller.text.replace(pin, pin.slice(1)) };
    expect(run("search_loop_adopted", { workflows: [malformed] }).status).toBe("fail");
  });

  it("f8: publishing is held to a cap that grows with results; same-intent searches strengthen an existing page", () => {
    const ok = run("loop_pace");
    expect(ok.status).toBe("pass");
    expect(ok.detail).toMatch(/cap 24 live pages .*impressions rose.*2 held back, 1 sent to strengthen/);
    // An engine older than v1.3.0 (no cap, no held count, no redirect list) is never a pass.
    expect(run("loop_pace", { weeks: [week({ cap: undefined })] }).status).toBe("fail");
    expect(run("loop_pace", { weeks: [week({ held_by_cap: undefined })] }).status).toBe("fail");
    expect(run("loop_pace", { weeks: [week({ redirected: undefined })] }).status).toBe("fail");
    // A cap with no reason, under the floor of 10, or a redirect with no existing page.
    expect(run("loop_pace", { weeks: [week({ cap: { max_live_pages: 24, why: "" } })] }).status).toBe("fail");
    expect(run("loop_pace", { weeks: [week({ cap: { max_live_pages: 5, why: "x" } })] }).status).toBe("fail");
    expect(run("loop_pace", { weeks: [week({ redirected: [{ query: "x", strengthen: null }] })] }).status).toBe("fail");
    // The run guard never grows past 10 a day.
    expect(run("loop_pace", { files: { "search-loop.config.json": CONFIG({ cap: { max_per_day: 30 } }) } }).status).toBe("fail");
    expect(run("loop_pace", { files: { "search-loop.config.json": CONFIG({ cap: { max_per_day: 10 } }) } }).status).toBe("pass");
    // No report this week stays a named failure, never a pass (Rule 0).
    expect(run("loop_pace", { weeks: [] }).status).toBe("fail");
  });

  // Real weeks of 22–23 Nov 2026, copied from each site's search-loop-week report (cap.why is the engine's own sentence).
  const PBS_403 = { published: 10, held_by_cap: 0, cap: { max_live_pages: 10, live: 10, room: 0, why: "held at 10: no Search Console numbers to judge results (Search Console: HTTP 403 User does not have sufficient permission for site 'sc-domain:peacebestillapp.com'. See also: https:/); the cap never grows without data" } };
  const KMP_NO_ROWS = { published: 0, held_by_cap: 74, cap: { max_live_pages: 20, live: 20, room: 0, why: "held at 20: no Search Console numbers to judge results (Search Console has no rows for 2026-09-19..2026-10-16, so there is nothing to compare the last 28 days with); the cap never grows without data" } };
  const HICKS_JUDGED_FULL = { published: 0, held_by_cap: 7, cap: { max_live_pages: 14, live: 18, room: 0, why: "down from 16 to 14: Google impressions fell to 1017 in the last 28 days from 1651 in the 28 before" } };
  const AP_REAL_PASS = { published: 3, held_by_cap: 59, cap: { max_live_pages: 28, live: 28, room: 0, why: "up from 25 to 28: Google impressions 43 in the last 28 days beat 27 in the 28 before" } };

  it("f8 fails when the cap could not read Search Console (a 403 or no rows); a cap judged on Google numbers still passes", () => {
    const pbs = run("loop_pace", { weeks: [week(PBS_403)] });
    expect(pbs.status).toBe("fail");
    expect(pbs.detail).toMatch(/held at 10 without Search Console numbers to judge it \(Search Console: HTTP 403/);
    expect(run("loop_pace", { weeks: [week(KMP_NO_ROWS)] }).status).toBe("fail");
    expect(run("loop_pace", { weeks: [week({ cap: { max_live_pages: 20, why: "held at 20: no Search Console numbers to judge results (not read); the cap never grows without data" } })] }).status).toBe("fail");
    // Genuine passes stay green: grown on results, fell on results, set by the site config.
    expect(run("loop_pace", { weeks: [week(AP_REAL_PASS)] }).status).toBe("pass");
    expect(run("loop_pace", { weeks: [week(HICKS_JUDGED_FULL)] }).status).toBe("pass");
    expect(run("loop_pace", { weeks: [week({ cap: { max_live_pages: 13, live: 13, room: 0, why: "set from the site config (cap.max_live_pages 13)" } })] }).status).toBe("pass");
  });

  it("f2 fails on 0 pages published while searches wait behind a cap frozen without data; a full cap earned on results passes", () => {
    const kmp = run("publish_straight_away", { weeks: [week(KMP_NO_ROWS)] });
    expect(kmp.status).toBe("fail");
    expect(kmp.detail).toMatch(/0 pages published this week while 74 searches are held/);
    expect(run("publish_straight_away", { weeks: [week(AP_REAL_PASS)] }).status).toBe("pass");
    expect(run("publish_straight_away", { weeks: [week(HICKS_JUDGED_FULL)] }).status).toBe("pass");
    // Boundaries: one page published, or nothing held, is not this failure.
    expect(run("publish_straight_away", { weeks: [week({ ...KMP_NO_ROWS, published: 1 })] }).status).toBe("pass");
    expect(run("publish_straight_away", { weeks: [week({ ...KMP_NO_ROWS, held_by_cap: 0 })] }).status).toBe("pass");
    expect(run("publish_straight_away", { weeks: [week({ ...KMP_NO_ROWS, held_by_cap: 1 })] }).status).toBe("fail");
  });

  it("f9: a Spanish page may end in the Spanish action the config names, and no other page may borrow it", () => {
    const files = { "search-loop.config.json": CONFIG({ languages: { es: { action: { label: "Listas", url: "/es/listas" } } } }) };
    const judge = (lang: string, body: string) => run("one_action_every_page",
      { files, ctx: { pages: [{ ...page("/es/a/", ""), html: `<html lang="${lang}"><body>${body}</body></html>` }] } }).status;
    expect(judge("es", "<a href='/es/listas'>Listas</a>")).toBe("pass");
    expect(judge("es-MX", "<a href='/es/listas'>Listas</a>")).toBe("pass");
    expect(judge("es", "<a href='/checkout/'>Comprar</a>")).toBe("pass");
    expect(judge("es", "<a href='/es/aviso'>nada</a>")).toBe("fail");
    expect(judge("en", "<a href='/es/listas'>Listas</a>")).toBe("fail");
  });

  it("f9: every sampled content page leads to the config's action.url", () => {
    const pages = (b: string) => ({ ctx: { pages: [page("/a/", b), page("/b/", "<form action='/checkout/start'></form>")] } });
    expect(run("one_action_every_page", pages("<a href='/checkout/'>Buy</a>")).status).toBe("pass");
    expect(run("one_action_every_page", pages("<a href='/checkoutish/'>no</a>")).status).toBe("fail");
    expect(run("one_action_every_page", { files: { "search-loop.config.json": CONFIG({ action: undefined, one_action: "/checkout/" }) }, ...pages("<a href='/checkout/'>x</a>") }).status).toBe("fail");
    expect(run("one_action_every_page").status).toBe("not_checked"); // no content page sampled
    expect(actionMatches("https://approvalprep.com/checkout/x", "/checkout/", "https://approvalprep.com/a/")).toBe(true);
    expect(actionMatches("https://other.com/checkout/", "/checkout/", "https://approvalprep.com/a/")).toBe(false);
  });

  it("f10 and f11: the 2/4/8-week checks and the AI numbers are each a number, never assumed", () => {
    expect(run("loop_checks_248").status).toBe("pass");
    expect(run("loop_checks_248", { weeks: [week({ merged: undefined })] }).status).toBe("fail");
    // No weekly report at all, or one that cannot be used: ours is late, the site is not broken.
    expect(run("loop_checks_248", { weeks: [] }).status).toBe("fail");
    expect(run("loop_checks_248", { weeks: [] }).late).toBeUndefined();
    // Sound but old is late; a report nobody can read is a problem, however old.
    expect(run("loop_checks_248", { weeks: [week({ schema: 999, generated_at: "2026-09-01T12:00:00Z" })] }).late).toBeUndefined();
    expect(run("loop_checks_248", { weeks: [week({ generated_at: "2026-09-01T12:00:00Z" })] })).toMatchObject({ status: "fail", late: true });
    expect(run("ai_measured").status).toBe("pass");
    expect(run("ai_measured", { weeks: [week({ ai_bot_hits: "not read: no Cloudflare token" })] }).status).toBe("fail");
    // A figure that did not arrive is our data running late, never a problem on the site.
    expect(run("ai_measured", { weeks: [week({ ai_bot_hits: "not read: no Cloudflare token" })] })).toMatchObject({ status: "fail" });
    expect(run("ai_measured", { weeks: [week({ ai_bot_hits: "not read: no Cloudflare token" })] }).late).toBeUndefined();
  });

  it("f11 where she ruled out analytics: visits are said to be off, bot reads are still owed (KeepMyProof, 6 Nov 2026)", () => {
    const noBeacon = { weeks: [week({ ai_visitors: "not read: the Web Analytics beacon is not on the site" })] };
    expect(run("ai_measured", noBeacon).status).toBe("fail");
    const off = { ...noBeacon, site: { ...site, ai_referral_off: "you ruled no analytics on this site (6 Nov 2026)" } };
    expect(run("ai_measured", off).status).toBe("pass");
    expect(run("ai_measured", off).detail).toMatch(/90 AI-bot reads; AI-referral visits are not counted here: you ruled no analytics/);
    expect(run("ai_measured", { ...off, weeks: [week({ ai_bot_hits: "not read: no token" })] }).status).toBe("fail");
    const kmp = loadSites().grid_repos.find((s: any) => s.domain === "keepmyproof.com");
    expect(kmp.ai_referral_off).toMatch(/no analytics/);
  });

  it("f12: a v1 config names the site and a workflow pins the shared engine @v1; site rules reach the config", () => {
    expect(run("search_loop_adopted").status).toBe("pass");
    // A workflow the clone could not read is not proof of absence (7 Nov 2026, time-2-read.com).
    const unread = { workflows: [{ name: "search-loop.yml", text: "", unread: true }] };
    expect(run("search_loop_adopted", unread).status).toBe("not_checked");
    expect(run("search_loop_adopted", unread).detail).toMatch(/search-loop\.yml/);
    expect(run("loop_discovery_weekly", unread).status).toBe("not_checked");
    // ...and a read caller still passes when another workflow is unread.
    expect(run("search_loop_adopted", { workflows: [{ name: "x.yml", text: "", unread: true }, { name: "search-loop.yml", text: CALLER }] }).status).toBe("pass");
    // All workflows read and none calls the engine stays a fail.
    expect(run("loop_discovery_weekly", { workflows: [{ name: "x.yml", text: "on: push\n" }] }).status).toBe("fail");
    expect(run("search_loop_adopted", { workflows: [{ name: "own.yml", text: "jobs:\n  x:\n    uses: seq23/search-loop/.github/workflows/loop.yml@main\n" }] }).status).toBe("fail");
    expect(run("search_loop_adopted", { files: { "search-loop.config.json": CONFIG({ schema: undefined }) } }).status).toBe("fail");
    expect(run("search_loop_adopted", { files: { "search-loop.config.json": "{" } }).status).toBe("fail");
    // A config for another site is not this site's: not adopted yet, said, no brief.
    expect(run("search_loop_adopted", { files: { "search-loop.config.json": CONFIG({ site: "other.com", base_url: "https://other.com" }) } }).status).toBe("skipped");
    // A caller may point at another config path.
    const moved = { files: { "search-loop.config.json": null, "config/loop.json": CONFIG() }, workflows: [{ name: "search-loop.yml", text: CALLER + "      config: config/loop.json\n" }] };
    expect(run("search_loop_adopted", moved).status).toBe("pass");
    expect(oneActionOf(loopConfigFor(repo(), "www.approvalprep.com"))).toBe("https://approvalprep.com/checkout/");
    // A site whose menu pages need her approval, or a strict health site, must say so to the engine.
    const menuSite = { ...site, search_loop: { wave: 3, menu_pages_need_approval: true } };
    expect(run("search_loop_adopted", { site: menuSite }).status).toBe("fail");
    expect(run("search_loop_adopted", { site: menuSite, files: { "search-loop.config.json": CONFIG({ menu_pages_need_approval: true }) } }).status).toBe("pass");
    const healthSite = { ...site, search_loop: { wave: 3, strict_health_gate: true } };
    expect(run("search_loop_adopted", { site: healthSite }).status).toBe("fail");
    expect(run("search_loop_adopted", { site: healthSite, files: { "search-loop.config.json": CONFIG({ health_gate: "dental" }) } }).status).toBe("pass");
  });

  it("the loop reaches exactly the selling sites of the approved waves, and nothing else", () => {
    const loop = sites.grid_repos.filter((s: any) => s.search_loop).map((s: any) => s.domain).sort();
    expect(loop).toEqual([
      "aplayermode.com", "approvalprep.com", "billionairehighperformancecoach.com", "cynthiabrowndds.com", "dentistryguides.com", "detoxdenver.org",
      "hicksconsulting.org", "hormonesivhair.com", "horselegalguide.com", "keepmyproof.com", "levels.time-2-read.com", "memphisseniorcarehomes.com", "neuroevalguides.com", "peacebestillapp.com",
      "porchandparty901.com", "theaccidentguides.com", "theindustryguides.com", "time-2-read.com", "uscisexam.com",
      "virtualagency-os.com", "weddingbudgetspreadsheet.com", "weddingplannerfree.com", "weddingseatingchartmaker.com", "weddingtimelinetemplate.com", "wekeepyouspry.com",
    ]);
    for (const s of sites.grid_repos.filter((x: any) => x.search_loop)) expect([1, 2, 3], s.domain).toContain(s.search_loop.wave);
    const by = Object.fromEntries(sites.grid_repos.map((x: any) => [x.domain, x]));
    // Horse search pages need no approval and stay hidden (owner, 23 Nov 2026; horse-legal-guide-velocity#94); Hicks keeps its gate.
    expect(by["hicksconsulting.org"].search_loop.menu_pages_need_approval).toBe(true);
    expect(by["horselegalguide.com"].search_loop).toEqual({ wave: 3 });
    // Whisper Almanac's site is in the grid (23 Nov 2026) but has nothing to sell, so the loop never reaches it.
    expect(by["whisperalmanac.com"]).toMatchObject({ repo: "whisperalmanac-site", business: "Whisper Almanac", group: "divine_9", category: "side_business", kind: "brand", channel: { handle: "@whisperalmanac", repo: "how-we-know" } });
    expect(by["whisperalmanac.com"].search_loop).toBeUndefined();
    expect(by["billionairehighperformancecoach.com"].category).toBe(by["aplayermode.com"].category);
    for (const d of ["detoxdenver.org", "cynthiabrowndds.com"]) expect(by[d]).toMatchObject({ category: "client", entity_parent: "client", ymyl: true, search_loop: { wave: 3, strict_health_gate: true } });
    expect(by["detoxdenver.org"].repo).toBe("dianne-place-recovery-services");
    expect(by["cynthiabrowndds.com"].repo).toBe("cynthia-brown-dds-site");
    // WPP-llm runs the engine (search-loop.config.json names virtualagency-os.com), so its loop items are judged, never left out.
    expect(by["virtualagency-os.com"]).toMatchObject({ repo: "WPP-llm", search_loop: { wave: 1 } });
  });

  it("repo categories (personal brain) decide: friends' sites show apart, and reach her email only when they need her", () => {
    const CATS = categoriesFromMap({ rows: [{ repo: "approvalprep", category: "mine" }, { repo: "local-guides-generator", category: "mine" }, { repo: "pal-site-repo", category: "friends" }, { repo: "boss-os", category: "system" }] });
    const mineSite = { domain: "approvalprep.com", repo: "approvalprep", category: "side_business" };
    const friend = { domain: "pal.example", repo: "pal-site-repo", category: "client" };
    const unlisted = { domain: "new.example", repo: "brand-new-repo", category: "side_business" };
    expect([mineSite, friend, unlisted].map((x) => siteSection(x, CATS))).toEqual(["mine", "friends", "mine"]);
    const results = [mineSite, friend, unlisted].map((x) => ({ site: x, results: [{ id: "a1", status: "fail", detail: "y" }] }));
    // The page: her sites in the standings, the friend's site in its own "Friends' sites" section, visible.
    const html = renderStandings({ day: "2026-11-02", sites: results }, checklist, { categories: CATS });
    const friendsAt = html.indexOf('id="friends-sites"');
    expect(friendsAt).toBeGreaterThan(0);
    expect(html.indexOf("pal.example")).toBeGreaterThan(friendsAt);
    expect(html.indexOf("approvalprep.com")).toBeLessThan(friendsAt);
    expect(html.indexOf("new.example")).toBeLessThan(friendsAt);
    expect(standingsSummary({ sites: results }, { categories: CATS }).sites).toBe(2);
    expect(standingsSummary({ sites: results }, { categories: CATS, section: "friends" }).sites).toBe(1);
    const page = renderChecklistPage(checklist, loadTemplate(), { results: { day: "2026-11-02", sites: results }, categories: CATS });
    expect(page).toContain("pal.example");
    // The email: routine failures on a friend's site stay out; one that needs her (a named stop) comes in.
    expect(morningLines(checklist, results, { categories: CATS }).join(" ")).not.toContain("pal.example");
    const stop = results.map((r) => (r.site === friend ? { ...r, results: [{ id: "k4", status: "fail", detail: "z", named_stop: "the client's written yes" }] } : r));
    expect(morningLines(checklist, stop, { categories: CATS }).join(" ")).toMatch(/pal\.example \(the client's written yes\)/);
    expect(morningLines(checklist, results, { categories: CATS })[0]).toContain("all 2 grid repo sites");
    // Categories that cannot be read hide nothing: every site shows as hers, and the page says why.
    const bad = categoriesFromMap(null);
    expect(renderStandings({ sites: results }, checklist, { categories: bad })).toMatch(/could not be read/);
    expect(standingsSummary({ sites: results }, { categories: bad }).sites).toBe(3);
    // A report-only repo's briefs are recorded, never worked (the fixer's permission, unchanged).
    const detox = sites.grid_repos.find((x: any) => x.domain === "detoxdenver.org");
    const briefs = fixBriefs(checklist, [{ site: { ...detox, repo: "sheila-bruce" }, results: [{ id: "a1", status: "fail", detail: "y" }] }]);
    expect(briefs.length).toBeGreaterThan(0);
    for (const b of briefs) expect(b.disposition).toBe("client_repo");
    expect(workQueue(briefs).workable).toBe(0);
    // Detox Denver / Dianne's Place is a friends' site since 7 Nov 2026: its briefs are worked.
    expect(fixBriefs(checklist, [{ site: detox, results: [{ id: "a1", status: "fail", detail: "y" }] }]).map((b: any) => b.disposition)).toEqual(["fix"]);
  });
});

// ─── Owner rulings, 6 Nov 2026 ─────────────────────────────────────────────────

describe("a6 is gone: a fresh lastmod is never a failure (owner, 6 Nov 2026: \"refresh it often and keep moving\")", () => {
  it("no item checks lastmod against the build date, and a sitemap stamped today fails nothing", () => {
    expect(checklist.items.map((i: any) => i.id)).not.toContain("a6");
    expect(checklist.items.some((i: any) => i.check.type === "lastmod_from_content")).toBe(false);
    expect((CHECKS as any).lastmod_from_content).toBeUndefined();
    const today = "2026-11-06";
    const sitemap = { ok: true, children: [{ url: "https://a.com/sitemap.xml", status: 200, count: 40, lastmods: Array(40).fill(today) }], urls: new Set(Array.from({ length: 40 }, (_, i) => `https://a.com/p${i}/`)) };
    const results = runChecks(checklist, { site: { domain: "a.com", kind: "guide" }, host: "a.com", pages: [], files: {}, sitemap, portfolio: [], now: Date.parse(`${today}T12:00:00Z`) } as any);
    expect(results.length).toBeGreaterThan(20);
    for (const r of results.filter((x: any) => x.status === "fail")) expect(String(r.detail), r.id).not.toMatch(/lastmod|build date/i);
  });
});

describe("the fix queue carries only items the checklist still holds (6 Nov 2026)", () => {
  const site = { domain: "approvalprep.com", repo: "approvalprep", category: "side_business" };
  it("a stale result for a removed id is dropped when briefs are made, and again when an older queue is read", () => {
    const results = [{ id: "a6", status: "fail", detail: "lastmod looks like the build date" }, { id: "k5", status: "fail", detail: "no reviewer", named_stop: "OWNER_REVIEWER_NEEDED" }, { id: "a1", status: "fail", detail: "y" }];
    const briefs = fixBriefs(checklist, [{ site, host: site.domain, results }]);
    expect(briefs.map((b: any) => b.item_id)).toEqual(["a1"]);
    // Last Monday's queue still holds a6 and k5: the Tuesday run must not work them.
    const old = [
      { id: "sr-approvalprep.com-a6", item_id: "a6", repo: "approvalprep", disposition: "fix" },
      { id: "sr-approvalprep.com-k5", item_id: "k5", repo: "approvalprep", disposition: "named_stop" },
      { id: "sr-approvalprep.com-a1", item_id: "a1", repo: "approvalprep", disposition: "fix" },
      { id: "so-approvalprep.com-outcome", item_id: "o1", kind: "outcome", repo: "approvalprep", disposition: "weekly" },
    ];
    const kept = currentBriefs(checklist, old);
    expect(kept.map((b: any) => b.id)).toEqual(["sr-approvalprep.com-a1", "so-approvalprep.com-outcome"]);
    expect(workQueue(kept)).toMatchObject({ total: 2, workable: 1, weekly: 1 });
    expect(() => currentBriefs({ items: [] }, old)).toThrow(/NAMED STOP/);
  });
  it("the runner filters the queue it reads (--plan, --queue) through currentBriefs", () => {
    const runner = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
    expect(runner.match(/currentBriefs\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });
});

describe("the weekly report splits failures four ways (owner, 6 Nov 2026)", () => {
  const now = Date.parse("2026-11-06T12:00:00Z");
  const S = (domain: string) => ({ domain, repo: domain, category: "side_business" });
  const fail = (id: string) => ({ id, status: "fail", detail: "x" });
  const passR = (id: string) => ({ id, status: "pass", detail: "ok" });
  const chk = { items: [
    { id: "a1", added: "2026-10-11", check: {} }, { id: "a2", added: "2026-10-11", check: {} },
    { id: "a3", added: "2026-10-11", check: {} }, { id: "k1", added: "2026-10-31", check: {} },
  ] };
  const history = [
    { day: "2026-10-20", sites: [{ site: S("old.com"), results: [passR("a1"), fail("a2"), passR("a3")] }] },
    { day: "2026-11-02", sites: [{ site: S("old.com"), results: [fail("a1"), fail("a2"), passR("a3")] }, { site: S("young.com"), results: [fail("a1")] }] },
  ];
  it("new sites, new checklist items, slipped back and still open, each counted once", () => {
    const current = [
      { site: S("old.com"), results: [fail("a1"), fail("a2"), fail("a3"), fail("k1"), fail("gone")] },
      { site: S("young.com"), results: [fail("a1"), fail("a2")] }, // first audited 2 Nov: new
      { site: S("brand-new.com"), results: [fail("a1")] }, // never audited: new
    ];
    const s = failureSplit(chk, current, { history, now });
    expect(s).toMatchObject({ total: 7, new_sites: 3, new_items: 1, slipped_back: 1, still_open: 2 });
    expect(s.groups.slipped_back).toEqual(["old.com|a3"]);
    expect(s.groups.new_items).toEqual(["old.com|k1"]);
    expect(s.groups.still_open.sort()).toEqual(["old.com|a1", "old.com|a2"]);
    expect(s.new_sites + s.new_items + s.slipped_back + s.still_open).toBe(s.total);
    const line = splitLine(s);
    expect(line).toMatch(/7 problems on the sites/);
    expect(line).toMatch(/3 on new sites/);
    expect(line).toMatch(/1 from new checklist items/);
    expect(line).toMatch(/1 slipped back/);
    expect(line).toMatch(/2 still open/);
    expect(lineProblems(line)).toEqual([]);
  });
  it("an item that passed two runs ago but failed last run is still open, not slipped back", () => {
    const s = failureSplit(chk, [{ site: S("old.com"), results: [fail("a1")] }], { history, now });
    expect(s).toMatchObject({ total: 1, still_open: 1, slipped_back: 0 });
  });
  it("a site already in the first run on record is the baseline, never new, even inside 14 days", () => {
    const h = [{ day: "2026-10-25", sites: [{ site: S("base.com"), results: [fail("a1")] }] }, { day: "2026-11-02", sites: [{ site: S("base.com"), results: [fail("a1")] }, { site: S("late.com"), results: [fail("a1")] }] }];
    const s = failureSplit(chk, [{ site: S("base.com"), results: [fail("a1")] }, { site: S("late.com"), results: [fail("a1")] }], { history: h, now });
    expect(s.groups.new_sites).toEqual(["late.com|a1"]);
    expect(s.groups.still_open).toEqual(["base.com|a1"]);
  });
  it("a removed item's failure is never counted", () => {
    expect(failureSplit(chk, [{ site: S("old.com"), results: [fail("gone")] }], { history, now }).total).toBe(0);
  });
  it("the completion words come from this run only, never an older run's all-clear", () => {
    const allClear = { day: "2026-11-02", sites: [{ site: S("old.com"), results: [passR("a1")] }] };
    const current = [{ site: S("old.com"), results: [fail("a1")] }];
    const older = { day: "2026-10-20", sites: [{ site: S("old.com"), results: [passR("a1")] }] };
    const lines = morningLines(chk, current, { previous: allClear, history: [older, allClear], now });
    const text = lines.join(" ");
    expect(text).not.toMatch(/no problems on the sites|1 has no problem on the site\.|no site problem/i);
    expect(text).toMatch(/1 problem on the sites: 1 slipped back/);
    // And the reverse: an older run's failures never keep this run from saying it is clear.
    const clear = morningLines(chk, [{ site: S("old.com"), results: [passR("a1")] }], { previous: { day: "2026-11-02", sites: current }, history, now }).join(" ");
    expect(clear).toMatch(/No problems on the sites this week/);
    expect(clear).toMatch(/Fixed since last week: 1 gaps closed/);
  });
  it("every checklist item carries the day it was added", () => {
    for (const i of checklist.items) expect(i.added, i.id).toMatch(/^2026-\d{2}-\d{2}$/);
    expect(checklist.items.filter((i: any) => /^f(7|8|9|10|11|12)$/.test(i.id)).map((i: any) => i.added)).toEqual(Array(6).fill("2026-11-01"));
  });
});

describe("a site is audited on its own pages, never on the site its home page redirects to (f9, 6 Nov 2026)", () => {
  it("auditHost follows www and apex, never a redirect to another site", () => {
    expect(auditHost("spryexecutiveos.com", "https://billionairehighperformancecoach.com/")).toBe("spryexecutiveos.com");
    expect(auditHost("hicksconsulting.org", "https://www.hicksconsulting.org/")).toBe("www.hicksconsulting.org");
    expect(auditHost("a.com", null)).toBe("a.com");
    const runner = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
    expect(runner).toMatch(/const host = auditHost\(site\.domain, start\.final\)/);
  });
  it("b6 reads the social card from a page of this site, never the one its home page redirects to (7 Nov 2026)", () => {
    const card = (host: string) => `<meta property="og:image" content="https://${host}/assets/og/card.png">`;
    const home = { url: "https://spryexecutiveos.com/", final: "https://billionairehighperformancecoach.com/", status: 200, html: card("billionairehighperformancecoach.com") };
    const own = { url: "https://spryexecutiveos.com/about", final: "https://spryexecutiveos.com/about", status: 200, html: card("spryexecutiveos.com") };
    const off = { url: "https://spryexecutiveos.com/x", final: "https://billionairehighperformancecoach.com/x", status: 200, html: card("billionairehighperformancecoach.com") };
    expect(socialCardPage("spryexecutiveos.com", [home, off, own])).toBe(own);
    // A home page that answered on this site (www and apex alike) is still the card's page.
    const www = { url: "https://hicksconsulting.org/", final: "https://www.hicksconsulting.org/", status: 200, html: card("www.hicksconsulting.org") };
    expect(socialCardPage("hicksconsulting.org", [www, own])).toBe(www);
    // No page of this site with a card: nothing to probe, never the other site's card.
    expect(socialCardPage("spryexecutiveos.com", [home, off])).toBeNull();
    expect(socialCardPage("spryexecutiveos.com", [{ ...own, status: 404 }])).toBeNull();
    const runner = readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8");
    expect(runner).toMatch(/const cardPage = socialCardPage\(host, pages\)/);
    expect(runner).not.toMatch(/metaContent\(home\.html, "og:image"\)/);
  });
  it("f9 counts a link to the action's .html file as leading to the action", () => {
    expect(actionMatches("https://billionairehighperformancecoach.com/download.html?page_kind=guide", "https://billionairehighperformancecoach.com/download", "https://spryexecutiveos.com/x")).toBe(true);
    expect(actionMatches("https://billionairehighperformancecoach.com/downloads.html", "https://billionairehighperformancecoach.com/download", "https://spryexecutiveos.com/x")).toBe(false);
  });
});

describe("c3 accepts an honest price-on-request Offer, never an empty one (owner, 6 Nov 2026)", () => {
  const ld = (node: any) => `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [node] })}</script></head><body>x</body></html>`;
  const run = (offer: any, type = "Service") => CHECKS.business_type!({ site: { domain: "detoxdenver.org", kind: "brand" }, host: "detoxdenver.org", pages: [{ url: "https://detoxdenver.org/", status: 200, html: ld({ "@type": type, name: "Detox", offers: offer }) }], files: {} } as any);
  it("a Service whose Offer says to call or request a quote, with a url, passes", () => {
    expect(run({ "@type": "Offer", description: "Pricing on request: call or contact us for a quote", url: "https://detoxdenver.org/contact" }).status).toBe("pass");
    expect(run({ "@type": "Offer", description: "Price on request", url: "https://detoxdenver.org/contact" }, "Product").status).toBe("pass");
  });
  it("an Offer with neither a price nor a price-on-request description (and url) still fails", () => {
    expect(run({ "@type": "Offer", url: "https://detoxdenver.org/contact" }).status).toBe("fail");
    expect(run({ "@type": "Offer", description: "Our detox programme" , url: "https://detoxdenver.org/" }).status).toBe("fail");
    expect(run({ "@type": "Offer", description: "Call us for a quote" }).status).toBe("fail");
    expect(run({ "@type": "Offer", price: "0", priceCurrency: "USD" }).status).toBe("pass");
  });
});

describe("signals recovered from the original SEO / GEO / AEO audit skill (5 Dec 2026)", () => {
  const pg = (url: string, body: string, head = '<meta name="viewport" content="width=device-width, initial-scale=1">') =>
    ({ url, final: url, status: 200, html: `<html><head>${head}</head><body>${body}</body></html>` });
  it("url_shape fails capitals, underscores, query strings and deep folders; passes a clean slug", () => {
    expect(CHECKS.url_shape!({ pages: [pg("https://a.com/guides/wedding-budget", "x")] } as any).status).toBe("pass");
    const bad = CHECKS.url_shape!({ pages: [pg("https://a.com/Guides/x", "x"), pg("https://a.com/a_b", "x"), pg("https://a.com/p?id=1", "x"), pg("https://a.com/1/2/3/4/5/6", "x")] } as any);
    expect(bad.status).toBe("fail");
    expect(bad.evidence).toHaveLength(4);
  });
  it("viewport_meta fails a page with no width=device-width tag", () => {
    expect(CHECKS.viewport_meta!({ pages: [pg("https://a.com/", "x")] } as any).status).toBe("pass");
    expect(CHECKS.viewport_meta!({ pages: [pg("https://a.com/", "x", "")] } as any).status).toBe("fail");
  });
  it("question_headings needs one question H2 on each guide page; no guide page is not checked", () => {
    expect(CHECKS.question_headings!({ pages: [pg("https://a.com/guides/x", "<h2>How much does a venue cost?</h2>")] } as any).status).toBe("pass");
    expect(CHECKS.question_headings!({ pages: [pg("https://a.com/guides/x", "<h2>Venue costs</h2><h2>Frequently asked questions</h2>")] } as any).status).toBe("fail");
    expect(CHECKS.question_headings!({ pages: [pg("https://a.com/", "<h2>Hi</h2>")] } as any).status).toBe("not_checked");
  });
  it("contact_path passes a contact link or mailto, fails a homepage with neither", () => {
    const home = (b: string) => ({ home: { url: "https://a.com/", html: `<body>${b}</body>` }, pages: [] });
    expect(CHECKS.contact_path!(home('<a href="/contact/">Contact</a>') as any).status).toBe("pass");
    expect(CHECKS.contact_path!(home('<a href="mailto:hi@a.com">Email</a>') as any).status).toBe("pass");
    // wekeepyouspry.com, 5 Dec 2026: Cloudflare hides the address behind /cdn-cgi/l/email-protection and the form is on the page.
    expect(CHECKS.contact_path!(home('<a href="/cdn-cgi/l/email-protection#6e06">Email</a>') as any).status).toBe("pass");
    expect(CHECKS.contact_path!(home('<a href="/#inquire">Talk to us</a>') as any).status).toBe("pass");
    expect(CHECKS.contact_path!(home('<form action="/api/lead"></form>') as any).status).toBe("pass");
    expect(CHECKS.contact_path!(home('<a href="/about/">About</a>') as any).status).toBe("fail");
  });
  it("the recovered items are in the checklist, and the never-do list names its penalties", () => {
    const ids = checklist.items.map((i: any) => i.id);
    for (const id of ["b11", "b12", "b13", "c7", "d5", "h7"]) expect(ids).toContain(id);
    const h7 = checklist.items.find((i: any) => i.id === "h7");
    for (const w of ["fake reviews", "doorway", "keyword stuffing", "cloaking", "misleading schema"]) expect(h7.title).toContain(w);
  });
});

describe("a problem on a site, our data arriving late, not checked and paused are four things (23 Dec 2026)", () => {
  const chk = { items: [
    { id: "a1", added: "2026-10-11", check: { type: "title" } }, { id: "c1", added: "2026-10-11", check: { type: "gsc_truth_fresh" } },
    { id: "f2", added: "2026-10-31", check: { type: "publish_straight_away" } },
  ] };
  const S = (domain: string, business = domain) => ({ domain, repo: domain, category: "side_business", business });
  const fail = (id: string, over: any = {}) => ({ id, status: "fail", detail: "x", ...over });
  const parked = () => ({ status: "parked", ruling: { date: "2026-12-05" } });
  const held = () => ({ status: "paused", ruling: { date: "2026-12-05" } });

  it("a paused business: its collectors and publishing are paused and dated, its pages are still judged", () => {
    const results = [fail("a1"), fail("c1", { late: true }), { id: "f2", status: "not_checked", detail: "disabled" }];
    const out = applyRulings(results, { site: S("t.com", "Time-2-Read"), checklist: chk, find: held });
    expect(out[0]).toEqual(results[0]);
    for (const r of out.slice(1)) {
      expect(r).toMatchObject({ status: "skipped", paused: true });
      expect(r.detail).toBe("Paused, by ruling, since Sat 5 Dec 2026: you paused Time-2-Read, so this is not collected and nothing is owed.");
    }
    expect(applyRulings([{ id: "f2", status: "pass", detail: "ok" }], { site: S("t.com"), checklist: chk, find: held })[0].status).toBe("pass");
  });

  it("parked stops growth, never search; a hold with no date, or past its until day, holds nothing", () => {
    const results = [fail("c1")];
    const out = (find: any, now?: number) => applyRulings(results, { site: S("t.com"), checklist: chk, find, now });
    expect(out(parked)).toEqual(results);
    expect(out(() => ({ status: "paused" }))).toEqual(results);
    const until = () => ({ status: "paused", ruling: { date: "2026-12-04" }, until: "2027-01-04" });
    expect(out(until, Date.parse("2027-01-03T12:00:00Z"))[0].status).toBe("skipped");
    expect(out(until, Date.parse("2027-01-04T12:00:00Z"))).toEqual(results);
  });

  it("Time-2-Read is held by her search ruling, with her words, whatever the business map says; levels is not held", () => {
    const at = (domain: string) => sites.grid_repos.find((s: any) => s.domain === domain);
    const id = (type: string) => checklist.items.find((i: any) => i.check.type === type).id;
    const results = [fail(id("gsc_truth_fresh")), fail(id("entity_watch_green"))];
    for (const find of [() => ({ status: "live" }), parked]) {
      for (const r of applyRulings(results, { site: at("time-2-read.com"), checklist, find })) {
        expect(r).toMatchObject({ status: "skipped", paused: true, detail: 'Paused, by ruling, since Wed 23 Dec 2026: search is switched off for this site ("i wont turn on search here"), so this is not collected and nothing is owed.' });
      }
    }
    // Its collectors still run, so a failed one must be seen.
    expect(applyRulings(results, { site: at("levels.time-2-read.com"), checklist })).toEqual(results);
    const off = (search_off: any) => applyRulings(results, { site: { ...S("t.com"), search_off }, checklist, find: () => null });
    expect(off({ date: "2026-12-23" })).toEqual(results);
    expect(off({ words: "no" })).toEqual(results);
  });

  it("a paused site that is down still fails: only collecting and watching can be paused", () => {
    const t = { ...S("t.com", "Time-2-Read"), kind: "brand" };
    const down = runChecks(checklist, baseCtx({ site: t, host: "t.com", robots: { status: 503, type: "text/html", text: "" } }));
    const before = down.filter((r: any) => r.status === "fail");
    expect(before.length).toBeGreaterThan(0);
    const after = applyRulings(down, { site: t, checklist, find: held });
    for (const r of before) {
      const item = checklist.items.find((i: any) => i.id === r.id);
      if (!RECURRING_CHECKS.has(item.check.type)) expect(after.find((a: any) => a.id === r.id)).toEqual(r);
    }
    expect(after.find((r: any) => r.detail === "robots.txt answered 503")?.status).toBe("fail");
  });

  it("new pages paused by ruling: exactly five sites, only new-page results, existing pages still count", () => {
    const five = sites.grid_repos.filter((s: any) => s.new_pages_paused);
    expect(Object.fromEntries(five.map((s: any) => [s.domain, s.new_pages_paused]))).toEqual({ "approvalprep.com": "2026-12-23", "billionairehighperformancecoach.com": "2026-12-22", "keepmyproof.com": "2026-12-23", "peacebestillapp.com": "2026-12-23", "wekeepyouspry.com": "2026-12-23" });
    const id = (type: string) => checklist.items.find((i: any) => i.check.type === type).id;
    const off = { newPagesOnly: true };
    const results = [fail(id("publish_straight_away"), off), fail(id("loop_pace"), off), fail(id("publish_straight_away")), fail(id("loop_checks_248")), fail(id("loop_discovery_weekly")), fail("a1")];
    for (const site of five) {
      const out = applyRulings(results, { site, checklist });
      const day = site.new_pages_paused === "2026-12-22" ? "Tue 22 Dec 2026" : "Wed 23 Dec 2026";
      for (const r of out.slice(0, 2)) {
        expect(r).toMatchObject({ status: "skipped", paused: true, detail: `New pages paused, by ruling, since ${day}: the pages already published are still checked in full.` });
      }
      expect(out.slice(2)).toEqual(results.slice(2));
    }
    expect(applyRulings(results, { site: sites.grid_repos.find((s: any) => s.domain === "weddingplannerfree.com"), checklist })).toEqual(results);
  });

  it("reads the business map itself: every paused entry with a date is held until its day, a parked or live one is not", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    const by = (status: string) => mapEntries().filter((e: any) => e.status === status && e.ruling?.date);
    expect(by("paused").length).toBeGreaterThan(0);
    for (const e of by("paused")) expect(heldBusiness({ business: (e as any).label ?? (e as any).key }, undefined, now), (e as any).key).not.toBeNull();
    for (const e of [...by("parked"), ...by("live")]) expect(heldBusiness({ business: (e as any).label ?? (e as any).key }, undefined, now), (e as any).key).toBeNull();
    expect(heldBusiness({ business: "A business that is not on the map" })).toBeNull();
    const r = [fail("c1")];
    expect(applyRulings(r, { site: S("x.com", "A business that is not on the map"), checklist: chk })).toBe(r);
  });

  it("a stale or missing run of ours is marked late; a missing file or workflow is the repo's problem", () => {
    const now = Date.parse("2026-11-04T12:00:00Z");
    const site = { domain: "a.com" };
    const gsc = (days: number | null) => CHECKS.gsc_truth_fresh!({ site, now, repo: { ok: true, fresh: { "gsc_truth.json": days === null ? [] : [{ path: "gsc_truth.json", at: now - days * 86_400_000 }] } } } as any);
    expect(gsc(20)).toMatchObject({ status: "fail", late: true });
    expect(gsc(null).status).toBe("fail");
    expect(gsc(null).late).toBeUndefined();
    const text = "on:\n  schedule:\n    - cron: '0 7 * * 1'\n  workflow_dispatch:\n";
    const watch = (run: any, workflows = [{ name: "entity-backlink-watch.yml", text }]) => CHECKS.entity_watch_green!({ site, now, repo: { ok: true, workflows, entityWatchRuns: { "entity-backlink-watch.yml": run } } } as any);
    // Never ran and failed are broken, not late; late is "ran well before, now overdue".
    expect(watch(null).status).toBe("fail");
    expect(watch(null).late).toBeUndefined();
    expect(watch({ conclusion: "failure", createdAt: "2026-11-02T07:00:00Z" }).late).toBeUndefined();
    expect(watch({ conclusion: "success", createdAt: "2026-10-01T07:00:00Z" })).toMatchObject({ status: "fail", late: true });
    expect(watch(null, []).late).toBeUndefined();
  });

  it("the Monday runner applies her pauses before anything is counted or queued", () => {
    expect(readFileSync("scripts/ops/search-readiness-audit.mjs", "utf8")).toContain("applyRulings(runChecks(checklist, ctx), { site, checklist })");
  });

  it("the headline counts only site problems, then names the rest", () => {
    const current = [
      { site: S("broken.com"), results: [fail("a1")] },
      { site: S("late.com"), results: [fail("c1", { late: true })] },
      { site: S("unread.com"), results: [{ id: "c1", status: "not_checked", detail: "?" }] },
      { site: S("paused.com"), results: [{ id: "f2", status: "skipped", paused: true, detail: "Paused" }] },
    ];
    const lines = morningLines(chk, current, {});
    expect(lines[0]).toContain("3 have no problem on the site; 1 does.");
    expect(lines[0]).toContain("1 problem on the sites");
    expect(lines[0]).toContain("Not site problems: 1 check waiting on our own data arriving late, 1 check not checked, 1 check paused, by ruling.");
    expect(lines.join(" ")).toMatch(/Most to fix: broken\.com/);
    expect(lines.join(" ")).not.toMatch(/Most to fix:[^.]*late\.com/);
    const log = summaryLines(current);
    expect(log).toEqual(["broken.com: 1 on the site (a1)", "late.com: no site problem; our data late (c1)", "unread.com: no site problem; 1 not checked", "paused.com: no site problem; 1 paused"]);
  });

  it("fixed since last week means it passes now: paused, unread and late are not fixes", () => {
    const previous = { day: "2026-12-14", sites: [{ site: S("a.com"), results: [fail("a1"), fail("c1"), fail("f2")] }] };
    const current = [{ site: S("a.com"), results: [{ id: "a1", status: "pass", detail: "ok" }, { id: "c1", status: "not_checked", detail: "?" }, { id: "f2", status: "skipped", paused: true, detail: "Paused" }] }];
    expect(morningLines(chk, current, { previous }).join(" ")).toContain("Fixed since last week: 1 gaps closed.");
  });
});

describe("a sitemap list Search Console did not answer", () => {
  const ctx = (read: any) => ({ site: { domain: "keepmyproof.com" }, host: "keepmyproof.com", now: Date.parse("2026-12-23T12:00:00Z"), gsc: { ok: true, property: "sc-domain:keepmyproof.com", ...read } }) as any;
  it("is not checked, never reported as no sitemap submitted", () => {
    const out = CHECKS.gsc_sitemap!(ctx(sitemapRead({ __error: 429 })));
    expect(out.status).toBe("not_checked");
    expect(out.detail).toContain("429");
  });
  it("still fails a site that really has none submitted, and passes one that has", () => {
    expect(CHECKS.gsc_sitemap!(ctx(sitemapRead({}))).status).toBe("fail");
    expect(CHECKS.gsc_sitemap!(ctx(sitemapRead({ sitemap: [{ path: "https://keepmyproof.com/sitemap.xml", errors: 0 }] }))).status).toBe("pass");
  });
});

describe("the protected page's pin (23 Dec 2026)", () => {
  const sha = "a".repeat(64);
  const pp = { path: "/download", pin_file: "data/pin.json" };
  const row = { status: 200, sha256_matches: true, buy_link_on_page: true, buy_link_status: 200 };
  it("is read from the site's repo; an unread or broken pin is never a match", () => {
    expect(protectedPin(pp, (f: string) => (f === "data/pin.json" ? JSON.stringify({ sha256: sha }) : null))).toBe(sha);
    for (const bad of [null, "", "{}", '{"sha256":"abc"}']) expect(protectedPin(pp, () => bad)).toBeNull();
    expect(protectedPin(pp, undefined)).toBeNull();
    expect(protectedFinding({ ...row, sha256_matches: null })).toMatch(/not checked/);
  });
  it("names a change, a lost buy link and a dead one; an unchanged page says nothing", () => {
    expect(protectedFinding(row)).toBeNull();
    expect(protectedFinding({ ...row, sha256_matches: false })).toMatch(/content changed/);
    expect(protectedFinding({ ...row, buy_link_on_page: false })).toMatch(/buy link is gone/);
    expect(protectedFinding({ ...row, buy_link_status: 404 })).toMatch(/answered 404/);
  });
});
