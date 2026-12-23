import { describe, expect, it } from "vitest";
import { classify } from "../src/shared/boss/searchWatch/cause.mjs";
import { cardFor, MANUAL, PENALTY, respond, YOURS } from "../src/shared/boss/searchWatch/effects.mjs";
import { emptyState } from "../src/shared/boss/searchWatch/run.mjs";
import { morningSectionProblems } from "../src/shared/boss/mail/morningSections.mjs";

const TODAY = "2026-12-22";
const SITES: Record<string, any> = {
  "own.test": { tell: true, act: true, repo: "own" },
  "client.test": { kind: "client", tell: false, act: false, repo: "theirs" },
  "handsoff.test": { tell: true, act: false, repo: "other" },
};
const info = (s: string) => SITES[s] ?? { tell: false, act: false, repo: null };
const item = (level = "red", opened = "2026-12-20") => ({ item: { level, opened }, fired: {} });
const fall = (site: string, more: any = {}) => ({ day: TODAY, type: "alarm", site, level: "red", rule: "RED", from: 946, to: 3, opened: "2026-12-20", say: true, pause: true, ...more });
const run = (sites: Record<string, any>, events: any[] = [], prior: any = null, notRead: string[] = [], missing: string[] = []) => ({ state: { ...structuredClone(prior ?? emptyState()), lastDay: TODAY, sites }, events, notRead, missing });

function hands(over: any = {}) {
  const calls: string[] = [];
  const saved: any[] = [];
  const deps = {
    info,
    check: async () => ({ cause: { kind: "unknown", words: "not known yet", short: null, seen: null, unchecked: [] } }),
    publish: async (site: string, action: string) => { calls.push(`${action} ${site}`); return { done: true, why: ({ hold: "paused", ease: "slow", release: "publishing back" } as any)[action] }; },
    card: async () => { calls.push("card"); },
    resubmit: async (site: string) => { calls.push(`sitemap ${site}`); return { ok: true }; },
    save: (s: any) => { saved.push(structuredClone(s)); },
    ...over,
  };
  return { deps, calls, saved };
}
const go = (r: any, prior: any, h: ReturnType<typeof hands>, day = TODAY) => respond(r, prior, day, h.deps);
const technical = async () => ({ cause: { kind: "technical", words: "a technical fault: the home page answers 500", short: "the home page answers 500", seen: null, unchecked: [] } });

describe("a new fall", () => {
  it("pauses new pages and says so in one line, naming the manual actions screen", async () => {
    const h = hands();
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(h.calls).toEqual(["hold own.test"]);
    expect(out.lines).toEqual([`own.test: Google views fell from 946 a day to 3 (fall seen 20 Dec). Cause not known yet. New pages are paused. ${MANUAL}`]);
    expect(morningSectionProblems({ section: "search_watch", at: `${TODAY}T11:00:00Z`, lines: out.lines })).toEqual([]);
  });
  it.each(["new_pages", "google"])("says removing pages is hers when the cause is %s", async (kind) => {
    const h = hands({ check: async () => ({ cause: { kind, words: "w", unchecked: [] } }) });
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(out.lines[0]).toContain("Removing or merging pages is yours to decide; none were touched.");
    expect(h.calls).toEqual(["hold own.test"]);
  });
  it("says the first run's backlog one short line a site, naming a cause only when it is dated before", async () => {
    // The real classifier on made-up evidence: broken today, removed on purpose, and one dated cause.
    const nine = (status: number) => [...Array(9).fill({ status }), { status: 200 }];
    const evidence: Record<string, any> = {
      "own.test": { pages: nine(500), sitemap: { ok: true, url: "u", count: 5 }, submitted: [] },
      "client.test": { pages: nine(410), indexed: { checked: 36, out: 35 } },
      "handsoff.test": { queries: { top: "q", topShare: 0.8 } },
    };
    const h = hands({ check: async (site: string) => ({ ...evidence[site], cause: classify(site, evidence[site]) }) });
    const sites = { "own.test": item(), "client.test": item(), "handsoff.test": item() };
    const out = await go({ ...run(sites, Object.keys(sites).map((s) => fall(s, { type: "standing" }))), firstRun: true }, null, h);
    expect(out.lines).toEqual([
      "own.test: down from 946 Google views a day to 3 (fall seen 20 Dec). Cause not known yet. Seen today: 9 of the 10 pages that lost most no longer load. Page engine paused. Repair card open. Sitemap resent.",
      "client.test: down from 946 Google views a day to 3 (fall seen 20 Dec). Cause not known yet. Seen today: 9 of the 10 pages that lost most are removed on purpose; 35 of 36 checked pages are not in Google's index. Friend's or client's site, nothing changed.",
      "handsoff.test: down from 946 Google views a day to 3 (fall seen 20 Dec). One search had made up 80% of its views. Handled elsewhere, nothing changed.",
      YOURS,
      PENALTY,
    ]);
    expect(morningSectionProblems({ section: "search_watch", at: `${TODAY}T11:00:00Z`, lines: out.lines })).toEqual([]);
  });
  it("a repair card for a fault not dated before the fall never says it is why", () => {
    const e = { opened: "2026-12-20" };
    const seen = cardFor("own.test", "r", e, { kind: "technical", words: "not known yet", short: null, seen: "the home page answers 500" });
    expect(seen.prompt).toContain("The daily check saw today: the home page answers 500. That may not be why the views fell.");
    const named = cardFor("own.test", "r", e, { kind: "technical", words: "a technical fault: x", short: "x", seen: null });
    expect(named.prompt).toContain("The daily check found a technical fault: x.");
  });
  it("saves what it did without the new day, so a run that dies says it again", async () => {
    const h = hands();
    await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(h.saved.at(-1).holds["own.test"]).toEqual({ since: TODAY });
    expect(h.saved.at(-1).lastDay).toBeNull();
  });
  it("changes nothing on a client's site and tells her in one line", async () => {
    const h = hands({ check: async () => ({ ...(await technical()), sitemap: { ok: true, url: "u" }, submitted: [] }) });
    const out = await go(run({ "client.test": item() }, [fall("client.test")]), null, h);
    expect(h.calls).toEqual([]);
    expect(out.lines).toEqual([`client.test: Google views fell from 946 a day to 3 (fall seen 20 Dec). Likely cause: a technical fault: the home page answers 500. It is a friend's or client's site, so nothing was changed on it; pausing its new pages is your call. ${MANUAL}`]);
  });
  it("puts no view number in anything it hands to a repo", async () => {
    const sent: any[] = [];
    const h = hands({
      check: technical,
      publish: async (...args: any[]) => { sent.push(args); return { done: false, why: "GitHub could not be reached" }; },
      card: async (c: any) => { sent.push(c); },
    });
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(sent).toHaveLength(2);
    expect(JSON.stringify([sent, out.state.pending])).not.toMatch(/946|a day/);
    expect(out.lines[0]).toContain("946 a day");
  });
  it("touches nothing on a site handled elsewhere", async () => {
    const h = hands({ check: async () => ({ ...(await technical()), sitemap: { ok: true, url: "u" }, submitted: [] }) });
    const out = await go(run({ "handsoff.test": item() }, [fall("handsoff.test")]), null, h);
    expect(h.calls).toEqual([]);
    expect(out.lines[0]).toContain("handled elsewhere, so nothing was changed");
  });
  it("a fall that does not call for a pause changes no publishing", async () => {
    const h = hands();
    const out = await go(run({ "own.test": item("yellow") }, [fall("own.test", { type: "still_down", pause: false })]), null, h);
    expect(h.calls).toEqual([]);
    expect(out.lines[0]).toContain("still down a week on, from 946 views a day to 3");
    expect(out.lines[0]).toContain("Nothing was paused.");
  });
  it("says nothing for a fall that is only recorded", async () => {
    const out = await go(run({ "own.test": item("yellow") }, [fall("own.test", { say: false, pause: false })]), null, hands());
    expect(out.lines).toEqual([]);
    expect(out.state.causes["own.test"].kind).toBe("unknown");
  });
  it("speaks when a fall already told first stops the new pages", async () => {
    const out = await go(run({ "own.test": item() }, [fall("own.test", { type: "raised", say: false })]), null, hands());
    expect(out.lines).toHaveLength(1);
  });
  it("still pauses when the cause check itself breaks, and says it could not check", async () => {
    const h = hands({ check: async () => { throw new Error("down"); } });
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(h.calls).toEqual(["hold own.test"]);
    expect(out.lines[0]).toContain("Couldn't check: the cause check.");
  });
});

describe("a pause that fails", () => {
  const down = { publish: async () => ({ done: false, why: "GitHub refused the change (500)" }) };
  it("is said as failed, never as paused, and tried again while the fall is open", async () => {
    const first = await go(run({ "own.test": item() }, [fall("own.test")]), null, hands(down));
    expect(first.lines[0]).toContain("could not be paused (GitHub refused the change (500)); trying again tomorrow");
    expect(first.lines[0]).not.toContain("are paused");
    expect(first.state.holds).toEqual({});
    const h = hands();
    const next = await go(run({ "own.test": item() }, [], first.state), first.state, h, "2026-12-23");
    expect(h.calls).toEqual(["hold own.test"]);
    expect(next.lines).toEqual(["own.test: new pages are now paused."]);
    const after = hands();
    await go(run({ "own.test": item() }, [], next.state), next.state, after, "2026-12-24");
    expect(after.calls).toEqual([]);
  });
  it("a Boss OS that cannot be asked counts as failed", async () => {
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, hands({ publish: async () => { throw new Error("502"); } }));
    expect(out.state.pending["own.test"]).toBeTruthy();
    expect(out.lines[0]).toContain("Boss OS could not be asked");
  });
  it("a refusal no retry can change is not retried", async () => {
    const out = await go(run({ "own.test": item() }, [fall("own.test")]), null, hands({ publish: async () => ({ done: false, why: "no_switch" }) }));
    expect(out.state.pending).toEqual({});
    expect(out.lines[0]).toContain("no page switch");
  });
  it("is dropped once the fall is over", async () => {
    const h = hands();
    const out = await go(run({ "own.test": { fired: {} } }, [], { ...emptyState(), pending: { "own.test": "r" } }), null, h);
    expect(h.calls).toEqual([]);
    expect(out.state.pending).toEqual({});
  });
  it("a pause undone by hand is not put back", async () => {
    const prior = { ...emptyState(), holds: { "own.test": { since: "2026-12-01" } } };
    const h = hands();
    await go(run({ "own.test": item() }, [], prior), prior, h);
    expect(h.calls).toEqual([]);
  });
});

describe("recovery", () => {
  const held = { ...emptyState(), holds: { "own.test": { since: "2026-12-01" } } };
  const back = { day: TODAY, type: "recovered", site: "own.test", from: 946, to: 800, opened: "2026-12-01", say: true, pause: false };
  it("eases the pause and says so once", async () => {
    const h = hands();
    const out = await go(run({ "own.test": { fired: {} } }, [back], held), held, h);
    expect(h.calls).toEqual(["ease own.test"]);
    expect(out.lines).toEqual(["own.test: Google views are back, 800 a day (it had fallen from 946). New pages start again slowly, and go back to normal after 14 days."]);
    expect(out.state.holds["own.test"].eased).toBe(TODAY);
  });
  it("a failed ease is tried again the next day", async () => {
    const out = await go(run({ "own.test": { fired: {} } }, [back], held), held, hands({ publish: async () => ({ done: false, why: "no GitHub key" }) }));
    expect(out.lines[0]).toContain("New pages stay paused for now (no GitHub key)");
    const h = hands();
    await go(run({ "own.test": { fired: {} } }, [], out.state), out.state, h, "2026-12-23");
    expect(h.calls).toEqual(["ease own.test"]);
  });
  it("leaves the pause when the site was not read", async () => {
    const h = hands();
    await go(run({ "own.test": { fired: {} } }, [], held, ["own.test"]), held, h);
    expect(h.calls).toEqual([]);
  });
  const eased = { ...emptyState(), holds: { "own.test": { since: "2026-12-01", eased: "2026-12-08" } } };
  it("gives publishing back after 14 slow days, not 13", async () => {
    const early = hands();
    await go(run({ "own.test": { fired: {} } }, [], eased), eased, early, "2026-12-21");
    expect(early.calls).toEqual([]);
    const due = hands();
    const out = await go(run({ "own.test": { fired: {} } }, [], eased), eased, due, "2026-12-22");
    expect(due.calls).toEqual(["release own.test"]);
    expect(out.state.holds).toEqual({});
  });
  it("keeps it slow while the site is falling again", async () => {
    const h = hands();
    await go(run({ "own.test": item() }, [], eased), eased, h);
    expect(h.calls).toEqual([]);
  });
});

describe("the repair card", () => {
  it("is opened once a fall, only for a technical fault", async () => {
    const h = hands({ check: technical });
    const first = await go(run({ "own.test": item() }, [fall("own.test")]), null, h);
    expect(h.calls).toEqual(["hold own.test", "card"]);
    expect(first.lines[0]).toContain("A repair card is open.");
    const again = hands({ check: technical });
    await go(run({ "own.test": item() }, [fall("own.test", { type: "still_down", pause: false })], first.state), first.state, again, "2026-12-27");
    expect(again.calls).not.toContain("card");
    const other = hands();
    await go(run({ "own.test": item() }, [fall("own.test")]), null, other);
    expect(other.calls).not.toContain("card");
  });
  it("that could not be opened is said and tried again", async () => {
    const first = await go(run({ "own.test": item() }, [fall("own.test")]), null, hands({ check: technical, card: async () => { throw new Error("500"); } }));
    expect(first.lines[0]).toContain("could not be opened; trying again tomorrow");
    const h = hands();
    const next = await go(run({ "own.test": item() }, [], first.state), first.state, h, "2026-12-23");
    expect(h.calls).toEqual(["card"]);
    expect(next.lines).toEqual(["own.test: the repair card is now open."]);
  });
});

describe("the sitemap", () => {
  const found = (submitted: any[]) => async () => ({ cause: { kind: "unknown", words: "not known yet", short: null, seen: null, unchecked: [] }, sitemap: { ok: true, url: "https://own.test/sitemap.xml" }, submitted });
  const ran = async (submitted: any[], more: any = {}) => { const h = hands({ check: found(submitted), ...more }); return { h, out: await go(run({ "own.test": item() }, [fall("own.test")]), null, h) }; };
  it("is handed to Google again when Google does not have it or has not read it for a month", async () => {
    for (const list of [[], [{ path: "https://own.test/sitemap.xml", lastDownloaded: "2026-11-21T00:00:00Z" }]]) {
      const { h, out } = await ran(list);
      expect(h.calls).toContain("sitemap own.test");
      expect(out.lines[0]).toContain("Its sitemap was handed to Google again.");
    }
  });
  it("is left alone when Google read it lately", async () => {
    const { h } = await ran([{ path: "https://own.test/sitemap.xml", lastDownloaded: "2026-12-01T00:00:00Z" }]);
    expect(h.calls).toEqual(["hold own.test"]);
  });
  it("a refused resubmit is said", async () => {
    const { out } = await ran([], { resubmit: async () => ({ ok: false }) });
    expect(out.lines[0]).toContain("could not be handed to Google again");
  });
});

describe("the other lines", () => {
  it("says when a client's site recovers, if its fall was said", async () => {
    const back = { day: TODAY, type: "recovered", site: "client.test", from: 946, to: 800, opened: "2026-12-01", say: true, pause: false };
    const h = hands();
    const out = await go(run({}, [back]), null, h);
    expect(out.lines).toEqual(["client.test: Google views are back, 800 a day (it had fallen from 946)."]);
    expect(h.calls).toEqual([]);
    expect((await go(run({}, [{ ...back, say: false }]), null, hands())).lines).toEqual([]);
    expect((await go(run({}, [{ ...back, site: "unlisted.test" }]), null, hands())).lines).toEqual([]);
  });
  it("says an outage and a surge, and names no client in either", async () => {
    const events = [
      { type: "outage", say: true, red: 7, of: 37 },
      { type: "surge", site: "own.test", from: 65, to: 1568, listed: 195, say: true },
      { type: "surge", site: "client.test", from: 65, to: 1568, listed: 195, say: true },
    ];
    const out = await go(run({}, events), null, hands());
    expect(out.lines).toHaveLength(2);
    expect(out.lines[0]).toContain("7 of 37 sites dropped together");
    expect(out.lines[1]).toContain("from 65 to 1568 Google views a day in four weeks, with 195 pages listed");
    expect(out.lines.join(" ")).not.toContain("client.test");
  });
  it("names every site it could not read and every one Google does not list, whoever's it is", async () => {
    const out = await go(run({}, [], null, ["client.test", "gone.test", "own.test"], ["gone.test"]), null, hands());
    expect(out.lines).toEqual([
      "Not read today: client.test, own.test. That is not zero: a fall there would not be seen.",
      "Not on Google's list, so not watched: gone.test.",
    ]);
  });
  it("a second run the same day keeps the morning's lines", async () => {
    const first = await go(run({ "own.test": item() }, [fall("own.test")]), null, hands());
    const second = await go(run({ "own.test": item() }, [], first.state), first.state, hands());
    expect(second.lines).toEqual(first.lines);
    const tomorrow = await go(run({ "own.test": item() }, [], first.state), first.state, hands(), "2026-12-23");
    expect(tomorrow.lines).toEqual([]);
  });
});
