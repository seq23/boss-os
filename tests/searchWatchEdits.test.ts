import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pageParts, readOne, readPages } from "../scripts/ops/lib/page-reads.mjs";
import { CAUSE_NOTE, EDITS, editLines, noteReads, runEdits, verdict } from "../src/shared/boss/searchWatch/edits.mjs";

const url = "https://a.test/page";
const parts = (title = "T", heading = "H", body = "B") => ({ title, heading, body });
const read = (p: ReturnType<typeof parts>, u = url, site = "a.test") => ({ url: u, site, status: "ok", parts: p });
const counts = (before: number, after: number) => {
  const asked: string[][] = [];
  const views = async (_s: string, _u: string, from: string, to: string) => {
    asked.push([from, to]);
    return { ok: true, count: asked.length % 2 ? before : after };
  };
  return { asked, views };
};
const newest = "2027-12-31";
/** Reads the pages day by day and returns the last day's result. */
async function walk(days: [string, ReturnType<typeof parts>][], views: (...a: string[]) => unknown, state: any = null) {
  let out: any;
  for (const [day, p] of days) { out = await runEdits(state, [read(p)], day, { newest, views }); state = out.state; }
  return out;
}

describe("a page changed outside the search engine", () => {
  const changed: [string, ReturnType<typeof parts>][] = [["2026-12-01", parts()], ["2026-12-02", parts("New")]];

  it("is judged once, on the 14 days each side of the change, and not a day before they are in", async () => {
    const { asked, views } = counts(120, 180);
    const early = await walk([...changed, ["2026-12-17", parts("New")]], views);
    expect(early.lines).toEqual([]);
    expect(asked).toEqual([]);
    const due = await runEdits(early.state, [read(parts("New"))], "2026-12-18", { newest, views });
    // Last read unchanged on 1 Dec, seen changed on 2 Dec: neither day is counted.
    expect(asked).toEqual([["2026-11-17", "2026-11-30"], ["2026-12-03", "2026-12-16"]]);
    expect(due.lines).toEqual(["a.test/page: title changed on 2 Dec. Google showed it 120 times in the 14 days before and 180 in the 14 days after: more than before.", CAUSE_NOTE]);
    expect(CAUSE_NOTE).toMatch(/season.*Google's own updates.*does not prove/);
    expect((await runEdits(due.state, [read(parts("New"))], "2026-12-19", { newest, views })).lines).toEqual([]);
  });

  it("waits while Google has no numbers for the days after", async () => {
    const before = await walk(changed, counts(1, 1).views);
    const out = await runEdits(before.state, [read(parts("New"))], "2026-12-30", { newest: "2026-12-15", views: counts(100, 100).views });
    expect(out.lines).toEqual([]);
    expect(out.waiting).toBe(1);
  });

  it("says unread numbers as unread, never as zero, asks again, and gives up after seven days", async () => {
    let out = await walk(changed, async () => ({ ok: false }));
    const views = async () => ({ ok: false, why: "403" });
    out = await runEdits(out.state, [], "2026-12-18", { newest, views });
    expect(out.lines).toEqual(["a.test/page: changed on 2 Dec. Google's numbers for it could not be read today; they are asked for again tomorrow."]);
    for (let d = 18; d <= 23; d += 1) out = await runEdits(out.state, [], `2026-12-${d}`, { newest, views });
    // Six days asked (the second run of 18 Dec is not a seventh).
    expect(out.waiting).toBe(1);
    out = await runEdits(out.state, [], "2026-12-24", { newest, views });
    expect(out.lines).toEqual(["a.test/page: changed on 2 Dec. Google's numbers for it could not be read on 7 days, so the change is not judged."]);
    expect(out.waiting).toBe(0);
    expect(out.lines.join()).not.toMatch(/\b0 times|fewer|more than/);
  });

  it("makes one result of two changes, from before the first to after the last", async () => {
    const { asked, views } = counts(200, 90);
    const out = await walk([...changed, ["2026-12-07", parts("New", "H", "Other")], ["2026-12-23", parts("New", "H", "Other")]], views);
    expect(asked).toEqual([["2026-11-17", "2026-11-30"], ["2026-12-08", "2026-12-21"]]);
    expect(out.lines).toEqual(["a.test/page: title and text changed between 2 Dec and 7 Dec. Google showed it 200 times in the 14 days before and 90 in the 14 days after: fewer than before.", CAUSE_NOTE]);
  });

  it("leaves what it has no time for until tomorrow, and says so", async () => {
    const early = await walk(changed, counts(1, 1).views);
    const { asked, views } = counts(120, 180);
    const out = await runEdits(early.state, [read(parts("New"))], "2026-12-18", { newest, views, deadline: 100, now: () => 101 });
    expect(asked).toEqual([]);
    expect(out.lines).toEqual(["1 changed page was due and not reached in time today; Google is asked tomorrow."]);
    expect(out.waiting).toBe(1);
    const next = await runEdits(out.state, [read(parts("New"))], "2026-12-19", { newest, views });
    expect(next.judged).toBe(1);
  });

  it("says a page removed since is not judged, and learns nothing from a page that did not answer", async () => {
    const { asked, views } = counts(100, 100);
    const before = await walk(changed, views);
    const unread = noteReads(before.state, [{ url, site: "a.test", status: "unread" }], "2026-12-05");
    expect(unread.state.pages[url]).toMatchObject({ title: "New", seen: "2026-12-02" });
    expect(unread.changed).toBe(0);
    const out = await runEdits(before.state, [{ url, site: "a.test", status: "gone" }], "2026-12-18", { newest, views });
    expect(out.lines).toEqual(["a.test/page: changed on 2 Dec and removed since (or it now sends visitors elsewhere), so the change is not judged."]);
    expect(asked).toEqual([]);
  });

  it("keeps the day's lines when the watch runs twice, each once", async () => {
    const { views } = counts(120, 180);
    const before = await walk(changed, views);
    const one = await runEdits(before.state, [], "2026-12-18", { newest, views: async () => ({ ok: false }) });
    const two = await runEdits(one.state, [], "2026-12-18", { newest, views });
    expect(two.lines).toHaveLength(2);
    expect(two.lines[1]).toBe(CAUSE_NOTE);
    expect(two.lines[0]).toContain("120 times");
    const three = await runEdits(two.state, [], "2026-12-18", { newest, views });
    expect(three.lines).toEqual(two.lines);
  });

  it("does not count a new page, and says once that watching began", async () => {
    const one = await runEdits(null, [read(parts())], "2026-12-01", { newest, views: counts(0, 0).views });
    expect(one.lines).toEqual(["Changes to pages are now watched (1 page on your sites). Each change gets a before and after line once Google has 14 days of numbers for it."]);
    const two = await runEdits(one.state, [read(parts()), read(parts(), "https://a.test/second")], "2026-12-02", { newest, views: counts(0, 0).views });
    expect(two.lines).toEqual([]);
    expect(two.waiting).toBe(0);
  });

  it("is written down as her rule, with the numbers the code uses", () => {
    const rules = (readFileSync("docs/boss/FEATURE_RULES.md", "utf8").split("## Search watch: a site that loses its Google views")[1] ?? "").split("\n## ")[0]!.replace(/\s+/g, " ");
    expect(rules).toContain("A page changed outside the search engine is judged by its own numbers");
    expect(EDITS).toMatchObject({ days: 14, minViews: 50, giveUp: 7, together: 3, busyDays: 4 });
    expect(rules).toContain("Under 50 on both sides is \"too few views to judge\"");
  });

  it("asks Google under the page's canonical address, never under another page's", async () => {
    const html = (href: string) => `<title>T</title><link rel="canonical" href="${href}"><h1>H</h1><p>w</p>`;
    const get = (href: string) => async (u: string) => ({ status: 200, text: html(href), final: u, type: "text/html" });
    expect((await readOne("https://a.test/page", "a.test", get("https://www.a.test/page/"))).address).toBe("https://www.a.test/page/");
    expect((await readOne("https://a.test/page", "a.test", get("https://a.test/other"))).address).toBe("https://a.test/page");
    const asked: string[] = [];
    const views = async (_s: string, u: string) => { asked.push(u); return { ok: true, count: 60 }; };
    const own = (title: string) => [{ url, site: "a.test", status: "ok", parts: parts(title), address: "https://a.test/page/" }];
    let out = await runEdits(null, own("T"), "2026-12-01", { newest, views });
    out = await runEdits(out.state, own("N"), "2026-12-02", { newest, views });
    await runEdits(out.state, own("N"), "2026-12-18", { newest, views });
    expect(asked).toEqual(["https://a.test/page/", "https://a.test/page/"]);
  });

  it("says Google counted none for an address, not that it was shown 0 times", () => {
    const [line] = editLines([{ url, site: "a.test", first: "2026-12-02", last: "2026-12-02", what: ["title"], kind: "judged", before: 0, after: 0 }]);
    expect(line).toBe("a.test/page: title changed on 2 Dec. Too few views to judge (Google counted none for this address in the 14 days before or after).");
  });

  it("calls under 50 views on both sides too few to judge", () => {
    expect(verdict(49, 49)).toBe("too few views to judge");
    expect(verdict(0, 50)).toBe("more than before");
    expect(verdict(50, 0)).toBe("fewer than before");
    expect(verdict(100, 124)).toBe("about the same");
    expect(verdict(100, 125)).toBe("more than before");
    expect(verdict(100, 75)).toBe("fewer than before");
    expect(editLines([{ url, site: "a.test", kind: "judged", first: "2026-12-02", last: "2026-12-02", what: ["text"], before: 3, after: 9 }])[0])
      .toBe("a.test/page: text changed on 2 Dec. Too few views to judge (Google showed it 3 times in the 14 days before and 9 in the 14 days after).");
  });

  it("makes one line of a site-wide change", () => {
    const items = [1, 2, 3, 4].map((n) => ({ url: `${url}${n}`, site: "a.test", kind: "judged", first: "2026-12-02", last: "2026-12-02", what: ["text"], before: 20, after: 30 }));
    expect(editLines(items)).toEqual(["a.test: 4 pages changed on 2 Dec. Together Google showed them 80 times in the 14 days before and 120 in the 14 days after: more than before."]);
    expect(editLines(items.slice(0, 3))).toHaveLength(3);
  });

  it("says a page that keeps changing is waiting, instead of staying silent", async () => {
    const out = await walk([0, 1, 2, 3, 4].map((n) => [`2026-12-0${n + 1}`, parts(`T${n}`)] as [string, ReturnType<typeof parts>]), counts(1, 1).views);
    expect(out.lines).toEqual(["a.test/page has changed on 4 different days. The before and after is read 14 days after the changes stop."]);
  });
});

const html = (o: { title?: string; h1?: string; words?: string; chrome?: string; generator?: string } = {}) =>
  `<html><head><title>${o.title ?? "T"}</title>${o.generator ? `<meta content="${o.generator}" name="generator"/>` : ""}<script>var a=${o.chrome ?? 1}</script></head><body><header>menu ${o.chrome ?? 1}</header><main><h1>${o.h1 ?? "H"}</h1><p>${o.words ?? "words"}</p><!-- search-loop:related --><ul><li>${o.chrome ?? 1}</li></ul><!-- /search-loop:related --><section data-search-loop="related">${o.chrome ?? 1}</section></main><footer>${o.chrome ?? 1}</footer></body></html>`;

describe("reading a page", () => {
  it("sees the title, the heading and the words, and not the menus, scripts or the engine's added links", async () => {
    const base = (await pageParts(html())).parts!;
    expect((await pageParts(html({ chrome: "2" }))).parts).toEqual(base);
    const diff = async (o: object) => Object.entries((await pageParts(html(o))).parts!).filter(([k, v]) => base[k as keyof typeof base] !== v).map(([k]) => k);
    expect(await diff({ title: "Other" })).toEqual(["title"]);
    expect(await diff({ words: "new words" })).toEqual(["body"]);
    expect(await diff({ h1: "Other" })).toContain("heading");
  });

  it("leaves the engine's own pages to the engine", async () => {
    expect(await pageParts(html({ generator: "search-loop" }))).toEqual({ engine: true });
  });

  const answer = (status: number, final = url, type = "text/html") => async () => ({ status, final, type, text: html() });
  it("calls a page gone only when the site says so", async () => {
    expect((await readOne(url, "a.test", answer(404))).status).toBe("gone");
    expect((await readOne(url, "a.test", answer(410))).status).toBe("gone");
    expect((await readOne(url, "a.test", answer(200, "https://a.test/"))).status).toBe("gone");
    expect((await readOne(url, "a.test", answer(200, "https://www.a.test/page/"))).status).toBe("ok");
    expect((await readOne(url, "a.test", answer(500))).status).toBe("unread");
    expect((await readOne(url, "a.test", answer(0))).status).toBe("unread");
  });

  it("names a site whose page list or pages did not answer, and still reads a waiting page", async () => {
    const get = async (u: string) => {
      if (u === "https://b.test/sitemap.xml") return { status: 200, final: u, type: "application/xml", text: "<urlset><url><loc>https://b.test/x</loc></url><url><loc>https://other.test/y</loc></url></urlset>" };
      if (u === url) return { status: 200, final: u, type: "text/html", text: html() };
      return { status: 503, final: u, type: "", text: "" };
    };
    const out = await readPages(["a.test", "b.test"], { [url]: { site: "a.test" } }, { get });
    expect(out.notRead.sort()).toEqual(["a.test", "b.test"]);
    expect(out.reads.map((r) => [r.url, r.status]).sort()).toEqual([[url, "ok"], ["https://b.test/x", "unread"]]);
  });

  it("stops reading at the deadline and counts what was left", async () => {
    const get = async (u: string) => ({ status: 503, final: u, type: "", text: "" });
    const out = await readPages(["a.test"], { [url]: { site: "a.test" } }, { get, deadline: 0 });
    expect(out.late).toBe(1);
  });
});

describe("the whole job, changed pages", () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
  const home = mkdtempSync(join(tmpdir(), "gedits-"));
  const state = join(home, "state");
  const run = (title: string, args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync(process.execPath, ["--import", "./tests/fixtures/searchWatch/fake-google.mjs", "scripts/ops/search-watch.mjs", "--act", "--state", state, ...args], {
      encoding: "utf8", timeout: 60_000,
      env: { PATH: process.env.PATH, HOME: home, FAKE_PAGE_TITLE: title, GSC_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "a@b.test", private_key: key }), ...env },
    });
    expect(r.stdout).toContain("OUTPUT ");
    return r;
  };
  const section = () => JSON.parse(readFileSync(join(home, ".boss-os", "morning", "search_watch.json"), "utf8")).lines as string[];
  const memory = () => JSON.parse(readFileSync(join(state, "edits.json"), "utf8"));
  const page = "https://howweknowdeep.com/a-page";

  it("reads the day in Central time, judges the change two weeks on, and a second run keeps the line once", { timeout: 120_000 }, () => {
    // 07:30 UTC on 2 Jan is 2 Jan in Central time and still 1 Jan in Pacific time.
    run("Old", [], { FAKE_NOW: "2030-01-02T07:30:00Z" });
    expect(memory().pages[page].seen).toBe("2030-01-02");
    // Her own sites' pages are read; a client's or friend's site is not.
    const sites = JSON.parse(readFileSync("src/shared/boss/searchReadiness/sites.json", "utf8")).grid_repos as { domain: string; category: string }[];
    const read = Object.keys(memory().pages).map((u) => new URL(u).hostname);
    expect(read.length).toBeGreaterThan(1);
    for (const { domain } of sites.filter((s) => s.category === "client")) expect(read).not.toContain(domain);
    rmSync(state, { recursive: true, force: true });

    run("Old", ["--today", "2026-12-01"]);
    expect(section().join("\n")).toContain("Changes to pages are now watched");
    run("New", ["--today", "2026-12-02"]);
    run("New", ["--today", "2026-12-19"]);
    const line = "howweknowdeep.com/a-page: title changed on 2 Dec. Google showed it 1400 times in the 14 days before and 1400 in the 14 days after: about the same.";
    const judged = run("New", ["--today", "2026-12-19"]);
    // The public log never carries a page's view numbers.
    expect(judged.stdout).not.toContain("1400 times");
    expect(section()).toContain(line);
    run("New", ["--today", "2026-12-19"]);
    expect(section().filter((l) => l === line)).toHaveLength(1);
  });

  it("keeps a memory it cannot read, says so and stops by name", () => {
    writeFileSync(join(state, "edits.json"), "{broken");
    const r = run("New", ["--today", "2026-12-20"]);
    expect(r.stdout).toContain("NAMED STOP [EDITS_NOT_READ]");
    expect(r.status).toBe(2);
    expect(section()).toContain("Changed pages could not be checked today.");
    expect(readFileSync(join(state, "edits.json"), "utf8")).toBe("{broken");
    rmSync(home, { recursive: true, force: true });
  });
});
