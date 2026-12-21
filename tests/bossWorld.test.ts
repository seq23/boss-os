import { describe, it, expect } from "vitest";
import { buildWorld, sourceOf, ageWords, sinceLine, DAY, HOUR } from "../src/shared/boss/world/world.mjs";

const NOW = Date.UTC(2026, 11, 21, 15, 0, 0);
const ok = (data: any, at = NOW - 60_000) => ({ ok: true as const, at, data });
const no = (reason: string) => ({ ok: false as const, reason });

// A made-up map: nothing here is a real business or person.
const MAP = {
  agents: [
    { name: "Ada", role: "Chief of staff", status: "live" },
    { name: "Bea", role: "Growth", status: "off", trigger: "the owner switches Bea on" },
    { name: "Cy", role: "Other system", status: "off", system: "other-os" },
  ],
  businesses: [
    { key: "alpha", label: "Alpha Co", status: "live", lead: "Bea" },
    { key: "beta", label: "Beta Co", status: "live", lead: "Ada" },
    { key: "gamma", label: "Gamma Co", status: "paused", until: "2027-01-04", trigger: "she restarts it" },
    { key: "delta", label: "Delta Co", status: "parked", trigger: "later" },
  ],
};
const SEATS = [
  { id: "e_ada", name: "Ada", role: "r", status: "live", here: true, verdict: { color: "green", why: "on time" } },
  { id: "e_bea", name: "Bea", role: "r", status: "off", here: true, verdict: { color: "paused", why: "off" } },
  { id: null, name: "Cy", role: "r", status: "off", here: false, system: "other-os", verdict: { color: "not read", why: "runs elsewhere" } },
];
const base = () => ({
  now: NOW,
  today: ok({ needs_you: 3, items: [{ title: "Approve a post", href: "/?tab=today" }] }),
  runs: ok({ ok: 40, failed: 1, since_ok: 100, since_failed: 2, by_employee: { e_ada: { ok: 40, failed: 1 } }, failed_duties: [{ duty: "d1", name: "Nightly sweep", employee_id: "e_ada", reason: "exit 2", at: NOW - 2 * HOUR }] }, NOW - 10 * 60_000),
  seats: ok(SEATS),
  growth: ok({ newest_day: "2026-12-20", businesses: [{ key: "s1", brain: "alpha", state: "read" }, { key: "s2", brain: "alpha", state: "no data" }] }, NOW - DAY),
  health: ok({ blocked: 0, warn: 1 }),
  last_here: ok({ at: NOW - 14 * DAY }),
  owned: ok({ e_bea: { duties: 4, held: 0 } }),
});

describe("World model: sources never invent a number", () => {
  it("a failed read is 'not read' with its reason, never zero or green", () => {
    const w = buildWorld({ ...base(), runs: no("D1 timed out") } as any, MAP);
    expect(w.moving.ok).toBeNull();
    expect(w.moving.failed).toBeNull();
    expect(w.moving.source).toMatchObject({ state: "not read", reason: "D1 timed out" });
    expect(w.stopped.unread).toContain("Job runs reported, last 24 hours");
    expect(w.stopped.items.some((i: any) => i.kind === "failed")).toBe(false);
  });
  it("the waiting count is null when Today could not be read", () => {
    const w = buildWorld({ ...base(), today: no("boom") } as any, MAP);
    expect(w.waiting.count).toBeNull();
    expect(w.waiting.source.state).toBe("not read");
  });
  it("a source older than twice its interval is stale, and says how old", () => {
    expect(sourceOf("runs", "x", ok(1, NOW - 3 * DAY), NOW)).toMatchObject({ state: "stale", reason: "stale, read 3 days ago" });
    expect(sourceOf("runs", "x", ok(1, NOW - 47 * HOUR), NOW).state).toBe("read");
    expect(sourceOf("runs", "x", ok(1, NOW - 49 * HOUR), NOW).state).toBe("stale");
  });
  it("a source that gives no time is not read", () => {
    expect(sourceOf("runs", "x", { ok: true, at: NaN, data: 1 } as any, NOW).state).toBe("not read");
    expect(sourceOf("runs", "x", undefined, NOW).state).toBe("not read");
  });
  it("ages read in plain words", () => {
    expect(ageWords(20_000)).toBe("just now");
    expect(ageWords(5 * 60_000)).toBe("5 min ago");
    expect(ageWords(3 * HOUR)).toBe("3 h ago");
    expect(ageWords(3 * DAY)).toBe("3 days ago");
    expect(ageWords(-5)).toBe("not known");
  });
});

describe("World model: the three bands", () => {
  it("waiting on you carries the same count and items Today gave", () => {
    const w = buildWorld(base() as any, MAP);
    expect(w.waiting.count).toBe(3);
    expect(w.waiting.items[0].title).toBe("Approve a post");
    expect(w.waiting.source.state).toBe("read");
  });
  it("moving on its own lists who ran, with ok and failed counts", () => {
    const w = buildWorld(base() as any, MAP);
    expect(w.moving).toMatchObject({ ok: 40, failed: 1 });
    expect(w.moving.items[0]).toMatchObject({ who: "Ada", ok: 40, failed: 1 });
  });
  it("zero runs read from a healthy source is a real zero with its age", () => {
    const w = buildWorld({ ...base(), runs: ok({ ok: 0, failed: 0, by_employee: {}, failed_duties: [] }, NOW - 3 * DAY) } as any, MAP);
    expect(w.moving.ok).toBe(0);
    expect(w.moving.source.state).toBe("stale");
  });
  it("not moving names the failure, its reason and who unblocks it", () => {
    const w = buildWorld(base() as any, MAP);
    const f = w.stopped.items.find((i: any) => i.kind === "failed");
    expect(f).toMatchObject({ title: "Nightly sweep", why: "Last run failed: exit 2", unblocks: "Ada", age: "2 h ago" });
  });
  it("a failed duty owned by an off seat is unblocked by her, not by the off seat", () => {
    const b = base();
    b.runs = ok({ ok: 1, failed: 1, by_employee: {}, failed_duties: [{ duty: "d2", name: "Posts", employee_id: "e_bea", reason: null, at: NOW - HOUR }] });
    const f = buildWorld(b as any, MAP).stopped.items.find((i: any) => i.kind === "failed");
    expect(f.unblocks).toBe("you");
    expect(f.why).toMatch(/no reason recorded/);
  });
  it("a red seat is listed, a green or paused seat is not", () => {
    const b = base();
    b.seats = ok([{ ...SEATS[0], verdict: { color: "red", why: "owes 3, made 0" } }, SEATS[1], SEATS[2]]);
    const items = buildWorld(b as any, MAP).stopped.items;
    expect(items.some((i: any) => i.kind === "red" && i.why === "owes 3, made 0")).toBe(true);
    expect(buildWorld(base() as any, MAP).stopped.items.some((i: any) => i.kind === "red")).toBe(false);
  });
  it("blocked site checks are a stop, warnings alone are not", () => {
    const b = base();
    b.health = ok({ blocked: 2, warn: 0 });
    expect(buildWorld(b as any, MAP).stopped.items.some((i: any) => i.kind === "blocked" && /2 site checks are blocked/.test(i.title))).toBe(true);
    expect(buildWorld(base() as any, MAP).stopped.items.some((i: any) => i.kind === "blocked")).toBe(false);
  });
});

describe("World model: paused is never a fault, an off seat shows what waits", () => {
  it("paused and parked businesses and seats elsewhere are quiet, not stops", () => {
    const w = buildWorld(base() as any, MAP);
    expect(w.quiet.map((q: any) => q.label).sort()).toEqual(["Cy", "Delta Co", "Gamma Co"]);
    expect(w.stopped.items.some((i: any) => /Gamma|Delta|Cy/.test(i.title))).toBe(false);
  });
  it("the off seat shows what waits because of it and what runs anyway", () => {
    const w = buildWorld(base() as any, MAP);
    const bea = w.offs[0];
    expect(bea).toMatchObject({ name: "Bea", duties: 4, trigger: "the owner switches Bea on" });
    expect(bea.waits).toEqual([{ key: "alpha", label: "Alpha Co" }]);
    expect(bea.runs_anyway).toEqual({ ok: 40, who: ["Ada"] });
    expect(w.stopped.items[0]).toMatchObject({ kind: "off", unblocks: "you" });
  });
  it("a paused business led by the off seat does not count as waiting", () => {
    const m = { ...MAP, businesses: [{ key: "g", label: "G", status: "paused", lead: "Bea" }] };
    expect(buildWorld(base() as any, m).offs[0].waits).toEqual([]);
  });
  it("what runs anyway is not read when job runs are not read", () => {
    const w = buildWorld({ ...base(), runs: no("down") } as any, MAP);
    expect(w.offs[0].runs_anyway).toBeNull();
  });
  it("owned duties are null (not 0) when the owned read failed", () => {
    expect(buildWorld({ ...base(), owned: no("x") } as any, MAP).offs[0].duties).toBeNull();
  });
});

describe("World model: tiles and the since line", () => {
  it("live tiles count the sites read, quiet tiles carry the map's words", () => {
    const t = buildWorld(base() as any, MAP).tiles;
    expect(t.find((x: any) => x.key === "alpha")).toMatchObject({ quiet: false, line: "1 of 2 measured sites read" });
    expect(t.find((x: any) => x.key === "gamma")).toMatchObject({ quiet: true });
    expect(t.find((x: any) => x.key === "gamma").line.length).toBeGreaterThan(5);
  });
  it("tiles say 'not read' when growth readings failed, never 0", () => {
    const t = buildWorld({ ...base(), growth: no("no table") } as any, MAP).tiles;
    expect(t.find((x: any) => x.key === "alpha").line).toMatch(/not read \(no table\)/);
    expect(t.find((x: any) => x.key === "alpha").read).toBeNull();
  });
  it("since line: away time, runs since, and what waits now", () => {
    const s = sinceLine(ok({ at: NOW - 14 * DAY }), base().runs, base().today, NOW);
    expect(s.line).toContain("14 days");
    expect(s.line).toContain("100 job runs finished ok and 2 failed");
    expect(s.line).toContain("3 things wait on you now");
  });
  it("since line: first visit, and a failed visit read", () => {
    expect(sinceLine(ok({ at: null }), base().runs, base().today, NOW).state).toBe("first");
    expect(sinceLine(no("db"), base().runs, base().today, NOW)).toMatchObject({ state: "not read" });
  });
  it("since line never says 0 runs when the runs were not read", () => {
    const s = sinceLine(ok({ at: NOW - DAY }), no("x"), base().today, NOW);
    expect(s.line).toContain("Job runs since then: not read.");
    expect(s.line).not.toMatch(/0 job runs/);
  });
  it("one waiting thing is singular", () => {
    expect(sinceLine(ok({ at: NOW - DAY }), base().runs, ok({ needs_you: 1, items: [] }), NOW).line).toContain("1 thing waits on you now");
  });
});
