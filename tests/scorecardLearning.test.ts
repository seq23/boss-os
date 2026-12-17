/**
 * THE SCORECARD LEARNS (owner, 16 Dec 2026: "we def need some intelligence and POVs by experts behind any changes
 * that could turn something off"; the industry-expert panel the same day said build smaller, in this order):
 *   - every row names its channel and an agent seat; a version B that changes a price, a free limit, a paid service
 *     or who is contacted is hers, and is never made or confirmed without her yes;
 *   - a first miss ASKS the row's owner for version B, and its clock starts only when B is confirmed live;
 *   - a proposed pause gets one checked review: code writes the facts, the model writes the skeptic's case first,
 *     and an answer with a number the facts do not hold is never used;
 *   - the review is scored against her choices and against what happened 60 days on.
 * Each rule is proven negatively: the mutation it guards fails a test here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { judge, routingProblems } from "../src/shared/boss/scorecard/scorecard.mjs";
import { REVIEW_SCHEMA, checkReview, reviewFacts, reviewInstruction, reviewerScore } from "../src/shared/boss/scorecard/review.mjs";
import { SEAT_ADDRESSES } from "../src/shared/boss/seats/office.mjs";
import { bOwner, reviewProposals, versionBTask, versionBWork } from "../scripts/ops/scorecard-monday.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p: string) => JSON.parse(readFileSync(path.join(ROOT, p), "utf8"));
const SC = read("src/shared/boss/scorecard/manifest.json");
const CHANNELS = read("src/shared/boss/scorecard/channels.json").channels;
const SEATS = Object.keys(SEAT_ADDRESSES);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

const ROW = {
  id: "t", initiative: "Test letters", business: "spry", owner: "Monique", agent: "emp_relationship", channel: "email-outreach",
  result: "Replies, then calls", jobs: [], start: "2026-11-01",
  first: { label: "replies a week", reader: "d1", by: 30, floor: { op: ">=", value: 10 } },
  real: { label: "calls a month", reader: "d1", by: 60, floor: { op: ">=", value: 2 } },
  versionB: { text: "A shorter first letter.", bundled: true },
};
const PROPOSED: any = {
  start: "2026-11-01", v: 2, bAskedOn: "2026-10-01", bOn: "2026-10-01", missed: "first", pauseProposedOn: "2026-12-01", lessons: [],
  history: ["2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-12-01"].map((week) => ({ week, state: "Trying version B", first: 3, real: 0, note: "" })),
};
const GOOD = { skeptic: "Three replies a week over 5 readings is too thin to blame the letter.", cause: "Version B made more than one change, so the cause is not known.", recommendation: "keep", keepCost: "Keeping it costs another 30 days of sends.", pauseLoss: "Pausing loses 3 replies a week." };

describe("every row has a channel and a live seat, and her version Bs are marked", () => {
  it("the real list routes cleanly", () => {
    expect(routingProblems(SC, CHANNELS, SEATS)).toEqual([]);
    expect(SC.rows.every((r: any) => r.channel && (r.recordOnly ? r.agent === null : SEATS.includes(r.agent)))).toBe(true);
  });

  it("every row that contacts people or changes a price is hers", () => {
    const hers = Object.fromEntries(SC.rows.filter((r: any) => r.versionB.hers).map((r: any) => [r.id, r.versionB.hers]));
    for (const id of ["brokerage-deal-matches", "fund-lp-drip", "pnp-christmas-outreach", "t2r-institutional"]) expect(hers[id]).toBe("contacts");
    for (const id of ["keepmyproof-app", "dw-phone-app", "t2r-parent-signups", "landing-speed", "peace-be-still-app"]) expect(hers[id]).toBe("price");
  });

  it("an unknown channel, a seat that is not live, a stray hers value, or her version B marked live without her yes fails, by name", () => {
    const sc = clone(SC);
    sc.rows[0].channel = "carrier-pigeon";
    sc.rows[1].agent = "emp_nobody";
    sc.rows[2].versionB.hers = "mood";
    const herRow = sc.rows.find((r: any) => r.versionB.hers === "contacts");
    herRow.versionB.liveOn = "2026-12-03";
    const text = routingProblems(sc, CHANNELS, SEATS).join("\n");
    expect(text).toMatch(/channel "carrier-pigeon" is not in the channel checklist/);
    expect(text).toMatch(/agent "emp_nobody" is not a live seat/);
    expect(text).toMatch(/versionB.hers "mood"/);
    expect(text).toMatch(new RegExp(`${herRow.id}: this version B is hers, so liveOn needs herYes`));
    herRow.versionB.herYes = "her reply on 2 Dec";
    expect(routingProblems(sc, CHANNELS, SEATS).join("\n")).not.toMatch(/needs herYes/);
  });

  it("each channel names its fixed experts, its checks and how many weeks a miss needs", () => {
    for (const [id, c] of Object.entries<any>(CHANNELS)) {
      expect(c.experts.length, id).toBe(2);
      expect(c.checks.length, id).toBeGreaterThan(0);
      expect([4, 6, 8]).toContain(c.minWeeks);
    }
  });
});

describe("the version B task", () => {
  it("names the row's seat, splits an email change by recipient, and never touches a price or who is contacted", () => {
    const t = versionBTask(ROW, bOwner(ROW, new Set(["emp_relationship"])));
    expect(t).toMatchObject({ lane: "ops", employee_id: "emp_repo", input: { origin: "repair", repair_kind: "scorecard_version_b", owner_seat: "emp_relationship", scorecard_row: "t" } });
    expect(t.input.prompt).toMatch(/split by recipient, half on the current version and half on version B/);
    expect(t.input.prompt).toMatch(/more than one change/);
    expect(t.input.prompt).toMatch(/"liveOn"/);
    expect(t.input.prompt).toMatch(/Never change a price, a free limit, a paid service or who is contacted/);
    expect(versionBTask({ ...ROW, channel: "search", versionB: { text: "x" } }, "emp_chief").input.prompt).not.toMatch(/split by recipient|more than one change/);
  });

  it("a seat that is not live falls back to Simone", () => {
    expect(bOwner(ROW, new Set(["emp_chief"]))).toBe("emp_chief");
    expect(bOwner({ agent: null }, new Set(["emp_relationship"]))).toBe("emp_chief");
  });

  it("opens a task for an ordinary version B, none for hers, and one repair for a late one", async () => {
    const posts: any[] = []; const fixes: any[] = [];
    const api = { post: async (p: string, b: any) => { posts.push([p, b]); return {}; } };
    const fix = async (_api: any, job: any) => { fixes.push(job); return null; };
    const mine = judge({ row: ROW, record: null, reading: { first: { raw: 4 }, real: { raw: 0 } }, today: "2026-12-01", channels: CHANNELS });
    const hers = { ...ROW, id: "h", versionB: { text: "Write to the district list too.", hers: "contacts" } };
    const herMiss = judge({ row: hers, record: null, reading: { first: { raw: 4 }, real: { raw: 0 } }, today: "2026-12-01", channels: CHANNELS });
    const late = { id: "t", record: { bAskedOn: "2026-12-01" }, actions: [{ kind: "bLate" }] };
    const herLate = { id: "h", record: { bAskedOn: "2026-12-01" }, actions: [{ kind: "bLate" }] };
    const out = await versionBWork(api, [mine, herMiss, late, herLate], [ROW, hers], { liveSeats: new Set(["emp_relationship"]), fix });
    expect(posts.map(([p, b]) => [p, b.input.scorecard_row])).toEqual([["/tasks", "t"]]);
    expect(fixes).toHaveLength(1);
    expect(fixes[0].title).toMatch(/not live after 14 days/);
    expect(out).toContain("version B for h is hers: no task");
  });
});

describe("the checked review", () => {
  const facts = reviewFacts({ row: ROW, rec: PROPOSED, today: "2026-12-01", channels: CHANNELS, lessons: [{ channel: "email-outreach", worked: true, text: "A shorter letter lifted replies.", rowId: "other" }, { channel: "email-outreach", worked: false, text: "own", rowId: "t" }] });

  it("gives the model only facts code worked out, including what the same channel taught elsewhere", () => {
    expect(facts).toMatchObject({ channel: CHANNELS["email-outreach"].label, numberNow: "3", weeklyReadingsSinceLive: 5, channelNeedsWeeks: CHANNELS["email-outreach"].minWeeks, versionBBundled: true, daysLive: 61 });
    expect(facts.sameChannelLessons).toEqual({ n: 1, worked: 1, texts: ["A shorter letter lifted replies."] }); // its own lesson is not "elsewhere"
    expect(facts.chanceRangeTop).toBe(6.6);
  });

  it("puts the skeptic first and names the channel's fixed experts", () => {
    const ins = reviewInstruction(ROW, CHANNELS);
    for (const e of CHANNELS["email-outreach"].experts) expect(ins).toContain(e);
    expect(ins.indexOf("skeptic")).toBeGreaterThan(-1);
    expect(ins.indexOf("skeptic")).toBeLessThan(ins.indexOf("recommend pause or keep"));
    expect(REVIEW_SCHEMA.required).toEqual(expect.arrayContaining(["skeptic", "cause", "recommendation", "keepCost", "pauseLoss"]));
  });

  it("accepts an answer whose numbers are all in the facts", () => {
    expect(checkReview(JSON.stringify(GOOD), facts)).toMatchObject({ ok: true, review: { recommendation: "keep" } });
  });

  it("refuses an invented number, a link, an address, a missing field or a recommendation that is not pause or keep", () => {
    expect(checkReview(JSON.stringify({ ...GOOD, pauseLoss: "Pausing loses 47 replies a week." }), facts)).toMatchObject({ ok: false, problems: ["numbers not in the facts: 47"] });
    expect(checkReview(JSON.stringify({ ...GOOD, cause: "See https://example.com" }), facts).ok).toBe(false);
    expect(checkReview(JSON.stringify({ ...GOOD, cause: "Ask a@b.co" }), facts).ok).toBe(false);
    expect(checkReview(JSON.stringify({ ...GOOD, skeptic: "" }), facts).ok).toBe(false);
    expect(checkReview(JSON.stringify({ ...GOOD, recommendation: "delete" }), facts).ok).toBe(false);
    expect(checkReview("not json", facts).ok).toBe(false);
    // A day count or a month number is never allowed just because a date in the facts has those digits.
    expect(checkReview(JSON.stringify({ ...GOOD, keepCost: "It costs 14 hours a week." }), facts)).toMatchObject({ ok: false, problems: ["numbers not in the facts: 14"] });
    expect(checkReview(JSON.stringify({ ...GOOD, cause: "It changed on 2026-11-14." }), facts)).toMatchObject({ ok: false, problems: ["dates not in the facts: 2026-11-14"] });
  });

  it("a date copied whole from the facts passes and reaches her in plain words", () => {
    const r = checkReview(JSON.stringify({ ...GOOD, cause: "Version B went live on 2026-10-01." }), facts);
    expect(r.ok).toBe(true);
    expect((r as any).review.cause).not.toMatch(/2026-10-01/);
  });

  it("the Monday run stores a checked review, and after two failed tries records the failure and opens a repair", async () => {
    const posts: any[] = []; const fixes: any[] = [];
    const api = { post: async (p: string, b: any) => { posts.push([p, b]); return {}; } };
    const fix = async (_api: any, job: any) => { fixes.push(job); return null; };
    const result = { id: "t", state: "Pause proposed", record: clone(PROPOSED), actions: [] };
    const ask = vi.fn().mockResolvedValueOnce({ text: JSON.stringify({ ...GOOD, pauseLoss: "Pausing loses 47 replies." }) }).mockResolvedValueOnce({ text: JSON.stringify(GOOD) });
    const out = await reviewProposals(api, [result], [ROW], { today: "2026-12-01", channels: CHANNELS, ask, fix });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(posts).toEqual([["/scorecard/review", { id: "t", review: expect.objectContaining({ recommendation: "keep" }) }]]);
    expect(result.record.review).toMatchObject({ forProposal: "2026-12-01" }); // so her email line shows it this morning
    expect(out).toEqual(["reviewed t: suggests keep"]);

    const again = await reviewProposals(api, [result], [ROW], { today: "2026-12-08", channels: CHANNELS, ask, fix });
    expect(again).toEqual([]); // reviewed once per proposal
    expect(ask).toHaveBeenCalledTimes(2);

    const fresh = { id: "t", state: "Pause proposed", record: clone(PROPOSED), actions: [] };
    const bad = vi.fn().mockResolvedValue({ text: JSON.stringify({ ...GOOD, cause: "Pausing saves 99 dollars." }) });
    const failed = await reviewProposals(api, [fresh], [ROW], { today: "2026-12-01", channels: CHANNELS, ask: bad, fix });
    expect(bad).toHaveBeenCalledTimes(2);
    expect(posts.at(-1)).toEqual(["/scorecard/review", { id: "t", failed: "the review did not pass its check" }]);
    expect(fixes).toHaveLength(1);
    expect(failed[0]).toMatch(/^NAMED STOP \[REVIEW_NOT_DONE\] t: numbers not in the facts: 99/);
    expect(fresh.record.review ?? null).toBeNull();
  });

  it("never reviews a pause she already approved", async () => {
    const ask = vi.fn();
    await reviewProposals({ post: async () => ({}) }, [{ id: "t", state: "Pause proposed", record: { ...clone(PROPOSED), pauseApprovedOn: "2026-12-02" }, actions: [] }], [ROW], { today: "2026-12-08", channels: CHANNELS, ask });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("the review is scored", () => {
  const row = (decisions: any[], history: any[]) => ({ record: { decisions, history } });

  it("says nothing until it has 10 decisions", () => {
    const s = reviewerScore({ a: row([{ on: "2026-09-01", recommended: "keep", chose: "keep", checkOn: "2026-10-31" }], []) }, "2026-12-01");
    expect(s).toMatchObject({ decisions: 1, ready: false, line: null });
  });

  it("checks a kept row 60 days on: right when it said keep and the row recovered, wrong when it said pause", () => {
    const kept = Array.from({ length: 10 }, () => ({ on: "2026-09-01", recommended: "keep", chose: "keep", checkOn: "2026-10-31" }));
    const recovered = [{ week: "2026-11-02", state: "On track" }];
    expect(reviewerScore({ a: row(kept, recovered) }, "2026-12-01")).toMatchObject({ checkable: 10, right: 10, agreed: 10, ready: true });
    expect(reviewerScore({ a: row(kept, [{ week: "2026-11-02", state: "Pause proposed" }]) }, "2026-12-01").right).toBe(0);
    expect(reviewerScore({ a: row(kept, recovered) }, "2026-10-30").checkable).toBe(0); // not yet 60 days on
    expect(reviewerScore({ a: row(kept, []) }, "2026-12-01").checkable).toBe(0); // no reading since: not yet known
  });

  it("a decision with no review behind it is not counted", () => {
    expect(reviewerScore({ a: row([{ on: "2026-09-01", recommended: null, chose: "pause", checkOn: "2026-10-31" }], []) }, "2026-12-01").decisions).toBe(0);
  });
});
