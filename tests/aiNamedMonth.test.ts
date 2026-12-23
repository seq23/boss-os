/**
 * THE MONTHLY WERE-WE-NAMED CHECK (scripts/ops/ai-named-month.mjs, her row z7y3hm, due 22 Dec 2026).
 * HOW IT BREAKS, each proven here:
 *   - a failed or empty read is "not read", never "not named" (a zero it did not measure);
 *   - nothing read at all writes no record and is a named stop with an Open Loops row, not exit 0;
 *   - a complete month is recorded once; a partial month is rewritten by the next run;
 *   - every one of the eight hosts is in the record, the second a-player-mode site included;
 *   - the weekly job's exit code and its last OUTPUT line are not touched by this step.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AI_SITES, ENGINES, aiCard } from "../src/shared/boss/growth/aiAnswers.mjs";
// @ts-expect-error plain .mjs
import { buildMonth, monthOf, renderMd, runMonth, verdictOf } from "../scripts/ops/ai-named-month.mjs";

const HOSTS = Object.keys(AI_SITES);
const NOW = Date.UTC(2026, 11, 23, 18); // Wed 23 Dec 2026 12:00 Central
const RUN_AT = Date.UTC(2026, 11, 22, 18);
const BHPC = "billionairehighperformancecoach.com";

/** A card exactly as the route serves it: aiCard over one stored week. */
function card(o: { mentioned: number; answered?: number; prompts?: number; runAt?: number; status?: string }) {
  const engines = Object.fromEntries(ENGINES.map((k, i) => [k, { answered: 12, mentioned: i === 0 ? o.mentioned : 0, cited: 0 }]));
  return aiCard([{ site: "x", week: "2026-W52", status: o.status ?? "read", stop: null, run_at: o.runAt ?? RUN_AT, prompts: o.prompts ?? 12, answered: o.answered ?? 36, cited: 0, mentioned: o.mentioned, recommended: 0, engines: JSON.stringify(engines), extras: null }], NOW);
}
const allRead = (named: Record<string, number> = {}) => HOSTS.map((host) => ({ host, business: AI_SITES[host as keyof typeof AI_SITES]?.business, ...card({ mentioned: named[host] ?? 0 }) }));

function fakeApi(opts: { sites?: unknown; getFails?: boolean; postFails?: boolean } = {}) {
  const posts: any[] = [];
  let gets = 0;
  return {
    posts, get gets() { return gets; },
    api: {
      get: async () => { gets++; if (opts.getFails) throw new Error("boss api 503"); return { sites: opts.sites ?? allRead() }; },
      post: async (path: string, body: any) => { posts.push({ path, body }); if (opts.postFails) throw new Error("boss api 500"); return {}; },
    },
  };
}
const tmp = () => mkdtempSync(join(tmpdir(), "named-"));
const run = (f: ReturnType<typeof fakeApi>, dir: string, extra: Record<string, unknown> = {}) => runMonth({ api: f.api, now: NOW, dir, log: () => {}, ...extra });

describe("the verdict per site", () => {
  it("named when any question named it, not named only when answers came back and none did", () => {
    expect(verdictOf("keepmyproof.com", card({ mentioned: 1 })).verdict).toBe("named");
    expect(verdictOf("keepmyproof.com", card({ mentioned: 0 })).verdict).toBe("not named");
  });

  it("OUTAGE: a card not read, no answers, or a count that cannot be is never 'not named'", () => {
    expect(verdictOf("keepmyproof.com", { state: "not read", why: "no week read yet" }).verdict).toBe("not read");
    expect(verdictOf("keepmyproof.com", undefined).verdict).toBe("not read");
    // a card the card-maker itself calls "not read" stays unread even when it still carries counts that look fine
    expect(verdictOf("keepmyproof.com", { ...card({ mentioned: 3 }), state: "not read", why: "stale" }).verdict).toBe("not read");
    expect(verdictOf("keepmyproof.com", card({ mentioned: 0, answered: 0 })).verdict).toBe("not read");
    expect(verdictOf("keepmyproof.com", card({ mentioned: 40, prompts: 12 })).verdict).toBe("not read");
    expect(verdictOf("keepmyproof.com", card({ mentioned: 0, runAt: NOW - 10 * 86_400_000 })).verdict).toBe("not read");
  });
});

describe("the month's record", () => {
  it("has every one of the eight hosts, the second a-player-mode site too, and counts them", () => {
    const rec = buildMonth(allRead({ [BHPC]: 1, "weddingplannerfree.com": 1 }), "2026-12", NOW);
    expect(rec.sites.map((s: any) => s.host)).toEqual(HOSTS);
    expect(rec.sites.find((s: any) => s.host === BHPC)).toMatchObject({ verdict: "named", business: "a-player-mode" });
    expect(rec.summary).toEqual({ named: 2, not_named: 6, not_read: 0, sites: 8 });
    expect(rec.partial).toBe(false);
  });

  it("a host the route left out is 'not read' and makes the month partial, never skipped", () => {
    const rec = buildMonth(allRead().filter((s) => s.host !== BHPC), "2026-12", NOW);
    expect(rec.sites).toHaveLength(8);
    expect(rec.sites.find((s: any) => s.host === BHPC)).toMatchObject({ verdict: "not read" });
    expect(rec.partial).toBe(true);
  });

  it("a reply that is not a list is refused, not recorded as eight not-named sites", () => {
    expect(() => buildMonth(undefined, "2026-12", NOW)).toThrow(/NAMED_CHECK_UNREAD/);
    expect(() => buildMonth({ nope: 1 } as any, "2026-12", NOW)).toThrow(/NAMED_CHECK_UNREAD/);
  });

  it("the written table says 'not read' in the cell of an unread site, not 0", () => {
    const md = renderMd(buildMonth(allRead().filter((s) => s.host !== BHPC), "2026-12", NOW));
    const line = md.split("\n").find((l: string) => l.startsWith(`| ${BHPC}`))!;
    expect(line).toMatch(/not read/);
    expect(line).not.toMatch(/\| 0 \//);
  });

  it("the month is the Central month: 5:59 UTC on 1 Jan is still December", () => {
    expect(monthOf(Date.UTC(2027, 0, 1, 5, 59))).toBe("2026-12");
    expect(monthOf(Date.UTC(2027, 0, 1, 6, 0))).toBe("2027-01");
    expect(monthOf(Date.UTC(2026, 11, 23, 18))).toBe("2026-12");
  });
});

describe("running it", () => {
  it("records the month as JSON and a table, and clears its Open Loops row", async () => {
    const dir = tmp(), f = fakeApi({ sites: allRead({ [BHPC]: 1 }) });
    const r = await run(f, dir);
    expect(r.code).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(["2026-12.json", "2026-12.md"]);
    expect(JSON.parse(readFileSync(join(dir, "2026-12.json"), "utf8")).summary).toMatchObject({ named: 1, not_named: 7 });
    expect(f.posts).toEqual([{ path: "/open-loops/intake", body: { repo: "seq23/boss-os", stop: "AI_NAMED_CHECK", cleared: true } }]);
  });

  it("OUTAGE: the answers cannot be read, so no record, exit 2, and the stop row is opened", async () => {
    const dir = tmp(), f = fakeApi({ getFails: true });
    const lines: string[] = [];
    const r = await run(f, dir, { log: (l: string) => lines.push(l) });
    expect(r.code).toBe(2);
    expect(readdirSync(dir)).toEqual([]);
    expect(lines.join("\n")).toMatch(/NAMED STOP \[NAMED_CHECK_UNREAD\]/);
    expect(f.posts[0].body).toMatchObject({ stop: "AI_NAMED_CHECK", owner: "claude" });
    expect(f.posts[0].body.cleared).toBeUndefined();
  });

  it("OUTAGE: nothing read at all is a named stop (exit 9) and writes nothing, never eight 'not named'", async () => {
    const dir = tmp();
    const none = HOSTS.map((host) => ({ host, ...aiCard([], NOW) }));
    const f = fakeApi({ sites: none });
    const r = await run(f, dir);
    expect(r.code).toBe(9);
    expect(existsSync(join(dir, "2026-12.json"))).toBe(false);
    expect(f.posts[0].body.stop).toBe("AI_NAMED_CHECK");
  });

  it("a partial month is written, then rewritten whole by the next run, and a complete month is never read again", async () => {
    const dir = tmp();
    const partial = allRead().filter((s) => s.host !== BHPC);
    expect((await run(fakeApi({ sites: partial }), dir)).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "2026-12.json"), "utf8")).partial).toBe(true);
    const f2 = fakeApi({ sites: allRead({ [BHPC]: 1 }) });
    expect((await run(f2, dir)).code).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "2026-12.json"), "utf8"))).toMatchObject({ partial: false, summary: { named: 1 } });
    const f3 = fakeApi({ getFails: true });
    const r3 = await run(f3, dir);
    expect(r3.code).toBe(0);
    expect(f3.gets).toBe(0);
    expect(f3.posts).toEqual([]);
  });

  it("a new month is a new record: January does not see December's file as done", async () => {
    const dir = tmp();
    await run(fakeApi(), dir);
    const jan = Date.UTC(2027, 0, 5, 18);
    const f = fakeApi();
    const r = await runMonth({ api: f.api, now: jan, dir, log: () => {} });
    expect(r.code).toBe(0);
    expect(f.gets).toBe(1);
    expect(readdirSync(dir).sort()).toEqual(["2026-12.json", "2026-12.md", "2027-01.json", "2027-01.md"]);
  });

  it("a stop row that cannot be opened or cleared does not change the verdict or throw", async () => {
    const dir = tmp();
    expect((await run(fakeApi({ postFails: true }), dir)).code).toBe(0);
    expect((await run(fakeApi({ getFails: true, postFails: true }), tmp())).code).toBe(2);
  });
});

describe("the command line and the weekly job", () => {
  it("a bad --month is refused before anything is read", () => {
    const r = spawnSync("node", ["scripts/ops/ai-named-month.mjs", "--month", "2026-13"], { encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("NAMED STOP [BAD_MONTH]");
  });

  it("the weekly job runs it after the week is posted, keeps its own exit, and the step prints no OUTPUT line", () => {
    const sh = readFileSync("scripts/ops/ai-visibility.sh", "utf8");
    const post = sh.indexOf("ai-visibility-report.mjs post");
    const step = sh.indexOf("scripts/ops/ai-named-month.mjs");
    expect(post).toBeGreaterThan(0);
    expect(step).toBeGreaterThan(post);
    const tail = sh.slice(step);
    expect(tail).not.toMatch(/exit "\$NAMED_RC"/);
    expect(tail.trimEnd().split("\n").filter((l) => l.startsWith("exit 0")).length).toBe(1);
    expect(readFileSync("scripts/ops/ai-named-month.mjs", "utf8")).not.toMatch(/^\s*(console\.log|log)\([`"']OUTPUT /m);
  });
});
