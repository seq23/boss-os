/**
 * MAIN PAGES GOOGLE DOES NOT LIST (FEATURE_RULES: Search watch, 28 Dec 2026). The rules in
 * searchWatch/mainPages.mjs and the reader in scripts/ops/lib/main-pages.mjs. Answers and pages are invented.
 */
import { describe, expect, it, vi } from "vitest";
import { readMain } from "../scripts/ops/lib/main-pages.mjs";
import {
  answerOf, checkMainPages, judgeSite, morningLine, pagesCard, pagesText, sellingSites, sitePage, weekOf, workFor,
} from "../src/shared/boss/searchWatch/mainPages.mjs";

const PASS = { ok: true as const, result: { verdict: "PASS", coverageState: "Submitted and indexed" } };
const DECLINED = { ok: true as const, result: { verdict: "NEUTRAL", coverageState: "Discovered - currently not indexed" } };
const REFUSED = { ok: false as const, why: "HTTP 403" };

const OWN = "keepmyproof.com";
const CLIENT_OF_HERS = "porchandparty901.com";
const FRIEND = "horselegalguide.com";
const TOLD_ONLY = "wekeepyouspry.com";
const OTHERS = ["peacebestillapp.com", "approvalprep.com", "aplayermode.com"];

// 28 Dec 2026 is a Monday.
const MON = "2026-12-28";
const TUE = "2026-12-29";
const NEXT_MON = "2027-01-04";

const home = (d: string) => `https://${d}/`;
const price = (d: string) => `https://${d}/pricing`;
const faq = (d: string) => `https://${d}/faq`;

type Answers = Record<string, any>;
/** Every site has a home, a pricing and a faq page, published long ago unless said. */
function hands(answers: Answers = {}, { published = "2026-10-01" as string | null } = {}) {
  const filed: any[] = [];
  const cards: any[] = [];
  const read = vi.fn(async (d: string) => ({ ok: true, pages: [home(d), price(d), faq(d)].map((url) => ({ url, published })) }));
  const ask = vi.fn(async (_d: string, url: string) => answers[url] ?? PASS);
  const file = vi.fn(async (body: any) => { filed.push(body); return { done: true, why: "opened" }; });
  const card = vi.fn(async (c: any) => { cards.push(c); });
  return { read, ask, file, card, filed, cards };
}
const run = (memory: any, today: string, h: ReturnType<typeof hands>, more: any = {}) =>
  checkMainPages(memory, today, { read: h.read, ask: h.ask, file: h.file, card: h.card, domains: [OWN], ...more });

describe("which sites and pages", () => {
  it("takes the selling sites from the site list, dropped ones left out", () => {
    const sites = sellingSites();
    expect(sites).toEqual(expect.arrayContaining([OWN, CLIENT_OF_HERS, FRIEND, TOLD_ONLY, ...OTHERS]));
    expect(sites).not.toContain("spryexecutiveos.com");
    const map = { grid_repos: [{ domain: "a.example", group: "divine_9" }, { domain: "b.example", search_loop: {} }, { domain: "c.example" }, { domain: "d.example", group: "divine_9" }], dropped: [{ domain: "d.example" }] };
    expect(sellingSites(map as any)).toEqual(["a.example", "b.example"]);
  });

  it("works her own business's client row, only tells her of a friend's, and never cards a site it may not touch", () => {
    expect(workFor(CLIENT_OF_HERS)).toMatchObject({ file: true, card: true, repo: "p-n-p" });
    expect(workFor(OWN)).toMatchObject({ file: true, card: true });
    expect(workFor(FRIEND)).toMatchObject({ file: false, card: false });
    expect(workFor(TOLD_ONLY)).toMatchObject({ file: true, card: false });
    expect(workFor("nobody.example")).toMatchObject({ file: false, card: false });
  });

  it("leaves out files, sign-in, buying and legal pages and other hosts", () => {
    for (const p of ["/login", "/sign-up", "/account/orders", "/checkout", "/privacy", "/terms-of-service", "/guide.pdf", "/sitemap.xml", "/refund-policy"]) {
      expect(sitePage(`https://${OWN}${p}`, OWN), p).toBeNull();
    }
    expect(sitePage("https://elsewhere.example/pricing", OWN)).toBeNull();
    expect(sitePage("mailto:a@b.example", OWN)).toBeNull();
    expect(sitePage(`http://www.${OWN}/pricing?ref=x#top`, OWN)).toBe(`https://www.${OWN}/pricing`);
    expect(sitePage(`https://${OWN}/terminology`, OWN)).not.toBeNull();
  });
});

describe("Google's answer and the 21 days", () => {
  it("is listed only on PASS, and anything unanswered is not checked", () => {
    expect(answerOf(PASS).state).toBe("listed");
    expect(answerOf(DECLINED)).toMatchObject({ state: "missing", words: "Discovered - currently not indexed" });
    expect(answerOf({ ok: true, result: { verdict: "FAIL" } }).state).toBe("missing");
    expect(answerOf({ ok: true, result: { verdict: "VERDICT_UNSPECIFIED" } }).state).toBe("unchecked");
    expect(answerOf({ ok: true }).state).toBe("unchecked");
    expect(answerOf(REFUSED).state).toBe("unchecked");
  });

  const one = (prior: any, published: string | null, today: string) =>
    judgeSite(prior, [{ url: price(OWN), published, answer: answerOf(DECLINED) }], today);

  it("reports a page at 21 days and not at 20", () => {
    expect(one({}, "2026-12-08", MON).missing).toEqual([]);
    expect(one({}, "2026-12-08", MON).young).toHaveLength(1);
    expect(one({}, "2026-12-07", MON).missing).toHaveLength(1);
  });

  it("treats a page with no date as new when first seen, and keeps that day", () => {
    const first = one({}, null, MON);
    expect(first.missing).toEqual([]);
    expect(first.seen[price(OWN)]).toBe(MON);
    expect(one({ seen: first.seen }, null, "2027-01-17").missing).toEqual([]);
    expect(one({ seen: first.seen }, null, "2027-01-18").missing).toHaveLength(1);
  });
});

describe("one finding a site", () => {
  const missing = { [price(OWN)]: DECLINED };

  it("opens once, updates the same finding next week, and closes when all are listed", async () => {
    const first = hands({ [price(OWN)]: DECLINED, [faq(OWN)]: DECLINED });
    const a = await run(null, MON, first);
    expect(first.filed).toEqual([{ action: "raise", domain: OWN, opened: MON, missing: [price(OWN), faq(OWN)], back: [] }]);
    expect(first.cards).toHaveLength(1);
    expect(a.line).toContain(`${OWN} (2)`);

    const second = hands(missing);
    const b = await run(a.memory, NEXT_MON, second);
    expect(second.filed).toEqual([{ action: "raise", domain: OWN, opened: MON, missing: [price(OWN)], back: [faq(OWN)] }]);
    expect(second.cards).toEqual([]); // the same pages: no second card
    expect(b.line).toBe(""); // no worse, not yet recovered

    const third = hands();
    const c = await run(b.memory, "2027-01-11", third);
    expect(third.filed).toEqual([{ action: "clear", domain: OWN, opened: MON }]);
    expect(c.line).toBe(`Every main page is listed again on ${OWN}.`);
    expect(c.memory.sites[OWN]!.opened).toBeNull();
  });

  it("never says every main page is listed while a newer one is not", async () => {
    const a = await run(null, MON, hands(missing));
    const h = hands({ [faq(OWN)]: DECLINED }, { published: null });
    a.memory.sites[OWN]!.seen = {};
    const b = await run(a.memory, NEXT_MON, h);
    expect(b.report[0]!.young).toHaveLength(1);
    expect(h.filed).toEqual([{ action: "clear", domain: OWN, opened: MON, young: 1 }]);
    expect(b.line).toBe(`No page reported on ${OWN} is still unlisted; 1 newer page is under 21 days old and not listed yet.`);
    expect(b.line).not.toContain("Every main page");
  });

  it("asks once a week, keeps that day's line on a second run, and still runs after a skipped Monday", async () => {
    const h = hands(missing);
    const a = await run(null, MON, h);
    const again = hands(missing);
    const b = await run(a.memory, MON, again);
    expect(again.read).not.toHaveBeenCalled();
    expect(b.due).toBe(0);
    expect(b.line).toBe(a.line);
    const later = hands(missing);
    expect((await run(a.memory, TUE, later)).line).toBe("");

    expect(weekOf("2027-01-03")).toBe(MON);
    const skipped = hands(missing);
    await run(a.memory, "2027-01-06", skipped); // the Wednesday of the next week: Monday and Tuesday never ran
    expect(skipped.read).toHaveBeenCalledTimes(1);
  });

  it("does not reopen or re-card a finding closed by hand, but opens a new one for a new page", async () => {
    const a = await run(null, MON, hands(missing));
    const uncarded = structuredClone(a.memory);
    const same = hands(missing);
    same.file.mockImplementation(async (body: any) => { same.filed.push(body); return { done: true, why: "closed" }; });
    const b = await run(a.memory, NEXT_MON, same);
    expect(same.filed).toHaveLength(1);
    expect(same.cards).toEqual([]);

    // Told while the watch could not card the site: closed by hand still means no card.
    uncarded.sites[OWN]!.carded = [];
    const later = hands(missing);
    later.file.mockImplementation(async () => ({ done: true, why: "closed" }));
    await run(uncarded, NEXT_MON, later);
    expect(later.cards).toEqual([]);

    const more = hands({ ...missing, [faq(OWN)]: DECLINED });
    more.file.mockImplementation(async (body: any) => { more.filed.push(body); return { done: true, why: body.opened === MON ? "closed" : "opened" }; });
    const c = await run(b.memory, "2027-01-11", more);
    expect(more.filed.map((f) => f.opened)).toEqual([MON, "2027-01-11"]);
    expect(c.memory.sites[OWN]!.opened).toBe("2027-01-11");
  });

  it("never cards a friend's site or one the watch may not touch, and says so in the line", async () => {
    const h = hands({ [price(FRIEND)]: DECLINED, [price(TOLD_ONLY)]: DECLINED });
    const r = await run(null, MON, h, { domains: [FRIEND, TOLD_ONLY] });
    expect(h.filed.map((f) => f.domain)).toEqual([TOLD_ONLY]);
    expect(h.cards).toEqual([]);
    expect(r.line).toContain(`Not listed, reported only: ${TOLD_ONLY} (1).`);
    expect(r.line).toContain(`Not listed on friends' sites, nothing is changed there: ${FRIEND} (1).`);
  });

  it("keeps a site for tomorrow when its finding could not be filed", async () => {
    const h = hands(missing);
    h.file.mockRejectedValue(new Error("Boss OS answered 500"));
    const r = await run(null, MON, h);
    expect(r.failed).toEqual([{ domain: OWN, why: "Boss OS answered 500" }]);
    expect(r.memory.sites[OWN]).toBeUndefined();
    expect(r.line).toBe("");
  });
});

describe("what could not be checked", () => {
  it("says why a site was not read, and files and stamps nothing", async () => {
    const h = hands();
    h.read.mockResolvedValue({ ok: false, why: "the home page answered 500", pages: [] } as any);
    const r = await run(null, MON, h);
    expect(r.notChecked).toEqual([{ domain: OWN, why: "the home page answered 500" }]);
    expect(r.checked).toBe(0);
    expect(r.memory.sites[OWN]).toBeUndefined();
    expect(h.filed).toEqual([]);
  });

  it("says one unreadable site once a week while the others are checked, and again the next week", async () => {
    const other = OTHERS[0]!;
    const down = () => {
      const h = hands();
      const read = h.read.getMockImplementation()!;
      h.read.mockImplementation(async (d: string) => (d === OWN ? ({ ok: false, why: "the home page answered 500", pages: [] } as any) : read(d)));
      return h;
    };
    const domains = [OWN, other];
    const mon = await run(null, MON, down(), { domains });
    expect(mon.line).toBe(`Main pages could not be checked today on ${OWN} (the home page answered 500). Each is tried again daily.`);
    const tue = await run(mon.memory, TUE, down(), { domains });
    expect(tue.due).toBe(1);
    expect(tue.checkedThisWeek).toBe(true);
    expect(tue.line).toBe("");
    const next = await run(tue.memory, NEXT_MON, down(), { domains });
    expect(next.line).toContain(OWN);
  });

  it("says a site Google refuses every page of, and does not say it again after a part-answered day", async () => {
    const other = OTHERS[0]!;
    const domains = [OWN, other];
    const mon = await run(null, MON, hands({ [home(OWN)]: REFUSED }), { domains });
    expect(mon.line).toBe(`Main pages could not be checked today on ${OWN} (HTTP 403). Each is tried again daily.`);
    const tue = await run(mon.memory, TUE, hands({ [price(OWN)]: REFUSED }), { domains });
    expect(tue.line).not.toContain("could not be checked");
    const wed = await run(tue.memory, "2026-12-30", hands({ [home(OWN)]: REFUSED }), { domains });
    expect(wed.line).toBe("");
  });

  it("stops asking a site Google refuses, never calls its pages listed or missing, and closes nothing", async () => {
    const a = await run(null, MON, hands({ [price(OWN)]: DECLINED }));
    const h = hands({ [home(OWN)]: REFUSED });
    const r = await run(a.memory, NEXT_MON, h);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(r.report[0]!.listed).toEqual([]);
    expect(r.report[0]!.unchecked).toHaveLength(3);
    expect(r.checked).toBe(0);
    expect(h.filed.filter((f) => f.action === "clear")).toEqual([]);
    expect(r.line).toBe("");
    const site = r.memory.sites[OWN]!;
    expect(site.missing.map((m: any) => m.url)).toEqual([price(OWN)]);
    expect(site.opened).toBe(MON);
    expect(site.week).toBe(MON); // still last week's stamp: tomorrow asks again
  });

  it("does not close a finding over one page it could not ask about", async () => {
    const a = await run(null, MON, hands({ [price(OWN)]: DECLINED }));
    const h = hands({ [faq(OWN)]: { ok: false, why: "HTTP 500" } });
    const r = await run(a.memory, NEXT_MON, h);
    expect(h.filed).toEqual([]);
    expect(r.memory.sites[OWN]!.opened).toBe(MON);
  });

  it("files nothing when many sites lose listed pages at once, and believes it after a week", async () => {
    const domains = [OWN, ...OTHERS];
    const a = await run(null, MON, hands(), { domains });
    const gone = Object.fromEntries(domains.flatMap((d) => [home(d), price(d), faq(d)].map((u) => [u, DECLINED])));
    const h = hands(gone);
    const b = await run(a.memory, NEXT_MON, h, { domains });
    expect(b.outage).toBe(true);
    expect(h.filed).toEqual([]);
    expect(h.cards).toEqual([]);
    expect(b.line).toBe("");
    expect(b.memory.sites).toEqual(a.memory.sites);

    const later = hands(gone);
    const c = await run(b.memory, "2027-01-11", later, { domains });
    expect(c.outage).toBe(false);
    expect(later.filed).toHaveLength(domains.length);
  });

  it("leaves the sites it had no time for to tomorrow, unstamped", async () => {
    const h = hands();
    const r = await run(null, MON, h, { domains: [OWN, ...OTHERS], deadline: 10, now: () => 11 });
    expect(r.late).toBe(4);
    expect(h.read).not.toHaveBeenCalled();
    expect(r.memory.sites).toEqual({});
  });
});

describe("the words", () => {
  const urls = Array.from({ length: 15 }, (_, i) => `https://${OWN}/a-rather-long-page-address-number-${i}`);

  it("keeps the finding inside the alarm store's 600 characters and names the owner", () => {
    const text = pagesText({ domain: OWN, missing: urls, back: urls, card: true, noelleOff: true });
    expect(text.length).toBeLessThanOrEqual(600);
    expect(text).toContain("15 main pages");
    expect(text).toContain("more");
    expect(text).toContain("Danielle fixes it; Noelle chases once she is on, Simone while she is off.");
    expect(pagesText({ domain: OWN, missing: urls.slice(0, 1), card: false, noelleOff: true })).toContain("Reported only");
  });

  it("tells the repair never to remove or hide a page", () => {
    const c = pagesCard({ domain: OWN, repo: "keepmyproof", pages: [{ url: urls[0]!, words: "not listed" }] });
    expect(c.prompt).toContain("seq23/keepmyproof");
    expect(c.prompt).toContain("Do not remove, hide or rewrite pages");
  });

  it("says nothing when nothing got worse or recovered", () => {
    expect(morningLine({ worse: [], recovered: [], noelleOff: true })).toBe("");
  });
});

/** A site made of invented pages, answered like the real getPage. */
function site(pages: Record<string, { status?: number; body?: string; robots?: string; type?: string; final?: string }>) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const p = pages[url] ?? { status: 404 };
    return { status: p.status ?? 200, text: p.body ?? "", final: p.final ?? url, type: p.type ?? "text/html; charset=utf-8", robots: p.robots ?? "" };
  };
  return { get, asked };
}
const links = (...paths: string[]) => `<nav>${paths.map((p) => `<a href="${p}">x</a>`).join("")}</nav>`;
const at = (p: string) => `https://${OWN}${p}`;

describe("reading the live home page", () => {
  it("says not checked for a home page that errs, does not answer, or links nowhere", async () => {
    for (const [home_, why] of [
      [{ status: 500 }, "answered 500"],
      [{ status: 0 }, "did not answer"],
      [{ body: "<div id=root></div><script src=/app.js></script>" }, "links to no page of its own"],
      [{ body: links("/pricing"), final: "https://elsewhere.example/" }, "off the site"],
    ] as const) {
      const got = await readMain(OWN, [], site({ [at("/")]: home_ as any }));
      expect(got.ok, why).toBe(false);
      expect((got as { why: string }).why).toContain(why);
    }
  });

  it("takes the home page and what it links to, leaving out noindex, gone and sign-in pages", async () => {
    const s = site({
      [at("/")]: { body: links("/pricing", "/faq", "/hidden", "/hidden2", "/gone", "/down", "/login", "/privacy", "/a.pdf", "https://elsewhere.example/x", "/copy") },
      [at("/pricing")]: { body: '<script type="application/ld+json">{"datePublished":"2026-11-02T10:00:00Z"}</script>' },
      [at("/faq")]: {},
      [at("/hidden")]: { body: '<meta name="robots" content="noindex, follow">' },
      [at("/hidden2")]: { robots: "noindex" },
      [at("/down")]: { status: 503 },
      [at("/copy")]: { body: '<link rel="canonical" href="/faq">' },
      [at("/sitemap.xml")]: { type: "application/xml", body: `<urlset><url><loc>${at("/faq")}</loc><lastmod>2026-09-09</lastmod></url></urlset>` },
    });
    const got = await readMain(OWN, [], s);
    expect(got.ok).toBe(true);
    expect((got as { pages: unknown[] }).pages).toEqual([
      { url: at("/"), published: null, lastmod: null },
      { url: at("/pricing"), published: "2026-11-02", lastmod: null },
      { url: at("/faq"), published: null, lastmod: "2026-09-09" },
      { url: at("/down"), published: null, lastmod: null, unread: true },
    ]);
    expect(s.asked).not.toContain(at("/login"));
    expect(s.asked).not.toContain(at("/a.pdf"));
  });

  it("stops at the home page and 14 more, and reads again a page already in a finding", async () => {
    const paths = Array.from({ length: 30 }, (_, i) => `/p${i}`);
    const s = site({ [at("/")]: { body: links(...paths) }, ...Object.fromEntries(paths.map((p) => [at(p), {}])), [at("/old")]: {} });
    const pagesOf = async (known: string[]) => {
      const got = await readMain(OWN, known, s);
      if (!got.ok) throw new Error(got.why);
      return got.pages.map((p) => p.url);
    };
    expect(await pagesOf([])).toHaveLength(15);
    expect(await pagesOf([at("/old")])).toContain(at("/old"));
  });

  it("never asks Google about a page that could not be read", async () => {
    const h = hands();
    h.read.mockResolvedValue({ ok: true, pages: [{ url: home(OWN), published: "2026-10-01" }, { url: price(OWN), published: null, unread: true }] as any });
    const r = await run(null, MON, h);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(r.report[0]!.unchecked).toEqual([{ url: price(OWN), words: "the page did not answer" }]);
  });
});
