/**
 * Noelle's focus slots (coordinator 5 Dec 2026): the map's growthFocus data and the short weekly check over it.
 * Fixtures are invented; no brain text.
 */
import { describe, expect, it } from "vitest";
import { weeklyFocusCheck, focusConfigProblems, focusState, isDue, applyVerdict, noteTrigger, seasonTrigger, numberTrigger, queueTrigger, readJudge, focusLine } from "../src/shared/boss/growth/focus.mjs";
import { FOCUS, renderCard, cardText, finalize, scooterReply, CARD_MAX_CHARS } from "../src/shared/boss/growth/weekly.mjs";
import { BUSINESS_MAP } from "../src/shared/boss/businessMap.mjs";
// @ts-expect-error plain .mjs script, no types
import { judgeSlot, readSeasons, runWeek, liveBrainMd, cardSendKey, heldMailArgs } from "../scripts/ops/noelle-weekly.mjs";
import { employeeMail } from "../scripts/ops/notify.mjs";

const CONFIG = { slots: 3, judgeEveryWeeks: 4, queueLowBelow: 3, focus: [{ key: "a", since: "2026-12-06" }, { key: "b", since: "2026-12-06" }, { key: "c", since: "2026-12-06" }], queue: ["d", "e"] };
const pb = (notes = "  - none yet") => ({ text: `### X\n- key: x\n- Season: spring\n- Sequoia's notes (her words, dated, newest first):\n${notes}\n- languages: en` });
const PLAYBOOKS = { a: pb(), b: pb(), c: pb(), d: pb(), e: pb(), f: pb() };
const QUIET = { seasons: { d: null, e: null, f: null }, queues: {}, summaries: [] };
const judgeAll = (v: any) => async () => v;

describe("the data: growthFocus on the business map", () => {
  it("the real map is sound: 3 slots, WKYS, KeepMyProof and Peace Be Still in focus, A Player Mode next", () => {
    expect(focusConfigProblems()).toEqual([]);
    const g = (BUSINESS_MAP as any).growthFocus;
    expect(g.slots).toBe(3);
    expect(FOCUS).toEqual(["we-keep-you-spry", "keepmyproof", "peace-be-still"]);
    expect(g.queue[0]).toBe("a-player-mode");
  });
  it("names a broken config: too many focus businesses, an unknown key, a doubled key", () => {
    const g = (BUSINESS_MAP as any).growthFocus;
    const bad = { ...BUSINESS_MAP, growthFocus: { ...g, slots: 2, queue: ["no-such-app", "keepmyproof"] } };
    const p = focusConfigProblems(bad).join(" | ");
    expect(p).toMatch(/3 focus businesses for 2 slots/);
    expect(p).toMatch(/no-such-app has no playbook/);
    expect(p).toMatch(/listed twice: keepmyproof/);
    expect(focusConfigProblems({ businesses: [] })).toEqual(["the map has no growthFocus"]);
  });
});

describe("the judging round", () => {
  it("is due on day 28, not day 27", () => {
    const slot = { key: "a", since: "2026-12-06", versions: 1 };
    expect(isDue(slot, "2027-01-02", 4)).toBe(false);
    expect(isDue(slot, "2027-01-03", 4)).toBe(true);
    expect(isDue({ key: "a", since: "soon", versions: 1 }, "2027-06-01", 4)).toBe(false);
  });
  it("working → autopilot, and the queue's head takes the freed slot the same Sunday", async () => {
    const r = await weeklyFocusCheck({ config: CONFIG, today: "2027-01-03", playbooks: PLAYBOOKS, ...QUIET, judge: async (s: any) => (s.key === "b" ? { verdict: "working", why: "40 sign-ups, bar was 20" } : { verdict: "unclear", why: "thin data" }) });
    expect(r.state.focus.map((s: any) => s.key)).toEqual(["a", "c", "d"]);
    expect(r.state.queue).toEqual(["e"]);
    expect(r.lines.join("\n")).toMatch(/b: working .* now on autopilot/);
    expect(r.run.find((x: any) => x.key === "b")).toBeUndefined();
    expect(r.run.find((x: any) => x.key === "d")).toMatchObject({ focus: true });
  });
  it("dead once → a changed version and 4 more weeks; dead again → the slot frees", () => {
    const first = applyVerdict({ key: "a", since: "2026-12-06", versions: 1 }, { verdict: "dead", why: "no sign-ups" }, "2027-01-03");
    expect(first).toMatchObject({ keep: true, slot: { versions: 2, since: "2027-01-03" }, event: "new-version" });
    const again = applyVerdict(first.slot!, { verdict: "dead", why: "still none" }, "2027-01-31");
    expect(again).toMatchObject({ keep: false, event: "dead" });
  });
  it("an unclear, unread or failing judge keeps the slot: nothing is dropped on a failed read", async () => {
    for (const judge of [judgeAll({ verdict: "unclear", why: "thin" }), judgeAll(null), async () => { throw new Error("model down"); }]) {
      const r = await weeklyFocusCheck({ config: CONFIG, today: "2027-01-03", playbooks: PLAYBOOKS, ...QUIET, judge });
      expect(r.state.focus.map((s: any) => s.key)).toEqual(["a", "b", "c"]);
      expect(r.state.queue).toEqual(["d", "e"]);
    }
    expect(readJudge("it is working")).toBeNull();
    expect(readJudge('{"verdict":"great","why":"x"}')).toBeNull();
    expect(readJudge('{"verdict":"working","why":""}')).toBeNull();
  });
  it("a held or unread business at the queue's head is skipped and stays queued", async () => {
    const r = await weeklyFocusCheck({ config: CONFIG, today: "2027-01-03", playbooks: { ...PLAYBOOKS, d: { ...pb(), held: "paused" } }, ...QUIET, judge: async (s: any) => (s.key === "a" ? { verdict: "working", why: "met" } : null) });
    expect(r.state.focus.map((s: any) => s.key)).toEqual(["b", "c", "e"]);
    expect(r.state.queue).toEqual(["d"]);
  });
  it("an empty queue leaves the slot empty and says so", async () => {
    const r = await weeklyFocusCheck({ config: { ...CONFIG, queue: [] }, today: "2027-01-03", playbooks: PLAYBOOKS, ...QUIET, judge: async (s: any) => (s.key === "a" ? { verdict: "working", why: "met" } : null) });
    expect(r.lines.join("\n")).toMatch(/1 focus slot\(s\) empty/);
  });
  it("no weekly record → unclear without asking a model; a record → the model is asked", async () => {
    let asked = 0;
    const ask = async () => { asked++; return { text: '{"verdict":"dead","why":"0 of 20"}' }; };
    expect(await judgeSlot(ask, { key: "a", since: "2026-12-06", versions: 1 }, "- good looks like: 20", [])).toMatchObject({ verdict: "unclear" });
    expect(asked).toBe(0);
    expect(await judgeSlot(ask, { key: "a", since: "2026-12-06", versions: 1 }, "- good looks like: 20", ["week of 2026-12-07: ran"])).toEqual({ verdict: "dead", why: "0 of 20" });
    expect(asked).toBe(1);
  });
});

describe("autopilot steps in only on a trigger", () => {
  it("her note: dated in the last 7 days fires, day 8 does not", () => {
    expect(noteTrigger(pb("  - 2026-12-01: push Spanish").text, "2026-12-08")).toMatchObject({ read: true, fired: "her note of 2026-12-01" });
    expect(noteTrigger(pb("  - 2026-12-01: push Spanish").text, "2026-12-09")).toMatchObject({ read: true, fired: null });
    expect(noteTrigger("### X\n- key: x", "2026-12-09")).toMatchObject({ read: false });
  });
  it("a season date: within 14 days fires, day 15 and a past date do not", () => {
    expect(seasonTrigger({ x: "2026-12-20" }, "x", "2026-12-06").fired).toMatch(/season date/);
    expect(seasonTrigger({ x: "2026-12-21" }, "x", "2026-12-06").fired).toBeNull();
    expect(seasonTrigger({ x: "2026-12-01" }, "x", "2026-12-06").fired).toBeNull();
    expect(seasonTrigger({ error: "model down" }, "x", "2026-12-06")).toMatchObject({ read: false, why: "model down" });
    expect(seasonTrigger({ x: "spring" }, "x", "2026-12-06")).toMatchObject({ read: false });
  });
  it("a number moves: at least 3 and a quarter of last week's; the first week only records", () => {
    const m = "pnp-requests-instagram";
    const row = (v: number) => ({ key: "x", channels: [{ measure: m, label: "requests from Instagram", channel: "instagram", value: v, unread: null }] });
    expect(numberTrigger(row(14), { [m]: 10 }).fired).toBe("a number moved: requests from Instagram 10 → 14");
    expect(numberTrigger(row(12), { [m]: 10 }).fired).toBeNull();
    expect(numberTrigger(row(103), { [m]: 100 }).fired).toBeNull();
    expect(numberTrigger(row(4), { [m]: 2 }).fired).toBeNull();
    expect(numberTrigger(row(5), {})).toMatchObject({ read: true, fired: null, first: true });
    expect(numberTrigger({ key: "x", channels: [{ measure: m, channel: "instagram", value: null, unread: "not read: token" }] }, {})).toMatchObject({ read: false });
    expect(numberTrigger(undefined, {})).toMatchObject({ read: false });
  });
  it("two measures on one channel are both kept and compared, neither over the other", () => {
    const channels = [
      { measure: "pnp-requests", label: "booking requests", kind: "requests", channel: "all", value: 9, unread: null },
      { measure: "pnp-money", label: "dollars received", kind: "money", channel: "all", value: 400, unread: null },
    ];
    const r = numberTrigger({ key: "porch-and-party", channels }, { "pnp-requests": 1, "pnp-money": 400 });
    expect(r.now).toEqual({ "pnp-requests": 9, "pnp-money": 400 });
    expect(r.fired).toBe("a number moved: booking requests 1 → 9");
  });
  it("a posting queue under 3 fires; 3 does not; a failed read is not read", () => {
    expect(queueTrigger({ x: [{ channel: "pinterest", value: 2, unread: null }] }, "x", 3).fired).toMatch(/pinterest has 2 queued/);
    expect(queueTrigger({ x: [{ channel: "pinterest", value: 3, unread: null }] }, "x", 3).fired).toBeNull();
    expect(queueTrigger({ x: [{ channel: "pinterest", value: null, unread: "not read: gh" }] }, "x", 3)).toMatchObject({ read: false });
    expect(queueTrigger({ error: "reads failed" }, "x", 3)).toMatchObject({ read: false });
  });
  it("the week: a triggered business runs as autopilot, a quiet one does not, an unread one is named not read", async () => {
    const r = await weeklyFocusCheck({ config: CONFIG, today: "2026-12-13", playbooks: { ...PLAYBOOKS, e: pb("  - 2026-12-10: try TikTok") }, seasons: { error: "model down" }, queues: {}, summaries: [], judge: judgeAll(null) });
    expect(r.run.map((x: any) => x.key)).toEqual(["a", "b", "c", "e"]);
    expect(r.run.find((x: any) => x.key === "e")).toMatchObject({ focus: false, why: expect.stringMatching(/stepped in: her note of 2026-12-10/) });
    expect(r.notRead.f!.join(" ")).toMatch(/season: model down/);
    expect(focusLine(r.run[3], r.notRead.e)).toMatch(/not read: season, numbers/);
  });
  it("this week's numbers are kept, so next week compares against them", async () => {
    const pins = (value: number) => [{ key: "f", channels: [{ measure: "f-pins", label: "pin clicks", channel: "pinterest", value, unread: null }] }];
    const w1 = await weeklyFocusCheck({ config: CONFIG, today: "2026-12-06", playbooks: PLAYBOOKS, ...QUIET, summaries: pins(10), judge: judgeAll(null) });
    expect(w1.state.numbers.f).toEqual({ "f-pins": 10 });
    const w2 = await weeklyFocusCheck({ state: w1.state, config: CONFIG, today: "2026-12-13", playbooks: PLAYBOOKS, ...QUIET, summaries: pins(20), judge: judgeAll(null) });
    expect(w2.run.find((x: any) => x.key === "f")?.why).toMatch(/pin clicks 10 → 20/);
  });
  it("no focus business and nothing triggered is a named stop, never a quiet Sunday", async () => {
    const r = await weeklyFocusCheck({ state: { focus: [], queue: [] }, config: CONFIG, today: "2026-12-13", playbooks: { f: pb() }, ...QUIET, judge: judgeAll(null) });
    expect(r.stops[0]).toMatch(/NAMED STOP \[NO_FOCUS\]/);
  });
  it("the saved state wins over the map's start", () => {
    expect(focusState({ focus: [{ key: "z", since: "2026-12-06", versions: 1 }], queue: [] }, CONFIG).focus[0].key).toBe("z");
    expect(focusState(null, CONFIG).queue).toEqual(["d", "e"]);
  });
  it("the season reader asks once and maps each business; no Season line is null without asking", async () => {
    let asked = 0;
    const ask = async () => { asked++; return { text: '{"d":"2026-12-20"}' }; };
    const s = await readSeasons(ask, { d: pb(), g: { text: "### G\n- key: g" } }, ["d", "g"], "2026-12-06");
    expect(s).toEqual({ g: null, d: "2026-12-20" });
    expect(asked).toBe(1);
    expect(await readSeasons(async () => ({ text: null, why: "down" }), { d: pb() }, ["d"], "2026-12-06")).toMatchObject({ error: expect.stringMatching(/down/) });
  });
});

describe("the card says why this business ran this week", () => {
  it("prints the focus line under its own heading", () => {
    const final = { summary: "s", orders: [], tests: [], strategy: {}, blocked: [], refused: [], stops: [], needsHer: [], sided: [] };
    const c = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {}, focus: "on autopilot, stepped in: her note of 2026-12-03" }));
    expect(c).toMatch(/## Why this week\n- On autopilot, stepped in: her note of 2026-12-03/);
  });
});

describe("the creator studios are free favours: recap only", () => {
  it("never step in on a trigger, and finalize plans nothing for them", async () => {
    const r = await weeklyFocusCheck({ config: CONFIG, today: "2026-12-13", playbooks: { ...PLAYBOOKS, "creator-studios": pb("  - 2026-12-12: more reels") }, ...QUIET, judge: judgeAll(null) });
    expect(r.run.map((x: any) => x.key)).not.toContain("creator-studios");
    expect(r.notRead["creator-studios"]).toBeUndefined();
    const f = finalize({ plan: { summary: "s", orders: [{ id: "o1", channel: "search", format: "page", engine: "search-loop", what: "a page", count: 1, inputs: ["x"] }], tests: [], strategy: {} }, verdicts: {}, business: "creator-studios", roster: [], approved: [], today: "2026-12-13" });
    expect([f.orders, f.tests]).toEqual([[], []]);
  });
  it("runWeek reads the recap and asks no model; a failed read is a named stop, a good read is silent (no card)", async () => {
    let asked = 0;
    const ask = async () => { asked++; return { text: null }; };
    const ok = await runWeek("creator-studios", { ask, recap: async () => "3 clips posted", context: { playbooks: {} } });
    expect(ok).toMatchObject({ recapOnly: true, stops: [] });
    expect(ok.card).toBeUndefined();
    const bad = await runWeek("creator-studios", { ask, recap: async () => { throw new Error("D1 down"); }, context: { playbooks: {} } });
    expect(bad.stops[0]).toMatch(/NAMED STOP \[RECAP_UNREAD\]/);
    expect((await runWeek("creator-studios", { ask, context: {} })).stops[0]).toMatch(/no recap reader is built yet/);
    expect(asked).toBe(0);
  });
});

describe("Scooter's address is read from the live friends brain", () => {
  it("unlocks and reads the brain; no passcode, a refused unlock or a failed read is null (items stay held)", async () => {
    const md = "## Settled decisions\n- 2026-12-05 — TEST Scooter: scooter-test@example.com";
    const fake = (unlockOk: boolean, brainOk: boolean) => async (url: string) => (url.endsWith("/unlock")
      ? new Response("{}", { status: unlockOk ? 200 : 401, headers: { "set-cookie": "boss=TEST; Path=/" } })
      : new Response(JSON.stringify({ data: { body_md: md } }), { status: brainOk ? 200 : 503 }));
    expect(await liveBrainMd("friends", { BOSS_PASSCODE: "TEST" }, fake(true, true))).toBe(md);
    expect(await liveBrainMd("friends", {}, fake(true, true))).toBeNull();
    expect(await liveBrainMd("friends", { BOSS_PASSCODE: "TEST" }, fake(false, true))).toBeNull();
    expect(await liveBrainMd("friends", { BOSS_PASSCODE: "TEST" }, fake(true, false))).toBeNull();
    expect(scooterReply({ from: "scooter-test@example.com", subject: "Re: Top Barz: 2 plans for this week, yours to say yes to", body: "yes\n> quoted" }, md)).toEqual({ label: "Top Barz", items: 2, words: "yes" });
    expect(scooterReply({ from: "other@example.com", subject: "Re: Top Barz: 2 thing(s) for this week, yours to say yes to", body: "yes" }, md)).toBeNull();
    // The subject since 5 Dec 2026 is read too, with or without the TEST mark; another subject is not his reply.
    expect(scooterReply({ from: "scooter-test@example.com", subject: "Re: Top Barz: 2 post ideas for the week of 7 Dec. Yes, no or changes?", body: "yes\n> quoted" }, md)).toEqual({ label: "Top Barz", items: 2, words: "yes" });
    expect(scooterReply({ from: "scooter-test@example.com", subject: "RE: TEST — Top Barz: 1 post idea for the week of 14 Dec. Yes, no or changes?", body: "no" }, md)).toEqual({ label: "Top Barz", items: 1, words: "no" });
    expect(scooterReply({ from: "scooter-test@example.com", subject: "Re: Top Barz: 2 post ideas for next month", body: "yes" }, md)).toBeNull();
  });
});

describe("Scooter's held-items email asks him, in plain words", () => {
  it("leads with what and when, names each plan by where it goes (no numbers to mix up), says they are plans, and his reply to it is read", () => {
    const items = [{ id: "o1", what: "TEST open-mic recap with three crowd photos", channel: "instagram", format: "post", count: 1 }, { id: "o3", what: "TEST late-night menu, until 1 AM", channel: "google-business-profile", format: "post", count: 2 }];
    const m = heldMailArgs({ label: "Top Barz", week: "2026-12-07", items, address: "scooter-test@example.com" });
    // The ideas are for the week his answer is planned into: the run on Sunday 13 Dec plans the week of 14 Dec.
    expect(m.subject).toBe("Top Barz: 2 post ideas for the week of 14 Dec. Yes, no or changes?");
    // Line 1 promises nothing a yes does not do (a yes posts nothing; it steers Noelle's next plan).
    expect(m.layout.happened).toBe("Two Top Barz post ideas for the week of 14 Dec, not written yet.");
    // The ideas sit above the ask under their own name, in this email only.
    expect(m.layout).toMatchObject({ detailsFirst: true, detailsTitle: "The two ideas" });
    // As sent (the owner layout through the send door's builder): the two ideas come before the ask, in text and HTML.
    const sent = employeeMail({ from: "Noelle <noelle-test@example.com>", key: "x", reply_to: "noelle-test@example.com", tag: "#noelle", name: "Noelle" }, m);
    expect(sent.text.indexOf("The two ideas:")).toBeGreaterThan(-1);
    expect(sent.text.indexOf("The two ideas:")).toBeLessThan(sent.text.indexOf("Your answer"));
    expect(sent.html.indexOf(">The two ideas<")).toBeLessThan(sent.html.indexOf(">Your answer<"));
    // One ask: a plain heading, no count and no "1." (5 Dec 2026 review sr_mxajdnemyh1e).
    expect(sent.text).not.toMatch(/Decide \(1\)|^1\. Reply/m);
    expect(sent.html).not.toMatch(/Decide \(1\)|>1\. Reply/);
    expect(m.layout.details).toEqual(["Instagram post: TEST open-mic recap with three crowd photos", "Google Business Profile post, 2 of them: TEST late-night menu, until 1 AM"]);
    // His yes is filed as his words for Noelle's next plan (releasing the posts the same week is on the Not built list): the ask never promises more.
    // What his answer sets off, with the day (5 Dec 2026 review sr_mxajdnemyh1e): filed, planned from on the next Sunday run.
    expect(m.layout.decide).toEqual([{ title: "Reply yes, no, or what to change (like “skip the Instagram one”).", body: "Say yes and on Sunday 13 Dec I plan them into the week of 14 Dec; every post still comes back to you for a yes before it goes live. With no reply, nothing posts." }]);
    // The bold line is the action alone; Noelle is said to be an AI assistant.
    expect(sent.html).toMatch(/font-weight:600">Reply yes, no, or what to change \(like “skip the Instagram one”\)\.<\/p><p style="margin:0 0 10px">Say yes and on Sunday 13 Dec/);
    // Who is writing is the last line (her ruling 1 Jan 2027), in the text and in the HTML, once.
    expect(sent.text.trimEnd().split("\n").at(-1)).toBe("Sent by Noelle, an AI assistant for Sequoia Taylor.");
    expect(sent.text.match(/AI assistant/g)).toHaveLength(1);
    expect(sent.html.indexOf("Sent by Noelle, an AI assistant")).toBeGreaterThan(sent.html.indexOf("A reply to this email reaches Noelle."));
    expect(JSON.stringify(m)).not.toMatch(/\bo[13]\b|thing\(s\)|\b[12]\. |go ahead/);
    const one = heldMailArgs({ label: "Top Barz", week: "2026-12-07", items: items.slice(0, 1), address: "x@example.com" });
    expect(one.layout.happened).toMatch(/^One Top Barz post idea for the week of 14 Dec, not written yet/);
    expect(JSON.stringify(one.layout.decide[0])).not.toMatch(/for example/);
    const md = "## Settled decisions\n- Scooter's address: scooter-test@example.com\n";
    expect(scooterReply({ from: "scooter-test@example.com", subject: `Re: ${m.subject}`, body: "skip the Instagram one" }, md)).toEqual({ label: "Top Barz", items: 2, words: "skip the Instagram one" });
  });
});

describe("the card's Held back list stays on one phone screen", () => {
  it("one line per reason, at most four, the rest counted", () => {
    const refused = Array.from({ length: 30 }, (_, i) => ({ id: `o${i + 1}`, why: i < 25 ? "ROSTER_BROKEN: a field is not read" : `TEST reason ${i}` }));
    const final = { summary: "s", orders: [], tests: [], strategy: {}, blocked: [], refused, stops: [], needsHer: [], sided: [] };
    const c = cardText(renderCard({ label: "X", business: "x", week: "2026-12-07", final, scorecard: { sources: [], rivals: [], stops: [] }, verdicts: {} }));
    // 25 refusals with a setup-fault code are counted once in line 1, in plain words, with who fixes it; never 25 ids.
    expect(c).toContain("Noelle planned 30 things: 25 are held by a setup fault and 5 were refused. The setup fault: X's channel list in the playbook could not be read. That is Claude's to fix, not yours");
    expect(c).not.toMatch(/\bo1\b|o25|ROSTER_BROKEN/);
    expect(c.match(/, refused. TEST reason/g)?.length).toBe(4);
    expect(c).toMatch(/- 1 more line not shown/);
    expect(c.length).toBeLessThanOrEqual(CARD_MAX_CHARS);
  });
});

describe("a TEST card is re-sent when it changed, never twice the same", () => {
  it("a changed TEST card gets a new send key; a live card keeps one key a day", () => {
    const c1 = { subject: "TEST — a", happened: "x", details: [], decide: [] };
    const c2 = { ...c1, happened: "y" };
    expect(cardSendKey("kmp", "2026-12-06", true, c1)).not.toBe(cardSendKey("kmp", "2026-12-06", true, c2));
    expect(cardSendKey("kmp", "2026-12-06", true, c1)).toBe(cardSendKey("kmp", "2026-12-06", true, { ...c1 }));
    expect(cardSendKey("kmp", "2026-12-06", false, c1)).toBe(cardSendKey("kmp", "2026-12-06", false, c2));
  });
});
