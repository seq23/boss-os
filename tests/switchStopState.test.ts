import { describe, expect, it } from "vitest";
import { JOBS } from "../src/shared/boss/switches/cover.mjs";
import { stopState, WAIT_MS } from "../src/shared/boss/switches/stopState.mjs";

/**
 * "STOPPED" IS SAID ONLY FOR WHAT WAS READ BACK (23 Dec 2026). Every test is a way the answer could claim a
 * stop that did not happen: an old read, a run already going, a place that did not answer, a job nobody listed.
 */
const ASKED = Date.parse("2026-12-23T12:00:00Z");
const NOW = ASKED + 2 * WAIT_MS;
const AFTER = ASKED + 60_000;
const BEFORE = ASKED - 60_000;

const id = JOBS.marketing[0]!;
const STAYS = JOBS.stays[0]!;
const SEARCH = JOBS.search[0]!;
const row = (rowId: string, trigger: Record<string, unknown> = { repo: "site", file: ".github/workflows/post.yml" }) => ({ id: rowId, trigger });
const item = (itemId: string, state: string, at?: number) => ({ id: itemId, name: itemId, what: "", state, at });
const places = (ok = true) => ["GitHub", "Buffer", "Pin feeds", "Your Mac and Cloudflare timers"].map((label) => ({ label, ok, at: AFTER, error: ok ? null : "did not answer" }));
const placeReads = (at = AFTER) => ["github", "buffer", "pins", "mac"].map((k) => [`reader:${k}`, { v: { ok: true }, at }] as const);

function judge(over: {
  rows?: any[]; items?: any[]; reads?: (readonly [string, { v: any; at: number }])[]; command?: "noelle" | "everything"; now?: number;
  unlisted?: any[]; unlistedComplete?: boolean; places?: any[]; placeReads?: (readonly [string, { v: any; at: number }])[]; operatingStopped?: boolean; keepsSearch?: boolean; hands?: any[]; running?: string[] | null;
} = {}) {
  const running = over.running === undefined ? [] : over.running;
  return stopState({
    command: over.command ?? "noelle",
    askedAt: ASKED,
    now: over.now ?? NOW,
    keepsSearch: over.keepsSearch ?? true,
    operatingStopped: over.operatingStopped ?? false,
    manifest: { rows: over.rows ?? [row(id)] },
    view: { items: over.items ?? [item(id, "off", AFTER)], places: over.places ?? places(), unlisted: over.unlisted ?? [], unlisted_complete: over.unlistedComplete ?? true } as any,
    reads: new Map([...(over.placeReads ?? placeReads()), ...(running ? [["run:site", { v: { files: running }, at: AFTER }] as const] : []), ...(over.reads ?? [])]),
    hands: over.hands ?? [],
  });
}
const state = (a: ReturnType<typeof judge>, channel: string) => a.channels.find((c) => c.id === channel)?.state;

describe("did it stop", () => {
  it("says Stopped only when every covered channel was read back off since she asked", () => {
    const a = judge();
    expect([a.stopped, a.line]).toEqual([true, "Stopped. All 1 were read back off."]);
  });

  it("never counts a read taken before she asked", () => {
    const a = judge({ items: [item(id, "off", BEFORE)] });
    expect([state(a, id), a.stopped]).toEqual(["not_checked", false]);
    expect(state(judge({ items: [item(id, "off", BEFORE)], now: ASKED + 60_000 }), id)).toBe("checking");
  });

  it("says still on for a channel read open since she asked", () => {
    const a = judge({ items: [item(id, "on", AFTER)] });
    expect([state(a, id), a.line]).toEqual(["still_on", "Not stopped: 0 read back off, 1 still on."]);
  });

  it("says still on while a run that had already started is going, whatever the switch says", () => {
    expect(state(judge({ running: [".github/workflows/post.yml"] }), id)).toBe("still_on");
  });

  it("never says off for a GitHub job whose runs were not read", () => {
    expect(state(judge({ running: null }), id)).toBe("not_checked");
    expect(state(judge({ running: null, reads: [["run:site", { v: { files: [] }, at: BEFORE }]] }), id)).toBe("not_checked");
  });

  it("counts the Worker's own stop for jobs only its clock starts, and only for stop everything", () => {
    const rows = [row(id, { clock: "worker", repo: "site", file: ".github/workflows/post.yml" })];
    const items = [item(id, "on", AFTER)];
    expect(state(judge({ rows, items, command: "everything", operatingStopped: true }), id)).toBe("off");
    expect(state(judge({ rows, items, command: "noelle", operatingStopped: true }), id)).toBe("still_on");
    const mac = [row(id, { clock: "worker", launchd: ["com.example.post"] })];
    expect(state(judge({ rows: mac, items, command: "everything", operatingStopped: true }), id)).toBe("still_on");
  });

  it("shows a place that did not answer, so its queues cannot vanish into Stopped", () => {
    const a = judge({ places: places(false) });
    expect([a.stopped, state(a, "place:buffer"), a.totals.not_checked]).toEqual([false, "not_checked", 4]);
  });

  it("does not take an answer from before she asked as the place being read", () => {
    const a = judge({ placeReads: placeReads(BEFORE) });
    expect([a.stopped, state(a, "place:buffer")]).toEqual([false, "not_checked"]);
  });

  it("holds a timed job that is not on the list, unless it was read as off", () => {
    const u = { id: "unlisted:site/new.yml", name: "New", repo: "site", friends: false };
    expect(state(judge({ unlisted: [{ ...u, state: "on" }] }), u.id)).toBe("not_checked");
    expect(judge({ unlisted: [{ ...u, state: "off" }] }).stopped).toBe(true);
  });

  it("never says Stopped while a GitHub job file has not been opened", () => {
    const a = judge({ unlistedComplete: false });
    expect([state(a, "unlisted:pending"), a.stopped]).toEqual(["not_checked", false]);
  });

  it("covers a job nobody placed rather than dropping it", () => {
    const a = judge({ rows: [row("brand-new-sender")], items: [item("brand-new-sender", "on", AFTER)] });
    expect(state(a, "brand-new-sender")).toBe("still_on");
  });

  it("leaves her rulings out of Noelle off and takes them in for stop everything", () => {
    const rows = [row(id), row(STAYS), row(SEARCH)];
    const items = rows.map((r) => item(r.id, "off", AFTER));
    const ids = (a: ReturnType<typeof judge>) => a.channels.map((c) => c.id);
    expect(ids(judge({ rows, items }))).toEqual([id]);
    expect(ids(judge({ rows, items, command: "everything" }))).toEqual([id, STAYS]);
    expect(ids(judge({ rows, items, command: "everything", keepsSearch: false }))).toEqual([id, STAYS, SEARCH]);
  });

  it("names West Peek OS as not checked under stop everything", () => {
    const wp = JOBS.westpeek[0]!;
    const a = judge({ rows: [row(wp, {})], items: [item(wp, "off", AFTER)], command: "everything" });
    expect([state(a, wp), a.stopped]).toEqual(["not_checked", false]);
  });

  it("never says Stopped while a sender only a person can stop is covered", () => {
    const a = judge({ hands: undefined });
    const real = stopState({ command: "noelle", askedAt: ASKED, now: NOW, operatingStopped: false, manifest: { rows: [] }, view: { items: [], places: places(), unlisted: [], unlisted_complete: true } as any, reads: new Map(placeReads()) });
    expect([a.stopped, real.stopped, state(real, "manual:pumpgtm")]).toEqual([true, false, "not_checked"]);
  });

  it("never reads an empty answer as stopped", () => {
    expect(judge({ rows: [], items: [] }).stopped).toBe(false);
  });

  it("reads a Buffer queue back, and leaves a queue of a kept business alone", () => {
    const reads = [
      ["buffer:a", { v: { business: "approvalprep" }, at: AFTER }],
      ["buffer:p", { v: { business: "porch-and-party" }, at: AFTER }],
    ] as const;
    const on = judge({ rows: [], items: [item("buffer:a", "on"), item("buffer:p", "on")], reads: [...reads] });
    expect(on.channels.map((c) => [c.id, c.state])).toEqual([["buffer:a", "still_on"]]);
    expect(state(judge({ rows: [], items: [item("buffer:a", "off")], reads: [...reads] }), "buffer:a")).toBe("off");
    expect(state(judge({ rows: [], items: [item("buffer:a", "off")], reads: [["buffer:a", { v: { business: "approvalprep" }, at: BEFORE }]] }), "buffer:a")).toBe("not_checked");
  });

  it("never calls a pin feed off, and says still on when a pin is dated after the day she asked", () => {
    const pin = "pin:https://example.com/pinfeed.xml";
    const feed = (last: string) => judge({ rows: [], items: [item(pin, "on")], reads: [[pin, { v: { business: "dream-wedding", last }, at: AFTER }]] });
    expect(state(feed("2026-12-01"), pin)).toBe("not_checked");
    expect(state(feed("2026-12-23"), pin)).toBe("not_checked");
    expect(state(feed("2026-12-24"), pin)).toBe("still_on");
  });
});
