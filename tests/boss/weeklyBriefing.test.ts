import { env } from "cloudflare:test";
import { brokeragePauseLine } from "../../src/shared/boss/businessMap.mjs";
import { beforeEach, describe, expect, it } from "vitest";
import { deliverWeeklyBriefing, WEEKLY_PAGE_URL } from "../../src/worker/boss/duties/deliverWeekly";
import {
  FIRST_ISSUE_NO, WEEKLY_FOOTER, WEEKLY_QUESTION_COUNT, WEEKLY_SECTIONS, checkEmailBlock, wordCount, composeWeeklyPersonalPrompt, composeWeeklyPrompt, mondayOnOrBefore, weeklyWindow,
} from "../../src/worker/boss/duties/weeklyBriefing";
import { weeklyIssueNo } from "../../src/worker/boss/duties/materialise";
import { briefingAttemptsToday } from "../../src/worker/boss/duties/briefingDraft";
import { all, row } from "./helpers";

/**
 * THE WEEKLY'S WRITER, ON A REAL D1. Invented data only: "Examplecorp" and "Sampleco" are not companies.
 * The point of each case is a way the issue could end up approved when it should not be.
 */

const TASK = "tsk_weekly_test";
const MON1 = Date.UTC(2026, 11, 21, 9, 0); // Monday 21 Dec 2026, 03:00 Central
const MON2 = Date.UTC(2026, 11, 28, 9, 0);
const TUE1 = Date.UTC(2026, 11, 22, 15, 0);
const REACH = { reachable: 12, answered: 12, checked: 12, dead: [] };
const GRADE_OK = { answers: Array.from({ length: WEEKLY_QUESTION_COUNT }, (_, i) => ({ q: i + 1, ok: true, fault: "" })), tries: 0 };
const SOURCES = Array.from({ length: 12 }, (_, i) => ({ name: `Example Wire ${i + 1}`, url: `https://news.example.com/2026/12/story-${i + 1}`, read_at: "2026-12-21T08:00:00Z" }));
const EMAIL = "Examplecorp priced a tender at a mid-teens discount to its last round. Sampleco closed a financing. Verify the tender terms and prepare the notes before Wednesday.";

function section(key: string, extra: Record<string, unknown> = {}) {
  const heading = WEEKLY_SECTIONS.find((s) => s.key === key)?.heading ?? key;
  return {
    key, heading, so_what: "Worth reading before the week starts.", sources: [1, 2],
    items: [{ headline: `Examplecorp item for ${key}`, summary: "Examplecorp priced a tender on 17 December [1].", why_it_matters: "It moves the comparison [2].", as_of: "2026-12-17" }],
    ...extra,
  };
}
const fullSections = () => [
  ...WEEKLY_SECTIONS.map((s) => section(s.key)),
  section("since_last_issue"), section("what_this_means_for_you"),
];
const report = (over: Record<string, unknown> = {}) => ({
  status: "complete", headline: "Examplecorp tender priced; two financings closed.", summary: "A busy week.",
  email_block: EMAIL, sections: fullSections(), sources: SOURCES, gaps: [], grade: GRADE_OK, ...over,
});

async function seedTask(delivers = "weekly_briefings") {
  await env.DB.prepare(`DELETE FROM tasks WHERE id = ?`).bind(TASK).run();
  await env.DB.prepare(`INSERT INTO tasks (id, lane, title, input, status, created_at) VALUES (?, 'ops', 'Weekly Secondaries Briefing', ?, 'running', ?)`)
    .bind(TASK, JSON.stringify({ delivers, prompt_version: "test" }), Date.now()).run();
}
const deliver = (rep: unknown, now = MON1, over: Record<string, unknown> = {}) =>
  deliverWeeklyBriefing(env, { taskId: TASK, runId: "run_none", report: rep as any, runStatus: "succeeded", now, reach: REACH, ...over });

beforeEach(async () => {
  await env.DB.prepare(`DELETE FROM weekly_briefings`).run();
  await env.DB.prepare(`DELETE FROM morning_sections WHERE section = 'weekly'`).run();
  await seedTask();
});

describe("her Central week", () => {
  it("covers the seven days before the Monday, across a month and a year end", () => {
    expect(weeklyWindow("2026-12-21")).toEqual({ start: "2026-12-14", end: "2026-12-20" });
    expect(weeklyWindow("2026-12-28")).toEqual({ start: "2026-12-21", end: "2026-12-27" });
    expect(weeklyWindow("2027-01-04")).toEqual({ start: "2026-12-28", end: "2027-01-03" });
  });
  it("files a Tuesday or a Sunday under the Monday before it, and a Monday under itself", () => {
    expect(mondayOnOrBefore("2026-12-21")).toBe("2026-12-21");
    expect(mondayOnOrBefore("2026-12-22")).toBe("2026-12-21");
    expect(mondayOnOrBefore("2026-12-27")).toBe("2026-12-21");
    expect(mondayOnOrBefore("2026-12-28")).toBe("2026-12-28");
  });
});

describe("a calendar row's as_of", () => {
  it("after the Monday the issue is filed under files the issue partial; a past or equal day does not", async () => {
    const cal = (as_of: string) => section("calendar", { items: [{ headline: "Examplecorp tender closes", date: "2027-01-05", as_of, summary: "Closes 5 January [1].", why_it_matters: "A date to hold [2]." }] });
    const withCal = (as_of: string) => fullSections().map((s: any) => (s.key === "calendar" ? cal(as_of) : s));
    await deliver(report({ sections: withCal("2027-01-05") }));
    const bad = await row<any>(`SELECT status, shortfalls FROM weekly_briefings`);
    expect(bad.status).toBe("partial");
    expect(bad.shortfalls).toMatch(/future event date as the source's date/);
    await env.DB.prepare(`DELETE FROM weekly_briefings`).run(); await seedTask();
    await deliver(report({ sections: withCal("2026-12-18") }));
    expect((await row<any>(`SELECT status FROM weekly_briefings`)).status).toBe("complete");
  });
});

describe("what the writers are told about names and dates (her editor, 21 Dec 2026)", () => {
  it("both writers say Sequoia Capital, never the bare name that is also the reader's own", () => {
    expect(composeWeeklyPrompt({ forDay: "2026-12-21", issueNo: 4 })).toContain('Write "Sequoia Capital" for the venture firm, never bare "Sequoia"');
    expect(composeWeeklyPersonalPrompt()).toContain('Write "Sequoia Capital" for the venture firm, never bare "Sequoia"');
  });
  it("a calendar row keeps the event's day in date and the source's day in as_of", () => {
    const cal = WEEKLY_SECTIONS.find((x) => x.key === "calendar")!.brief;
    expect(cal).toMatch(/date = the day the event happens/);
    expect(cal).toMatch(/as_of = the day the source reported it, never the future event date/);
  });
  it("the pause line is the so_what and never the first bullet, and no task waits for a restart", () => {
    const p = composeWeeklyPersonalPrompt();
    expect(p).toMatch(/is this section's so_what, never a bullet/);
    expect(p).toMatch(/Never defer a task to a restart date/);
  });
});

describe("the prompt never guesses the number", () => {
  it("prints the number it was given, padded", () => {
    expect(composeWeeklyPrompt({ forDay: "2026-12-28", issueNo: 4 })).toContain("issue 004 for");
  });
  it("prints none when the number was not read", () => {
    const p = composeWeeklyPrompt({ forDay: "2026-12-28", issueNo: null });
    expect(p).toContain("its number was not read; print none");
    expect(p).not.toMatch(/issue 00\d/);
  });
  it("the number is the first, then one past the newest, and null when the read fails", async () => {
    expect(await weeklyIssueNo(env, "2026-12-28")).toBe(FIRST_ISSUE_NO);
    await seedTask(); await deliver(report(), MON1);
    expect(await weeklyIssueNo(env, "2026-12-28")).toBe(FIRST_ISSUE_NO + 1);
    expect(await weeklyIssueNo(env, "2026-12-21")).toBe(FIRST_ISSUE_NO);
    expect(await weeklyIssueNo({ DB: { prepare: () => { throw new Error("db down"); } } } as any, "2026-12-28")).toBeNull();
  });
});

describe("the email block", () => {
  it("passes a short plain block", () => expect(checkEmailBlock(EMAIL).block).toBe(EMAIL));
  it("keeps a block of 121 to 150 words whole, with a note; drops one over 150 (margin rule)", () => {
    const exact = checkEmailBlock(Array(120).fill("word").join(" "));
    expect(exact.block).not.toBeNull();
    expect(exact.note).toBeNull();
    for (const n of [121, 150]) {
      const r = checkEmailBlock(Array(n).fill("word").join(" "));
      expect(wordCount(r.block ?? ""), `${n} words`).toBe(n);
      expect(r.why).toBeNull();
      expect(r.note).toMatch(new RegExp(`${n} words`));
    }
    const over = checkEmailBlock(Array(151).fill("word").join(" "));
    expect(over.block).toBeNull();
    expect(over.why).toMatch(/over 150 words/);
  });
  it("still drops a table, a link, and an empty block, even a short one, never trimming it", () => {
    expect(checkEmailBlock("| a | b |\n|---|---|\n| 1 | 2 |").why).toMatch(/table/);
    expect(checkEmailBlock("Examplecorp moved.\n| Company | Price |\n| Examplecorp | 12 |").why).toMatch(/table/);
    expect(checkEmailBlock("Read https://example.com/x now").why).toMatch(/link/);
    expect(checkEmailBlock("   ").block).toBeNull();
    expect(checkEmailBlock(undefined).block).toBeNull();
  });
});

describe("filing the issue", () => {
  it("files a clean, graded issue as complete, numbered 004, and writes the Monday block", async () => {
    const id = await deliver(report());
    const r = await row<any>(`SELECT * FROM weekly_briefings WHERE id = ?`, id);
    expect(r).toMatchObject({ status: "complete", for_day: "2026-12-21", issue_no: 4, window_start: "2026-12-14", window_end: "2026-12-20" });
    const m = await row<any>(`SELECT body, day FROM morning_sections WHERE section = 'weekly'`);
    const body = JSON.parse(m.body);
    expect(body.lines).toContain(WEEKLY_FOOTER);
    expect(body.lines.join(" ")).toContain("Examplecorp priced a tender");
    expect(body.link.url).toBe(WEEKLY_PAGE_URL);
    expect(body.title).toBe("Weekly briefing 004");
  });
  it("numbers the next Monday 005 and a retry of the same Monday keeps its number", async () => {
    await deliver(report(), MON1);
    await seedTask(); await deliver(report(), MON2);
    await seedTask(); await deliver(report({ headline: "A second try of the same week." }), MON2);
    const rows = await all<any>(`SELECT for_day, issue_no FROM weekly_briefings ORDER BY for_day`);
    expect(rows).toEqual([{ for_day: "2026-12-21", issue_no: 4 }, { for_day: "2026-12-28", issue_no: 5 }]);
  });
  it("files a Tuesday run under its Monday", async () => {
    await deliver(report(), TUE1);
    expect((await row<any>(`SELECT for_day FROM weekly_briefings`)).for_day).toBe("2026-12-21");
  });
  it("a task that does not deliver to the weekly writes nothing", async () => {
    await seedTask("executive_reports");
    expect(await deliver(report())).toBeNull();
    expect(await all(`SELECT id FROM weekly_briefings`)).toHaveLength(0);
  });
  it("a run that delivered nothing is a failed row that says so, with no morning block", async () => {
    await deliver(null as any);
    const r = await row<any>(`SELECT status, headline, email_block FROM weekly_briefings`);
    expect(r.status).toBe("failed");
    expect(r.headline).toMatch(/failed/i);
    expect(r.email_block).toBeNull();
    expect(await row(`SELECT 1 FROM morning_sections WHERE section = 'weekly'`)).toBeNull();
  });
  it("a run that did not succeed is failed even when it handed in a report", async () => {
    await deliver(report(), MON1, { runStatus: "failed", failureReason: "the seat refused" });
    expect((await row<any>(`SELECT status, summary FROM weekly_briefings`)).status).toBe("failed");
  });
  it("an issue with no grade files partial and says it was not graded, never complete", async () => {
    await deliver(report({ grade: undefined }));
    const r = await row<any>(`SELECT status, shortfalls FROM weekly_briefings`);
    expect(r.status).toBe("partial");
    expect(r.shortfalls).toMatch(/verify|grad/i);
  });
  it("a grade with one failed answer files partial and names the fault", async () => {
    const grade = { ...GRADE_OK, answers: GRADE_OK.answers.map((a) => (a.q === 3 ? { q: 3, ok: false, fault: "a figure is not the arithmetic of its two prices" } : a)) };
    await deliver(report({ grade }));
    const r = await row<any>(`SELECT status, shortfalls FROM weekly_briefings`);
    expect(r.status).toBe("partial");
    expect(r.shortfalls).toContain("arithmetic");
  });
  it("a missing personal part is named as a gap and the issue is partial", async () => {
    await deliver(report({ sections: fullSections().filter((s) => s.key !== "what_this_means_for_you") }));
    const r = await row<any>(`SELECT status, gaps FROM weekly_briefings`);
    expect(r.status).toBe("partial");
    expect(r.gaps).toContain("What this means for us");
  });
  it("a citation to a source the issue does not list is a floor miss, not a pass", async () => {
    const bad = fullSections().map((s) => (s.key === "calendar" ? { ...s, items: [{ ...s.items[0], summary: "Closing on 5 January [99]." }] } : s));
    const out: any = {};
    await deliver(report({ sections: bad }), MON1, { out });
    expect(out.floor.pass).toBe(false);
    expect(out.floor.misses.join(" ")).toMatch(/citation/);
    expect((await row<any>(`SELECT status FROM weekly_briefings`)).status).toBe("partial");
  });
  it("an executive-summary item without the date of its development is a miss", async () => {
    const bad = fullSections().map((s) => (s.key === "executive_summary" ? { ...s, items: [{ ...s.items[0], as_of: undefined }] } : s));
    const out: any = {};
    await deliver(report({ sections: bad }), MON1, { out });
    expect(out.floor.misses.join(" ")).toMatch(/no date/);
  });
  for (const [what, text] of [["a fee", "The platform charges a management fee on the deal [1]."], ["a sales commission", "The broker takes a commission on the deal [1]."], ["a projection", "The analyst gives a price target of a doubling [1]."], ["an offer", "Allocation is available to you this week [1]."]] as const) {
    it(`${what} anywhere in a part files the issue partial and names the part`, async () => {
      const bad = fullSections().map((s) => (s.key === "tenders" ? { ...s, so_what: text } : s));
      await deliver(report({ sections: bad }));
      const r = await row<any>(`SELECT status, floor FROM weekly_briefings`);
      expect(r.status).toBe("partial");
      expect(r.floor).toMatch(/never sees/);
    });
  }
  it("the SEC's capital-C Commission is not a sales commission: a tender-offer note that says so stays complete", async () => {
    const ok = fullSections().map((s) => (s.key === "tenders" ? { ...s, so_what: "These are informal staff views, not Commission rules [1]." } : s));
    await deliver(report({ sections: ok }));
    expect((await row<any>(`SELECT status FROM weekly_briefings`)).status).toBe("complete");
  });
  it("a 130-word email block is kept whole in the morning block, and the page's shortfalls carry a note", async () => {
    const block = Array(130).fill("word").join(" ");
    await deliver(report({ email_block: block }));
    const r = await row<any>(`SELECT email_block, shortfalls FROM weekly_briefings`);
    expect(r.email_block).toBe(block);
    expect(JSON.parse(r.shortfalls).join(" ")).toMatch(/130 words, over the 120 asked for/);
    const body = JSON.parse((await row<any>(`SELECT body FROM morning_sections WHERE section = 'weekly'`)).body);
    expect(body.lines.join(" ")).toContain(block);
  });
  it("an over-long email block is dropped: the morning block says to open the page, with no half summary", async () => {
    await deliver(report({ email_block: Array(200).fill("word").join(" ") }));
    expect((await row<any>(`SELECT email_block FROM weekly_briefings`)).email_block).toBeNull();
    const body = JSON.parse((await row<any>(`SELECT body FROM morning_sections WHERE section = 'weekly'`)).body);
    expect(body.lines.join(" ")).toMatch(/Open the page/);
    expect(body.lines.join(" ")).not.toContain("word word word");
  });
});

describe("keep the better", () => {
  it("a partial retry never replaces a complete issue", async () => {
    const first = await deliver(report());
    await seedTask();
    const second = await deliver(report({ grade: undefined, headline: "A worse second try." }));
    expect(second).toBe(first);
    const r = await row<any>(`SELECT status, headline FROM weekly_briefings`);
    expect(r).toMatchObject({ status: "complete", headline: "Examplecorp tender priced; two financings closed." });
  });
  it("when the look at the standing issue itself fails, the write still never replaces a complete issue with a worse one", async () => {
    await deliver(report());
    await seedTask();
    const blind = { ...env, DB: new Proxy(env.DB, { get: (t: any, k) => k === "prepare"
      ? (sql: string) => (/SELECT id, status, floor, issue_no FROM weekly_briefings/.test(sql) ? { bind: () => ({ first: async () => { throw new Error("D1 did not answer"); } }) } : t.prepare(sql))
      : typeof t[k] === "function" ? t[k].bind(t) : t[k] }) };
    await deliverWeeklyBriefing(blind as any, { taskId: TASK, runId: "run_none", report: report({ grade: undefined, headline: "A worse second try." }) as any, runStatus: "succeeded", now: MON1, reach: REACH });
    expect(await row<any>(`SELECT status, headline FROM weekly_briefings`)).toMatchObject({ status: "complete", headline: "Examplecorp tender priced; two financings closed." });
  });
  it("a failed retry never replaces anything", async () => {
    await deliver(report({ grade: undefined }));
    await seedTask(); await deliver(null as any);
    expect((await row<any>(`SELECT status FROM weekly_briefings`)).status).toBe("partial");
  });
  it("a complete retry replaces a failed row and keeps its number", async () => {
    await deliver(null as any);
    await seedTask(); await deliver(report());
    expect(await row<any>(`SELECT status, issue_no FROM weekly_briefings`)).toMatchObject({ status: "complete", issue_no: 4 });
  });
});

describe("the attempt count steps a retry down per kind of briefing", () => {
  it("counts today's weekly tasks apart from today's daily ones", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE id LIKE 'tsk_att_%'`).run();
    const ins = (id: string, delivers: string) => env.DB.prepare(`INSERT INTO tasks (id, lane, title, input, status, created_at) VALUES (?, 'ops', 'Briefing', ?, 'done', ?)`)
      .bind(id, JSON.stringify({ delivers }), MON1).run();
    const w0 = await briefingAttemptsToday(env as any, MON1 + 60_000, "weekly_briefings");
    const d0 = await briefingAttemptsToday(env as any, MON1 + 60_000, "executive_reports");
    await ins("tsk_att_w1", "weekly_briefings"); await ins("tsk_att_w2", "weekly_briefings"); await ins("tsk_att_d1", "executive_reports");
    expect(await briefingAttemptsToday(env as any, MON1 + 60_000, "weekly_briefings")).toBe(w0 + 2);
    expect(await briefingAttemptsToday(env as any, MON1 + 60_000, "executive_reports")).toBe(d0 + 1);
    await env.DB.prepare(`DELETE FROM tasks WHERE id LIKE 'tsk_att_%'`).run();
  });
});

describe("the brokerage pause in the weekly is read from the business map, never typed", () => {
  const map = (status: string) => ({ agents: [], switches: [], businesses: [{ key: "brokerage", label: "Spry Ventures (brokerage)", status, ruling: { date: "2026-12-04" } }] });
  const ctx = { forDay: "2026-12-28", issueNo: 4 };
  it("says it while paused, and stops saying it once the map says live", () => {
    expect(brokeragePauseLine(map("paused"))).toBe("Brokerage is paused since 4 Dec 2026: actions below are preparation and diligence, nothing is sent.");
    expect(composeWeeklyPrompt(ctx, map("paused"))).toContain("Brokerage work is paused.");
    expect(composeWeeklyPersonalPrompt(map("paused"))).toContain("Brokerage is paused since 4 Dec 2026");
    expect(brokeragePauseLine(map("live"))).toBeNull();
    expect(composeWeeklyPrompt(ctx, map("live"))).not.toMatch(/is paused/);
    expect(composeWeeklyPersonalPrompt(map("live"))).not.toMatch(/Brokerage is paused/);
  });
});
