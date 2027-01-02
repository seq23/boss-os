/**
 * The gov digest's decisions, made in code (panel Decisions 5, 8, 9, 12, 13, 14): the hard filter, the
 * score bands, the 0-card digest, the counsel's claim and brokerage stops. Fixtures are invented.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import {
  hardFilter, scoreItem, judge, composeDigest, claimProblems, brokerageProblems, killRule, whatIsDue, unlockStep,
  DAY_MS, SAT_CENTS, CARD_SCORE, WATCH_SCORE, type Entity, type Item,
} from "../src/shared/boss/gov/core";
import { layoutEmail } from "../src/shared/boss/mail/plain.mjs";

const NOW = Date.UTC(2026, 11, 14, 13); // a Monday, 07:00 Central
/** The digest as the reader sees it (plain-text copy of the laid-out email). */
const read = (d: ReturnType<typeof composeDigest>) => layoutEmail({ who: "Camille", subject: d.subject, ...d.layout }).text;
const shift = (ms: number) => { const d = new Date(ms - 6 * 3600_000); return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() }; };
const entity = (over: Partial<Entity> = {}): Entity => ({
  id: "ent_test", lane: "valerie", name: "Test Decor LLC", naics: ["561920"], pastNaics: ["561920"], metros: ["memphis"], small: true,
  registrations: { sam: { activeThrough: "2027-12-31" }, memphis_beacon: { activeThrough: null } }, selfPerform: true, certs: [], ...over,
});
const item = (over: Partial<Item> = {}): Item => ({
  id: "sam:1", source: "sam", title: "Holiday decor", agency: "Test Agency", noticeType: "solicitation", proposal: false, naics: "561920",
  category: null, setAside: "SMALL", metro: "memphis", dueAt: NOW + 21 * DAY_MS, postedAt: NOW - DAY_MS, valueCents: 50_000_00,
  url: "https://sam.gov/opp/1/view", text: "Public notice.", needs: "sam", ...over,
});

describe("hard filter", () => {
  it("unknown SAM registration is not held, so a federal item drops", () => {
    expect(hardFilter(item(), entity({ registrations: {} }), NOW)).toEqual({ pass: false, reason: "no_sam" });
    expect(hardFilter(item(), entity({ registrations: { sam: { activeThrough: "2026-12-20" } } }), NOW)).toEqual({ pass: false, reason: "no_sam" });
  });
  it("a set-aside needs the status with proof on the offer date: no pass-through", () => {
    expect(hardFilter(item({ setAside: "WOSB" }), entity(), NOW)).toMatchObject({ reason: "set_aside_status" });
    const unproven = entity({ certs: [{ kind: "WOSB", issuer: "SBA", expires: null, proof: "", confirmedAt: "2026-12-01" }] });
    expect(hardFilter(item({ setAside: "WOSB" }), unproven, NOW)).toMatchObject({ reason: "set_aside_status" });
    const expired = entity({ certs: [{ kind: "WOSB", issuer: "SBA", expires: "2026-12-31", proof: "https://x", confirmedAt: "2026-12-01" }] });
    expect(hardFilter(item({ setAside: "WOSB" }), expired, NOW)).toMatchObject({ reason: "set_aside_status" });
    expect(hardFilter(item({ setAside: "WOSB" }), entity({ certs: [{ ...expired.certs![0]!, expires: "2027-06-01" }] }), NOW)).toMatchObject({ pass: true });
    expect(hardFilter(item(), entity({ selfPerform: undefined }), NOW)).toMatchObject({ reason: "pass_through" });
    expect(hardFilter(item(), entity({ small: undefined }), NOW)).toMatchObject({ reason: "not_small" });
  });
  it("days left: 7 for a quote, 10 for a proposal, at the boundary", () => {
    expect(hardFilter(item({ dueAt: NOW + 7 * DAY_MS }), entity(), NOW)).toMatchObject({ pass: true });
    expect(hardFilter(item({ dueAt: NOW + 7 * DAY_MS - 1 }), entity(), NOW)).toMatchObject({ reason: "too_soon" });
    expect(hardFilter(item({ dueAt: NOW + 9 * DAY_MS, proposal: true }), entity(), NOW)).toMatchObject({ reason: "too_soon" });
    expect(hardFilter(item({ dueAt: NOW }), entity(), NOW)).toMatchObject({ reason: "past_due" });
  });
  it("the simplified acquisition threshold is the top", () => {
    expect(hardFilter(item({ valueCents: SAT_CENTS }), entity(), NOW)).toMatchObject({ pass: true });
    expect(hardFilter(item({ valueCents: SAT_CENTS + 1 }), entity(), NOW)).toMatchObject({ reason: "too_large" });
  });
  it("pre-solicitations and sources sought are watch-list only", () => {
    expect(hardFilter(item({ noticeType: "presolicitation" }), entity(), NOW)).toMatchObject({ pass: true, watchOnly: true });
    const j = judge([item({ noticeType: "sources_sought" })], [entity()], NOW);
    expect(j.verdicts[0]?.band).toBe("watch");
  });
  it("a local item without the free portal registration passes with a registration step", () => {
    const f = hardFilter(item({ source: "nyc", needs: "nyc_passport", naics: null, category: "Goods", metro: "nyc" }), entity({ metros: ["nyc"], categories: ["Goods"] }), NOW);
    expect(f).toMatchObject({ pass: true });
    if (f.pass) expect(f.steps.join(" ")).toContain("PASSPort");
  });
});

describe("score bands", () => {
  it(`${CARD_SCORE}+ is a card, ${WATCH_SCORE}-${CARD_SCORE - 1} the watch list`, () => {
    const s = scoreItem(item(), entity(), NOW, { read: true, name: null });
    expect(s.total).toBe(10 + 5 + 6 + 25 + 16 + 15);
    expect(judge([item()], [entity()], NOW, { "sam:1": { read: true, name: null } }).verdicts[0]?.band).toBe("card");
    // Unrestricted, not yet done this work, no incumbent read: 4 + 6 + 18 + 16 + 15 = 59, the watch list.
    const watch = judge([item({ setAside: null })], [entity({ pastNaics: [] })], NOW).verdicts[0];
    expect(watch?.score).toBe(59);
    expect(watch?.band).toBe("watch");
  });
  it("an item nobody can bid is dropped once, under the reason that got furthest", () => {
    const j = judge([item()], [entity({ registrations: {} }), entity({ id: "b", naics: ["111111"] })], NOW);
    expect(j.verdicts).toEqual([]);
    expect(j.dropped).toEqual([{ reason: "no_sam", entityId: "ent_test", lane: "valerie", valueCents: 50_000_00 }]);
    expect(judge([item()], [], NOW).dropped[0]?.reason).toBe("no_entity");
  });
});

describe("the digest always has words", () => {
  const base = { now: NOW, watch: [], entities: [entity({ registrations: {} })], summarySkipped: null, stopLink: "https://boss.example/tap/x" };
  it("0 cards: the verdict line, top reasons, the unlock step, APEX and the feeds not read", () => {
    const d = composeDigest({ ...base, lane: "valerie", cards: [], dropped: [{ reason: "no_sam", entityId: "ent_test", valueCents: 41_000_00 }, { reason: "place", entityId: null, valueCents: null }],
      feeds: [{ source: "sam", read: false, items: 0, stop: "SAM_KEY_MISSING", why: "no SAM key yet" }, { source: "nyc", read: true, items: 4, stop: null, why: null }] }, shift);
    const text = read(d);
    expect(d.subject).toMatch(/week of December 14/);
    expect(d.subject).toMatch(/nothing to bid on/);
    // Line 1 is the news; who is writing is the line right under it (round-7 review: one bold block).
    expect(text.split("\n")[0]).toMatch(/^Nothing is worth bidding/);
    // Who is writing is the LAST line of the email (her ruling 1 Jan 2027), said once, never at the top.
    expect(text.trimEnd().split("\n").at(-1)).toBe("Sent by Camille, an AI assistant for Sequoia Taylor.");
    expect(text.match(/AI assistant/g)).toHaveLength(1);
    // A full sentence with each reason and its count (round-9 review: "2 not work you do" read as a fragment).
    expect(text).toMatch(/I skipped 2 notices\. Why: needing a SAM registration \(1\), outside the areas you serve \(1\)\./);
    expect(text).toMatch(/SAM registration for Test Decor LLC would have let you quote 1 item worth about \$41,000/);
    expect(text).toContain("apexaccelerators.us");
    expect(text).toMatch(/Not read this week[\s\S]*couldn't read SAM\.gov this week: no SAM key yet/);
    expect(text).toMatch(/Stop this weekly email: https:\/\/boss\.example\/tap\/x/);
  });
  it("Valerie gets at most 3 cards", () => {
    const card = (i: number) => ({ itemId: `c${i}`, title: `Job ${i}`, entityName: "Test Decor LLC", agency: "A", score: 80, valueCents: 1000_00, dueAt: NOW + 20 * DAY_MS, how: "email quote", why: [], steps: [], url: "https://x", setAside: null, summary: null, incumbent: null, price: null, taps: { yes: "y", no: "n", ask: "a" } });
    const d = composeDigest({ ...base, lane: "valerie", cards: [1, 2, 3, 4, 5].map(card), dropped: [], feeds: [] }, shift);
    expect(d.verdict).toMatch(/^3 bids worth a Yes/);
    expect(d.layout.decide).toHaveLength(3);
    expect(read(d)).toContain("Job 3");
    expect(read(d)).not.toContain("Job 4");
  });
  it("names the free-allowance skip instead of a summary", () => {
    const d = composeDigest({ ...base, lane: "sequoia", cards: [], dropped: [], feeds: [], summarySkipped: "free allowance used up" }, shift);
    expect(read(d)).toMatch(/summaries were left out this week: free allowance used up/);
  });
  it("a deadline says its day, time and days left, and flags a federal holiday; the SBA profile step fits the SAM state", () => {
    const clock = (ms: number) => { const d = new Date(ms - 6 * 3600_000); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay(), h: d.getUTCHours(), min: d.getUTCMinutes() }; };
    const card = (dueAt: number) => ({ itemId: "c", title: "Tents", entityName: "Test Decor LLC", agency: "A", score: 80, valueCents: null, dueAt, how: "a quote", why: [], steps: [], url: "https://x", setAside: null, summary: null, incumbent: null, price: null, taps: { yes: "https://y/1", no: "https://y/2", ask: "https://y/3" } });
    const at = (dueAt: number, entities: Entity[]) => read(composeDigest({ ...base, entities, lane: "valerie", cards: [card(dueAt)], dropped: [], feeds: [] }, clock));
    const registered = entity({ registrations: { sam: { activeThrough: "2099-01-01" } } });
    const newYear = at(Date.UTC(2027, 0, 1, 20), [registered]);
    expect(newYear).toMatch(/due Friday, January 1 at 2:00 PM Central, 18 days from now/);
    expect(newYear).toMatch(/federal holiday/);
    expect(newYear).toMatch(/You.re registered, so check how your business shows/);
    const plain = at(Date.UTC(2027, 0, 5, 21), [entity({ registrations: {} })]);
    expect(plain).toMatch(/22 days from now/);
    expect(plain).not.toMatch(/federal holiday/);
    expect(plain).toMatch(/Once SAM registration is done/);
  });
  it("unlock step is null when nothing a registration would fix was dropped", () => {
    expect(unlockStep([{ reason: "place", entityId: "ent_test", valueCents: 1 }], [entity()])).toBeNull();
  });
});

describe("counsel's code stops", () => {
  it("status words need the record; insured is never claimed", () => {
    expect(claimProblems("We are a WOSB firm.", entity(), NOW).length).toBe(1);
    expect(claimProblems("Fully insured.", entity(), NOW).length).toBe(1);
    expect(claimProblems("We are certified.", entity(), NOW).length).toBe(1);
    const held = entity({ certs: [{ kind: "WOSB", issuer: "SBA", expires: null, proof: "https://x", confirmedAt: "2026-12-01" }] });
    expect(claimProblems("We are a certified WOSB firm.", held, NOW)).toEqual([]);
    expect(claimProblems("Reference: Acme Hall", entity({ references: [{ name: "Acme Hall", okOnFile: false }] }), NOW).length).toBe(1);
  });
  it("the brokerage never appears", () => {
    expect(brokerageProblems("Best, someone@spry.vc").length).toBe(1);
    expect(brokerageProblems("Spry Ventures LLC").length).toBe(1);
    expect(brokerageProblems("Camille <camille@sequoiataylor.com>")).toEqual([]);
  });
});

describe("timing and the kill rule", () => {
  it("scan from 05:00 Central, digest Monday from 07:00", () => {
    expect(whatIsDue({ h: 4, dow: 1 })).toEqual({ scan: false, digest: false });
    expect(whatIsDue({ h: 6, dow: 1 })).toEqual({ scan: true, digest: false });
    expect(whatIsDue({ h: 7, dow: 1 })).toEqual({ scan: true, digest: true });
    expect(whatIsDue({ h: 7, dow: 2 }).digest).toBe(false);
  });
  it("26 weeks of digests with no card pauses the lane", () => {
    expect(killRule(25, null)).toBe(false);
    expect(killRule(26, null)).toBe(true);
    expect(killRule(30, 25)).toBe(false);
    expect(killRule(30, 26)).toBe(true);
  });
});

describe("no other gov file reaches a model or the brokerage", () => {
  const dirs = ["src/worker/boss/gov", "src/shared/boss/gov"];
  // Code only: comments may explain what is NOT called.
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const files = dirs.flatMap((d) => readdirSync(d).filter((f) => /\.(ts|mjs)$/.test(f)).map((f) => `${d}/${f}`));
  it("finds the gov files (a scan of nothing proves nothing)", () => expect(files.length).toBeGreaterThanOrEqual(2));
  it("only govWrite.ts imports a model reader; none imports the router, Anthropic, OpenRouter, Workers AI or agy", () => {
    const model = /router\/(index|freeModel|gemini|openrouter|openai|workersAi|anthropic)\b|routeCompletion|readWorkerSource|readAnyModel|api\.anthropic\.com|openrouter\.ai|generativelanguage|\bagy\b|env\.AI\b/;
    const offenders = files.filter((f) => !f.endsWith("/govWrite.ts") && model.test(code(f)));
    expect(offenders).toEqual([]);
    const gw = code("src/worker/boss/gov/govWrite.ts");
    expect(gw).toContain('readFreeLane, type WorkerReadingCredentials } from "../router/freeModel"');
    expect(gw).toMatch(/read\("gemini_free"/);
    expect(gw).not.toMatch(/routeCompletion|readWorkerSource|"workers_ai|"openrouter_free/);
  });
  it("no gov file names the brokerage domain", () => {
    expect(files.filter((f) => /spry\.vc/i.test(readFileSync(f, "utf8").replace(/\/spry\\\.vc\/i/g, "")))).toEqual([]);
  });
});
