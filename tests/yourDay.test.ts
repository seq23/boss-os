/**
 * SIMONE'S ONE MORNING EMAIL (owner, 23 Oct 2026, rule 1 of the email fix; mock-up board 1).
 * Built from fixtures shaped like the live reads and the section files D and L write (fake names:
 * the repo is public).
 */
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { approvalAsk, waitingDraftsLine, brainsSectionFor, neverMissTwice, qualitySectionFor, buildDay, replyContext, briefingLateLine, briefingBelowLine, briefingDecision, briefingLines, bounceLine, BRIEFING_CAP, briefingInProgress, bossDecisions, selfStartedWaiting, selfWaitingRepairs } from "../scripts/ops/your-day.mjs";
import { briefingForYou } from "../src/shared/boss/mail/forYouLine.mjs";
import { plainProblems } from "../src/shared/boss/mail/plain.mjs";
import { sendersFor, employeeMail } from "../scripts/ops/notify.mjs";
import { morningSection } from "../src/shared/boss/openLoops/openLoops.mjs";
import { writeMorningSection, addMorningLines, readMorningSections, clearToldSections, morningSectionProblems, MORNING_SECTIONS } from "../src/shared/boss/mail/morning.mjs";

// Friday 23 Oct 2026, 07:15 Central (12:15 UTC) — after Camille's report landed.
const NOW = Date.parse("2026-10-23T12:15:00Z");
const at = (iso: string) => Date.parse(iso);
const stamp = new Date(NOW).toISOString();
const G = "https://mail.google.com/mail/u/0/#all/";
const BOSS = "https://boss.sequoiataylor.com/";
const DATA = {
  diary: [{ title: "Call with Example Partners", with: "A. Person", scheduled_at: at("2026-10-23T15:00:00Z"), location: null }],
  tasks: [
    { id: "tsk_a1b2c3d4", title: "2 comments on the channel need your word", status: "awaiting_approval", employee_id: "emp_relationship", employee_name: "Monique", due: null },
    { id: "tsk_b1b2c3d4", title: "Research referral fees", status: "running", employee_id: "emp_research", employee_name: "Camille", due: "2026-10-27T22:00:00Z" },
  ],
  approvals: [{ id: "apr_x1", title: "Renew the example.com domain" }],
  repoChanges: [{ id: "rc_x1", repo: "creator-studios", phase: "asking" }],
  briefing: { for_day: "2026-10-23", headline: "Markets flat", summary: "Markets flat. Rates unchanged.", sections: [
    { key: "top_5_headlines", bullets: ["Not this one."] },
    { key: "one_minute_summary", bullets: ["Rates held.", "A large AI secondary priced up.", "Two IPO filings.", "A launch slipped.", "One ruling on fund disclosure.", "A sixth line never shows."] },
  ] },
  bounceFixes: { replaced: 4, dropped: 0, restarted: ["The Industry Guides"] },
  paused: new Set<string>(),   // as if the brokerage were resumed: these cases prove the grids still render then
  morning: {
    deals: { section: "deals", at: stamp, rows: [
      { company: "Company A", side: "Buy", size: "$1B", from: "Broker One", tag: "Rainmaker", url: `${G}a1` },
      { company: "Company B", side: "Sell", size: "$300M", price: "$138", from: "Broker Two (Firm X)", url: `${G}b2` },
    ], link: { label: "See the full grid", url: BOSS } },
    monique_found: { section: "monique_found", at: stamp, lines: ["For your $1B Company A buyer: 5 funds hold $310M between them."], link: { label: "See holders and drafts", url: BOSS } },
    lp: { section: "lp", at: stamp, decide: [{ title: "Reply to an LP who wants a call", body: "Replied Tuesday; not sent yet.", buttons: [{ label: "Send as is", url: `${G}d1` }, { label: "Edit, then send", url: `${G}d1e` }, { label: "Skip", url: `${BOSS}tap/${"a".repeat(24)}?do=skip` }], priority: 10 }] },
    prospects: { section: "prospects", at: stamp, lines: ["Prospecting: 12 new buyers found, 3 follow-ups sent, 1 interested."] },
    tail: { section: "tail", at: stamp, lines: ['Your email "Fix the footer": Danielle fixed the footer link and it is live.', "Line four.", "Line five."] },
    catchups: { section: "catchups", at: stamp, decide: [{ title: "Catch up with a past partner", body: "They bought Company A last year and it is moving.", buttons: [{ label: "Send", url: `${G}c1` }, { label: "Skip", url: BOSS }] }] },
    eightraise: { section: "eightraise", at: stamp, credits: { used: 3, budget: 75, kept: 30 } },
  },
  feed: { items: [
    { kind: "deadline", title: "9:00 AM · Riley M. · Party setup", detail: "", due: "2026-10-23" },
    { kind: "money", title: "Jordan P. · Waiting for deposit", detail: "$180 due ($130 + $50 refundable deposit)", due: null },
  ] },
};

describe("the one morning email", () => {
  const e = buildDay(DATA, NOW);
  it("brokerage paused (4 Dec 2026): no deals grid, no Monique found, no 8Raise line, even when their sections carry data", () => {
    const { paused: _resumed, ...live } = DATA as any;
    const broke = { ...live.morning, eightraise: { section: "eightraise", at: live.morning.eightraise.at, credits: { used: 74, budget: 75, kept: 30 } } };
    const e = buildDay({ ...live, morning: broke }, NOW);
    expect(e.text).not.toMatch(/New deals|Monique found|8Raise/);
    expect(buildDay({ ...DATA, morning: broke }, NOW).text).toMatch(/New deals[\s\S]*Monique found[\s\S]*8Raise/);   // the same data, resumed, shows all three
  });

  it("passes the gate and is in her order: Decide, deals, Monique found, done, systems, catch-ups, Valerie, sign-off; no 8Raise line when nothing is wrong", () => {
    expect(e.problems).toEqual([]);
    expect(plainProblems({ ...e, kind: "morning" })).toEqual([]);
    const heads = ["Decide (4)", "New deals since yesterday (2)", "Monique found", "Moving without you", "Systems", "Catch up with", "Porch & Party: To do for Valerie", "— Simone"];
    const idx = heads.map((h) => e.text.indexOf(h));
    expect(idx.every((n) => n >= 0), JSON.stringify(idx)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(e.subject).toBe("Friday: 4 decisions, 2 new deals");
    // Rebuilt 21 Dec 2026: line 1 is the verdict, built from the same counts as the blocks; the calendar follows.
    expect(e.text.split("\n").slice(0, 2)).toEqual(["Good morning. Here is your Friday, October 23. 4 decisions for you.", "On your calendar: 10 am CT Call with Example Partners with A. Person."]);
    // The briefing headlines are not in the email any more: one link to the whole briefing.
    expect(e.text).not.toMatch(/This morning's briefing|Rates held/);
    // Owner, 24 Oct 2026: the 8Raise footer only when something is wrong (3 of 75 used is fine).
    expect(e.text).not.toMatch(/8Raise/);
  });
  it("Decide: three cards in the email, the count is the whole count, the rest named by number with a link, the digest keeps all four, each opens its own screen", () => {
    const decide = e.text.slice(e.text.indexOf("Decide (4)"), e.text.indexOf("New deals"));
    // 18 Nov 2026: two links per decision (Send as is, Change it on its own screen), then Drop for good.
    expect(decide).toMatch(/^Decide \(4\)\n1\. Reply to an LP who wants a call\nReplied Tuesday; not sent yet\.\n- Reply "1: …" to this email to answer this one\.\n- Send as is: https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/d1\n- Change it: /);
    expect(decide).toContain("2. Renew the example.com domain");
    for (const n of [1, 2, 3]) expect(decide).toContain(`Reply "${n}: …" to this email to answer this one.`);
    expect(decide).toContain("3. Start Danielle's plan for creator-studios?");
    // 21 Dec 2026: at most 3 cards; the fourth is a link, and the digest Boss OS keeps holds all four.
    expect(decide).toContain("Also yours, by number: 4. Monique is waiting");
    expect(decide).not.toContain('Reply "4: …"');
    expect(decide).toContain("Open them on Today: https://boss.sequoiataylor.com/?tab=today");
    expect(e.html).toMatch(/<a href="https:\/\/boss\.sequoiataylor\.com\/\?tab=today"[^>]*>[^<]*<\/a>/);
    expect(decide).not.toContain("past partner");
    const numbered = decide.split("\n").filter((l) => /^\d+\. /.test(l));
    expect(numbered).toHaveLength(3);
    const screens = [...decide.matchAll(/(?:Change it|Open ›): (https:\/\/boss\.sequoiataylor\.com\/\?morning\S+)/g)].map((m) => m[1]);
    expect(screens).toHaveLength(3);
    expect(screens.every((u) => /^https:\/\/boss\.sequoiataylor\.com\/\?morning=2026-10-23&item=decide-[0-9a-f]{10}$/.test(u!))).toBe(true);
    expect(e.digest.decide).toHaveLength(4);
    expect(e.digest.decide.slice(0, 3).map((d: any) => d.screen)).toEqual(screens);
    expect(e.digest.decide.slice(0, 3).map((d: any) => d.title)).toEqual(numbered.map((l) => l.replace(/^\d+\. /, "")));
    // Each kept card carries its key, so her "N: …" reply reaches the card it numbers (27 Oct 2026).
    expect(e.digest.decide.map((d: any) => d.key)).toContain("approval:apr_x1");
    expect(e.digest.decide.some((d: any) => String(d.key).startsWith("rc:"))).toBe(true);
    expect(decide).toContain("Answer it in your Inbox: https://boss.sequoiataylor.com/?tab=inbox&approval=apr_x1");
    expect(decide).not.toMatch(/: https:\/\/boss\.sequoiataylor\.com\/\n/);
    expect(e.html).toMatch(/<a href="https:\/\/mail\.google\.com\/mail\/u\/0\/#all\/d1" style="display:inline-block[^"]*">Send as is<\/a>/);
  });
  it("deals are grid rows, each opening its own deal screen, with NO Drop for good (21 Dec 2026: only items that come back until she acts)", () => {
    expect(e.text).toMatch(/- Company A · Buy · \$1B · Broker One — Open ›: https:\/\/boss\.sequoiataylor\.com\/\?morning=2026-10-23&item=deal-[0-9a-f]{10}\n/);
    expect(e.text).toMatch(/- Company B · Sell · \$300M @ \$138 · Broker Two \(Firm X\) — Open ›: [^\n]*\n/);
    const grid = e.text.slice(e.text.indexOf("New deals since"), e.text.indexOf("Moving without you"));
    expect(grid).not.toContain("Drop for good");
    expect(e.text).not.toMatch(/· Rainmaker — /);
    expect(e.digest.deals.map((d: any) => [d.company, d.email_url])).toEqual([["Company A", `${G}a1`], ["Company B", `${G}b2`]]);
    expect(e.text).toContain(`See the full grid: ${BOSS}`);
    expect(e.html).toMatch(/<table role="presentation"/);
  });
  it("Drop for good appears only on Decide cards, still-yours and catch-up items, never on deals, Monique found, Moving without you or open loops", () => {
    const dropsIn = (from: string, to: string) => (e.text.slice(e.text.indexOf(from), e.text.indexOf(to)).match(/Drop for good/g) ?? []).length;
    expect(dropsIn("Decide (4)", "New deals")).toBe(3);
    expect(dropsIn("Catch up with", "Porch & Party")).toBe(1);
    expect(dropsIn("New deals since", "Catch up with")).toBe(0);
    expect(e.text.match(/Drop for good/g)).toHaveLength(4);
  });
  it("the briefing is one link: no headlines and no briefing section in the email, the full briefing is on its screen", () => {
    expect(e.text).not.toMatch(/This morning's briefing|Rates held|IPO filings/);
    expect(e.text).toContain("Read the full briefing →: https://boss.sequoiataylor.com/?view=briefing");
    expect(e.html).toMatch(/<a href="https:\/\/boss\.sequoiataylor\.com\/\?view=briefing"[^>]*>Read the full briefing →<\/a>/);
    expect(e.html).not.toMatch(/<details|Show the full briefing/);
  });
  it("Moving without you: the bounce agent's one line first, three lines and nothing after them, each opening its screen, no Drop for good", () => {
    const done = e.text.slice(e.text.indexOf("Moving without you"), e.text.indexOf("Systems")).split("\n").filter((l) => l.startsWith("- "));
    expect(done[0]).toMatch(/^- Replaced 4 outreach addresses that bounced with working ones from each company's own site; outreach restarted \(The Industry Guides\)\. — See it: https:\/\/boss\.sequoiataylor\.com\/\?morning=2026-10-23&item=done-[0-9a-f]{10}$/);
    expect(done.length).toBe(3);
    expect(done.join("\n")).not.toContain("Drop for good");
    expect(e.text).not.toMatch(/\+\d+ more on Today/);
    const counted = buildDay({ ...DATA, updates: { line: "7 updates, 13 reminders on your Updates page, all just so you know." } } as any, NOW);
    expect(counted.text).not.toContain("Updates page");
    expect(e.digest.done).toHaveLength(5);
  });


  it("Valerie's box: one calm line per customer from the site's own list, boxed (25 Oct 2026)", () => {
    expect(e.text).toContain("- Riley M. · 9:00 AM party setup\n");
    expect(e.text).toContain("- Jordan P. · waiting for deposit, $180 due ($130 + $50 refundable deposit)\n");
    expect(e.text).not.toContain("Money: ");
    expect(e.html).toContain("faf6ec");
  });
  it("goes out through employeeMail as laid out, signed by Simone, with its code and its kind in the header", () => {
    process.env.BOSS_OS_MAIL_KEY = "test-key-not-real";
    const p = employeeMail(sendersFor("Simone")[0]!, { to: "owner@example.com", subject: e.subject, text: e.text, prelaid: e });
    expect(p.html).toBe(e.html);
    expect(p.headers).toEqual({ "X-Boss-Ref": "yd_20261023", "X-Boss-Kind": "morning", "X-Boss-Layout": "digest", "X-Boss-Owner-Line": "1" });
    // The digest shows no REF: each of its cards has its own reply form.
    expect(p.subject).not.toMatch(/REF BOS-/);
    delete process.env.BOSS_OS_MAIL_KEY;
  });
});

describe("a late or below-standard briefing is said in the email, never left out (owner, 13 Nov 2026)", () => {
  const base = { diary: [], tasks: [], approvals: [], repoChanges: [], feed: null, feedError: null, morning: {} };
  it("yesterday's report is showing and today's run is on its way: the section says when it arrives", () => {
    // 23 Oct 2026, 07:45 Central; today's run lands by 08:15.
    const by = Date.parse("2026-10-23T13:15:00Z");
    const late = buildDay({ ...base, briefing: { ...DATA.briefing, for_day: "2026-10-22", arriving_by: by } }, NOW);
    expect(late.problems).toEqual([]);
    expect(late.text).toMatch(/Briefing late, arriving by 8:15 am\b.*It will be on your Today page\./);
    expect(late.text).toContain("Read the last briefing");
    // A late briefing is said, and is not a thing that stopped.
    expect(late.text.split("\n")[0]).not.toMatch(/stopped/);
    expect(briefingLateLine({ arriving_by: by }, NOW)).toMatch(/arriving by 8:15 am/);
    // A time already past is not promised again.
    expect(briefingLateLine({ arriving_by: NOW - 60_000 }, NOW)).toMatch(/no run is on its way/);
    expect(briefingLateLine(null, NOW)).toMatch(/no run is on its way/);
  });

  it("a best attempt below the standard is said on the briefing itself, never as a banner in the email (panel, 21 Dec 2026)", () => {
    const partial = { ...DATA.briefing, status: "partial", shortfalls: ["Below the standard today: 3 of 5 headlines; 14 sources (the standard is 20).", "1 source is a bare homepage."] };
    expect(briefingBelowLine(partial)).toBe("Best attempt today, below the usual standard: 3 of 5 headlines; 14 sources (the standard is 20).");
    const mail = buildDay({ ...base, briefing: partial }, NOW);
    expect(mail.problems).toEqual([]);
    expect(mail.text).not.toMatch(/Best attempt/);
    expect(mail.text).toContain("Read the full briefing");
    // At the standard, or partial for an older reason, nothing is added.
    expect(briefingBelowLine({ ...DATA.briefing, status: "complete", shortfalls: ["1 source is a bare homepage."] })).toBeNull();
    expect(briefingBelowLine({ ...DATA.briefing, status: "partial", shortfalls: ["5 things could not be verified."] })).toBeNull();
    expect(buildDay({ ...base, briefing: { ...DATA.briefing, status: "complete", shortfalls: [] } }, NOW).text).not.toMatch(/Best attempt/);
  });
});

describe("an empty or broken morning still reads plainly", () => {
  it("nothing to decide and no empty blocks: a section with nothing in it is left out, a feed that did not load included", () => {
    const empty = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: null, feedError: "the site answered 401", morning: {} }, NOW);
    expect(empty.problems).toEqual([]);
    expect(empty.subject).toBe("Friday: nothing to decide");
    expect(empty.text.split("\n")[0]).toBe("Good morning. Here is your Friday, October 23. Nothing to do.");
    expect(empty.text).not.toMatch(/^Decide \(\d+\)$/m);
    expect(empty.text).not.toMatch(/New deals|Monique found|Moving without you|Catch up with|8Raise/);
    // No run is on its way: the line says so and never invents a time (13 Nov 2026).
    expect(empty.text).toContain("Briefing late: no run is on its way right now, so it may not arrive today. The team is fixing it.");
    // Owner, 13 Nov 2026: no "nothing here" lines. Valerie's block shows only when her list holds something.
    expect(empty.text).not.toMatch(/Valerie|No new deals|did not load|No deadlines/);
    const quiet = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, weekAhead: { tasks: [], loops: [] }, calendar: [], morning: { deals: { section: "deals", at: stamp, rows: [] }, monique_found: { section: "monique_found", at: stamp, lines: [], grid: [] }, open_loops: { section: "open_loops", at: stamp, title: "Your open loops: 3, none overdue", lines: [] } }, prospects: { replies: [], sent: [], next: [], totals: {}, stops: [] } } as any, Date.parse("2026-10-26T12:00:00Z"));
    expect(quiet.text).not.toMatch(/Valerie|New deals|Monique found|Prospect emails|Done for you|open loops|This week|Codex/i);
    // The seat-order footer is gone, whatever the setting says.
    const seat = buildDay({ ...DATA, settings: [{ key: "seat_order_openai_first", value: "on", updated_at: NOW }] } as any, NOW);
    expect(seat.text).not.toMatch(/Codex|ChatGPT/);
  });
  it("a producer's line that is not plain is dropped and named, never holds the whole email", () => {
    const bad = buildDay({ ...DATA, morning: { ...DATA.morning, monique_found: { section: "monique_found", at: stamp, lines: ["I could not read the filings today.", "Kept line."] } } }, NOW);
    expect(bad.problems).toEqual([]);
    expect(bad.text).toContain("- Kept line.");
    expect(bad.dropped).toEqual([expect.stringMatching(/^monique_found line 1: "I could not read"/)]);
  });
  it("Mondays carry this week's deadlines in the same email — there is no second Monday email", () => {
    const monday = Date.parse("2026-10-26T12:15:00Z");
    const m = buildDay({ ...DATA, briefing: { ...DATA.briefing, for_day: "2026-10-26" }, calendar: [], weekAhead: { tasks: [{ id: "tsk_b1b2c3d4", title: "Research referral fees", status: "running", employee_name: "Camille", due: "2026-10-27" }], loops: [] } }, monday);
    expect(m.problems).toEqual([]);
    expect(m.text).toContain("Your week ahead, from Simone");
    expect(m.text).toContain("- Due Tue: Research referral fees (Camille).");
    expect(m.html).toContain("?task=tsk_b1b2c3d4");
  });
});

describe("Camille's briefing and the send time (coordinator finding, 23 Oct 2026)", () => {
  it("waits from 06:40 for today's report, sends the moment it lands, and at 07:45 Central sends without it", () => {
    expect(BRIEFING_CAP).toEqual({ hour: 7, minute: 45 });
    const at0640 = Date.parse("2026-10-23T11:40:00Z");
    const at0744 = Date.parse("2026-10-23T12:44:00Z");
    const at0745 = Date.parse("2026-10-23T12:45:00Z");
    expect(briefingDecision(null, at0640)).toBe("wait");
    expect(briefingDecision({ ...DATA.briefing, for_day: "2026-10-22" }, at0744)).toBe("wait");
    expect(briefingDecision(DATA.briefing, at0640)).toBe("send");
    expect(briefingDecision(null, at0745)).toBe("send_late");
    // After the clocks change (CST, UTC−6) the cap is still 07:45 on her clock.
    expect(briefingDecision(null, Date.parse("2026-11-02T13:44:00Z"))).toBe("wait");
    expect(briefingDecision(null, Date.parse("2026-11-02T13:45:00Z"))).toBe("send_late");
  });
  it("the three headlines come from the one-minute summary, else the report's summary sentences; each is one line", async () => {
    const { headline, HEADLINE_CHARS } = await import("../scripts/ops/your-day.mjs");
    expect(briefingLines(DATA.briefing, "2026-10-23")?.length).toBe(3);
    // A long line stops at its last whole sentence that fits, citation kept; a short one is untouched.
    const long = "Rates were held again by a committee that split seven to five on the vote [1]. Markets now expect the first cut in March, and the two-year yield fell eleven basis points on the day, its largest move since the summer.";
    expect(headline(long)).toBe("Rates were held again by a committee that split seven to five on the vote [1].");
    expect(headline("Two filings.")).toBe("Two filings.");
    const noStop = headline("a".repeat(30) + " " + "word ".repeat(60));
    expect(noStop.length).toBeLessThanOrEqual(HEADLINE_CHARS + 1);
    expect(noStop).toMatch(/word…$/);
    expect(briefingLines({ for_day: "2026-10-23", sections: [{ key: "one_minute_summary", bullets: [long, "Two filings."] }] }, "2026-10-23")).toEqual([headline(long), "Two filings."]);
    expect(briefingLines({ for_day: "2026-10-23", summary: "One. Two." }, "2026-10-23")).toEqual(["One.", "Two."]);
    expect(briefingLines({ ...DATA.briefing, for_day: "2026-10-22" }, "2026-10-23")).toBeNull();
  });
  it("the bounce agent's line says nothing when it did nothing", () => {
    expect(bounceLine(null)).toBeNull();
    expect(bounceLine({ replaced: 0, dropped: 0, restarted: [] })).toBeNull();
    expect(bounceLine({ replaced: 1, dropped: 2, restarted: [] })).toBe("Replaced 1 outreach address that bounced with working ones from each company's own site; removed 2 bounced addresses for good (no working address was published).");
  });
});

describe("what her reply carries to Simone's task", () => {
  it("keeps the email she is answering and leaves the calendar (people's names) out", () => {
    const ctx = replyContext(buildDay(DATA, NOW).text);
    expect(ctx).toContain("Start Danielle's plan for creator-studios?");
    expect(ctx).toContain("Porch & Party: To do for Valerie");
    expect(ctx).not.toMatch(/Example Partners|A\. Person/);
  });
});

describe("the morning section files (the interface D and L write)", () => {
  it("names every section the contract lists", () => {
    for (const s of ["deals", "monique_found", "lp", "prospects", "catchups", "eightraise"]) expect(MORNING_SECTIONS).toContain(s);
  });
  it("writes, reads, skips stale and broken files by name, appends without repeats, and clears what was told", () => {
    const dir = mkdtempSync(join(tmpdir(), "morning-"));
    writeMorningSection("deals", { rows: [{ company: "Company A" }] }, { dir, now: NOW });
    writeMorningSection("lp", { lines: ["old"] }, { dir, now: NOW - 40 * 3_600_000 });
    writeFileSync(join(dir, "prospects.json"), "{ not json");
    addMorningLines("tail", { lines: ["one"] }, { dir, now: NOW });
    addMorningLines("tail", { lines: ["one", "two"] }, { dir, now: NOW });
    const { sections, skipped } = readMorningSections({ dir, now: NOW });
    expect(Object.keys(sections).sort()).toEqual(["deals", "tail"]);
    expect(sections.tail!.lines).toEqual(["one", "two"]);
    expect(skipped.join(" | ")).toMatch(/lp: stale/);
    expect(skipped.join(" | ")).toMatch(/prospects: does not parse/);
    clearToldSections(["tail"], { dir });
    expect(readdirSync(dir).filter((f) => f === "tail.json")).toEqual([]);
  });
  it("refuses a Decide item without a one-tap button and a section it does not know", () => {
    expect(morningSectionProblems({ section: "lp", at: stamp, decide: [{ title: "x", buttons: [] }] })).toEqual(["decide[0] has no one-tap button"]);
    expect(morningSectionProblems({ section: "nope", at: stamp })).toEqual(['unknown section "nope"']);
    expect(() => writeMorningSection("lp", { decide: [{ title: "x", buttons: [{ label: "Go", url: "/api/x" }] }] }, { dir: mkdtempSync(join(tmpdir(), "m-")) })).toThrow(/without a real link/);
  });
});

describe("a duty-change approval and its task are one plain decision (2 Nov 2026)", () => {
  it("renders once, says who wants what and what yes does, and leaks no system words", () => {
    const title = 'Change how Robin duty "Example listings: renew and keep them true" works';
    const task = {
      id: "tsk_dc1", title, status: "awaiting_approval", approval_id: "apr_dc1", employee_id: "emp_repo", employee_name: "Danielle", due: null,
      input: JSON.stringify({ prompt: "The owner asked for a change to the standing duty duty_x. Her words: Renew the listings every Monday instead. Thanks." }),
    };
    const approval = { id: "apr_dc1", title, summary: "Intake assigned this USER_ONLY. Trading lane work. No model receives execution authority here.", risk: "high", origin_type: "tasks", origin_id: "tsk_dc1", payload: JSON.stringify({ task_id: "tsk_dc1" }) };
    const e = buildDay({ ...DATA, tasks: [task], approvals: [approval], repoChanges: [], morning: {} }, NOW);
    const decide = e.text.slice(e.text.indexOf("Decide ("), e.text.indexOf("\n\n", e.text.indexOf("Decide (") + 1 + 200));
    expect(e.text.match(/Example listings: renew and keep them true/g)?.length).toBe(1); // named once, in the title (7 Nov 2026)
    expect(decide).toMatch(/^Decide \(1\)/);
    // The change itself, in one line (7 Nov 2026): she can say yes or no to it.
    expect(e.text).toContain("The change: Renew the listings every Monday instead. Danielle makes it as you asked.");
    expect(e.text).toMatch(/Yes lets Danielle make it; no keeps Robin's duty as it is\./);
    expect(e.text).not.toMatch(/Intake assigned|execution authority|USER_ONLY|Risk: high|is waiting for your word/i);
    expect(plainProblems({ subject: e.subject, text: e.text, layout: e.layout })).toEqual([]);
  });
});

// Times follow her Mac's zone, Central in brackets when away (6 Nov 2026; was Central with no label).
describe("the morning email's times are in her zone", () => {
  it("in New York: Eastern first, Central in brackets", () => {
    expect(buildDay({ ...DATA, ownerTz: "America/New_York" }, NOW).text.split("\n")[1]).toContain("On your calendar: 11 am ET (10 am CT) Call with Example Partners");
  });
  it("at home, or unread: Central", () => {
    expect(buildDay({ ...DATA, ownerTz: "America/Chicago" }, NOW).text.split("\n")[1]).toContain("On your calendar: 10 am CT Call");
    expect(buildDay({ ...DATA, ownerTz: null }, NOW).text.split("\n")[1]).toContain("On your calendar: 10 am CT Call");
  });
});

describe("a task title on her card says you, not her (7 Nov 2026 live read)", () => {
  it("her own things and what she does turn to the second person; another woman's do not", async () => {
    const { toYou } = await import("../src/shared/boss/mail/plain.mjs");
    expect(toYou("senders in her personal Gmail she never opens")).toBe("senders in your personal Gmail you never open");
    expect(toYou("Valerie gets her own copy")).toBe("Valerie gets her own copy");
  });
});

describe("a duty-change card names the change, not its label (7 Nov 2026 live read)", () => {
  it("skips the label and the keep-as-now line; keeps what changes", async () => {
    const { theChange } = await import("../scripts/ops/your-day.mjs");
    expect(theChange("Change to Robin's listings duty (my ruling, 1 Nov). Your call, no need to ask me back. The listings work well; keep doing them as now. Add this: the listings should show more real work.")).toBe("The listings should show more real work.");
    expect(theChange("Change to Robin's duty.")).toBeNull();
    expect(theChange("Add this: show more of OUR REAL WORK.")).toBe("Show more of our real work.");
  });
});

describe("your open loops: hers only, the same row once, five at most, three mornings each (owner, 13 Nov 2026)", () => {
  const PAGE = "https://boss.sequoiataylor.com/?tab=loops";
  const row = (n: number, id = `olp_syn${n}`) => ({ text: `Loop ${n} (due Mon 2 Nov). Did this happen?`, links: [{ label: "Open ›", url: `${PAGE}&loop=${id}` }] });
  const day = (lines: any[], told: any = {}) => buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, told, morning: { open_loops: { section: "open_loops", at: new Date(NOW).toISOString(), title: "Your open loops: 47, 31 overdue", lines, link: { label: "See every open loop →", url: PAGE } } } } as any, NOW);
  it("a long list is five rows, with no count, no '+N more' and no team line", () => {
    const e = day([...Array.from({ length: 17 }, (_, i) => row(i + 1)), { text: "+12 more of yours on Open Loops.", links: [{ label: "Open ›", url: PAGE }] }, { text: "The team has 9 more, 2 past their date, and is working on them.", links: [{ label: "Open ›", url: PAGE }] }]);
    expect(e.problems).toEqual([]);
    expect(e.text).toContain("Loop 5 (due");
    expect(e.text).not.toContain("Loop 6 (due");
    // Her words only: the tap links carry tokens minted from the clock, which can hold "47" (shard 3/4 red, run 45040505906).
    expect(e.text.replace(/https?:\/\/\S+/g, "")).not.toMatch(/more of yours|more overdue|The team has|\b47\b|31 overdue/);
  });
  it("a row about the system's own work is never hers, even in a copy that lists it", () => {
    const e = day([{ text: "Codex stopped (Stopped:) on a synthetic queue job: 06-example (due Wed Nov 11). Did this happen?", links: [{ label: "Open ›", url: `${PAGE}&loop=olp_synsys` }] }, row(2)]);
    expect(e.text).not.toMatch(/Codex|queue job/);
    expect(e.text).toContain("Loop 2 (due");
  });
  it("from the writer to the email: a typed row stays whatever its title says, and a FAILED row reaches her", () => {
    const loop = (id: string, over: Record<string, unknown>) => ({ id, status: "open", section: "not_finished", business: "personal", owner: "sequoia", due_date: "2026-10-22", next_date: "2026-10-22", row_type: null, ...over });
    const sec = morningSection([
      loop("olp_typed", { title: "Decide whether the invented agent is hired", row_type: "decide" }),
      loop("olp_untyped", { title: "An invented untyped agent note" }),
      loop("olp_lapsed", { title: "An invented team chore", owner: "claude", due_date: "2026-10-10", next_date: "2026-10-10" }),
    ] as any, "2026-10-23", { origin: "https://boss.sequoiataylor.com" });
    const e = day(sec.lines);
    expect(e.text).toContain("Decide whether the invented agent is hired (due");
    expect(e.text).toContain("- Failed: An invented team chore");
    expect(e.text).not.toContain("untyped agent note");
  });
  it("the same row posted five times is one line", () => {
    const e = day([1, 2, 3, 4, 5].map((n) => ({ ...row(1, `olp_syndup${n}`) })).concat([row(2)]));
    expect(e.text.split("Loop 1 (due").length - 1).toBe(1);
    expect(e.text).toContain("Loop 2 (due");
  });
  it("a row shows on three mornings, then leaves the email; with none left the block is gone", () => {
    let told: any = {};
    for (let morning = 1; morning <= 3; morning++) {
      const e = day([row(1)], told);
      expect(e.text, `morning ${morning}`).toContain("Loop 1 (due");
      told = e.memory;
    }
    const fourth = day([row(1), row(2)], told);
    expect(fourth.text).not.toContain("Loop 1 (due");
    expect(fourth.text).toContain("Loop 2 (due");
    expect(day([row(1)], told).text).not.toMatch(/open loops/i);
  });
});

describe("still yours to answer: three showings, and never an answered approval (owner, 13 Nov 2026)", () => {
  const card = { key: "lp:syn1", title: "Reply to An LP at Example Fund", body: "They wrote back.", buttons: [{ label: "Open", url: "https://boss.sequoiataylor.com/?tab=capital" }] };
  const base = { diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] } };
  it("a card she has seen is a thin line on three later mornings, then leaves the email", () => {
    const first = buildDay({ ...base, morning: { lp: { section: "lp", at: new Date(NOW).toISOString(), decide: [card] } } } as any, NOW);
    expect(first.text).toMatch(/^Decide \(1\)$/m);
    let told: any = first.memory;
    for (let d = 1; d <= 4; d++) {
      const at = NOW + d * 86_400_000;
      const e = buildDay({ ...base, told, morning: { lp: { section: "lp", at: new Date(at).toISOString(), decide: [card] } } } as any, at);
      expect(e.text).not.toMatch(/^Decide \(\d+\)$/m);
      // 18 Nov 2026: the carried line is a preview of the card (its title, whose turn, how long).
      if (d <= 3) expect(e.text, `day ${d}`).toMatch(/Still yours to answer\n- Reply to An LP at Example Fund\. Your turn: they've waited \d+ days?\./);
      else expect(e.text, "the fourth later morning").not.toContain("Still yours to answer");
      told = e.memory;
    }
  });
  it("a carried card whose approval she already answered, or whose job no longer waits, is not carried", () => {
    const carried = [
      { id: "decide-synanswered", key: "approval:apr_synanswered", title: "A synthetic library check", days: 4 },
      { id: "decide-synopen", key: "approval:apr_synopen", title: "A synthetic renewal", days: 1 },
      { id: "decide-syntask", key: "task:tsk_syngone", title: "A synthetic held job", days: 2 },
      { id: "decide-synother", key: null, title: "Go to the synthetic dinner?", days: 3 },
    ];
    const e = buildDay({ ...base, carried, approvals: [{ id: "apr_synopen", title: "A synthetic renewal" }], morning: {} } as any, NOW);
    const still = e.text.slice(e.text.indexOf("Still yours to answer"));
    expect(still).toContain("Go to the synthetic dinner?");
    expect(still).not.toContain("A synthetic library check");
    expect(still).not.toContain("A synthetic held job");
  });
});

describe("no card prints a model's own words (owner, 13 Nov 2026)", () => {
  const RAW = "Based on the provided information, I will outline the tasks and responsibilities for each business.\n\n**Businesses:**\n\n1. **A synthetic brokerage**";
  it("a finished result's summary is never printed; a run's keeps only the reason; a plain one-line reason stays", async () => {
    const { plainSummary } = await import("../scripts/ops/your-day.mjs");
    expect(plainSummary({ kind: "task_output", summary: RAW })).toBeNull();
    expect(plainSummary({ kind: "task_output", summary: "A short line that an old writer took from a model." })).toBeNull();
    expect(plainSummary({ kind: "backend_run", summary: `The run asked for your decision before this is used — ${RAW}` })).toBe("The run asked for your decision before this is used.");
    expect(plainSummary({ kind: "manual", summary: RAW })).toBeNull();
    expect(plainSummary({ kind: "judgement_call", summary: "A synthetic guide is drafted and ready to publish" })).toBe("A synthetic guide is drafted and ready to publish.");
    // 23 Nov 2026 live read: a long plan and a two-paragraph reason were dropped whole, so the card had no context.
    const long = `example.org is slipping in search: shown 915 times in four weeks, down from 1,538. ${"A second sentence that runs on and on. ".repeat(8)}CONFIRMED: a raw finding.`;
    const fitted = plainSummary({ kind: "search_fix_plan", summary: long });
    expect(fitted).toMatch(/^example\.org is slipping in search/);
    expect(fitted!.length).toBeLessThanOrEqual(240);
    expect(fitted).not.toMatch(/CONFIRMED/);
    expect(plainSummary({ kind: "judgement_call", summary: "To win back past customers\n\nEvidence: asked her" })).toBe("To win back past customers.");
    const e = buildDay({ ...DATA, tasks: [], approvals: [{ id: "apr_synraw", kind: "task_output", title: "A synthetic library: pages indexed", summary: RAW, origin_type: "tasks", origin_id: "tsk_synraw" }], repoChanges: [], morning: {} } as any, NOW);
    expect(e.problems).toEqual([]);
    expect(e.text).toContain("A synthetic library: pages indexed");
    expect(e.text).not.toMatch(/Based on the provided|I will outline|\*\*/);
  });
});

describe("new deals: one row per company and side (owner, 13 Nov 2026)", () => {
  it("'Fireworks' and 'Fireworks AI' are one row; the other side and other companies stay their own", async () => {
    const { mergeDealRows, companyKey } = await import("../scripts/ops/your-day.mjs");
    expect(companyKey("Fireworks AI, Inc.")).toBe(companyKey("fireworks"));
    expect(companyKey("Fireworks")).not.toBe(companyKey("Fireside"));
    const rows = [
      { company: "Fireworks", side: "Sell", size: "—", price: "—", from: "Broker One (Firm X)" },
      { company: "Fireworks AI", side: "Sell", size: "$5M", price: "$40", from: "Broker Two (Firm Y)" },
      { company: "Fireworks AI", side: "Buy", size: "$2M", price: "—", from: "Broker One (Firm X)" },
      { company: "Company B", side: "Sell", size: "$1M", price: "—", from: "Broker One (Firm X)" },
    ];
    const merged = mergeDealRows(rows);
    expect(merged.map((r: any) => [r.company, r.side, r.size, r.price, r.from])).toEqual([
      ["Fireworks AI", "Sell", "$5M", "$40", "Broker One (Firm X) (+1 more)"],
      ["Fireworks AI", "Buy", "$2M", "—", "Broker One (Firm X)"],
      ["Company B", "Sell", "$1M", "—", "Broker One (Firm X)"],
    ]);
    const e = buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, paused: new Set(), morning: { deals: { section: "deals", at: new Date(NOW).toISOString(), rows } } } as any, NOW);
    expect(e.subject).toBe("Friday: 3 new deals");
    expect(e.text).toContain("New deals since yesterday (3)");
    expect(e.digest.deals).toHaveLength(3);
  });
});

describe("the email never waits for a briefing nobody is writing (13 Nov 2026)", () => {
  // 06:44 Central, Friday 13 Nov: the report's job had stopped at 06:10, out of usage; the email sat an hour.
  const at0644 = Date.parse("2026-11-13T12:44:00Z");
  const job = (status: string, created = at0644 - 34 * 60_000) => ({ id: "tsk_synbrief01", status, created_at: created, input: JSON.stringify({ spec_module: "executive_briefing", delivers: "executive_reports" }) });
  it("it waits only while today's briefing job is running", () => {
    expect(briefingInProgress([job("running")], at0644)).toBe(true);
    for (const status of ["queued", "failed", "cancelled", "done"]) expect(briefingInProgress([job(status)], at0644), status).toBe(false);
    expect(briefingInProgress([], at0644), "no briefing job today").toBe(false);
    expect(briefingInProgress([job("running", at0644 - 26 * 3_600_000)], at0644), "yesterday's job").toBe(false);
    expect(briefingInProgress([{ id: "tsk_synother01", status: "running", created_at: at0644, input: "{}" }], at0644), "another job").toBe(false);
  });
  it("not in progress → send now without it; in progress → wait until the cap, as before", () => {
    const failedRow = { for_day: "2026-11-13", status: "failed", headline: "Research failed", recovery_pending: true };
    expect(briefingDecision(failedRow, at0644, { inProgress: false })).toBe("wait");
    expect(briefingDecision({ ...failedRow, recovery_pending: false }, at0644, { inProgress: true })).toBe("send_late");
    expect(briefingDecision(failedRow, Date.parse("2026-11-13T13:45:00Z"))).toBe("send_late");
    expect(briefingDecision(null, at0644, { inProgress: false })).toBe("send_late");
    expect(briefingDecision(null, at0644, { inProgress: true })).toBe("wait");
    expect(briefingDecision({ ...DATA.briefing, for_day: "2026-11-13" }, at0644, { inProgress: false })).toBe("send");
  });
});

describe("the held jobs are read whole, never only the newest 100 (13 Nov 2026)", () => {
  it("a held job older than the newest 100 is still read, once", async () => {
    const { read } = await import("../scripts/ops/your-day.mjs");
    const newest = Array.from({ length: 100 }, (_, i) => ({ id: `tsk_synnew${i}`, title: `Synthetic job ${i}`, status: i === 0 ? "awaiting_approval" : "done", input: "{}" }));
    const old = { id: "tsk_synold001", title: "An old held synthetic job", status: "awaiting_approval", approval_id: null, input: JSON.stringify({ from: "o@example.com", mail_id: "iml_syn" }) };
    const api = { get: async (p: string) => {
      if (p === "/tasks") return newest.map((t) => ({ ...t }));
      if (p === "/tasks?status=awaiting_approval") return [{ ...newest[0] }, old];
      if (p === "/today") return { blocks: [] };
      if (p === "/approvals") return [];
      if (p === "/lp/replies") return { rows: [] };
      return {};
    } };
    const data = await read(api, NOW);
    expect(data.tasks.filter((t: any) => t.id === "tsk_synold001")).toHaveLength(1);
    expect(data.tasks.filter((t: any) => t.id === "tsk_synnew0")).toHaveLength(1);
    expect(bossDecisions(data).map((c) => c.key)).toContain("task:tsk_synold001");
  });
});

describe("the stalled-job banner on the real read path (23 Nov 2026)", () => {
  const base = async (p: string) => (p === "/today" ? { blocks: [] } : p === "/tasks" || p === "/tasks?status=awaiting_approval" || p === "/approvals" ? [] : p === "/lp/replies" ? { rows: [] } : {});
  it("Open Loops failing to load is a red banner with a link, never no banner", async () => {
    const { read } = await import("../scripts/ops/your-day.mjs");
    const down = await read({ get: async (p: string) => { if (p === "/open-loops") throw new Error("503"); return base(p); } }, NOW);
    expect(down.stallBanners).toHaveLength(1);
    expect(down.stallBanners[0].button.url).toMatch(/^https:\/\/[^/]+\/\?tab=loops$/);
    const stale = { id: "oloop_syn1", status: "open", source_key: "seq23/boss-os#STALLED_KDP_NEW_TITLE", title: "🔴 STOPPED: Kindle publishing — 2 books stuck behind the KDP sign-in", next_step: "Nothing went out." };
    const up = await read({ get: async (p: string) => (p === "/open-loops" ? { loops: [stale] } : base(p)) }, NOW);
    expect(up.stallBanners).toHaveLength(1);
    expect(up.stallBanners[0].button.url).toMatch(/\/\?tab=loops&loop=oloop_syn1$/);
    expect(up.stallBanners[0].lines.join(" ")).toMatch(/Chrome window/);
    const quiet = await read({ get: async (p: string) => (p === "/open-loops" ? { loops: [] } : base(p)) }, NOW);
    expect(quiet.stallBanners).toEqual([]);
  });
});

describe("work Boss OS started itself is never a Decide card (owner, 2 Nov and 13 Nov 2026)", () => {
  const duty = { id: "tsk_synduty001", title: "A synthetic sweep", status: "awaiting_approval", employee_id: "emp_relationship", employee_name: "Monique", approval_id: null, input: JSON.stringify({ duty_id: "duty_synthetic" }) };
  const hers = { ...duty, id: "tsk_synhers001", title: "Draft a synthetic note", input: JSON.stringify({ from: "o@example.com", mail_id: "iml_syn" }) };
  it("a duty's run held with no approval of hers is no card, one Done line and one repair; her own ask is still a card", () => {
    const data = { ...DATA, tasks: [duty, hers], approvals: [], repoChanges: [], morning: {} };
    const cards = bossDecisions(data);
    expect(cards.map((c) => c.key)).toEqual(["task:tsk_synhers001"]);
    expect(selfStartedWaiting(data).map((t) => t.id)).toEqual(["tsk_synduty001"]);
    const e = buildDay(data, NOW);
    expect(e.problems).toEqual([]);
    expect(e.text).not.toContain("waiting for your word: A synthetic sweep");
    expect(e.text).toMatch(/Moving without you[\s\S]*A synthetic sweep[\s\S]*Danielle/);
    const repairs = selfWaitingRepairs(selfStartedWaiting(data), data.tasks);
    expect(repairs).toHaveLength(1);
    // None while a repair for it is still open.
    expect(selfWaitingRepairs(selfStartedWaiting(data), [...data.tasks, { title: repairs[0]!.title, status: "queued" }])).toEqual([]);
  });
  it("a job whose approval she already answered is no card again: it is held up, one Done line and one repair", () => {
    const answered = { ...hers, id: "tsk_synansw01", title: "Change a synthetic duty", approval_id: "apr_synanswered" };
    const data = { ...DATA, tasks: [answered], approvals: [], repoChanges: [], morning: {} };
    expect(bossDecisions(data)).toEqual([]);
    expect(selfStartedWaiting(data).map((t) => t.id)).toEqual(["tsk_synansw01"]);
    const text = buildDay(data, NOW).text;
    expect(text).not.toContain("waiting for your word");
    expect(text).toContain("A job you already answered was held up, and Danielle is getting it moving again.");
    expect(selfWaitingRepairs(selfStartedWaiting(data), data.tasks)).toHaveLength(1);
  });
  it("an approval intake raised on a duty's own run from a word in its prompt is the team's, not hers (14 Nov 2026)", () => {
    // Live: Kendra's "Monthly quality read" quoted her briefing ("shares", "stock"); intake read it as
    // trading work, USER_ONLY, and it came to her as "Kendra waits for your word" with nothing to decide.
    const read = { ...duty, id: "tsk_synread01", title: "Monthly quality read", employee_name: "Kendra", approval_id: "apr_synread" };
    const apr = { id: "apr_synread", lane: "ops", title: "Monthly quality read", kind: "manual", summary: "Intake assigned this USER_ONLY. Trading lane work. No model receives execution authority here.", origin_type: "tasks", origin_id: read.id, payload: JSON.stringify({ task_id: read.id, assignment: "USER_ONLY" }) };
    // Yesterday's kept card for it is carried over too, and must not come back as "Still yours".
    const carried = [{ id: "decide-synread", key: "approval:apr_synread", title: "Monthly quality read", days: 1 }];
    const data = { ...DATA, tasks: [read], approvals: [apr], repoChanges: [], morning: {}, carried };
    expect(buildDay(data, NOW).text).not.toContain("Monthly quality read · waiting");
    expect(bossDecisions(data)).toEqual([]);
    expect(selfStartedWaiting(data).map((t) => t.id)).toEqual(["tsk_synread01"]);
    const text = buildDay(data, NOW).text;
    expect(text).not.toMatch(/Monthly quality read\n/);
    expect(text).toContain(`Kendra's "Monthly quality read" was held up, and Danielle is getting it moving again.`);
    expect(selfWaitingRepairs(selfStartedWaiting(data), data.tasks)).toHaveLength(1);
    // Negative proof: the same approval on work she asked for is still hers.
    const mine = { ...read, input: JSON.stringify({ from: "o@example.com", mail_id: "iml_syn" }) };
    expect(bossDecisions({ ...data, tasks: [mine] }).map((c) => c.key)).toEqual(["approval:apr_synread"]);
  });
  it("a decision card says in one plain line what yes does, never only 'waits for your word'", () => {
    const mine = { id: "tsk_synmine01", title: "Book the synthetic venue for Friday", status: "awaiting_approval", employee_name: "Simone", approval_id: "apr_synmine", input: JSON.stringify({ from: "o@example.com", mail_id: "iml_syn" }) };
    const apr = { id: "apr_synmine", title: "Book the synthetic venue for Friday", kind: "manual", summary: "Intake assigned this USER_ONLY. Money is involved, so it cannot execute unapproved.", origin_type: "tasks", origin_id: mine.id, payload: JSON.stringify({ task_id: mine.id, assignment: "USER_ONLY" }) };
    const [card] = bossDecisions({ ...DATA, tasks: [mine], approvals: [apr], repoChanges: [], morning: {} });
    expect(card!.body).toBe("Yes: Simone goes ahead with “Book the synthetic venue for Friday”. No: nothing happens.");
  });
  it("a card with its own plain line names yes and no once, without quoting its title a second time", () => {
    const mine = { id: "tsk_synmine02", title: "Synthetic Co: approve the search fix plan?", status: "awaiting_approval", employee_name: "Simone", approval_id: "apr_synmine2", input: JSON.stringify({ from: "o@example.com", mail_id: "iml_syn" }) };
    const apr = { id: "apr_synmine2", title: "Synthetic Co: approve the search fix plan?", kind: "manual", summary: "The synthetic site is slipping in search: views are down 41% over four weeks.", origin_type: "tasks", origin_id: mine.id };
    const [card] = bossDecisions({ ...DATA, tasks: [mine], approvals: [apr], repoChanges: [], morning: {} });
    expect(card!.body).toBe("The synthetic site is slipping in search: views are down 41% over four weeks. Yes lets Simone go ahead; no changes nothing.");
  });
  it("a real approval on a duty's run (money, a send in her name) still reaches Decide", () => {
    const data = { ...DATA, tasks: [{ ...duty, approval_id: "apr_synpay" }], approvals: [{ id: "apr_synpay", title: "Pay the synthetic invoice", origin_type: "tasks", origin_id: duty.id }], repoChanges: [], morning: {} };
    expect(bossDecisions(data).map((c) => c.key)).toEqual(["approval:apr_synpay"]);
    expect(selfStartedWaiting(data)).toEqual([]);
  });
});

describe("a repair's approval is never a card, however old its task (13 Nov 2026)", () => {
  // The task list is the newest 100 only; the nested card printed because the repair had left it.
  const approval = { id: "apr_synrepair", title: "Kendra's alarm: \"Kendra's alarm: a synthetic alarm\"", origin_type: "tasks", origin_id: "tsk_synoldfix1" };
  const repair = { id: "tsk_synoldfix1", title: "Fix Kendra's alarm: a synthetic alarm", status: "awaiting_approval", employee_id: "emp_repo", input: JSON.stringify({ origin: "repair", repair_kind: "kendra_alarm" }) };
  it("its task read by id (approvalTasks) keeps it out of Decide; without that read it would print", () => {
    const base = { ...DATA, tasks: [], approvals: [approval], repoChanges: [], morning: {} };
    expect(bossDecisions({ ...base, approvalTasks: [repair] })).toEqual([]);
    expect(bossDecisions(base).map((c) => c.key), "negative proof: the task unknown").toEqual(["approval:apr_synrepair"]);
    // An approval on her own old task is still hers.
    expect(bossDecisions({ ...base, approvalTasks: [{ ...repair, input: "{}" }] })).toHaveLength(1);
  });
});


/** Mondays: the quality check (owner, 13 Nov 2026, drift prevention). */
describe("the weekly quality check in the morning email", () => {
  const MONDAY = Date.parse("2026-11-16T13:45:00Z");
  const lines = [
    { text: "Daily briefing: 24 sources this week, best run 30, last four weeks 28, 26, 25, 24. Holding.", flagged: false },
    { text: "Tools worth knowing: 2 new tools this week, best run 13, last four weeks 9, 4, 2, 2. Slipping: new tools 2 against a best of 13, two weeks running.", flagged: true },
  ];

  it("Mondays only; the lines that slipped come first and the title counts them", () => {
    expect(qualitySectionFor({ quality: { lines } }, MONDAY + 24 * 3600_000)).toBeNull();
    const s = qualitySectionFor({ quality: { lines, reads: [{ label: "Daily briefing", verdict: "holds", why: "The reasoning is as specific as the best example." }] } }, MONDAY);
    expect(s.title).toBe("Quality check: 1 to look at");
    expect(s.items.map((i: { text: string }) => i.text.split(":")[0])).toEqual(["Tools worth knowing", "Daily briefing", "This month's read of Daily briefing"]);
    expect(s.items[2].text, "the read's verdict and its reason both reach her").toMatch(/holds up\. The reasoning is as specific as the best example\.$/);
  });

  it("deliverables with nothing checked this week are each named on one 'not measured' line", () => {
    const blank = (label: string) => ({ label, text: `${label}: no run was checked this week, so there is no number.`, flagged: false, runs_this_week: 0 });
    const s = qualitySectionFor({ quality: { lines: [lines[0], blank("Brokerage sourcing"), blank("Research pages")] } }, MONDAY);
    expect(s.items).toHaveLength(2);
    expect(s.items[0].text).toBe(lines[0]!.text);
    expect(s.items[1].text, "both blanks named on ONE line").toMatch(/no number for: Brokerage sourcing, Research pages\.$/);
    const one = qualitySectionFor({ quality: { lines: [lines[0], blank("Research pages")] } }, MONDAY);
    expect(one.items[1].text).toBe(blank("Research pages").text);
  });

  it("a check that did not load says so; it is never left out or read as fine", () => {
    for (const quality of [null, { lines: [] }]) {
      const s = qualitySectionFor({ quality }, MONDAY);
      expect(s.items[0].text).toBe("The weekly quality check did not load this morning; the team is looking.");
    }
    const quiet = qualitySectionFor({ quality: { lines: [lines[0]] } }, MONDAY).title;
    expect(quiet).toMatch(/^Quality check: /);
    expect(quiet, "nothing flagged: no count of things to look at").not.toMatch(/\d+ to look at/);
  });
});

describe("the 23 Nov 2026 live read of the Monday morning email", () => {
  const monday = Date.parse("2026-11-23T13:00:00Z");
  it("the weekly check shows the short email line, never the Brains page's long line", () => {
    const s = brainsSectionFor({ brainsCheck: { line: "Weekly check of the setup (ran Sunday): 4 problems: a long list", email_line: "Weekly check of the setup: all clear." } }, monday);
    expect(s.items[0].text).toBe("Weekly check of the setup: all clear.");
    expect(brainsSectionFor({ brainsCheck: null }, monday).items[0].text).toMatch(/did not load/);
  });
  it("the missed-day line counts the replies still hers to send, not only today's decisions", () => {
    const c = neverMissTwice(2, { waiting: 3, owed: 2, oldestWait: 4, action: "answer decision 1" });
    const all = JSON.stringify(c);
    expect(all).toMatch(/3 decisions are waiting on you this morning, 2 replies are still yours to send/);
  });
});

describe("Drop for good only on what comes back until she acts (her words 21 Dec 2026: \"too many drop for good buttons where they dont belong\")", () => {
  it("each drop link belongs to a decision, a waiting reply or a catch-up, never a briefing, done, deal, Spirit or system line", () => {
    const e = buildDay(DATA as any, NOW);
    expect(e.digest.drops.length).toBeGreaterThan(0);
    const back = new Set([...e.digest.decide, ...e.digest.still_yours, ...e.digest.catchups].map((d: any) => d.id));
    for (const d of e.digest.drops) expect(back.has(d.item_id), d.item_id).toBe(true);
    // Every one shown is a minted one, so nothing in the text carries a button that does nothing.
    expect((e.text.match(/Drop for good/g) ?? []).length).toBeLessThanOrEqual(e.digest.drops.length);
  });
});

describe("Noelle's growth section reaches the morning email (24 Nov 2026)", () => {
  it("Sunday's 'This week's schedule' and the results against floors show on Monday; an empty section is left out", () => {
    const growth = { section: "growth", at: stamp, title: "📈 Growth, from Noelle", lines: ["This week's schedule: Porch & Party, 3 posts, Mon 30 Nov to Wed 2 Dec.", "Results against floors: Dream Wedding 41 email sign-ups (floor 30)."], link: { label: "See every business on the Growth page", url: `${BOSS}?tab=growth` } };
    const e = buildDay({ ...DATA, morning: { ...DATA.morning, growth } } as any, NOW);
    expect(e.problems).toEqual([]);
    expect(e.text).toContain("📈 Growth, from Noelle");
    expect(e.text).toContain("This week's schedule: Porch & Party, 3 posts, Mon 30 Nov to Wed 2 Dec.");
    expect(e.text).toContain("Results against floors: Dream Wedding 41 email sign-ups (floor 30).");
    expect(e.text).toContain(`${BOSS}?tab=growth`);
    expect(e.html).toMatch(/This week(&#39;|&#x27;|&rsquo;|')s schedule/);
    const none = buildDay({ ...DATA, morning: { ...DATA.morning, growth: { ...growth, lines: [] } } } as any, NOW);
    expect(none.text).not.toContain("Growth, from Noelle");
  });
});

describe("Decided for you in her morning email (owner, 28 Nov 2026)", () => {
  // The Worker's own section builder, so the email reads exactly what the tick writes.
  const day = async (rows: any[], opts: any = {}) => {
    const { morningSection } = await import("../src/shared/boss/decisions/decisions.mjs");
    const sec = morningSection(rows, { origin: "https://boss.sequoiataylor.com", ...opts });
    return buildDay({ diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, morning: { decided: { section: "decided", at: new Date(NOW).toISOString(), decide: [], rows: [], ...sec } } } as any, NOW);
  };
  const row = (n: number) => ({ id: `dcn_syn${n}`, at: NOW - n * 60_000, by: "Simone", what: `Paused the synthetic job ${n}`, kind: "business-rule" });
  it("the count and the page, on one line", async () => {
    const e = await day([1, 2, 3, 4, 5, 6, 7].map(row));
    expect(e.problems).toEqual([]);
    expect(e.text).toMatch(/Decided for you since yesterday \(7\)/i);
    // One line and the page (21 Dec 2026): the list itself is on the page.
    expect(e.text).toContain("See all 7: keep, change or undo them →");
    expect(e.text).not.toContain("Paused the synthetic job");
    expect(e.text).toContain("/?tab=decided");
  });
  it("an empty day is one line, never left out; an unread store says so, never \"nothing\"", async () => {
    const empty = await day([]);
    expect(empty.text).toContain("Nothing decided for you yesterday.");
    const down = await day([row(1)], { failed: true });
    expect(down.text).toMatch(/couldn't read decisions/i);
    expect(down.text).not.toMatch(/Nothing decided|synthetic job/);
  });
});

describe("her real morning, read line by line (21 Dec 2026)", () => {
  const carried = (n: number, title: string, key: string | null = null) => ({ id: `decide-syn${n}`, key, title, days: 16, first_day: "2026-10-07" });
  const quiet = { diary: [], tasks: [], approvals: [], repoChanges: [], briefing: null, feed: { items: [] }, morning: {} } as any;
  it("a failed card payment and an invitation are never someone waiting on her: one line each, and only people count as replies", () => {
    const e = buildDay({ ...quiet, carried: [carried(1, "Dana Example at Example Co answered Camille's email", "reply:pnp:1"), carried(2, "Example TV could not take a payment"), carried(3, "Example Cloud Inc. could not take a payment"), carried(4, "Go? A synthetic call", "invite:inv_syn:first")] }, NOW);
    expect(e.text.split("\n")[0]).toContain("1 reply still waiting on you, 1 other thing to answer and 2 payments that did not go through.");
    expect(e.subject).toBe("Friday: 1 reply waiting on you, 2 payments to fix");
    expect(e.text).toMatch(/2 payments did not go through(?:, the oldest \d+ days ago)?: Example TV, Example Cloud\./);
    // One press clears both, with no sign-in: one link that names both items.
    expect(e.text).toContain("Drop all 2: ");
    expect(e.digest.drops.filter((d: any) => String(d.item_id).split(",").length === 2)).toHaveLength(1);
    expect(e.text).toContain("1 invitation to say yes or no to.");
    expect(e.text).not.toMatch(/payment[^\n]*they've waited/);
    expect(e.text.match(/Drop for good/g)).toHaveLength(1);
    expect(e.digest.still_yours).toHaveLength(4);
  });
  it("what its own check says is fine again leaves; a lapsing domain is named before other asks; an approval says it is a yes or no", () => {
    const rows = [carried(1, "The Example Log", "approval:apr_1"), carried(2, "Cloudflare is heading past your $10 this month"), carried(3, "Renew example.com?"), carried(4, "example.org has expired"), carried(5, "Pick the cover")];
    const morning = { risk: { section: "risk", at: new Date(NOW).toISOString(), decide: [], lines: [], settled: ["Cloudflare is heading past your $10 this month"] } };
    const e = buildDay({ ...quiet, morning, carried: rows.slice(1), approvals: [] }, NOW);
    expect(e.text).not.toContain("heading past");
    expect(approvalAsk({ key: "approval:apr_1", title: "The Example Log", days: 3 }, [{ id: "apr_1", summary: "A Kindle book, drafted: \"The Example Log\"." }])).toBe("Yes or no: The Example Log (A Kindle book, drafted). Waiting 3 days.");
    expect(approvalAsk({ key: "approval:apr_2", title: "The Example Log", days: 1 }, [])).toBe("Yes or no: The Example Log. Waiting 1 day.");
    expect(e.text.indexOf("Renew example.com?")).toBeLessThan(e.text.indexOf("Pick the cover"));
    expect(e.text.indexOf("example.org has expired")).toBeLessThan(e.text.indexOf("Pick the cover"));
    // The control: with nothing settled, it is still hers.
    expect(buildDay({ ...quiet, carried: rows, approvals: [] }, NOW).text).toContain("heading past");
  });
  it("the briefing's strongest for-you line is read from its own field, whole sentences, without marks (#1049's `for_you_lead`)", () => {
    expect(briefingForYou({ for_you_lead: "**The rule landed 18 Dec [3].** Check the example page by 4 Jan [4]." })).toBe("The rule landed 18 Dec. Check the example page by 4 Jan.");
    expect(briefingForYou({ for_you_lead: `One full sentence. ${"word ".repeat(80)}end.` })).toBe("One full sentence.");
    expect(briefingForYou({ for_you_lead: null, sections: [] })).toBeNull();
  });
  it("the for-you line is never cut at an abbreviation, and a long first sentence stays whole", () => {
    const first = `The invented U.S. filing desk at St. Ives Partners, e.g. Mr. Example, wants the file by Jan. 5 ${"and more ".repeat(20)}before the close.`;
    const second = `The invented U.K. Example Authority ${"reads it again ".repeat(8)}after that.`;
    expect(briefingForYou({ for_you_lead: `${first} ${second}` })).toBe(first);
    const long = `One invented sentence about the U.S. market ${"that keeps going ".repeat(25)}to its end.`;
    expect(briefingForYou({ for_you_lead: `${long} A second one.` })).toBe(long);
  });
  it("a marked TEST is never hers to answer", () => {
    const morning = { lp: { section: "lp", at: new Date(NOW).toISOString(), decide: [{ key: "reply:pnp:t", title: "Boss OS TEST at Example answered an email", buttons: [] }] } };
    const e = buildDay({ ...quiet, morning, carried: [carried(9, "TEST reply from a fixture", "reply:pnp:9")] }, NOW);
    expect(e.digest.decide).toEqual([]);
    expect(e.text).not.toContain("TEST");
  });
  it("what the team checked is said in words, never as a command's output", () => {
    const notices = { section: "notices", at: new Date(NOW).toISOString(), lines: [{ key: "outcome:seq23/repo-a#12:working", text: "repo-a #12 the sign-up form saves its answer: working — the output shows a count of 1 for the grep command.", links: [] }] };
    const e = buildDay({ ...quiet, morning: { notices } }, NOW);
    expect(e.text).toContain("The sign-up form saves its answer: checked, working.");
    expect(e.text).not.toMatch(/grep|count of 1/);
  });
});

describe("emailed asks with a backup draft still waiting are one line (1 Jan 2027)", () => {
  const job = (id: string, status: string, input: object, created_at = 2) => ({ id, status, created_at, title: "A synthetic ask", input: JSON.stringify({ source: "boss_inbound_mail", simone_draft: { text: "A draft." }, ...input }) });
  const textOf = (openJobs: unknown) => JSON.stringify(buildDay({ ...DATA, openJobs }, NOW).text);

  it("counts only open, drafted, emailed asks she has not held or taken over, and links the oldest", () => {
    const line = waitingDraftsLine([
      job("tsk_synnewer", "queued", {}, 5), job("tsk_synolder", "running", {}, 1),
      job("tsk_synheld", "queued", { held_by_her: true }), job("tsk_syntaken", "queued", { taken_over: true }),
      job("tsk_syndone", "done", {}), job("tsk_synstop", "cancelled", {}),
      job("tsk_synnodraft", "queued", { simone_draft: undefined }), job("tsk_synduty", "queued", { source: "duty" }),
    ])!;
    expect(line.text).toBe("2 emailed asks have a backup draft waiting to be finished.");
    expect(line.links[0]!.url).toMatch(/\/\?task=tsk_synolder$/);
    expect(textOf([job("tsk_synone", "queued", {})])).toContain("1 emailed ask has a backup draft waiting to be finished.");
  });

  it("no drafts is no line; a full list of 100 is a floor", () => {
    expect(waitingDraftsLine([])).toBeNull();
    expect(textOf([])).not.toContain("backup draft");
    expect(waitingDraftsLine(Array.from({ length: 100 }, (_, i) => job(`tsk_synq${i}`, "queued", {})))!.text).toBe("At least 100 emailed asks have a backup draft waiting to be finished.");
  });

  it("the real read asks for every open job, and a failed read is said, never a silent zero", async () => {
    const { read } = await import("../scripts/ops/your-day.mjs");
    const base = async (p: string) => (p === "/today" ? { blocks: [] } : p.startsWith("/tasks") || p === "/approvals" ? [] : p === "/lp/replies" ? { rows: [] } : {});
    const up = await read({ get: async (p: string) => (p === "/tasks?status=queued" ? [job("tsk_synq", "queued", {})] : base(p)) }, NOW);
    expect(up.openJobs.map((t: any) => t.id)).toEqual(["tsk_synq"]);
    const down = await read({ get: async (p: string) => { if (p === "/tasks?status=running") throw new Error("503"); return base(p); } }, NOW);
    expect(down.openJobs).toBeNull();
    expect(waitingDraftsLine(down.openJobs)!.text).toBe("The emailed asks still waiting could not be counted this morning.");
  });
});
