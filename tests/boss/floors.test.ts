import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { briefingFloor } from "../../src/worker/boss/duties/briefingSpec";
import { honestNothingNew, researchPageFloor, rowsFloor, sourcesReachable } from "../../src/worker/boss/duties/floors";
import { deliverExecutiveReport } from "../../src/worker/boss/duties/deliverReport";
import { seatFailedTwice } from "../../src/worker/boss/duties/seatOrder";
import { readResearchDelivery } from "../../src/shared/boss/research/page.mjs";
import { briefingArrivingBy } from "../../src/worker/boss/routes/today";
import { all, api, row, stubFetch, uid } from "./helpers";
import STANDARD from "../fixtures/briefing/standard-2026-10-22.delivers.json";
import BELOW from "../fixtures/briefing/below-2026-10-27.delivers.json";
import SAMPLE from "../fixtures/briefing/sample-headlines-2026-11-06.json";
import THIN19 from "../fixtures/briefing/thin-2026-12-19.delivers.json";
import THIN20 from "../fixtures/briefing/thin-2026-12-20.delivers.json";
import TOOLS from "../fixtures/floors/tools-2026-10-15.json";
import SOURCING from "../fixtures/floors/sourcing-2026-10-21.json";
import RESEARCH from "../fixtures/floors/research-2026-11-06.json";

/**
 * THE FLOORS (owner, 13 Nov 2026): "i want all of this to be perfect figure out how ot make sure my
 * briefs get wrriten to the impeccable standard we have had".
 *
 * The review found that nothing checked the finished work: a half-depth briefing wore the same
 * "partial" every good day wore, backlink prospecting "succeeded" every week with zero rows ever, a
 * tools run lost 23 tools to an invalid delivers.json and was auto-accepted, and three research
 * pages were stored "delivered" with no source. Each floor below is proven against the real day it
 * would have caught and the real run that sets the standard (tests/fixtures; private ones masked).
 */

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });
const answers = (status: (url: string) => number) => { restore = stubFetch((req) => new Response("x", { status: status(req.url) })); };

const NOW = Date.now();
async function seats() {
  await env.DB.prepare(`UPDATE execution_backends SET status = 'enabled', spent_micros = 0, window_started_at = NULL, exhausted_until = NULL, exhausted_reason = NULL WHERE id IN ('bk_claude_code','bk_codex')`).run();
}
async function task(input: Record<string, unknown>) {
  const id = uid("tsk");
  await env.DB.prepare(`INSERT INTO tasks (id, lane, title, input, status, created_at) VALUES (?, 'ops', 'A duty run', ?, 'running', ?)`)
    .bind(id, JSON.stringify({ duty_id: "duty_test", ...input }), NOW).run();
  return id;
}
async function run(taskId: string, seat: string, ladder: string[], jobClass = "short") {
  const id = uid("brn");
  await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, envelope_id, requested, cost_micros, started_at, status) VALUES (?,?,?,NULL,?,0,?, 'running')`)
    .bind(id, taskId, seat, JSON.stringify({ backend_ladder: ladder, job_class: jobClass }), Date.now()).run();
  return id;
}
const report = async (runId: string, taskId: string, seat: string, extra: Record<string, unknown>) => {
  const res = await api("/api/backends/report", {
    method: "POST",
    body: { device_id: "dev_test", evidence: {
      run_id: runId, task_id: taskId, backend_id: seat, status: "succeeded", summary: "Done.", files_touched: [], commands: [],
      checks_run: { run: 0, passed: 0, failed: 0, detail: [] }, remaining_risks: [], violations: [], rollback_ref: null, refusal_reason: null,
      error: null, cost_micros: 0, started_at: NOW, finished_at: NOW + 1000, seat_exhausted: null, ...extra,
    } },
  });
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as any).data;
};

/*
 * The 22 Oct standard predates the two sections added 21 Dec 2026 (What This Means for You, Since the
 * Last Issue). Naming them as gaps is what a run without a reader file does, so this is that day, today.
 */
const NAMED_NEW = [{ wanted: "What This Means for You", why: "no reader file on this seat" }, { wanted: "Since the Last Issue", why: "no earlier issue to compare" }];
/** What the separate grader returns when all twelve questions are met (invented). */
const PASSING_GRADE = { answers: Array.from({ length: 12 }, (_, i) => ({ q: i + 1, ok: true, fault: "" })), tries: 0 };
const today = (mut: (f: any) => void = () => {}) => {
  const f = JSON.parse(JSON.stringify(STANDARD)); f.gaps = [...f.gaps, ...NAMED_NEW]; f.grade = PASSING_GRADE; mut(f); return f;
};
const top = (f: any) => f.sections.find((x: any) => x.key === "top_5_headlines");

describe("the briefing floor, on the real days (content checks, 21 Dec 2026)", () => {
  it("passes the standard (22 Oct 2026) and says what it counted; length and gaps are measured, never graded", () => {
    const v = briefingFloor(today(), { dayId: "2026-10-22" });
    expect(v).toMatchObject({ pass: true, misses: [], measured: { sections: 11, headlines: 5 } });
    expect(Number(v.measured.sources)).toBeGreaterThanOrEqual(20);
  });

  it("without those two sections filed or named, the same day fails: a hole is a miss", () => {
    const v = briefingFloor(STANDARD, { dayId: "2026-10-22" });
    expect(v.pass).toBe(false);
    expect(v.misses.join(" | ")).toMatch(/2 sections are neither in the report nor named as a gap: What This Means for You, Since the Last Issue/);
  });

  it("PASSES the owner's sample headlines (6 Nov 2026, 640 to 950 characters each) that the 1,000-character floor failed", () => {
    const f = today((x) => { top(x).items = (SAMPLE as any).headlines; });
    const v = briefingFloor(f, { dayId: "2026-11-06" });
    expect(v.misses).toEqual([]);
    expect(Number(v.measured.why_chars), "the sample really is under the old floor").toBeLessThan(1000);
  });

  it("FAILS the stored 20 and 19 Dec 2026 issues: no headline at all, and sections neither filed nor named", () => {
    for (const [fx, day] of [[THIN20, "2026-12-20"], [THIN19, "2026-12-19"]] as const) {
      const v = briefingFloor(fx as any, { dayId: day });
      expect(v.pass, day).toBe(false);
      expect(v.misses.join(" | "), day).toMatch(/no headline at all/);
      expect(v.misses.join(" | "), day).toMatch(/neither in the report nor named as a gap/);
    }
  });

  it("does not fail a day for few sources, a thin source count, reasoning length or many named gaps: those are notes", () => {
    const v = briefingFloor(today((f) => { f.sources = f.sources.slice(0, 6); f.gaps = [...f.gaps, ...[1, 2, 3, 4, 5].map((i) => ({ wanted: `thing ${i}` }))]; top(f).items.forEach((h: any) => { h.why_it_matters = "Short."; }); }), { dayId: "2026-10-22" });
    expect(v.pass).toBe(true);
    expect(v.notes?.join(" | ")).toMatch(/6 sources opened/);
    expect(v.notes?.join(" | ")).toMatch(/7 things could not be verified/);
  });

  it("catches each real fault on its own", () => {
    const cut = (mut: (f: any) => void, opts: any = {}) => briefingFloor(today(mut), { dayId: "2026-10-22", ...opts });
    expect(cut((f) => { top(f).items = []; }).misses.join("|")).toMatch(/no headline at all/);
    expect(cut((f) => { delete top(f).items[1].why_it_matters; }).misses).toEqual(["headline 2 lacks why it matters"]);
    expect(cut((f) => { top(f).items[0].as_of = "last week"; }).misses).toEqual(["headline 1 lacks the date of the development"]);
    expect(cut((f) => { top(f).items[0].headline = " "; top(f).items[0].summary = ""; }).misses).toEqual(["headline 1 lacks a claim, what happened"]);
    expect(cut((f) => { f.sections = f.sections.filter((x: any) => x.key !== "key_events"); }).misses.join("|")).toMatch(/a section is neither in the report nor named as a gap: Key Events Today/);
    expect(cut((f) => { f.sections = f.sections.filter((x: any) => x.key !== "key_events"); f.gaps.push({ wanted: "Key Events Today", why: "the calendar page did not open" }); }).pass, "a section named as a gap is honest").toBe(true);
    expect(cut(() => {}, { unsupported: 2 }).misses).toEqual(["2 figures or citations without a source behind them"]);
    expect(cut(() => {}, { unsupported: 1 }).misses).toEqual(["1 figure or citation without a source behind it"]);
    expect(cut((f) => { top(f).items[0].as_of = "2026-10-17"; }).misses.join("|")).toMatch(/1 headline is dated more than 3 days before the report/);
    expect(cut((f) => { top(f).items[0].as_of = "2026-10-19"; }).pass, "three days old is still inside the window").toBe(true);

    const yesterday = top(STANDARD as any).items.map((h: any) => h.headline);
    expect(briefingFloor(today(), { previousHeadlines: yesterday }).misses).toEqual(["5 headlines repeat the last briefing word for word"]);
    expect(briefingFloor(today(), { previousHeadlines: ["Something else entirely"] }).pass).toBe(true);
  });

  it("a source count and sources that do not open are shown, and a check that could not see says so", () => {
    expect(briefingFloor(today(), { reach: { reachable: 9, answered: 27, checked: 27 } }).notes?.join("|")).toMatch(/only 9 of 27 sources opened/);
    expect(briefingFloor(today(), { reach: { reachable: 22, answered: 27, checked: 27 } }).notes?.join("|") ?? "").not.toMatch(/opened when checked/);
    const blind = briefingFloor(today(), { reach: { reachable: 0, answered: 0, checked: 27 } });
    expect(blind.pass).toBe(true);
    expect(blind.measured.sources_reachable).toMatch(/^not read:/);
  });

  it("BELOW (27 Oct 2026, thin reasoning and six gaps) no longer fails: the grader reads its meaning, the floor never counted it", () => {
    expect(briefingFloor(BELOW as any, { dayId: "2026-10-27" }).misses.join("|")).not.toMatch(/reasoning|could not be verified/);
  });
});

describe("does a cited source answer a plain GET?", () => {
  it("a bot wall's 403 and a 429 count; 404, 410, a server error and a silence do not; a file path is never fetched", async () => {
    const asked: string[] = [];
    restore = stubFetch((req) => {
      asked.push(req.url);
      const code = Number(new URL(req.url).pathname.slice(1));
      if (code === 0) throw new Error("no route to host");
      return new Response("x", { status: code });
    });
    const out = await sourcesReachable([
      "https://a.example.com/200", "https://b.example.com/403", "https://c.example.com/429", "https://d.example.com/404",
      "https://e.example.com/410", "https://f.example.com/503", "https://g.example.com/0",
      "/Users/someone/PROPERTIES.json", "file:///tmp/notes.md", "notes.md", 7, null,
    ]);
    expect(out).toMatchObject({ reachable: 3, answered: 6, checked: 7 });
    expect(out.dead.map((u) => new URL(u).pathname).sort()).toEqual(["/0", "/404", "/410", "/503"]);
    expect(asked.every((u) => u.startsWith("https://"))).toBe(true);
  });

  it("stops asking once enough have answered, and never asks more than its cap", async () => {
    let n = 0;
    restore = stubFetch(() => { n++; return new Response("x"); });
    await sourcesReachable(Array.from({ length: 60 }, (_, i) => `https://s${i}.example.com/a`), { need: 15 });
    expect(n).toBeLessThanOrEqual(16);
    n = 0;
    restore?.(); restore = stubFetch(() => { n++; return new Response("x", { status: 404 }); });
    await sourcesReachable(Array.from({ length: 60 }, (_, i) => `https://s${i}.example.com/a`), { need: 15 });
    expect(n).toBe(40);
  });
});

describe("the list floors: tools, backlink prospects, brokerage sourcing", () => {
  beforeEach(async () => {
    await env.DB.prepare(`DELETE FROM tool_suggestions`).run();
    await env.DB.prepare(`DELETE FROM link_prospects`).run();
    await env.DB.prepare(`DELETE FROM sourcing_candidates WHERE name LIKE 'Masked %'`).run();
  });

  it("passes the real tools run of 15 Oct 2026 (13 tools)", async () => {
    answers(() => 200);
    const v = await rowsFloor(env as any, "tool_suggestions", TOOLS as any);
    expect(v).toMatchObject({ pass: true, measured: { rows: 13, new_rows: 13 } });
  });

  it("FAILS what 12 Nov 2026 delivered: an invalid delivers.json reaches this side as nothing at all", async () => {
    const v = await rowsFloor(env as any, "tool_suggestions", null, { why: "delivers.json could not be read: Unexpected token" });
    expect(v!.pass).toBe(false);
    expect(v!.misses[0]).toMatch(/no readable delivers\.json reached Boss OS \(delivers\.json could not be read/);
  });

  it("FAILS what backlink prospecting delivered every week: zero prospects (\"missing PROPERTIES.json\")", async () => {
    for (const payload of [{ prospects: [] }, {}, { status: "partial", gaps: ["blocked: missing PROPERTIES.json"] }, { prospects: [{ url: "", property: "" }] }]) {
      const v = await rowsFloor(env as any, "link_prospects", payload as any);
      expect(v!.pass, JSON.stringify(payload)).toBe(false);
      expect(v!.misses[0]).toMatch(/^it delivered zero prospects/);
    }
  });

  it("a row already on the list is last run's item repeated, never new work", async () => {
    answers(() => 200);
    const three = { tools: (TOOLS as any).tools.slice(0, 3) };
    expect((await rowsFloor(env as any, "tool_suggestions", three))!.pass).toBe(true);
    for (const t of three.tools) {
      await env.DB.prepare(`INSERT INTO tool_suggestions (id, name, url, serves, what_it_does, free_tier, status, run_id, created_at, updated_at) VALUES (?,?,?,'ops',?,0,'new','brn_before',?,?)`)
        .bind(uid("tol"), t.name, t.url, t.what_it_does, NOW, NOW).run();
    }
    const again = await rowsFloor(env as any, "tool_suggestions", three);
    expect(again).toMatchObject({ pass: false, measured: { rows: 3, new_rows: 0 } });
    expect(again!.misses[0]).toMatch(/0 new tools \(the floor is 3\); 3 repeated the list as it stood/);
  });

  it("new rows whose links do not open are a miss; a check that could not see says so and is not a miss", async () => {
    const three = { tools: (TOOLS as any).tools.slice(3, 6) };
    answers(() => 404);
    const dead = await rowsFloor(env as any, "tool_suggestions", three);
    expect(dead!.pass).toBe(false);
    expect(dead!.misses[0]).toMatch(/only 0 of 3 new tool links opened/);
    restore?.(); restore = null; // the network is off: nothing answers at all
    const blind = await rowsFloor(env as any, "tool_suggestions", three);
    expect(blind!.pass).toBe(true);
    expect(blind!.measured.links_reachable).toMatch(/^not read:/);
  });

  it("sourcing: the standard run passes; zero candidates is a miss unless the search is on record", async () => {
    answers(() => 200);
    expect(await rowsFloor(env as any, "sourcing_candidates", SOURCING as any)).toMatchObject({ pass: true, measured: { rows: 1, new_rows: 1 } });
    const none = await rowsFloor(env as any, "sourcing_candidates", { candidates: [] });
    expect(none!.pass).toBe(false);
    expect(none!.misses[0]).toMatch(/zero candidates \(and did not say what it searched\)/);

    const weak = { candidates: [], nothing_new: { searches: ["one query"], considered: [] } };
    expect(honestNothingNew("sourcing_candidates", weak)).toMatchObject({ ok: false });
    expect((await rowsFloor(env as any, "sourcing_candidates", weak))!.misses[0]).toMatch(/1 searches run, 0 firms considered/);

    const honest = { candidates: [], nothing_new: {
      searches: ["q1", "q2", "q3", "q4", "q5"],
      considered: [{ name: "Masked Buyer B", why_not: "already on the list" }, { name: "Masked Buyer C", why_not: "below the ticket floor" }, { name: "Masked Buyer D", why_not: "no source" }],
    } };
    const ok = await rowsFloor(env as any, "sourcing_candidates", honest);
    expect(ok!.pass).toBe(true);
    expect(ok!.measured.nothing_new).toMatch(/5 searches run, 3 firms considered and turned down/);
    // "Nothing new" is a sourcing answer only: no other list may pass on words.
    expect((await rowsFloor(env as any, "link_prospects", { prospects: [], nothing_new: honest.nothing_new }))!.pass).toBe(false);
  });
});

describe("the research page floor", () => {
  it("passes the standard page (6 Nov 2026, 16 sources); a page with no source, a file path, or only dead links is a miss", async () => {
    answers(() => 200);
    const std = readResearchDelivery(RESEARCH);
    expect(std.ok).toBe(true);
    expect(await researchPageFloor((std as any).page, null)).toMatchObject({ pass: true, measured: { sources: 16 } });

    const bare = readResearchDelivery({ ...RESEARCH, research_page: { ...(RESEARCH as any).research_page, sources: [] } });
    expect((await researchPageFloor((bare as any).page, null)).misses).toEqual(["the page cites no source"]);
    const local = readResearchDelivery({ ...RESEARCH, research_page: { ...(RESEARCH as any).research_page, sources: [{ title: "Notes", url: "/Users/someone/notes.md" }] } });
    expect((await researchPageFloor((local as any).page, null)).pass).toBe(false);
    restore?.(); answers(() => 404);
    expect((await researchPageFloor((std as any).page, null)).misses[0]).toMatch(/none of its \d+ sources opened/);
    expect((await researchPageFloor(null, "the run's delivers.json carried no research_page object")).pass).toBe(false);
  });
});

describe("a missed floor at the door (/api/backends/report)", () => {
  beforeEach(async () => {
    await seats();
    await env.DB.prepare(`DELETE FROM link_prospects`).run();
    await env.DB.prepare(`DELETE FROM tool_suggestions`).run();
    await env.DB.prepare(`DELETE FROM executive_reports`).run();
  });

  it("zero rows from the weaker seat hands the run UP to the stronger seat, by name; zero from the last seat is a FAILED task, never accepted", async () => {
    const taskId = await task({ delivers: "link_prospects" });
    const runId = await run(taskId, "bk_codex", ["bk_codex", "bk_claude_code"]);
    const first = await report(runId, taskId, "bk_codex", { summary: "Blocked: missing PROPERTIES.json.", delivers: { prospects: [] } });
    expect(first).toMatchObject({ released: true, next_seat: "bk_claude_code" });
    const ev = await row<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'ladder_release'`, taskId);
    expect(JSON.parse(ev.detail)).toMatchObject({ from: "bk_codex", next: "bk_claude_code", exhausted_until: null });
    expect(JSON.parse(ev.detail).why).toMatch(/NAMED STOP \[FLOOR_MISSED\] link_prospects is below its floor: it delivered zero prospects/);
    expect((await row<any>(`SELECT status, backend_id FROM backend_runs WHERE id = ?`, runId))).toMatchObject({ status: "running", backend_id: "bk_claude_code" });

    const last = await report(runId, taskId, "bk_claude_code", { delivers: { prospects: [] } });
    expect(last.released).not.toBe(true);
    const done = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, runId);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/^NAMED STOP \[FLOOR_MISSED\]/);
    const t = await row<any>(`SELECT status, error FROM tasks WHERE id = ?`, taskId);
    expect(t.status).toBe("failed");
    expect(t.error).toMatch(/^NAMED STOP \[FLOOR_MISSED\] link_prospects is below its floor/);
    expect(await all<any>(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'auto_accepted'`, taskId)).toEqual([]);
  });

  it("a miss never moves a job DOWN: the stronger seat's miss is not handed to the weaker one", async () => {
    const taskId = await task({ delivers: "link_prospects" });
    const runId = await run(taskId, "bk_claude_code", ["bk_claude_code", "bk_codex"]);
    const out = await report(runId, taskId, "bk_claude_code", { delivers: { prospects: [] } });
    expect(out.released).not.toBe(true);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, runId)).status).toBe("failed");
  });

  it("two misses in a row count against that seat for that kind of job, and a pass clears it", async () => {
    const cls = `floor_test_${uid("c")}`;
    for (let i = 0; i < 2; i++) {
      const taskId = await task({ delivers: "tool_suggestions" });
      const runId = await run(taskId, "bk_codex", ["bk_codex"], cls);
      await report(runId, taskId, "bk_codex", { delivers: { tools: [] } });
    }
    expect(await seatFailedTwice(env.DB, "bk_codex", cls)).toBe(true);
    const taskId = await task({ delivers: "tool_suggestions" });
    const runId = await run(taskId, "bk_codex", ["bk_codex"], cls);
    await report(runId, taskId, "bk_codex", { delivers: { tools: (TOOLS as any).tools.slice(0, 4) } });
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, runId)).status).toBe("succeeded");
    expect(await seatFailedTwice(env.DB, "bk_codex", cls)).toBe(false);
  });

  it("the rows that ARE real are kept even when the run misses its floor", async () => {
    const taskId = await task({ delivers: "tool_suggestions" });
    const runId = await run(taskId, "bk_claude_code", ["bk_claude_code"]);
    await report(runId, taskId, "bk_claude_code", { delivers: { tools: (TOOLS as any).tools.slice(0, 2) } });
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, taskId)).status).toBe("failed");
    expect(await all<any>(`SELECT 1 FROM tool_suggestions WHERE run_id = ?`, runId)).toHaveLength(2);
  });

  it("the briefing: a day with no headline is delivered as the best attempt under a named stop; the standard is 'complete'; the better one stands", async () => {
    // The day with no headline, from the only seat on its ladder: the run FAILS, the briefing is still hers to read.
    const t1 = await task({ delivers: "executive_reports" });
    const r1 = await run(t1, "bk_codex", ["bk_claude_code", "bk_codex"], "hard");
    await report(r1, t1, "bk_codex", { delivers: { ...THIN20, day_id: "2026-10-22" } });
    const below = await row<any>(`SELECT status, shortfalls, floor, backend_run_id FROM executive_reports WHERE day_id = '2026-10-22'`);
    expect(below.status).toBe("partial");
    expect(JSON.parse(below.shortfalls)[0]).toMatch(/^Below the standard today: no headline at all: the day's news is missing; \d+ sections are neither in the report nor named as a gap/);
    expect(JSON.parse(below.floor).pass).toBe(false);
    const failedRun = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, r1);
    expect(failedRun.status).toBe("failed");
    expect(failedRun.error).toMatch(/^NAMED STOP \[FLOOR_MISSED\] the briefing is below its floor/);
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, t1)).status).toBe("done");
    expect(await all<any>(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'delivered_below_floor'`, t1)).toHaveLength(1);
    expect(await all<any>(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'auto_accepted'`, t1)).toEqual([]);

    // The standard arrives for the same day: it replaces the best attempt, and it is "complete".
    const t2 = await task({ delivers: "executive_reports" });
    const r2 = await run(t2, "bk_claude_code", ["bk_claude_code", "bk_codex"], "hard");
    await report(r2, t2, "bk_claude_code", { delivers: today() });
    const good = await row<any>(`SELECT status, shortfalls, floor, backend_run_id FROM executive_reports WHERE day_id = '2026-10-22'`);
    expect(good).toMatchObject({ status: "complete", backend_run_id: r2 });
    expect(JSON.parse(good.shortfalls).join(" ")).not.toMatch(/Below the standard/);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, r2)).status).toBe("succeeded");

    // A later half-depth attempt, or a failed run, never overwrites it.
    const out: any = {};
    await deliverExecutiveReport(env as any, { taskId: t1, runId: r1, runStatus: "succeeded", report: { ...THIN20, day_id: "2026-10-22" } as any, out });
    expect(out.kept_earlier).toBe(true);
    await deliverExecutiveReport(env as any, { taskId: t1, runId: r1, runStatus: "failed", report: null });
    expect(await row<any>(`SELECT status, backend_run_id FROM executive_reports WHERE day_id = '2026-10-22'`)).toMatchObject({ status: "complete", backend_run_id: r2 });
  });

  it("the briefing: a grader fault, or no grade at all, files the issue as partial with Could not verify, and the day is never handed up or re-parked", async () => {
    const asFault = today((f: any) => { f.grade = { answers: PASSING_GRADE.answers.map((a: any) => (a.q === 5 ? { ...a, ok: false, fault: "TESTFAULT the first headline has no date" } : a)), tries: 3 }; });
    const ungraded = today((f: any) => { delete f.grade; });
    for (const [label, delivers] of [["a failed question", asFault], ["no grade", ungraded]] as const) {
      await env.DB.prepare(`DELETE FROM executive_reports`).run();
      const t = await task({ delivers: "executive_reports" });
      const r = await run(t, "bk_claude_code", ["bk_claude_code", "bk_codex"], "hard");
      await report(r, t, "bk_claude_code", { delivers });
      const got = await row<any>(`SELECT status, shortfalls FROM executive_reports WHERE day_id = '2026-10-22'`);
      expect(got.status, label).toBe("partial");
      expect(JSON.parse(got.shortfalls).join(" "), label).toMatch(/Could not verify:/);
      expect(JSON.parse(got.shortfalls).join(" "), label).not.toMatch(/Below the standard/);
      expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, r)).status, label).toBe("succeeded");
      expect(await all<any>(`SELECT 1 FROM task_events WHERE task_id = ? AND event = 'delivered_below_floor'`, t), label).toEqual([]);
    }
  });
});

describe("the briefing arrival time follows the morning decision", () => {
  const at = Date.parse("2026-11-13T13:40:00Z");
  const cap = Date.parse("2026-11-13T13:45:00Z");

  it("uses a live writer's allowance, bounded by the email cutoff", () => {
    const decision = { action: "none" as const, why: "in flight" };
    expect(briefingArrivingBy({ decision, liveUntil: at + 60_000 }, at)).toBe(at + 60_000);
    expect(briefingArrivingBy({ decision, liveUntil: cap + 60_000 }, at)).toBe(cap);
    expect(briefingArrivingBy({ decision, liveUntil: cap + 60_000 }, cap)).toBeNull();
  });

  it("gives a scheduled seat retry until the cutoff and stops forecasting a missed window", () => {
    const early = Date.parse("2026-11-13T13:00:00Z");
    expect(briefingArrivingBy({ decision: { action: "seat_retry", why: "" }, liveUntil: null }, early)).toBe(cap);
    expect(briefingArrivingBy({ decision: { action: "nothing_lands", why: "" }, liveUntil: null }, at)).toBeNull();
    expect(briefingArrivingBy(null, at)).toBeNull();
  });
});

/** The run is told how it is checked (13 Nov 2026): the floor is only fair if the run knows it. */
describe("a row-delivering duty's task carries the delivery rules", () => {
  it("sourcing is told how to file an honest nothing-new, and that record then passes the floor", async () => {
    const { deliveryRules, honestNothingNew, NOTHING_NEW_FLOOR } = await import("../../src/worker/boss/duties/floors");
    const rules = deliveryRules("sourcing_candidates")!;
    expect(rules).toContain('"nothing_new"');
    const record = { nothing_new: { searches: Array.from({ length: NOTHING_NEW_FLOOR.searches }, (_, i) => `query ${i}`), considered: Array.from({ length: NOTHING_NEW_FLOOR.considered }, (_, i) => ({ name: `Firm ${i}`, why_not: "already on the list" })) } };
    expect(honestNothingNew("sourcing_candidates", record).ok).toBe(true);
    expect(honestNothingNew("sourcing_candidates", { gaps: [{ wanted: "nothing new today", why: "" }] }).ok).toBe(false);
    expect(deliveryRules("executive_reports")).toBeNull();
    expect(deliveryRules("tool_suggestions")).not.toContain("nothing_new");
  });

  it("the materialised task's prompt ends with them, for the repo's prompt and for her own edit", async () => {
    const { materialiseDueDuties } = await import("../../src/worker/boss/duties/materialise");
    const { env } = await import("cloudflare:test");
    await env.DB.prepare(`UPDATE standing_duties SET suspended = 1`).run();
    for (const edit of [null, "Find tools for the brokerage only."]) {
      await env.DB.prepare(`DELETE FROM tasks WHERE id IN (SELECT last_task_id FROM standing_duties WHERE id = 'duty_tool_scout')`).run();
      await env.DB.prepare(`UPDATE standing_duties SET next_due_at = 0, suspended = 0, last_run_at = NULL, owner_prompt = ? WHERE id = 'duty_tool_scout'`).bind(edit).run();
      const out = await materialiseDueDuties(env as any, Date.parse("2026-11-16T15:00:00Z"));
      expect(out.fired.map((f: { duty: string }) => f.duty)).toContain("duty_tool_scout");
      const t = await env.DB.prepare(`SELECT input AS input_json FROM tasks WHERE id = (SELECT last_task_id FROM standing_duties WHERE id = 'duty_tool_scout')`).first<{ input_json: string }>();
      const prompt = String(JSON.parse(t!.input_json).prompt);
      expect(prompt).toMatch(/read the file back and parse it/);
      expect(prompt).toMatch(/at least 3 new/);
      if (edit) expect(prompt.startsWith(edit)).toBe(true);
    }
  });
});

/**
 * GOLDEN REPLAY (owner, 13 Nov 2026, drift prevention). Each deliverable's best example goes through
 * the REAL report route on every CI run, so a change to a route, a prompt's contract, a floor or the
 * delivery code that would turn the best work away fails before it is live. The measures it stores
 * are the ones the weekly drift line reads. CI cannot run a model: this replays the best OUTPUT.
 */
describe("golden replay: the best example of each deliverable still passes, and its measures are kept", () => {
  const GOLDEN: [string, Record<string, unknown>, string][] = [
    ["executive_reports", today() as Record<string, unknown>, "sources"],
    ["tool_suggestions", TOOLS as Record<string, unknown>, "new_rows"],
    ["sourcing_candidates", SOURCING as Record<string, unknown>, "new_rows"],
    ["research_page", RESEARCH as Record<string, unknown>, "sources"],
  ];
  // Backlink prospecting has never delivered a row (13 Nov 2026), so it has no best example yet.
  const NO_EXAMPLE_YET = ["link_prospects"];

  it("every deliverable is either replayed or named as having no example yet", async () => {
    const { DELIVERABLES } = await import("../../src/worker/boss/duties/drift");
    expect([...GOLDEN.map(([k]) => k), ...NO_EXAMPLE_YET].sort()).toEqual(DELIVERABLES.map((d) => d.key).sort());
  });

  for (const [kind, example, lead] of GOLDEN) {
    it(`${kind}: passes its floor through the report route and stores what it measured, with the route`, async () => {
      await seats();
      answers(() => 200);
      const t = await task({ delivers: kind });
      const r = await run(t, "bk_claude_code", ["bk_claude_code", "bk_codex"]);
      await report(r, t, "bk_claude_code", { delivers: example });
      const kept = await env.DB.prepare(`SELECT pass, route, misses, measured FROM delivery_measures WHERE run_id = ?`).bind(r).first<{ pass: number; route: string; misses: string; measured: string }>();
      expect(kept, "the floor check stored nothing for this run").toBeTruthy();
      expect(kept!.misses).toBe("[]");
      expect(kept!.pass).toBe(1);
      expect(kept!.route).toBe("bk_claude_code");
      expect(Number(JSON.parse(kept!.measured)[lead])).toBeGreaterThan(0);
      const brn = await env.DB.prepare(`SELECT status FROM backend_runs WHERE id = ?`).bind(r).first<{ status: string }>();
      expect(brn!.status).not.toBe("failed");
    });
  }

  it("a miss is stored too, as a miss (a week of them is what the drift line flags)", async () => {
    await seats();
    const t = await task({ delivers: "link_prospects" });
    const r = await run(t, "bk_claude_code", ["bk_claude_code"]);
    await report(r, t, "bk_claude_code", { delivers: { prospects: [], gaps: [{ wanted: "PROPERTIES.json", why: "missing" }] } });
    const kept = await env.DB.prepare(`SELECT pass, measured FROM delivery_measures WHERE run_id = ?`).bind(r).first<{ pass: number; measured: string }>();
    expect(kept).toMatchObject({ pass: 0 });
    expect(JSON.parse(kept!.measured).new_rows).toBe(0);
  });
});

/** 31 Dec 2026: the tool scout found 2 new and 1 repeat, and failed; it was asked for "three or fewer" and never shown the list. */
describe("the tool scout can reach its own floor", () => {
  it("is asked for five, and is shown the names already on the list, newest first", async () => {
    const { materialiseDueDuties } = await import("../../src/worker/boss/duties/materialise");
    const { env } = await import("cloudflare:test");
    const row = (id: string, name: string, at: number) => env.DB.prepare(
      `INSERT INTO tool_suggestions (id, name, url, serves, what_it_does, status, created_at, updated_at) VALUES (?,?,?, 'ops', 'x', 'new', ?, ?)`,
    ).bind(id, name, `https://${id}.example`, at, at).run();
    await row("tol_listed_a", "Older Listed Tool", 1);
    await row("tol_listed_b", "Newer\nListed Tool", Date.parse("2026-11-20T15:00:00Z"));
    await env.DB.prepare(`UPDATE standing_duties SET suspended = 1`).run();
    await env.DB.prepare(`UPDATE standing_duties SET next_due_at = 0, suspended = 0, last_run_at = NULL, owner_prompt = NULL WHERE id = 'duty_tool_scout'`).run();
    await materialiseDueDuties(env as any, Date.parse("2026-11-23T15:00:00Z"));
    const t = await env.DB.prepare(`SELECT input FROM tasks WHERE id = (SELECT last_task_id FROM standing_duties WHERE id = 'duty_tool_scout')`).first<{ input: string }>();
    const prompt = String(JSON.parse(t!.input).prompt);
    expect(prompt).toContain("Aim for five new tools");
    const [older, newer] = [prompt.indexOf("- Older Listed Tool"), prompt.indexOf("- Newer Listed Tool")];
    expect(newer).toBeGreaterThan(0);
    expect(older).toBeGreaterThan(newer);
    const d = await env.DB.prepare(`SELECT success_criteria AS s FROM standing_duties WHERE id = 'duty_tool_scout'`).first<{ s: string }>();
    expect(d!.s).not.toMatch(/or fewer/);
  });

  it("a list that cannot be read, or another kind, adds nothing", async () => {
    const { alreadyListed } = await import("../../src/worker/boss/duties/floors");
    const down = { DB: { prepare: () => ({ all: async () => { throw new Error("down"); } }) } } as any;
    expect(await alreadyListed(down, "tool_suggestions")).toBeNull();
    expect(await alreadyListed(down, "sourcing_candidates")).toBeNull();
  });
});
