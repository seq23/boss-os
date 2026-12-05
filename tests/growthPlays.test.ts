/**
 * THE PLAYS (5 Dec 2026, her ask: "where is the work flow ... what she will adj once data is in"). Each playbook's
 * `- plays:` field is the one live home for the workflow: channel | series | cadence | made by | judged on | status.
 * Behaviour, each proven negatively:
 *   - roster.mjs parsePlays reads the format (the brief's own example line exactly), continuation lines, and names
 *     every line it cannot read instead of guessing it into a play; a bad play line never stops Noelle's acts;
 *   - growth:check warns (never fails) when a focus business or A Player Mode has no plays, and fails a line that
 *     does not read;
 *   - applyPlays (Noelle's edit) changes only the plays field, needs a reason, refuses an empty list or a bad part;
 *   - the Growth card and the All plays view render the same parsed plays, focus three first, at phone width as cards.
 * Every brain here is an invented TEST copy: nothing real is in this public repo.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { parsePlays, parseRoster, mayAct, FOCUS, PLAY_STATUSES } from "../src/shared/boss/growth/roster.mjs";
import { growthCards, cardFor, applyPlays } from "../src/shared/boss/growth/cards.mjs";
import { checkPlaybooks, PLAYS_WANTED } from "../scripts/ops/growth-check.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
import { growthHomes } from "../src/shared/boss/growth/roster.mjs";
import { PlaysTable, AllPlays, playGroups, lastEditLine, growthCardHref, allPlaysHref } from "../src/client/boss/components/Plays";

const EG = `  - TikTok, Reels, Shorts | "Your AI coach picks up": 20s founder-problem clips, real Cindy on Tavus plus Flow b-roll | 3 a week | Flow + Tavus clips, posted by hand | follows, profile taps, app installs | next`;

describe("parsePlays reads the plays format", () => {
  it("reads the brief's example line exactly", () => {
    const r = parsePlays("", [EG]);
    expect(r.problems).toEqual([]);
    expect(r.plays).toEqual([{
      channel: "TikTok, Reels, Shorts", series: `"Your AI coach picks up": 20s founder-problem clips, real Cindy on Tavus plus Flow b-roll`,
      cadence: "3 a week", madeBy: "Flow + Tavus clips, posted by hand", judgedOn: "follows, profile taps, app installs", status: "next", statusNote: null,
    }]);
  });
  it("a deeper-indented line continues the play above it; a status may carry a note", () => {
    const r = parsePlays("none yet", ["  - Pinterest | TEST pins | 5 a day | pin feed job | saves,", "      outbound clicks | paused until Jan", "  - Search | TEST question pages | weekly | search loop | impressions | LIVE"]);
    expect(r.problems).toEqual([]);
    expect(r.plays.map((p) => [p.judgedOn, p.status, p.statusNote])).toEqual([["saves, outbound clicks", "paused", "until Jan"], ["impressions", "live", null]]);
  });
  it("names a line it cannot read and never guesses it into a play", () => {
    const r = parsePlays("", ["  - TikTok | TEST series | 3 a week | by hand | follows", "  - TikTok | | 3 a week | by hand | follows | live", "  - TikTok | TEST | 3 a week | by hand | follows | someday"]);
    expect(r.plays).toEqual([]);
    expect(r.problems).toHaveLength(3);
    expect(r.problems[0]).toMatch(/has 5 parts; a play has 6/);
    expect(r.problems[1]).toMatch(/has no series/);
    expect(r.problems[2]).toMatch(/status "someday"; it is one of live, next, testing, paused/);
  });
  it("nothing written is no plays, not a problem", () => {
    expect(parsePlays("", [])).toEqual({ plays: [], problems: [] });
    expect(parsePlays(undefined, undefined)).toEqual({ plays: [], problems: [] });
    expect(PLAY_STATUSES).toEqual(["live", "next", "testing", "paused"]);
  });
});

const entry = (label: string, key: string, plays: string[] | null, extra: string[] = []) => [
  `### ${label}`, `- key: ${key}`, `- strategy: TEST strategy`, `- customer: TEST customer`, `- offer: TEST offer`, `- channels: tiktok [reel] · search-pages [guide]`,
  `  - TEST channel note`, ...(plays ? ["- plays:", ...plays] : []), `- current bet: TEST bet`, `- good looks like: TEST good`, `- kill rule: TEST kill`,
  `- limits: R-AI-02`, `- season: none dated`, `- learned: newest first`, `- sequoia's notes: none yet`, `- languages: en`, `- paused: no`, ...extra, "",
].join("\n");

describe("the roster carries plays, and a bad play line never stops Noelle's acts", () => {
  it("parseRoster reads plays under the field, apart from problems", () => {
    const [e] = parseRoster(entry("TEST App", "test-app", [EG, "  - X | broken"]), "spry");
    expect(e!.plays).toHaveLength(1);
    expect(e!.playsWritten).toBe(true);
    expect(e!.playProblems).toEqual([expect.stringMatching(/^TEST App: the play "X \| broken" has 2 parts/)]);
    expect(e!.problems).toEqual([]);
    expect(mayAct([e!], { business: "test-app", channel: "tiktok", format: "reel" })).toEqual({ ok: true });
  });
  it("a missing plays field is allowed", () => {
    const [e] = parseRoster(entry("TEST App", "test-app", null), "spry");
    expect(e!.plays).toEqual([]);
    expect(e!.playsWritten).toBe(false);
    expect(e!.problems).toEqual([]);
  });
});

/** Test copies of every growth brain from the real map (as tests/growthCheck.test.ts), with plays where asked; channels meet her 5 Dec 2026 rulings (backlinks; a short video for each unit). */
function testBrains(playsFor: (key: string) => string[] | null) {
  const out: Record<string, string[]> = {};
  for (const slug of growthHomes().keys()) out[slug] = [];
  for (const b of BUSINESS_MAP.businesses as any[]) {
    if (b.playbook && !(b.units ?? []).some((u: any) => u.playbook && (u.brain ?? b.brain) === b.brain)) out[b.brain]!.push(entry(b.label, b.key, playsFor(b.key)).replace("tiktok [reel] · search-pages [guide]", "search-pages [guide] · backlinks [guide]").replace("- paused: no", b.status === "live" ? "- paused: no" : `- paused: TEST ${b.status}`));
    for (const u of b.units ?? []) if (u.playbook) out[u.brain ?? b.brain]!.push(entry(u.label, u.key, playsFor(u.key), []).replace("tiktok [reel] · search-pages [guide]", "search-pages [guide] · backlinks [guide] · youtube-howweknow [short]").replace("- paused: no", u.status === "live" ? "- paused: no" : `- paused: TEST ${u.status}`));
  }
  return Object.fromEntries(Object.entries(out).map(([slug, es]) => [slug, `# ${slug}\n\n## Company\nTEST\n\n## Growth\n${es.join("\n")}\n## Settled decisions\n- none\n`]));
}
const reader = (brains: Record<string, string>) => (slug: string) => brains[slug] ?? null;

describe("growth:check and the plays", () => {
  it("warns, never fails, for each focus business and A Player Mode with no plays", () => {
    expect(PLAYS_WANTED).toEqual([...FOCUS, "a-player-mode"]);
    const r = checkPlaybooks(reader(testBrains(() => null)));
    expect(r.lines).toEqual([]);
    expect(r.verdict).toBe("PASS");
    expect(r.warnings.map((w: string) => w.replace(/:.*/, ""))).toEqual(["WARN We Keep You Spry", "WARN KeepMyProof", "WARN Peace Be Still", "WARN A Player Mode"]);
  });
  it("no warning once they have plays; a play line that does not read fails", () => {
    const ok = checkPlaybooks(reader(testBrains((k) => (PLAYS_WANTED.includes(k) ? [EG] : null))));
    expect(ok.warnings).toEqual([]);
    expect(ok.plays).toBe(PLAYS_WANTED.length);
    expect(ok.verdict).toBe("PASS");
    const bad = checkPlaybooks(reader(testBrains((k) => (k === "keepmyproof" ? [EG, "  - TikTok | TEST | weekly | by hand | follows | maybe"] : null))));
    expect(bad.verdict).toBe("FAIL");
    expect(bad.lines).toEqual([expect.stringMatching(/^FAIL keepmyproof: KeepMyProof: the play "TikTok \| TEST.*status "maybe"/)]);
  });
});

const APM_MD = (plays: string[] | null) => `# A Player Mode\n\n## Company\nTEST\n\n## Growth\n${entry("A Player Mode", "a-player-mode", plays)}\n## Settled decisions\n- none\n`;
const apmCard = (md: string) => cardFor(growthCards({ "a-player-mode": { md } }), "a-player-mode")!;
const PLAY = { channel: "TikTok", series: "TEST coach clips", cadence: "3 a week", madeBy: "by hand", judgedOn: "follows", status: "testing" };

describe("Noelle's plays edit changes only the plays, with her reason", () => {
  it("replaces the plays field and nothing else; the same plays again is no change", () => {
    const md = APM_MD([EG, "", "  - YouTube | TEST long | weekly | by hand | watch time | paused"]);
    const r = applyPlays(md, apmCard(md), [PLAY], "TEST: TikTok follows doubled");
    expect(r.changed).toBe(true);
    expect(r.md).toBe(md.replace(`- plays:\n${EG}\n\n  - YouTube | TEST long | weekly | by hand | watch time | paused`, "- plays:\n  - TikTok | TEST coach clips | 3 a week | by hand | follows | testing"));
    expect(apmCard(r.md).plays).toEqual([{ ...PLAY, statusNote: null }]);
    expect(applyPlays(r.md, apmCard(r.md), [PLAY], "again")).toEqual({ md: r.md, changed: false });
  });
  it("a playbook with no plays field gets one right under channels", () => {
    const md = APM_MD(null);
    const r = applyPlays(md, apmCard(md), [PLAY], "TEST first plays");
    expect(r.md).toContain("  - TEST channel note\n- plays:\n  - TikTok | TEST coach clips | 3 a week | by hand | follows | testing\n- current bet:");
  });
  it("refuses an edit with no reason, an empty list, a bad part or a pipe; nothing changes", () => {
    const md = APM_MD([EG]);
    const c = apmCard(md);
    expect(() => applyPlays(md, c, [PLAY], "  ")).toThrow(/needs its reason/);
    expect(() => applyPlays(md, c, [], "TEST")).toThrow(/would delete every play/);
    expect(() => applyPlays(md, c, [{ ...PLAY, status: "someday" }], "TEST")).toThrow(/status is "someday"/);
    expect(() => applyPlays(md, c, [{ ...PLAY, series: "a | b" }], "TEST")).toThrow(/has a "\|"/);
    expect(() => applyPlays(md, c, [{ ...PLAY, cadence: "" }], "TEST")).toThrow(/has no cadence/);
    expect(() => applyPlays(md, c, [{ ...PLAY, series: "x".repeat(301) }], "TEST")).toThrow(/keep each part under 300/);
    expect(() => applyPlays(md, { ...c, key: "nobody" }, [PLAY], "TEST")).toThrow(/has no playbook/);
  });
});

describe("the plays on the page", () => {
  const md = APM_MD([EG]);
  const cards = growthCards({ "a-player-mode": { md }, keepmyproof: { md: APM_MD(["  - Search | TEST proof pages | weekly | search loop | impressions | live"]).replace(/A Player Mode/g, "KeepMyProof").replace("a-player-mode", "keepmyproof") } });
  it("the Growth card's table shows channel, series, cadence and status, with made by and judged on", () => {
    const html = renderToStaticMarkup(createElement(PlaysTable, { plays: apmCard(md).plays, business: "a-player-mode" }));
    expect(html).toContain("phone-cards");
    for (const label of ["Channel", "Series", "Cadence", "Status"]) expect(html).toContain(`data-label="${label}"`);
    expect(html).toMatch(/TikTok, Reels, Shorts.*Your AI coach picks up.*Made by Flow \+ Tavus clips, posted by hand · judged on follows, profile taps, app installs.*3 a week.*Next/s);
  });
  it("All plays groups every business with plays, the focus three first, each linking to its Growth card", () => {
    const g = playGroups(cards, "all", "all");
    expect(g.map((x) => x.key)).toEqual(["keepmyproof", "a-player-mode"]);
    // A focus bet goes first whatever order the cards come in.
    expect(playGroups([...cards].reverse(), "all", "all").map((x) => x.key)).toEqual(["keepmyproof", "a-player-mode"]);
    expect(playGroups(cards, "next", "all").map((x) => x.key)).toEqual(["a-player-mode"]);
    expect(playGroups(cards, "all", "a-player-mode").map((x) => x.key)).toEqual(["a-player-mode"]);
    expect(playGroups(cards, "paused", "all")).toEqual([]);
    const html = renderToStaticMarkup(createElement(AllPlays, { initial: { cards, bets: {} as any, lastPlaysEdit: { at: Date.UTC(2026, 11, 5, 18), business: "A Player Mode", why: "TEST: TikTok follows doubled" } } }));
    expect(html).toContain('id="all-plays"');
    expect(html).toMatch(/2 plays across 2 businesses/);
    expect(html).toContain("Last changed by Noelle: Dec 5, 2026, A Player Mode: TEST: TikTok follows doubled");
    expect(html.indexOf('plays-group-keepmyproof')).toBeLessThan(html.indexOf('plays-group-a-player-mode'));
    expect(html).toContain(`href="${growthCardHref("a-player-mode").replace(/&/g, "&amp;")}"`);
    expect(html).toMatch(/KeepMyProof ›<\/a><span class="pill">Focus<\/span>/);
    expect(allPlaysHref).toBe("?tab=team&agent=emp_growth#all-plays");
  });
  it("the header never claims an edit that is not there", () => {
    expect(lastEditLine(null)).toBe("Noelle has not changed any plays yet.");
    expect(lastEditLine("unread")).toMatch(/not read/);
    const html = renderToStaticMarkup(createElement(AllPlays, { initial: { cards: [], bets: {} as any, lastPlaysEdit: null } }));
    expect(html).toMatch(/0 plays across 0 businesses/);
    expect(html).not.toContain("plays-group-");
  });
});
