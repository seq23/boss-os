/**
 * THE AI ANSWERS LOOP, THE PURE HALF (her ask 22 Nov 2026; rules in src/shared/boss/growth/aiAnswers.mjs).
 * HOW IT BREAKS, each proven here (the D1 half is tests/boss/aiAnswers.test.ts):
 *   - outage: every OpenSEO stop, a short read, a summary that disagrees, a plugin that did not load and
 *     bad JSON for one site are "not read" for THAT site, never 0 or "no misses";
 *   - money: unread or moved credits, an unread or over-plan estimate are named stops; a site with no
 *     OpenSEO project has nothing to price and is named, never "unread" (2 Dec 2026);
 *   - abuse: a page off the host, off the engine prefix or missing from the sitemap is never served;
 *   - the card and the scoreboard measure: a 6-day-old week shows its number, a 9-day-old one and a
 *     newer not-read week are "not read".
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AI_CAPABILITIES, AI_SITES, ENGINES, aiCard, creditsProblem, extrasOf, domainOf, expectedWeek, isoWeek, missId, openseoReached, pageOnHost, planProblem, readSite, sessionTranscript,
} from "../src/shared/boss/growth/aiAnswers.mjs";
import { entriesFrom, factsFrom, parseRun, post, prefixFrom, sitePages, buildContext, transcriptText } from "../scripts/ops/ai-visibility-report.mjs";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";
import { strengthenedOf } from "../src/shared/boss/searchLoop/week.mjs";
import { d1Sql } from "../scripts/ops/lib/scorecard-readers.mjs";
import { stashFor, stashText } from "./helpers/openseoStash";
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

const DAY = 86_400_000;
const NOW = Date.parse("2026-11-24T18:00:00Z"); // Tue 24 Nov 2026, 12:00 Central
const RUN_AT = Date.parse("2026-11-24T04:00:00Z");
const HOST = "keepmyproof.com";
const PREFIX = "/questions/";
const Q1 = "https://keepmyproof.com/questions/rent-receipts/";
const ABOUT = "https://keepmyproof.com/about/";

type Over = { cited?: (p: string, e: string) => boolean; mentioned?: (p: string, e: string) => boolean; status?: (p: string, e: string) => string };
/** A whole, honest block: 2 prompts × 3 engines, p1 cited on chatgpt, p2 cited nowhere. */
function block(host = HOST, o: Over = {}, runAt = RUN_AT): any {
  const prompts = [{ id: "p1", text: "best app to keep proof of rent payments" }, { id: "p2", text: "how to prove I paid rent in cash" }];
  const cited = o.cited ?? ((p, e) => p === "p1" && e === "chatgpt");
  const mentioned = o.mentioned ?? ((p) => p === "p1");
  const status = o.status ?? (() => "answered");
  const observations = prompts.flatMap((p) => ENGINES.map((e) => ({
    id: `${p.id}-${e}`, prompt_id: p.id, engine: e, status: status(p.id, e),
    mentioned: mentioned(p.id, e), cited: cited(p.id, e), rivals: ["https://www.rival.com/x"], sources: ["review-site.com", `https://${host}/x`],
  })));
  const ans = observations.filter((x) => x.status === "answered");
  return {
    site: host, tracker: { prompts, engines: [...ENGINES] },
    run: { id: "run-1", createdAt: new Date(runAt).toISOString(), expected: 6, completed: observations.filter((x) => x.status !== "failed").length, failed: observations.filter((x) => x.status === "failed").length },
    summary_own: { mentions: ans.filter((x) => x.mentioned).length, citations: ans.filter((x) => x.cited).length },
    observations,
    lanes: [{ prompt_id: "p2", lane: "own", page_url: Q1, fit_url: null, source_domain: null, channel: null, why: "the rent page could answer it" }],
  };
}
const PAGES = { engine: new Set([Q1]), all: new Set([Q1, ABOUT]) };
const read = (b: any, o: any = {}) => readSite(b, { host: HOST, now: NOW, prefix: PREFIX, pages: PAGES, ...o });

describe("readSite: one site's week, recounted", () => {
  it("a whole block is read and every count is the code's own", () => {
    const r: any = read(block());
    expect(r.status).toBe("read");
    expect(r.week).toBe("2026-W48");
    expect([r.prompts, r.answered, r.cited, r.mentioned]).toEqual([2, 2, 1, 1]);
    expect(r.engines.chatgpt).toEqual({ answered: 2, mentioned: 1, cited: 1, recommended: 0, rec_unread: 1 });
    expect(r.misses.map((m: any) => [m.prompt_id, m.lane, m.page_url])).toEqual([["p2", "own", Q1]]);
    // Domains only, and never our own host as a "source" or a rival.
    expect(r.misses[0].cited_sources).toEqual(["review-site.com"]);
    expect(r.misses[0].rivals).toEqual(["rival.com"]);
    expect(JSON.stringify(r)).not.toMatch(/https:\/\/www\.rival/);
  });

  it.each([
    "OPENSEO_UNREACHABLE", "OPENSEO_CREDITS", "OPENSEO_NO_TRACKER", "OPENSEO_NOT_YET", "OPENSEO_NO_ANSWERS", "PLUGIN_NOT_LOADED",
  ])("the session's stop %s is not read, never zero", (stop) => {
    const r: any = read({ site: HOST, stop });
    expect(r).toMatchObject({ status: "not_read", stop });
    expect(r.cited).toBeUndefined();
  });

  it("an unknown stop, another site's block, a non-object are refused as a bad reply", () => {
    expect(read({ site: HOST, stop: "ALL_FINE" })).toMatchObject({ status: "not_read", stop: "OPENSEO_BAD_REPLY" });
    expect(read(block("approvalprep.com"))).toMatchObject({ status: "not_read", stop: "OPENSEO_BAD_REPLY" });
    expect(read([])).toMatchObject({ status: "not_read", stop: "OPENSEO_BAD_REPLY" });
  });

  it("a short read (an observation missing) is not read", () => {
    const b = block(); b.observations.pop();
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
    // Even when the run's own count agrees with the shorter list: every prompt × engine or nothing.
    const c = block(); const gone = c.observations.pop(); c.run.completed -= 1;
    if (gone.cited) c.summary_own.citations -= 1;
    if (gone.mentioned) c.summary_own.mentions -= 1;
    expect(read(c)).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
  });
  it("a repeated observation is not read (counts are never padded)", () => {
    const b = block(); b.observations[5] = { ...b.observations[0], id: "dup" };
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
  });
  it("expected that is not prompts × engines is a short read", () => {
    const b = block(); b.run.expected = 4;
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
  });
  it("OpenSEO's own summary disagreeing with the recount is refused (made-up counts)", () => {
    const b = block(); b.summary_own.citations = 3;
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_SHORT_READ" });
  });
  it("too few answers back is OPENSEO_NO_ANSWERS, never a week of zeros", () => {
    const b = block("keepmyproof.com", { status: (p, e) => (e === "chatgpt" ? "answered" : "failed") });
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_NO_ANSWERS" });
  });
  it("a run 9 days old is OPENSEO_NOT_YET; 6 days old is read", () => {
    expect(read(block(HOST, {}, NOW - 9 * DAY))).toMatchObject({ status: "not_read", stop: "OPENSEO_NOT_YET" });
    expect(read(block(HOST, {}, NOW - 6 * DAY))).toMatchObject({ status: "read" });
  });
  it("the week stamp is the run's own date, not the read's", () => {
    const r: any = read(block(HOST, {}, Date.parse("2026-11-22T23:00:00Z")));
    expect(r.week).toBe("2026-W47");
    expect(isoWeek(NOW)).toBe("2026-W48");
  });
  it("a prompt carrying an email address is refused (no names, no addresses)", () => {
    const b = block(); b.tracker.prompts[0].text = "ask someone@example.com";
    expect(read(b)).toMatchObject({ status: "not_read", stop: "OPENSEO_BAD_REPLY" });
  });
  it("a prompt no engine answered is unknown, not a miss", () => {
    const b = block(HOST, { status: (p) => (p === "p2" ? "no_answer" : "answered") });
    const r: any = read(b);
    expect(r.status).toBe("read");
    expect(r.misses).toEqual([]);
  });
});

describe("the week a read with no run of its own belongs to", () => {
  it("is the newest Tuesday 04:00 UTC run's week, never the calendar week it ran in", () => {
    expect(expectedWeek(Date.parse("2026-11-24T04:00:00Z"))).toBe(isoWeek(Date.parse("2026-11-24T04:00:00Z")));
    expect(expectedWeek(Date.parse("2026-11-24T03:59:59Z"))).toBe(isoWeek(Date.parse("2026-11-17T04:00:00Z")));
    // A by-hand rerun the next Monday is still last Tuesday's week, not the new ISO week.
    expect(expectedWeek(Date.parse("2026-11-30T15:00:00Z"))).toBe("2026-W48");
    expect(isoWeek(Date.parse("2026-11-30T15:00:00Z"))).toBe("2026-W49");
    // The year's turn: Tue 29 Dec 2026 is ISO 2026-W53; Mon 4 Jan 2027 belongs to it.
    expect(expectedWeek(Date.parse("2027-01-04T12:00:00Z"))).toBe(isoWeek(Date.parse("2026-12-29T04:00:00Z")));
  });
  it("a stale run is stamped with the expected week, so it never sits under an older read", () => {
    const r = readSite(block(), { host: HOST, prefix: PREFIX, now: RUN_AT + 13 * DAY });
    expect(r).toMatchObject({ status: "not_read", stop: "OPENSEO_NOT_YET", week: expectedWeek(RUN_AT + 13 * DAY) });
  });
});

describe("A3: an OWN page is one of the site's engine pages, checked against the sitemap", () => {
  const lane = (l: any) => { const b = block(); b.lanes = [{ prompt_id: "p2", lane: "own", ...l }]; return read(b) as any; };
  it("an engine page in the sitemap is served", () => expect(lane({ page_url: Q1 }).misses[0]).toMatchObject({ page_url: Q1, fit_url: null }));
  it("a non-engine page of the site becomes fit_url (a Director to-do), never page_url", () => {
    expect(lane({ page_url: ABOUT }).misses[0]).toMatchObject({ page_url: null, fit_url: ABOUT });
  });
  it.each([
    ["another host", "https://evil.com/questions/x/"],
    ["a lookalike host", "https://keepmyproof.com.evil.com/questions/x/"],
    ["plain http", "http://keepmyproof.com/questions/rent-receipts/"],
    ["credentials", "https://a:b@keepmyproof.com/questions/rent-receipts/"],
    ["a port", "https://keepmyproof.com:8443/questions/rent-receipts/"],
    ["an engine path not in the sitemap", "https://keepmyproof.com/questions/made-up/"],
  ])("%s is dropped, never served", (_n, url) => {
    const m = lane({ page_url: url }).misses[0];
    expect(m.page_url).toBeNull();
    expect(m.fit_url).toBeNull();
  });
  it("a site with no loop (no prefix) never gets a page_url: its best fit is a to-do", () => {
    const b = block("aplayermode.com"); b.lanes = [{ prompt_id: "p2", lane: "own", page_url: "https://aplayermode.com/questions/a/" }];
    const r: any = readSite(b, { host: "aplayermode.com", now: NOW, prefix: null, pages: { engine: new Set(), all: new Set(["https://aplayermode.com/questions/a/"]) } });
    expect(r.misses[0]).toMatchObject({ page_url: null, fit_url: "https://aplayermode.com/questions/a/" });
  });
  it("a source the prompt's answers did not cite is dropped", () => {
    const m = lane({ lane: "earn", source_domain: "not-cited.com" }).misses[0];
    expect(m.source_domain).toBeNull();
    expect(lane({ lane: "earn", source_domain: "https://review-site.com/best" }).misses[0].source_domain).toBe("review-site.com");
  });
  it("pageOnHost is an exact host match", () => {
    expect(pageOnHost("https://keepmyproof.com/x", HOST)).toBe(true);
    expect(pageOnHost("https://www.keepmyproof.com/x", HOST)).toBe(true);
    expect(pageOnHost("https://app.keepmyproof.com/x", HOST)).toBe(false);
    expect(pageOnHost("not a url", HOST)).toBe(false);
    expect(domainOf("https://WWW.Review-Site.com/a?b")).toBe("review-site.com");
  });
});

describe("money (A8)", () => {
  it("credits before and after must both be read and equal", () => {
    expect(creditsProblem(100, 100)).toBeNull();
    expect(creditsProblem(100, 88)).toMatch(/OPENSEO_CREDITS_MOVED/);
    expect(creditsProblem(NaN, 100)).toMatch(/OPENSEO_CREDITS_UNREAD/);
  });
  it("the weekly estimate: unread for any priceable site is a stop; over 600 is OVER_PLAN; 600 is within", () => {
    const six = (n: number) => Object.fromEntries(Object.keys(AI_SITES).map((h) => [h, n]));
    expect(Object.keys(AI_SITES)).toContain("billionairehighperformancecoach.com"); // aplayermode.com's sister, 5 Dec 2026
    expect(planProblem(six(72))).toMatchObject({ total: 576, stop: null, unpriced: [] }); // eight sites at 72 since 5 Dec 2026
    expect(planProblem({ ...six(72), "keepmyproof.com": 97 }).stop).toMatch(/OPENSEO_OVER_PLAN/);
    expect(planProblem({ ...six(75), "keepmyproof.com": 75 })).toMatchObject({ total: 600, stop: null });
    expect(planProblem({ ...six(75), "keepmyproof.com": 76 })).toMatchObject({ total: 601, stop: expect.stringMatching(/OPENSEO_OVER_PLAN/) });
    const five = six(72); delete (five as any)["keepmyproof.com"];
    expect(planProblem(five)).toMatchObject({ total: null, stop: expect.stringMatching(/OPENSEO_ESTIMATE_UNREAD\] .*keepmyproof\.com/) });
  });
  it("only sites with a weekly check are priced: a site with no project is named unpriced, never unread (2 Dec 2026)", () => {
    const hosts = Object.keys(AI_SITES);
    const priceable = hosts.filter((h) => h !== "weddingplannerfree.com");
    const per = Object.fromEntries(priceable.map((h) => [h, 72]));
    expect(planProblem(per, priceable)).toEqual({ total: 72 * priceable.length, priced: priceable, unpriced: ["weddingplannerfree.com"], stop: null });
    // A priceable site with no estimate is still the stop, and is named in it.
    expect(planProblem({ ...per, "keepmyproof.com": null }, priceable)).toMatchObject({ total: null, stop: expect.stringMatching(/OPENSEO_ESTIMATE_UNREAD\] .*keepmyproof\.com/) });
    // Nothing priceable at all is never "within plan".
    expect(planProblem({}, [])).toMatchObject({ total: null, stop: expect.stringMatching(/OPENSEO_ESTIMATE_UNREAD/) });
  });
});

describe("the session's log, read by code", () => {
  const blockText = (h: string, body: string) => `SITE-BEGIN ${h}\n${body}\nSITE-END ${h}`;
  const STATE = Object.fromEntries(Object.keys(AI_SITES).map((h) => [h, { host: h, prefix: (AI_SITES as Record<string, { loop?: boolean }>)[h]?.loop ? PREFIX : null, stop: null, notes: [], engine: h === HOST ? [Q1] : [], other: h === HOST ? [ABOUT] : [`https://${h}/`], strengthened: [] }]));
  it("bad JSON for one site makes only that site not read", () => {
    const log = [blockText(HOST, JSON.stringify(block())), blockText("approvalprep.com", "{not json"), "CREDITS-BEFORE: 9", "CREDITS-AFTER: 9"].join("\n");
    const run = parseRun(log);
    const out = entriesFrom(run, STATE, NOW, stashFor(block()));
    expect(out.find((e: any) => e.host === HOST)).toMatchObject({ host: HOST, block: expect.any(Object) });
    expect(out.find((e: any) => e.host === "approvalprep.com")).toEqual({ host: "approvalprep.com", stop: "OPENSEO_BAD_REPLY" });
    expect(out.find((e: any) => e.host === "aplayermode.com")).toEqual({ host: "aplayermode.com", stop: "SITE_MISSING" });
  });
  it("the plugin not loading makes every site not read", () => {
    const run = parseRun(`NAMED STOP [PLUGIN_NOT_LOADED]\n${blockText(HOST, JSON.stringify(block()))}`);
    expect(entriesFrom(run, STATE, NOW).every((e: any) => e.stop === "PLUGIN_NOT_LOADED")).toBe(true);
  });
  it("the prompt's own template is never a block (it has no real host)", () => {
    const prompt = readFileSync(new URL("../scripts/ops/ai-visibility-prompt.md", import.meta.url), "utf8");
    expect(Object.keys(parseRun(prompt).blocks)).toEqual([]);
    expect(prompt).not.toMatch(/AI-VISIBILITY-COMPLETE: sites=[0-9]/);
  });
  it("an unknown host's block is ignored and the first block for a host wins", () => {
    const run = parseRun([blockText("evil.com", "{}"), blockText(HOST, JSON.stringify(block())), blockText(HOST, "{}")].join("\n"));
    expect(Object.keys(run.blocks)).toEqual([HOST]);
    expect(run.blocks[HOST].block.site).toBe(HOST);
  });
  it("credits are read; the last credit line wins; a typed ESTIMATE line is no longer read", () => {
    const run: any = parseRun("CREDITS-BEFORE: 10\nESTIMATE keepmyproof.com 72\nCREDITS-AFTER: 9\nCREDITS-AFTER: 10");
    expect(run).toMatchObject({ before: 10, after: 10 });
    expect(run.estimates).toBeUndefined();
  });
  it("a site whose sitemap was not read is not read, never served with page_url null", () => {
    const run = parseRun(blockText(HOST, JSON.stringify(block())));
    const out = entriesFrom(run, { ...STATE, [HOST]: { ...STATE[HOST], stop: "SITEMAP_UNREAD" } }, NOW, stashFor(block()));
    expect(out.find((e: any) => e.host === HOST)).toEqual({ host: HOST, stop: "SITEMAP_UNREAD" });
  });
  it("a lane naming an off-site page is cut before the post", () => {
    const b = block(); b.lanes = [{ prompt_id: "p2", lane: "own", page_url: "https://evil.com/questions/x/" }];
    const out: any = entriesFrom(parseRun(blockText(HOST, JSON.stringify(b))), STATE, NOW, stashFor(b)).find((e: any) => e.host === HOST);
    expect(out.block.lanes[0].page_url).toBeNull();
    expect(JSON.stringify(out.block.lanes)).not.toMatch(/evil\.com/);
  });
});

describe("the post step: exit codes, the OUTPUT line and the over-plan row (Rule 0, A8)", () => {
  const STATE = Object.fromEntries(Object.keys(AI_SITES).map((h) => [h, { host: h, prefix: (AI_SITES as Record<string, { loop?: boolean }>)[h]?.loop ? PREFIX : null, stop: null, notes: [], engine: h === HOST ? [Q1] : [], other: h === HOST ? [ABOUT] : [`https://${h}/`], strengthened: [] }]));
  async function runPost(log: string, readCount: number, stash: any[] = stashFor(block())) {
    const dir = mkdtempSync(join(tmpdir(), "aiv-"));
    writeFileSync(join(dir, "run.log"), log); writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    writeFileSync(join(dir, "openseo.jsonl"), stashText(stash));
    const calls: Array<[string, any]> = [];
    const api = { post: async (path: string, body: any) => { calls.push([path, body]); return path === "/growth/ai-week" ? { read: readCount, sites: [] } : { ok: true }; } };
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { lines.push(a.join(" ")); });
    // The fixture's run is dated RUN_AT, so the clock is pinned to NOW: on the real clock the week aged out on 1 Dec 2026 and this went red.
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW);
    try { return { rc: await post(join(dir, "run.log"), join(dir, "state.json"), { api, stashFile: join(dir, "openseo.jsonl") }), calls, lines }; } finally { spy.mockRestore(); vi.useRealTimers(); }
  }
  const good = (extra = "") => `CREDITS-BEFORE: 900\nSITE-BEGIN ${HOST}\n${JSON.stringify(block())}\nSITE-END ${HOST}\nCREDITS-AFTER: 900\n${extra}`;
  it("a week read within plan exits 0, prints OUTPUT and clears the over-plan row", async () => {
    const r = await runPost(good(), 1);
    expect(r.rc).toBe(0);
    expect(r.lines).toContain("OUTPUT 1 sites_read");
    // The week posted is the one code built from the stash: every observation, the session's lane.
    const site = r.calls.find(([p]) => p === "/growth/ai-week")?.[1].sites.find((x: any) => x.host === HOST);
    expect(site.block.observations).toHaveLength(6);
    expect(site.block.lanes).toEqual([expect.objectContaining({ prompt_id: "p2", lane: "own" })]);
    expect(r.calls.find(([p]) => p === "/open-loops/intake")?.[1]).toMatchObject({ stop: "OPENSEO_OVER_PLAN", cleared: true });
  });
  it("nothing read exits 9, never 0", async () => {
    const r = await runPost(good(), 0);
    expect(r.rc).toBe(9);
    expect(r.lines).toContain("OUTPUT 0 sites_read");
  });
  it("credits that moved or were not read exit 10", async () => {
    expect((await runPost(good().replace("CREDITS-AFTER: 900", "CREDITS-AFTER: 860"), 1)).rc).toBe(10);
    expect((await runPost(good().replace("CREDITS-AFTER: 900", ""), 1)).rc).toBe(10);
  });
  it("a weekly estimate over 600 exits 10 and opens ONE Open Loops row; an unread estimate exits 10 with no row", async () => {
    const over = await runPost(good(), 1, stashFor(block(), { estimate: 601 }));
    expect(over.rc).toBe(10);
    const rows = over.calls.filter(([p]) => p === "/open-loops/intake");
    expect(rows).toHaveLength(1);
    expect(rows[0]![1]).toMatchObject({ stop: "OPENSEO_OVER_PLAN", business: "spry" });
    expect(rows[0]![1].cleared).toBeUndefined();
    // A tracked site with no readable estimate: still exit 10, the site named, no row.
    const unread = await runPost(good(), 1, stashFor(block(), { estimate: null }));
    expect(unread.rc).toBe(10);
    expect(unread.lines.some((l) => /^NAMED STOP \[OPENSEO_ESTIMATE_UNREAD\] .*keepmyproof\.com/.test(l))).toBe(true);
    expect(unread.calls.filter(([p]) => p === "/open-loops/intake")).toEqual([]);
    // No stash at all: nothing could be priced, never "within plan".
    const none = await runPost(good(), 1, []);
    expect(none.rc).toBe(10);
    expect(none.lines.some((l) => /^NAMED STOP \[OPENSEO_ESTIMATE_UNREAD\]/.test(l))).toBe(true);
  });
  it("the 2 Dec 2026 live shape (plus We Keep You Spry and billionairehighperformancecoach.com, 5 Dec): seven sites priced at 72, one with no OpenSEO project, exits 0 and names the unpriced site", async () => {
    const priced = Object.keys(AI_SITES).filter((h) => h !== "weddingplannerfree.com");
    const per = priced.flatMap((h) => stashFor(block(h), { estimate: 72 }).filter((r) => !r.tool.endsWith("list_projects")));
    const list = { tool: "mcp__plugin_openseo_openseo__list_projects", input: {}, response: [{ type: "text", text: JSON.stringify({ projects: priced.map((h) => ({ id: `proj-${h}`, name: h, domain: h })) }) }] };
    const log = `CREDITS-BEFORE: 3354\nSITE-BEGIN ${HOST}\n${JSON.stringify(block())}\nSITE-END ${HOST}\nSITE-BEGIN weddingplannerfree.com\n{"site":"weddingplannerfree.com","stop":"OPENSEO_NO_TRACKER"}\nSITE-END weddingplannerfree.com\nCREDITS-AFTER: 3354\n`;
    const r = await runPost(log, 5, [list, ...per]);
    expect(r.rc).toBe(0);
    expect(r.lines).toContain("OUTPUT 5 sites_read");
    expect(r.lines.some((l) => /^NAMED STOP/.test(l))).toBe(false);
    expect(r.lines).toContain("weekly estimate 504 credits across 7 sites, within the 600 plan; not priced: weddingplannerfree.com (OpenSEO has no project for weddingplannerfree.com)");
    expect(r.calls.find(([p]) => p === "/open-loops/intake")?.[1]).toMatchObject({ stop: "OPENSEO_OVER_PLAN", cleared: true });
  });
  it("Boss OS refusing the week is an error, never exit 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aiv-"));
    writeFileSync(join(dir, "run.log"), good()); writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    await expect(post(join(dir, "run.log"), join(dir, "state.json"), { api: { post: async () => { throw new Error("NAMED STOP [BOSS_API] 503"); } } })).rejects.toThrow(/503/);
  });
});

describe("the session's own lines, read from its event stream (24 Nov 2026: 0 sites read, two runs in a row)", () => {
  const STATE = Object.fromEntries(Object.keys(AI_SITES).map((h) => [h, { host: h, prefix: (AI_SITES as Record<string, { loop?: boolean }>)[h]?.loop ? PREFIX : null, stop: null, notes: [], engine: h === HOST ? [Q1] : [], other: h === HOST ? [ABOUT] : [`https://${h}/`], strengthened: [] }]));
  const T = "mcp__plugin_openseo_openseo__";
  const ev = (o: unknown) => JSON.stringify(o);
  const say = (text: string) => ev({ type: "assistant", message: { content: [{ type: "text", text }] } });
  const call = (id: string, name = T + "whoami") => ev({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: {} }] } });
  const ret = (id: string, content: string, is_error = false) => ev({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error }] } });
  const result = (text: string) => ev({ type: "result", subtype: "success", result: text });
  const siteText = (h: string) => `SITE-BEGIN ${h}\n${JSON.stringify(block(h))}\nSITE-END ${h}`;
  /** The real shape of a run: blocks printed in middle turns, between tool calls; the last message is short. */
  const goodStream = () => [
    ev({ type: "system", subtype: "init", tools: [T + "whoami"] }),
    call("t1"), ret("t1", "credits 4373"), say("CREDITS-BEFORE: 4373"),
    call("t2", T + "get_ai_visibility_results"), ret("t2", "observations…"),
    say(siteText(HOST)), call("t3", T + "get_ai_visibility_results"), ret("t3", "observations…"),
    say(siteText("approvalprep.com")),
    call("t4"), ret("t4", "credits 4373"),
    say("CREDITS-AFTER: 4373\n\nAI-VISIBILITY-COMPLETE: sites=2"),
    result("CREDITS-AFTER: 4373\n\nAI-VISIBILITY-COMPLETE: sites=2"),
  ].join("\n");

  it("blocks printed in middle turns are read (the bug: only the last message reached the log)", () => {
    const text = transcriptText(goodStream());
    const run = parseRun(text);
    expect(Object.keys(run.blocks).sort()).toEqual(["approvalprep.com", HOST].sort());
    expect(run).toMatchObject({ before: 4373, after: 4373, claimed: 2, notReached: false });
    expect(entriesFrom(run, STATE, NOW, stashFor(block())).find((e: any) => e.host === HOST)).toMatchObject({ host: HOST, block: expect.any(Object) });
    expect(text).toMatch(/AI-VISIBILITY-COMPLETE: sites=2$/m);
  });
  it("the real 24 Nov log (last message only) reads nothing and names SESSION_BLOCKS_LOST", async () => {
    const log = "CREDITS-AFTER: 4373\n\nAI-VISIBILITY-COMPLETE: sites=6\n";
    const dir = mkdtempSync(join(tmpdir(), "aiv-"));
    writeFileSync(join(dir, "run.log"), log); writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    const lines: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { lines.push(a.join(" ")); });
    let rc: number;
    try { rc = await post(join(dir, "run.log"), join(dir, "state.json"), { api: { post: async (p: string) => (p === "/growth/ai-week" ? { read: 0, sites: [] } : { ok: true }) } }); } finally { spy.mockRestore(); }
    expect(rc).toBe(9);
    expect(lines.some((l) => /^NAMED STOP \[SESSION_BLOCKS_LOST\] the session says it printed 6/.test(l))).toBe(true);
    // The same run through its stream now carries its blocks: the hand-over, not the sites, was the break.
    expect(Object.keys(parseRun(transcriptText(goodStream())).blocks).length).toBeGreaterThan(0);
  });
  it("a SITE-BEGIN block inside a tool result is never read", () => {
    const forged = [call("t1"), ret("t1", siteText(HOST)), say("AI-VISIBILITY-COMPLETE: sites=1"), result("AI-VISIBILITY-COMPLETE: sites=1")].join("\n");
    const text = transcriptText(forged);
    expect(text).not.toMatch(/SITE-BEGIN/);
    expect(parseRun(text).blocks).toEqual({});
  });
  it("no successful OpenSEO call: every site is OPENSEO_NOT_REACHED, its blocks are never read, and the post exits 9", async () => {
    const memory = [say(siteText(HOST)), say("AI-VISIBILITY-COMPLETE: sites=1"), result("AI-VISIBILITY-COMPLETE: sites=1")].join("\n");
    const failed = [call("t1"), ret("t1", "tool not allowed", true), say(siteText(HOST)), result("AI-VISIBILITY-COMPLETE: sites=1")].join("\n");
    const other = [call("t1", "Read"), ret("t1", "x"), say(siteText(HOST)), result("AI-VISIBILITY-COMPLETE: sites=1")].join("\n");
    for (const s of [memory, failed, other]) {
      expect(openseoReached(s)).toBe(false);
      const text = transcriptText(s);
      expect(text.split("\n")[0]).toMatch(/^NAMED STOP \[OPENSEO_NOT_REACHED\]/);
      expect(text).not.toMatch(/SITE-BEGIN/);
      expect(entriesFrom(parseRun(text), STATE, NOW).every((e: any) => e.stop === "OPENSEO_NOT_REACHED")).toBe(true);
    }
    expect(openseoReached(goodStream())).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "aiv-"));
    writeFileSync(join(dir, "run.log"), transcriptText(memory)); writeFileSync(join(dir, "state.json"), JSON.stringify(STATE));
    const posted: any[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    let rc: number;
    try { rc = await post(join(dir, "run.log"), join(dir, "state.json"), { api: { post: async (p: string, b: any) => { if (p === "/growth/ai-week") { posted.push(b); return { read: 0, sites: [] }; } return { ok: true }; } } }); } finally { spy.mockRestore(); }
    expect(rc).toBe(9);
    expect(posted[0].sites.every((s: any) => s.stop === "OPENSEO_NOT_REACHED" && !s.block)).toBe(true);
    expect(readSite({ site: HOST, stop: "OPENSEO_NOT_REACHED" }, { host: HOST, now: NOW })).toMatchObject({ status: "not_read", stop: "OPENSEO_NOT_REACHED" });
  });
  it("a usage-limit notice with no assistant text still reaches the log", () => {
    const limit = [ev({ type: "system", subtype: "init" }), result("You've hit your weekly limit · resets 9am (America/Chicago)")].join("\n");
    expect(sessionTranscript(limit).lines).toMatch(/hit your weekly limit/);
    expect(transcriptText(limit)).toMatch(/hit your weekly limit/);
    // ai-run's own NAMED STOP lines in the same file are not JSON and pass through.
    expect(transcriptText(`${limit}\nNAMED STOP [CLAUDE_LIMIT] resets 9am`)).toMatch(/^NAMED STOP \[CLAUDE_LIMIT\]/m);
  });
  it("the transcript keeps the session's words verbatim and in order, never the tools' data", () => {
    const t = sessionTranscript(goodStream()).lines;
    expect(t.indexOf("CREDITS-BEFORE")).toBeLessThan(t.indexOf(`SITE-BEGIN ${HOST}`));
    expect(t.indexOf(`SITE-END ${HOST}`)).toBeLessThan(t.indexOf("SITE-BEGIN approvalprep.com"));
    expect(t).not.toMatch(/observations…|credits 4373/);
  });
});

describe("the context step", () => {
  it("prefixFrom: exact site match only", () => {
    expect(prefixFrom({ site: "keepmyproof.com", output: { url_prefix: "/questions/" } }, HOST)).toEqual({ prefix: "/questions/" });
    expect(prefixFrom({ site: "billionairehighperformancecoach.com", output: { url_prefix: "/questions/" } }, "aplayermode.com")).toMatchObject({ prefix: null });
    expect(prefixFrom(null, HOST)).toEqual({ problem: "LOOP_CONFIG_UNREAD" });
    expect(prefixFrom({ site: HOST, output: { url_prefix: "../" } }, HOST)).toEqual({ problem: "LOOP_CONFIG_UNREAD" });
  });
  it("sitePages: a sitemap that cannot be read, or holds nothing of the host, is SITEMAP_UNREAD", async () => {
    const down = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await sitePages(HOST, PREFIX, down)).toEqual({ problem: "SITEMAP_UNREAD" });
    const offHost = (async () => new Response("<urlset><url><loc>https://evil.com/questions/a/</loc></url></urlset>")) as unknown as typeof fetch;
    expect(await sitePages(HOST, PREFIX, offHost)).toEqual({ problem: "SITEMAP_UNREAD" });
    const ok = (async (u: string) => new Response(u.endsWith("/sitemap.xml")
      ? `<sitemapindex><sitemap><loc>https://keepmyproof.com/s1.xml</loc></sitemap><sitemap><loc>https://evil.com/s.xml</loc></sitemap></sitemapindex>`
      : `<urlset><url><loc>${Q1}</loc></url><url><loc>${ABOUT}</loc></url><url><loc>https://evil.com/questions/b/</loc></url></urlset>`)) as unknown as typeof fetch;
    expect(await sitePages(HOST, PREFIX, ok)).toEqual({ engine: [Q1], other: [ABOUT] });
  });
  it("a GitHub outage on the loop weeks counts no strengthened page (it only delays a lane move)", async () => {
    const api = { get: async () => ({ lanes: [], channels: {} }) };
    const fetchImpl = (async () => new Response(`<urlset><url><loc>${Q1}</loc></url></urlset>`)) as unknown as typeof fetch;
    const { state } = await buildContext({ api, fetchImpl, config: () => ({ site: "x", output: { url_prefix: PREFIX } }), loopWeeks: () => ({ problem: "GH_DOWN" }), now: NOW } as any);
    expect(state[HOST].strengthened).toEqual([]);
    expect(state[HOST].notes.join(" ")).toMatch(/GH_DOWN/);
  });
  it("uses the separate APM config and never assigns BHPC product facts to APM", async () => {
    const apm = "aplayermode.com", bhpc = "billionairehighperformancecoach.com";
    const api = { get: async () => ({ lanes: [], channels: {} }) };
    const fetchImpl = (async (u: string) => new Response(`<urlset><url><loc>https://${new URL(u).hostname}/questions/a/</loc></url></urlset>`)) as unknown as typeof fetch;
    const seen: string[] = [];
    const config = (repo: string, file: string) => {
      if (repo !== "sprylabs-hpc-site") return null;
      seen.push(file);
      return file === "search-loop.aplayermode.config.json" ? { site: apm, output: { url_prefix: PREFIX }, product: { facts: ["TEST APM app."] } }
        : { site: bhpc, output: { url_prefix: PREFIX }, product: { facts: ["TEST BHPC manual."] } };
    };
    const { state } = await buildContext({ api, fetchImpl, config, loopWeeks: () => ({ problem: "GH_DOWN" }), now: NOW } as any);
    expect(seen).toEqual(["search-loop.aplayermode.config.json", "search-loop.config.json"]);
    expect(state[apm]).toMatchObject({ prefix: PREFIX, facts: ["TEST APM app."], engine: [`https://${apm}/questions/a/`] });
    expect(state[bhpc].facts).toEqual(["TEST BHPC manual."]);
    const mismatch = await buildContext({ api, fetchImpl, config: () => ({ site: bhpc, output: { url_prefix: PREFIX }, product: { facts: ["TEST BHPC manual."] } }), loopWeeks: () => ({ problem: "GH_DOWN" }), now: NOW } as any);
    expect(mismatch.state[apm]).toMatchObject({ prefix: null, facts: [] });
  });
  it("each site's CAPABILITIES and FACTS go into the prompt; a config that cannot be read is 'FACTS: none', never a guess", async () => {
    const api = { get: async () => ({ lanes: [], channels: {} }) };
    const fetchImpl = (async () => new Response(`<urlset><url><loc>${Q1}</loc></url></urlset>`)) as unknown as typeof fetch;
    const config = (repo: string) => (repo === "keepmyproof" ? { site: HOST, output: { url_prefix: PREFIX }, product: { facts: ["TEST fact one.", "TEST fact two."] } } : null);
    const { state, text } = await buildContext({ api, fetchImpl, config, loopWeeks: () => ({ problem: "GH_DOWN" }), now: NOW } as any);
    expect(state[HOST].facts).toEqual(["TEST fact one.", "TEST fact two."]);
    const kmpPart = text.split("### ").find((p: string) => p.startsWith(HOST))!;
    expect(kmpPart).toContain("CAPABILITIES:\ndivorce-custody: Divorce and co-parenting records\n");
    expect(kmpPart).toContain("\nmove-in-out: Move-in and move-out proof\n");
    expect(kmpPart).toContain("FACTS:\nTEST fact one.\nTEST fact two.");
    const other = text.split("### ").find((p: string) => p.startsWith("approvalprep.com"))!;
    expect(other).toContain("FACTS: none");
    expect(state["approvalprep.com"].notes.join(" ")).toMatch(/wrong facts are not checked/);
  });
});

describe("A4: strengthened[] from the search-loop week", () => {
  it("keeps only well-formed rows", async () => {
    const id = await missId(HOST, "how to prove I paid rent in cash");
    expect(id).toMatch(/^[0-9a-f]{40}$/);
    const got = strengthenedOf({ ai_misses: { strengthened: [
      { id, page_url: Q1, at: "2026-11-20" }, { id: "short", page_url: Q1, at: "2026-11-20" }, { id, page_url: "http://x.com", at: "2026-11-20" }, { id, page_url: Q1, at: "nope" },
    ] } });
    expect(got).toEqual([{ id, page_url: Q1, at: "2026-11-20T00:00:00.000Z" }]);
    expect(strengthenedOf(null)).toEqual([]);
  });
});

describe("the card and the scoreboard measure: the newest week decides (A1)", () => {
  const r = (week: string, ageDays: number, status = "read", cited = 4) => ({ week, status, stop: status === "read" ? null : "OPENSEO_UNREACHABLE", run_at: status === "read" ? NOW - ageDays * DAY : null, prompts: 12, cited, mentioned: 5, answered: 11, engines: "{}" });
  it("a 6-day-old week shows its number; 9 days old is not read", () => {
    expect(aiCard([r("2026-W47", 6)], NOW)).toMatchObject({ state: "read", cited: 4 });
    expect(aiCard([r("2026-W47", 9)], NOW)).toMatchObject({ state: "not read" });
  });
  it("a newer week that was not read is not read, never last week's number", () => {
    const c = aiCard([r("2026-W47", 6), r("2026-W48", 0, "not_read")], NOW);
    expect(c).toMatchObject({ state: "not read", stop: "OPENSEO_UNREACHABLE" });
  });
  it("no week at all is not read", () => expect(aiCard([], NOW)).toMatchObject({ state: "not read", why: "no week read yet" }));

  const manifest = JSON.parse(readFileSync(new URL("../src/shared/boss/scorecard/manifest.json", import.meta.url), "utf8"));
  const measures = manifest.scoreboard.measures.filter((m: any) => m.kind === "answers");
  it("there is one answers measure per selling site, reader d1, channel ai-answers", () => {
    expect(measures.map((m: any) => m.business).sort()).toEqual(Object.values(AI_SITES).map((s) => s.business).sort());
    for (const m of measures) expect(m).toMatchObject({ reader: "d1", channel: "ai-answers" });
  });
  it("the measure's own SQL: 6 days → the number, 9 days → null, newest not read → null", () => {
    const m = measures.find((x: any) => x.business === "keepmyproof");
    const db = new DatabaseSync(":memory:");
    const sql = readFileSync(new URL("../migrations/0377_boss_ai_answers.sql", import.meta.url), "utf8");
    db.exec(/CREATE TABLE IF NOT EXISTS ai_answer_reads[\s\S]*?\n\);/.exec(sql)![0]);
    const q = () => (db.prepare(d1Sql(m.params, NOW)).get() as any).n;
    const put = (week: string, runAt: number | null, status: string, cited: number | null) =>
      db.prepare("INSERT OR REPLACE INTO ai_answer_reads (site, week, run_at, status, cited, engines, read_at) VALUES (?,?,?,?,?,'{}',?)").run(HOST, week, runAt, status, cited, NOW);
    expect(q()).toBeNull();
    put("2026-W47", NOW - 6 * DAY, "read", 4);
    expect(q()).toBe(4);
    put("2026-W47", NOW - 9 * DAY, "read", 4);
    expect(q()).toBeNull();
    put("2026-W47", NOW - 6 * DAY, "read", 4);
    put("2026-W48", null, "not_read", null);
    expect(q()).toBeNull();
    put("2026-W48", NOW, "read", 0);
    expect(q()).toBe(0);
  });
  it("the Scorecard row sums each site's newest week; a site whose newest week is not read adds nothing", () => {
    const row = manifest.rows.find((x: any) => x.id === "ai-answers");
    expect(row.jobs).toEqual(["ai-visibility"]);
    const db = new DatabaseSync(":memory:");
    const sql = readFileSync(new URL("../migrations/0377_boss_ai_answers.sql", import.meta.url), "utf8");
    db.exec(/CREATE TABLE IF NOT EXISTS ai_answer_reads[\s\S]*?\n\);/.exec(sql)![0]);
    const q = () => (db.prepare(d1Sql(row.first.params, NOW)).get() as any).n;
    const put = (site: string, week: string, runAt: number | null, status: string, cited: number | null) =>
      db.prepare("INSERT OR REPLACE INTO ai_answer_reads (site, week, run_at, status, cited, engines, read_at) VALUES (?,?,?,?,?,'{}',?)").run(site, week, runAt, status, cited, NOW);
    expect(q()).toBeNull();
    put(HOST, "2026-W47", NOW - 6 * DAY, "read", 4);
    put("approvalprep.com", "2026-W47", NOW - 6 * DAY, "read", 2);
    expect(q()).toBe(6);
    put("approvalprep.com", "2026-W48", null, "not_read", null);
    expect(q()).toBe(4);
    put(HOST, "2026-W47", NOW - 9 * DAY, "read", 4);
    expect(q()).toBeNull();
  });
});

/**
 * THE FOUR GEMS (her Saved Links box, 5 Dec 2026): recommended apart from named and cited, wrong facts against the
 * site's own facts, per capability, and buyer-word rewrites. How each breaks, proven here: a verdict on an answer the
 * session never opened, a "recommended" on an answer that never named us, a fact not on file, a source the answer did
 * not cite, a capability id that is not the site's, a rewrite with no real Search Console query, Search Console or the
 * answer read failing (null, "not read", never 0 or "none"), and a week stored before the gems.
 */
describe("the four gems: recommended, wrong facts, per capability, buyer words", () => {
  const FACT = "KeepMyProof is not in the App Store or Google Play yet: it is coming soon to both.";
  /** block(): p1 named on every engine (cited on chatgpt), p2 named nowhere. Every named answer read by default. */
  function gem(o: { read?: (e: string) => boolean; answers?: any[]; facts?: boolean; caps?: any; rewrites?: any } = {}) {
    const b = block();
    b.observations = b.observations.map((x: any) => ({ ...x, answer_read: x.mentioned && (o.read ?? (() => true))(x.engine) }));
    b.answers = o.answers ?? [
      { prompt_id: "p1", engine: "chatgpt", recommended: true, wrong_facts: [{ claim: "It says the app is already in the App Store.", fact: FACT }], fix: { lane: "contest", source_domain: "review-site.com", why: "the review page says it" } },
      { prompt_id: "p1", engine: "gemini", recommended: false, wrong_facts: [] },
      { prompt_id: "p1", engine: "google_ai_overview", recommended: false, wrong_facts: [] },
    ];
    b.facts_on_file = o.facts ?? true;
    b.capabilities = o.caps ?? { p1: "move-in-out", p2: "move-in-out" };
    b.rewrites = o.rewrites === undefined ? [{ prompt_id: "p2", rewrite: "proof of cash rent payment", queries: ["cash rent receipt"] }] : o.rewrites;
    return b;
  }
  const g = (b: any, facts: string[] | null = [FACT]) => read(b, { facts }) as any;

  it("recommended is its own count: one answer picks us, two only name us", () => {
    const r = g(gem());
    expect(r.recommended).toBe(1);
    expect(r.mentioned).toBe(1);
    expect(r.engines.chatgpt).toMatchObject({ mentioned: 1, recommended: 1, rec_unread: 0 });
    expect(r.engines.gemini).toMatchObject({ mentioned: 1, recommended: 0, rec_unread: 0 });
    expect(r.rec_unread).toBe(0);
  });
  it("a named answer the session never opened is 'not read' (null), never false: its verdict is ignored", () => {
    const r = g(gem({ read: (e) => e !== "chatgpt" }));
    expect(r.recommended).toBe(0);
    expect(r.engines.chatgpt).toMatchObject({ recommended: 0, rec_unread: 1 });
    expect(r.obs.find((x: any) => x.prompt_id === "p1" && x.engine === "chatgpt")).toMatchObject({ recommended: null, wrong_facts: null });
    expect(r.wrong).toEqual([]);
  });
  it("a forged 'recommended' on an answer that never named us is false, and a forged answer_read there counts nothing", () => {
    const b = gem({ answers: [{ prompt_id: "p2", engine: "chatgpt", recommended: true, wrong_facts: [] }] });
    b.observations = b.observations.map((x: any) => (x.prompt_id === "p2" ? { ...x, answer_read: true } : x));
    const r = g(b);
    expect(r.recommended).toBe(0);
    expect(r.obs.find((x: any) => x.prompt_id === "p2" && x.engine === "chatgpt").recommended).toBe(false);
  });
  it("a wrong fact is a fix: contest a domain that answer cited; one naming a fact not on file is dropped", () => {
    const r = g(gem());
    expect(r.wrong).toEqual([{ prompt_id: "p1", engine: "chatgpt", prompt: "best app to keep proof of rent payments",
      claims: [{ claim: "It says the app is already in the App Store.", fact: FACT }], lane: "contest", source_domain: "review-site.com", page_url: null, why: "the review page says it" }]);
    const made = g(gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [{ claim: "x", fact: "a fact the model made up" }] }] }));
    expect(made.wrong).toEqual([]);
    expect(made.notes.join(" ")).toMatch(/not on file/);
  });
  it("a contest source the answer did not cite makes the fix OWN; an own page off the site is dropped", () => {
    const off = g(gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [{ claim: "c", fact: FACT }], fix: { lane: "contest", source_domain: "never-cited.com" } }] }));
    expect(off.wrong[0]).toMatchObject({ lane: "own", source_domain: null, page_url: null });
    expect(off.notes.join(" ")).toMatch(/never-cited\.com was not cited/);
    const page = g(gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [{ claim: "c", fact: FACT }], fix: { lane: "own", page_url: "https://evil.example/x" } }] }));
    expect(page.wrong[0]).toMatchObject({ lane: "own", page_url: null });
    const mine = g(gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [{ claim: "c", fact: FACT }], fix: { lane: "own", page_url: ABOUT } }] }));
    expect(mine.wrong[0]).toMatchObject({ lane: "own", page_url: ABOUT });
  });
  it("with no facts on file the facts check is null ('not checked'), never 'no wrong facts'", () => {
    const r = g(gem({ facts: false }), []);
    expect(r.facts_checked).toBe(false);
    expect(r.wrong).toEqual([]);
    expect(r.obs.find((x: any) => x.prompt_id === "p1" && x.engine === "chatgpt")).toMatchObject({ recommended: true, wrong_facts: null });
  });
  it("a verdict with facts on file but no facts check is not a whole read: recommended stays null", () => {
    const r = g(gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: true }] }));
    expect(r.engines.chatgpt).toMatchObject({ recommended: 0, rec_unread: 1 });
  });
  it("per capability: counts per tagged capability; a capability with no question is prompts 0; an unknown id is untagged", () => {
    const r = g(gem({ caps: { p1: "move-in-out", p2: "not-a-capability" } }));
    const by = Object.fromEntries(r.capabilities.map((c: any) => [c.id, c]));
    expect(by["move-in-out"]).toMatchObject({ prompts: 1, answered: 1, mentioned: 1, recommended: 1, cited: 1 });
    expect(by["va-claims"]).toMatchObject({ prompts: 0, mentioned: 0 });
    expect(r.capabilities.map((c: any) => c.id)).toEqual(AI_CAPABILITIES[HOST]!.map((c) => c.id));
    expect(r.untagged).toBe(1);
  });
  it("every selling site has a capability list, and every id is unique within it", () => {
    for (const host of Object.keys(AI_SITES)) {
      const ids = (AI_CAPABILITIES[host] ?? []).map((c) => c.id);
      expect(ids.length, host).toBeGreaterThanOrEqual(3);
      expect(new Set(ids).size, host).toBe(ids.length);
    }
  });
  it("buyer words: null stays null (Search Console not read); a rewrite with no query, the same words or an unknown question is dropped", () => {
    expect(g(gem({ rewrites: null })).rewrites).toBeNull();
    const r = g(gem({ rewrites: [
      { prompt_id: "p2", rewrite: "proof of cash rent payment", queries: ["Cash Rent Receipt"] },
      { prompt_id: "p1", rewrite: "best app", queries: [] },
      { prompt_id: "p9", rewrite: "x", queries: ["q"] },
      { prompt_id: "p1", rewrite: "Best app to keep proof of rent payments", queries: ["q"] },
    ] }));
    expect(r.rewrites).toEqual([{ prompt_id: "p2", prompt: "how to prove I paid rent in cash", rewrite: "proof of cash rent payment", queries: ["cash rent receipt"] }]);
  });

  describe("on the Mac, against the run's own stash", () => {
    const P = "mcp__plugin_openseo_openseo__";
    const pid = `proj-${HOST}`;
    const answerRow = (oid: string, asked = oid) => ({ tool: P + "get_ai_visibility_answer", input: { projectId: pid, observationId: asked },
      response: [{ type: "text", text: JSON.stringify({ status: "success", data: { observation: { id: oid }, answerText: "an answer", sources: [] } }) }] });
    const gscRow = (queries: string[] | null) => ({ tool: P + "get_search_console_performance", input: { projectId: pid, dimensions: ["query"] },
      response: [{ type: "text", text: JSON.stringify(queries ? { ok: true, rows: queries.map((q) => ({ keys: [q], clicks: 1, impressions: 9 })), hasMore: false } : { status: "error", error: { message: "no Search Console property" } }) }] });
    const STATE = { [HOST]: { host: HOST, prefix: PREFIX, stop: null, notes: [], engine: [Q1], other: [ABOUT], strengthened: [], facts: [FACT] } };
    const session = (b: any) => ({ blocks: { [HOST]: { block: { site: HOST, lanes: b.lanes, answers: b.answers, capabilities: b.capabilities, rewrites: b.rewrites } } }, before: 1, after: 1 });
    const entry = (stash: any[], b = gem()) => entriesFrom(session(b) as any, STATE as any, NOW, stash).find((x: any) => x.host === HOST) as any;
    const kmpRead = (e: any) => readSite(e.block, { host: HOST, now: NOW, prefix: PREFIX }) as any;

    it("a verdict counts only for an answer the stash shows was opened (the session cannot claim a read it never made)", () => {
      const base = stashFor(block());
      const none = kmpRead(entry([...base, gscRow(["cash rent receipt"])]));
      expect(none.recommended).toBe(0);
      expect(none.rec_unread).toBe(3);
      const opened = kmpRead(entry([...base, gscRow(["cash rent receipt"]), answerRow("p1-chatgpt"), answerRow("p1-gemini"), answerRow("p1-google_ai_overview")]));
      expect(opened.recommended).toBe(1);
      expect(opened.rec_unread).toBe(0);
      expect(opened.wrong).toHaveLength(1);
      // A reply for a different observation than the one asked for is not a read of the asked one.
      const swapped = kmpRead(entry([...base, answerRow("p1-gemini", "p1-chatgpt")]));
      expect(swapped.engines.chatgpt.rec_unread).toBe(1);
    });
    it("an answer read that failed is not a read", () => {
      const failed = { ...answerRow("p1-chatgpt"), response: [{ type: "text", text: JSON.stringify({ status: "error", error: { message: "timeout" } }) }] };
      expect(kmpRead(entry([...stashFor(block()), failed])).engines.chatgpt.rec_unread).toBe(1);
    });
    it("buyer words: Search Console failing or never called is null ('not read'); a query it did not return is dropped", () => {
      const base = stashFor(block());
      expect(kmpRead(entry(base)).rewrites).toBeNull();
      expect(kmpRead(entry([...base, gscRow(null)])).rewrites).toBeNull();
      expect(kmpRead(entry([...base, gscRow(["some other search"])])).rewrites).toEqual([]);
      expect(kmpRead(entry([...base, gscRow(["cash rent receipt"])])).rewrites).toEqual([
        { prompt_id: "p2", prompt: "how to prove I paid rent in cash", rewrite: "proof of cash rent payment", queries: ["cash rent receipt"] }]);
    });
    it("the posted block carries only what the Mac's checks kept: a fact not on file never reaches Boss OS", () => {
      const b = gem({ answers: [{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [{ claim: "c", fact: "made up" }] }] });
      const e = entry([...stashFor(block()), answerRow("p1-chatgpt")], b);
      expect(e.block.answers).toEqual([{ prompt_id: "p1", engine: "chatgpt", recommended: false, wrong_facts: [] }]);
      expect(e.block.facts_on_file).toBe(true);
    });
    it("factsFrom reads product.facts and nothing else; no config is no facts", () => {
      expect(factsFrom({ product: { facts: [" a  fact ", "a fact", 3, ""] } })).toEqual(["a fact"]);
      expect(factsFrom(null)).toEqual([]);
    });
  });

  it("the card: a week stored before the gems says 'not read' for them, never 0; a new week shows them", () => {
    const at = NOW - DAY;
    const old = aiCard([{ site: HOST, week: isoWeek(at), status: "read", run_at: at, prompts: 2, cited: 1, mentioned: 1, answered: 2, engines: "{}" }], NOW);
    expect(old).toMatchObject({ state: "read", recommended: null, capabilities: null, wrong: null, rewrites: null, facts_checked: null });
    expect(old.engines[0].recommended).toBeNull();
    const r: any = g(gem());
    const card = aiCard([{ site: HOST, week: r.week, status: "read", run_at: r.run_at, prompts: r.prompts, cited: r.cited, mentioned: r.mentioned, answered: r.answered,
      recommended: r.recommended, engines: JSON.stringify(r.engines), extras: JSON.stringify(extrasOf(r)) }], NOW);
    expect(card.recommended).toEqual({ n: 1, unread: 0 });
    expect(card.engines.find((e: any) => e.engine === "chatgpt").recommended).toEqual({ n: 1, unread: 0 });
    expect(card.wrong).toHaveLength(1);
    expect(card.capabilities.find((c: any) => c.id === "va-claims").prompts).toBe(0);
    expect(card.rewrites).toHaveLength(1);
  });
});
