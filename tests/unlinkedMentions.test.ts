/**
 * UNLINKED MENTIONS (scripts/ops/ai-mentions.mjs, the weekly AI answers read's step).
 * HOW IT BREAKS, each proven here:
 *   - a page that could not be read is reported as "no mention";
 *   - nothing read at all (no cited pages, no page readable) passes as a week with no mentions;
 *   - a product's name that means something else is called a mention, or a failed model call is;
 *   - a page that links to the site is called unlinked;
 *   - our own pages are listed as other people's;
 *   - the same page is told again every week, or a dry run saves or sends.
 */
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIN_TEXT, findOnPage, mentionLines, notReadWhy } from "../src/shared/boss/growth/unlinkedMentions.mjs";
import { AI_SITES } from "../src/shared/boss/growth/aiAnswers.mjs";
import { MORNING_SECTION_SPECS } from "../src/shared/boss/mail/morningSections.mjs";
// @ts-expect-error plain .mjs
import { askJudge, readMentions, runMentions } from "../scripts/ops/ai-mentions.mjs";
import { citedPagesFromStash, digestFor } from "../scripts/ops/lib/ai-visibility-digest.mjs";

const PBS = "peacebestillapp.com";
const KMP = "keepmyproof.com";
const filler = "Plain words about something else entirely. ".repeat(8);
const page = (body: string) => ({ status: 200, type: "text/html", text: `<html><body><p>${filler}</p>${body}</body></html>` });
const gone = { status: 404, type: "text/html", text: "" };

describe("what one page says about one site", () => {
  const words = (text: string, links: string[] = []) => findOnPage({ text, links }, PBS, ["Peace Be Still"]);
  it("a link to the site is linked, whatever the words say, and a look-alike domain is not", () => {
    expect(words("Peace Be Still is nice", [`https://www.${PBS}/start`]).kind).toBe("linked");
    expect(words("nothing", [`https://not${PBS}/`]).kind).toBe("none");
  });
  it("the address written with no link is a mention; a longer address is not", () => {
    expect(words(`Try ${PBS}.`).kind).toBe("by_address");
    expect(words(`See www.${PBS}/start for more`).kind).toBe("by_address");
    expect(words(`Try ${PBS}.evil.test today`).kind).toBe("none");
  });
  it("the name alone is only a passage for a model, and only as whole words", () => {
    expect(words("The hymn Peace Be Still was sung").kind).toBe("by_name");
    expect(words("Peace Be Stillness").kind).toBe("none");
  });
  it("a failed, missing, non-web or nearly empty page is not read", () => {
    const text = "x".repeat(MIN_TEXT);
    expect(notReadWhy(undefined, text)).toBeTruthy();
    expect(notReadWhy({ status: 0, error: "timeout" }, text)).toBe("timeout");
    expect(notReadWhy({ status: 403 }, text)).toBe("status 403");
    expect(notReadWhy({ status: 200, type: "application/pdf" }, text)).toBe("not a web page");
    expect(notReadWhy({ status: 200, type: "text/html" }, "x".repeat(MIN_TEXT - 1))).toBeTruthy();
    expect(notReadWhy({ status: 200, type: "text/html" }, text)).toBeNull();
  });
});

describe("reading the cited pages", () => {
  const run = (pages: Record<string, any>, judge: any = async () => "us") =>
    readMentions(Object.keys(pages).map((url) => ({ url, rival: false })), { get: async (u: string) => pages[u], judge });

  it("a page that could not be read is counted as not read, never as naming nobody", async () => {
    const out = await run({ "https://a.test/one": gone, "https://a.test/two": page(`<p>${KMP} is a receipts app</p>`) });
    expect(out).toMatchObject({ pages: 2, read: 1, unsure: 0 });
    expect(out.notRead).toEqual([{ url: "https://a.test/one", why: "status 404" }]);
    expect(out.found).toEqual([{ property: KMP, url: "https://a.test/two", how: "address", rival: false }]);
  });

  it("a linked page is not listed", async () => {
    const out = await run({ "https://a.test/l": page(`<p>${KMP} <a href="https://${KMP}/">here</a></p>`) });
    expect(out).toMatchObject({ read: 1, linked: 1, found: [] });
  });

  it("a name that means something else is dropped; a judge that fails or cannot tell is unsure, never a mention", async () => {
    const pages = { "https://a.test/hymn": page("<p>We sang Peace Be Still on Sunday.</p>") };
    expect(await run(pages, async () => "not_us")).toMatchObject({ found: [], notUs: 1, unsure: 0 });
    expect(await run(pages, async () => "unsure")).toMatchObject({ found: [], unsure: 1 });
    expect(await run(pages, async () => { throw new Error("down"); })).toMatchObject({ found: [], unsure: 1 });
    expect((await run(pages)).found).toEqual([{ property: PBS, url: "https://a.test/hymn", how: "name", rival: false }]);
  });

  it("our own pages, and a redirect to one, are not somebody else's page", async () => {
    const pages: Record<string, any> = {
      [`https://${KMP}/about`]: page(`<p>${PBS}</p>`),
      "https://a.test/moved": { ...page(`<p>${PBS}</p>`), final: `https://${KMP}/x` },
    };
    const opened: string[] = [];
    const out = await readMentions(Object.keys(pages).map((url) => ({ url })), { get: async (u: string) => { opened.push(u); return pages[u]; }, judge: async () => "us" });
    expect(opened).toEqual(["https://a.test/moved"]);
    expect(out).toMatchObject({ pages: 0, read: 0, found: [] });
  });

  it("pages not reached in time are not read", async () => {
    const out = await readMentions([{ url: "https://a.test/late" }], { get: async () => page(""), deadline: 0, now: () => 1 });
    expect(out.notRead).toEqual([{ url: "https://a.test/late", why: "out of time" }]);
  });

  it("the judge says unsure when no lane answers or the answer is not the asked shape", async () => {
    const ask = { site: PBS, names: ["Peace Be Still"], passage: "Peace Be Still" };
    expect(await askJudge(ask, { VITEST: "1" }, { lanes: {} })).toBe("unsure");
  });
});

describe("the step on a stash", () => {
  const P = "mcp__plugin_openseo_openseo__";
  const reply = (body: unknown) => [{ type: "text", text: JSON.stringify(body) }];
  const projects = { tool: `${P}list_projects`, input: {}, response: reply({ projects: [{ id: "p1", domain: KMP }] }) };
  const sources = (urls: (string | null)[]) => ({ tool: `${P}get_ai_visibility_sources`, input: { projectId: "p1", runId: "r1", groupBy: "url" },
    response: reply({ runId: "r1", rows: urls.map((url) => ({ url, domain: "a.test", title: "t", ownership: "other" })), nextCursor: null }) });
  const stashFile = (lines: unknown[]) => {
    const file = join(mkdtempSync(join(tmpdir(), "mentions-")), "openseo.jsonl");
    writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
    return file;
  };
  const api = (fresh?: unknown[]) => {
    const calls: [string, any][] = [];
    return { calls, post: async (p: string, b: any) => { calls.push([p, b]); return p === "/growth/mentions" ? { fresh: fresh ?? b.pages } : {}; } };
  };
  const step = async (o: { path: string; a?: ReturnType<typeof api>; get?: any; dryRun?: boolean }) => {
    const wrote: any[] = [];
    const said: string[] = [];
    const a = o.a ?? api();
    const r = await runMentions({ stashPath: o.path, api: a, dryRun: o.dryRun, get: o.get, judge: async () => "us", write: (name: string, s: unknown) => wrote.push([name, s]), log: (l: string) => said.push(l), now: Date.UTC(2026, 11, 22, 18) });
    return { code: r.code, wrote, said: said.join("\n"), calls: a.calls };
  };
  const names = async () => page(`<p>${PBS} is the one</p>`);

  it("no cited pages, or an unreadable stash, is a named stop with an Open Loops row, never a week with no mentions", async () => {
    for (const [path, code, stop] of [[stashFile([projects]), 9, "MENTIONS_POOL_NOT_READ"], ["/nowhere/openseo.jsonl", 2, "MENTIONS_STASH_UNREAD"]] as const) {
      const r = await step({ path });
      expect(r.code).toBe(code);
      expect(r.said).toContain(`NAMED STOP [${stop}]`);
      expect(r.calls.map((c) => c[0])).toEqual(["/open-loops/intake"]);
      expect(r.wrote).toEqual([]);
    }
  });

  it("cited pages that all fail to open are a named stop, not a week with no mentions", async () => {
    const r = await step({ path: stashFile([projects, sources(["https://a.test/one", null])]), get: async () => gone });
    expect(r.code).toBe(9);
    expect(r.said).toContain("NAMED STOP [MENTIONS_NOTHING_READ] none of the 1 cited pages");
    expect(r.wrote).toEqual([]);
  });

  it("a run saves the pages, writes the section and clears the stop row; a page already saved is not told again", async () => {
    const path = stashFile([projects, sources(["https://a.test/one"])]);
    const first = await step({ path, get: names });
    expect(first.code).toBe(0);
    expect(first.calls[0]).toEqual(["/growth/mentions", { pages: [{ property: PBS, url: "https://a.test/one", how: "address" }] }]);
    expect(first.calls[1]![1]).toMatchObject({ stop: "AI_MENTIONS", cleared: true });
    expect(first.wrote[0][0]).toBe("mentions");
    expect(first.wrote[0][1].lines[0].text).toMatch(/^22 Dec: 1 new page names/);
    const again = await step({ path, get: names, a: api([]) });
    expect(again.wrote[0][1].lines).toEqual([]);
  });

  it("a refused save is a named stop and no section", async () => {
    const a = api();
    a.post = async (p: string, b: any) => { a.calls.push([p, b]); if (p === "/growth/mentions") throw new Error("503"); return {}; };
    const r = await step({ path: stashFile([projects, sources(["https://a.test/one"])]), get: names, a });
    expect(r.code).toBe(2);
    expect(r.said).toContain("NAMED STOP [MENTIONS_NOT_SAVED]");
    expect(r.wrote).toEqual([]);
  });

  it("a dry run saves nothing and sends nothing", async () => {
    const r = await step({ path: stashFile([projects, sources(["https://a.test/one"])]), get: names, dryRun: true });
    expect(r).toMatchObject({ code: 0, calls: [], wrote: [] });
    expect(r.said).toContain("MENTIONS: 1 cited pages, 1 read, 0 not read, 0 linked, 1 unlinked");
  });

  it("the url grouping is kept for code: the session is handed only a count", () => {
    const made = digestFor(`${P}get_ai_visibility_sources`, reply({ runId: "r1", rows: [{ url: "https://a.test/one" }] }), { groupBy: "url" });
    expect(made).toEqual({ runId: "r1", rows: 1, keptForCode: true });
    expect(citedPagesFromStash([projects, sources(["https://a.test/one"])])).toEqual({ pages: [{ url: "https://a.test/one", title: "t", rival: false }], sites: [KMP] });
  });

  it("the weekly job runs the step before it removes the stash, and the section has a place in the email", () => {
    const sh = readFileSync(join(__dirname, "../scripts/ops/ai-visibility.sh"), "utf8");
    const at = sh.indexOf('node scripts/ops/ai-mentions.mjs "$WORK/openseo.jsonl"');
    expect(at).toBeGreaterThan(sh.indexOf("ai-visibility-report.mjs post"));
    expect(at).toBeLessThan(sh.lastIndexOf('"$WORK"\n[ "$REPORT_RC"'));
    expect(MORNING_SECTION_SPECS.map((s: any) => s.name)).toContain("mentions");
  });
});

describe("the morning lines", () => {
  const hit = (i: number, fresh = true) => ({ site: KMP, url: `https://a${i}.test/p`, how: "address", fresh, rival: false });
  const base = { day: "22 Dec", unsure: 0, pages: 40, read: 30, notRead: 10, sitesNotRead: [] as string[] };

  it("says the count's pool and date, and the unread pages beside it", () => {
    const [head, row] = mentionLines({ ...base, found: [hit(1)] });
    expect(head!.text).toBe("22 Dec: 1 new page names a site of yours with no link. Looked at 30 of the 40 pages AI engines cited for your questions this week, not the whole web. 10 could not be read, so nothing is known about them.");
    expect(row).toEqual({ text: "keepmyproof.com: a1.test names it by address, no link.", links: [{ label: "Open ›", url: "https://a1.test/p" }] });
  });
  it("a page already told is not told again", () => {
    expect(mentionLines({ ...base, found: [hit(1, false)] })).toEqual([]);
  });
  it("lists ten, counts the rest, and names the sites with no pages read", () => {
    const lines = mentionLines({ ...base, found: Array.from({ length: 12 }, (_, i) => hit(i)), unsure: 2, sitesNotRead: [PBS] });
    const text = lines.map((l: any) => l.text).join("\n");
    expect(lines.filter((l: any) => l.links.length)).toHaveLength(10);
    expect(text).toContain("2 more are saved");
    expect(text).toContain("2 pages use a product's name and it could not be told");
    expect(text).toContain(`No cited pages were read for ${PBS}: not known, not zero.`);
  });
  it("every site has names to look for", () => {
    for (const v of Object.values(AI_SITES)) expect((v as any).names.length).toBeGreaterThan(0);
  });
});
