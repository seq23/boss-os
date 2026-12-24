import { describe, expect, it } from "vitest";
import { viewFor } from "../src/shared/boss/switches/model.mjs";
import { stopState } from "../src/shared/boss/switches/stopState.mjs";
import { stopConfirm } from "../src/shared/boss/switches/flip.mjs";
import { nextWindows, POSTER_CHECKS, POSTERS, postingAnswer, readWindows } from "../src/shared/boss/switches/posting.mjs";
import schedule from "../src/shared/boss/schedule/manifest.json";

/**
 * A STOP REACHES THE SENDERS OUTSIDE BOSS OS, AND THE PAGE SAYS ONLY WHAT WAS READ (24 Dec 2026). Her words:
 * "it should flip a switch". Each case is a way a sender could post under a stop, or the page could say so wrongly.
 */
const NOW = Date.UTC(2026, 11, 24, 18, 0);
const HOUR = 3600_000;
const running = { noelle: null, everything: null, keepsSearch: true };
const everything = (at: number) => ({ ...running, everything: at });
const noelle = (at: number) => ({ ...running, noelle: at });

describe("the answer a sender gets", () => {
  it("says hold to every sender its stop covers, and only those", () => {
    for (const name of Object.keys(POSTERS)) {
      expect(postingAnswer(name, running, {})?.post, name).toBe(true);
      expect(postingAnswer(name, everything(NOW), {})?.post, name).toBe(false);
      // Porch & Party is not Noelle's: "Noelle off" leaves its studio posting.
      expect(postingAnswer(name, noelle(NOW), {})?.post, name).toBe(name === "pnp-studio");
    }
    expect(postingAnswer("a-friends-studio", everything(NOW), {})).toBeNull();
  });

  it("keeps the held days after she resumes, so nothing held comes out in one burst", () => {
    const stopped = nextWindows({}, everything(NOW), NOW);
    const later = nextWindows(stopped, everything(NOW), NOW + 48 * HOUR);
    expect(later).toEqual(stopped);
    const back = nextWindows(later, running, NOW + 72 * HOUR);
    expect(postingAnswer("approvalprep-pins", running, back)).toEqual({ v: 1, post: true, held: [["2026-12-24", "2026-12-27"]] });
    // A second stop opens a second window that never covers a day twice.
    const again = nextWindows(back, noelle(NOW), NOW + 96 * HOUR);
    expect(again.marketing![1]).toEqual([NOW + 72 * HOUR, null]);
  });

  it("refuses stored windows it cannot read rather than answering with none", () => {
    expect(readWindows(null)).toEqual({});
    for (const bad of ["not json", "[]", '{"marketing":1}', '{"marketing":[[null,null]]}', '{"marketing":[[1]]}']) {
      expect(() => readWindows(bad), bad).toThrow();
    }
  });
});

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, name: id, what: "test", kind: "social", business: "spry", slots: [], trigger: { repo: "repo", file: ".github/workflows/a.yml" }, ...over,
});

function view(reads: Record<string, { v: unknown; at: number }>, stops: unknown = running, rows: unknown[] = []) {
  return viewFor({
    manifest: { rows } as any,
    reads: new Map(Object.entries(reads)) as any,
    duties: new Map(),
    friends: new Set(),
    map: { entries: [] } as any,
    held: () => false,
    stops: stops as any,
    now: NOW,
  }) as any;
}

const item = (v: any, id: string) => v.items.find((i: any) => i.id === id);
const pin = (over: Record<string, unknown> = {}, at = NOW - 60_000) => ({ v: { name: "shop/pinfeed.xml", business: "approvalprep", recent: true, last: "2026-12-23", ...over }, at });

describe("what the page says about a pin feed", () => {
  it("is off when the feed itself says the stop holds it, though its newest pin is a day old", () => {
    expect(item(view({ "pin:a": pin({ switch: "held" }) }, everything(NOW - HOUR)), "pin:a")).toMatchObject({ state: "off" });
  });

  it("is not checked when the feed could not read the switch, never off", () => {
    expect(item(view({ "pin:a": pin({ switch: "unreadable" }) }, everything(NOW - HOUR)), "pin:a").state).toBe("unknown");
  });

  it("says a feed that does not ask yet is still on and does not obey the stop", () => {
    const got = item(view({ "pin:a": pin() }, everything(NOW - HOUR)), "pin:a");
    expect(got.state).toBe("on");
    expect(got.reasons.map((r: any) => r.why)).toEqual(["This feed does not obey the stop switch yet."]);
    expect(item(view({ "pin:a": pin() }), "pin:a").reasons).toEqual([]);
  });
});

describe("an 'on' read before her stop says nothing about now", () => {
  const queue = { from: "A", service: "instagram", name: "shop", scheduled: 3, drafts: 0, owner: "yours", business: "spry" };
  const gh = { "gh:repo/.github/workflows/a.yml": { v: { state: "active" }, at: NOW - HOUR } };

  it("for a queue, a feed and a GitHub job", () => {
    const reads = { ...gh, "buffer:c": { v: queue, at: NOW - HOUR }, "pin:a": pin({}, NOW - HOUR) };
    const before = view(reads, running, [row("job")]);
    for (const id of ["job", "buffer:c", "pin:a"]) expect(item(before, id).state, id).toBe("on");
    const after = view(reads, everything(NOW - 60_000), [row("job")]);
    for (const id of ["job", "buffer:c", "pin:a"]) expect(item(after, id), id).toMatchObject({ state: "unknown", was: "on" });
    // Read again after the stop and still on: the page says on.
    expect(item(view({ "buffer:c": { v: queue, at: NOW - 30_000 } }, everything(NOW - 60_000)), "buffer:c").state).toBe("on");
  });

  it("and 'stop everything' shows the Boss OS clock's own jobs off at once", () => {
    const clock = row("clock-job", { trigger: { clock: "worker" } });
    const reads = { worker: { v: { ok: true }, at: NOW - HOUR } };
    expect(item(view(reads, running, [clock]), "clock-job").state).toBe("on");
    expect(item(view(reads, everything(NOW - 60_000), [clock]), "clock-job").state).toBe("off");
  });
});

describe("a sender on its own site is a row until it answers", () => {
  const all = (said: string, at = NOW - 60_000) => Object.fromEntries(POSTER_CHECKS.map((p) => [`poster:${p.name}`, { v: { switch: said }, at }]));
  const back = (reads: Record<string, { v: unknown; at: number }>, askedAt: number) => stopState({
    command: "everything", askedAt, keepsSearch: true, view: view(reads, everything(askedAt)), reads: new Map(Object.entries(reads)) as any,
    manifest: { rows: [] } as any, operatingStopped: true, now: NOW, hands: [],
  }).channels.filter((c: any) => c.id.startsWith("poster:"));

  it("reads not checked when nothing has answered, never missing and never off", () => {
    const shown = view({}, everything(NOW - HOUR)).items.filter((i: any) => i.id.startsWith("poster:"));
    expect(shown.map((i: any) => i.state)).toEqual(POSTER_CHECKS.map(() => "unknown"));
    expect(back({}, NOW - HOUR).map((c: any) => c.state)).toEqual(POSTER_CHECKS.map(() => "not_checked"));
  });

  it("is off only on a 'held' read taken since she asked", () => {
    expect(back(all("held"), NOW - HOUR).map((c: any) => c.state)).toEqual(POSTER_CHECKS.map(() => "off"));
    expect(back(all("held", NOW - 2 * HOUR), NOW - HOUR).map((c: any) => c.state)).not.toContain("off");
    expect(back(all("on"), NOW - HOUR).map((c: any) => c.state)).toEqual(POSTER_CHECKS.map(() => "still_on"));
    expect(back(all("unreadable"), NOW - HOUR).map((c: any) => c.state)).toEqual(POSTER_CHECKS.map(() => "not_checked"));
  });

  it("reads a feed's own answer the same way", () => {
    const feed = (said: string) => stopState({
      command: "noelle", askedAt: NOW - HOUR, view: view({ "pin:a": pin({ switch: said }) }, noelle(NOW - HOUR)),
      reads: new Map([["pin:a", pin({ switch: said })]]) as any, manifest: { rows: [] } as any, operatingStopped: false, now: NOW, hands: [],
    }).channels.find((c: any) => c.id === "pin:a")?.state;
    expect([feed("held"), feed("on"), feed("unreadable")]).toEqual(["off", "still_on", "not_checked"]);
  });
});

describe("the words before she confirms", () => {
  it("name what holds at its own site and what still keeps running", () => {
    const words = stopConfirm({ command: "everything", keepsSearch: true, manifest: schedule as any });
    expect(words).toMatch(/Dream Wedding pins do not obey this stop yet and keep running/);
    expect(words).toMatch(/Told to hold at their own sites: Approval Prep pins, A Player Mode pins, Clips studio posting, Porch & Party Studio posting, Dream Wedding affiliate links\./);
    expect(stopConfirm({ command: "noelle", keepsSearch: true, manifest: schedule as any })).not.toMatch(/Porch & Party Studio posting/);
  });
});
