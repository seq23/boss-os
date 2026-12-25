import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { all, insertTask, row, stubFetch } from "./helpers";
import {
  FREE_LANE_SECTIONS, freeLaneInstruction, reportFromGroundedPage, writeBriefingOnFreeLane,
} from "../../src/worker/boss/duties/briefingFreeLane";
import { groundedSections, runGroundedResearch, type GroundedOutcome } from "../../src/worker/boss/research/grounded";

import { claimFreeSearch, GROUNDED_SERVICE } from "../../src/worker/boss/research/searchQuota";
import { GEMINI_HOST } from "../../src/worker/boss/router/backends";

/**
 * CAMILLE'S BRIEFING IS WRITTEN ON THE FREE SEARCH LADDER WHEN NO SEAT TAKES IT (4 Dec 2026 rebuild).
 * From 30 Nov to 4 Dec both seats were out and there was no report at all. The grounded rung is
 * stubbed at its boundary (`run`), so no test here reaches Google; fetch is stubbed for the floor's
 * source checks and every request it sees is counted.
 */
const at = (h: number, m = 0) => Date.UTC(2026, 11, 3, h + 6, m);
const BRIEFING = JSON.stringify({ delivers: "executive_reports" });
type Done = Extract<GroundedOutcome, { state: "done" }>;

function page(): Done["page"] {
  const parts = FREE_LANE_SECTIONS.slice(0, 9).map((s, i) => [
    `## ${i + 1}. ${s.heading}`, "",
    `- The first development in ${s.heading} rose 12% on the day [${(i % 3) + 1}].`,
    `- A second line on ${s.heading}, 3.4 billion in volume [${((i + 1) % 3) + 1}].`,
    "| Metric | Value |", "| --- | --- |", `| Yield | 4.1% [1] |`, "",
  ].join("\n"));
  return {
    title: "Rates steady while private marks reset",
    summary: "Rates held and secondaries priced wider [1].",
    markdown: ["## The answer first", "", "Rates held [1].", "", ...parts,
      "## Sources", "", "1. [A](https://example.com/a)", "2. [B](https://example.com/b)", "3. [C](https://example.com/c)", "",
      "## What I could not confirm", "", "- Part 4: the next Starship date", ""].join("\n"),
    sources: [{ title: "A", url: "https://example.com/a" }, { title: "B", url: "https://example.com/b" }, { title: "C", url: "https://example.com/c" }],
    gaps: ["Part 4: the next Starship date"],
    status: "partial",
  };
}

async function briefingTask() {
  await env.DB.prepare(`DELETE FROM executive_reports`).run();
  await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
  return insertTask({ status: "failed", title: "Executive Intelligence Report", input: BRIEFING, lane: "ops" });
}

describe("the free-lane ask", () => {
  it("is one numbered part per section the model writes, public words only", () => {
    const text = freeLaneInstruction("Thursday, December 3, 2026");
    const split = groundedSections(text);
    expect(split.sections).toHaveLength(FREE_LANE_SECTIONS.length);
    expect(FREE_LANE_SECTIONS.map((s) => s.key)).not.toContain("markets_dashboard");
    expect(split.sections.length).toBeLessThanOrEqual(10);
    expect(text).not.toMatch(/MARKETS\.json|calendar|diary/i);
    expect(split.question).toMatch(/Thursday, December 3, 2026/);
  });

  it("reads the grounded page back into the seats' report shape", () => {
    const r = reportFromGroundedPage(page(), "2026-12-03", "2026-12-03T10:30:00.000Z") as any;
    expect(r.day_id).toBe("2026-12-03");
    expect(r.headline).toBe("Rates steady while private marks reset");
    expect(r.sources).toHaveLength(3);
    expect(r.sections).toHaveLength(9);
    const first = r.sections[0];
    expect(first.key).toBe(FREE_LANE_SECTIONS[0]!.key);
    expect(first.bullets[0]).toMatch(/rose 12% on the day \[1\]/);
    expect(first.bullets).toContain("Yield — 4.1% [1]");
    expect(first.sources).toEqual([1, 2]);
    // The tenth section had nothing tied to a page: it is a gap, and the report is partial.
    expect(r.gaps.map((g: any) => g.wanted)).toContain(FREE_LANE_SECTIONS[9]!.heading);
    expect(r.status).toBe("partial");
  });
});

describe("writeBriefingOnFreeLane", () => {
  it("delivers today's report, marks the task done and names who wrote it", async () => {
    const task = await briefingTask();
    const fetched: string[] = [];
    const restore = stubFetch((req) => { fetched.push(req.url); return new Response("ok", { status: 200 }); });
    let asked = "";
    try {
      const out = await writeBriefingOnFreeLane(env as never, task, at(4, 25), (async (_e: unknown, t: any, instruction: string) => {
        asked = instruction;
        expect(t.sensitivity).toBe("public");
        return { state: "done", model: "gemini-2.5-flash", page: page() } as Done;
      }) as never);
      expect(out.state).toBe("delivered");
      expect(asked).toMatch(/^1\. /m);
      const rep = await row<any>(`SELECT status, task_id, headline FROM executive_reports WHERE day_id = '2026-12-03'`);
      expect(rep.task_id).toBe(task);
      expect(rep.status).not.toBe("failed");
      expect(rep.headline).toBe("Rates steady while private marks reset");
      expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, task)).status).toBe("done");
      const phases = (await all<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'briefing_free_lane' ORDER BY ts, rowid`, task)).map((e) => JSON.parse(e.detail).phase);
      expect(phases).toEqual(["started", "rung", "delivered"]);
      expect(fetched.every((u) => u.startsWith("https://example.com/"))).toBe(true);
    } finally { restore(); }
  });

  it("OUTAGE: Google down is a named stop on the task, in system events and on the day's report row", async () => {
    const task = await briefingTask();
    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      const out = await writeBriefingOnFreeLane(env as never, task, at(4, 25), (async () => ({ state: "unavailable", why: "Gemini answered 503" })) as never);
      expect(out).toMatchObject({ state: "stopped", code: "BRIEFING_FREE_LANE_DOWN" });
      const t = await row<any>(`SELECT status, error FROM tasks WHERE id = ?`, task);
      expect(t.status).toBe("failed");
      expect(t.error).toMatch(/^NAMED STOP \[BRIEFING_FREE_LANE_DOWN\].*Gemini answered 503/);
      const ev = await row<any>(`SELECT level, detail FROM system_events WHERE event = 'briefing_free_lane_stopped' ORDER BY ts DESC LIMIT 1`);
      expect(ev.level).toBe("error");
      expect(JSON.parse(ev.detail)).toMatchObject({ task_id: task, code: "BRIEFING_FREE_LANE_DOWN" });
      expect((await row<any>(`SELECT status FROM executive_reports WHERE day_id = '2026-12-03'`)).status).toBe("failed");
    } finally { restore(); }
  });

  const withBrave = { ...env, BRAVE_SEARCH_API_KEY: "test-brave-key" } as never;
  const cap = (why: string): GroundedOutcome => ({ state: "stop", code: "FREE_SEARCH_CAP", why, resumeAt: null });

  it("delivers with Brave and names its writer when Google caps on part one", async () => {
    const task = await briefingTask();
    const restore = stubFetch(() => new Response("ok"));
    const run = vi.fn<typeof runGroundedResearch>(async (_env, _task, _ask, _now, engine) =>
      engine === "google" ? cap("Google quota exhausted; 0 of 10 parts kept")
        : { state: "done", model: "openrouter-fixture", page: page() });
    try {
      expect(await writeBriefingOnFreeLane(withBrave, task, at(4, 25), run)).toMatchObject({ state: "delivered", status: "partial" });
      expect(run.mock.calls.map((call) => call[4])).toEqual(["google", "brave"]);
      const report = await row<any>(`SELECT written_by FROM executive_reports WHERE day_id = '2026-12-03'`);
      expect(JSON.parse(report.written_by)).toMatchObject({
        backend_id: "bk_openrouter", kind: "cloud_rung", model: "openrouter-fixture", label: expect.stringContaining("Brave Search"),
      });
      expect(await row(`SELECT status FROM tasks WHERE id = ?`, task)).toMatchObject({ status: "done" });
    } finally { restore(); }
  });

  it.each([
    { scenario: "Brave also capped", configured: true, brave: cap("Brave's allowance is exhausted"), code: "FREE_SEARCH_CAP", reason: /Brave's allowance/ },
    { scenario: "Brave unavailable", configured: true, brave: { state: "unavailable", why: "Brave answered 503" } as const, code: "BRIEFING_FREE_LANE_DOWN", reason: /Brave answered 503/ },
    { scenario: "Brave threw", configured: true, brave: new Error("socket hang up"), code: "BRIEFING_FREE_LANE_DOWN", reason: /socket hang up/ },
    { scenario: "Brave missing its key", configured: false, brave: new Error("should not run"), code: "BRIEFING_FREE_LANE_DOWN", reason: /Brave Search key is missing/ },
  ])("Google capped, $scenario: records one terminal stop with both reasons", async ({ configured, brave, code, reason }) => {
    const task = await briefingTask();
    const run = vi.fn<typeof runGroundedResearch>(async (_env, _task, _ask, _now, engine) => {
      if (engine === "google") return cap("Google quota exhausted");
      if (brave instanceof Error) throw brave;
      return brave;
    });
    const result = await writeBriefingOnFreeLane(configured ? withBrave : { ...env, BRAVE_SEARCH_API_KEY: undefined } as never, task, at(4, 25), run);
    expect(run.mock.calls.map((call) => call[4])).toEqual(configured ? ["google", "brave"] : ["google"]);
    expect(result).toMatchObject({ state: "stopped", code, why: expect.stringMatching(reason) });
    const events = (await all<{ detail: string }>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'briefing_free_lane' ORDER BY ts, rowid`, task))
      .map(({ detail }) => JSON.parse(detail));
    expect(events.filter((event) => "code" in event)).toEqual([
      expect.objectContaining({ phase: "stopped", code, why: expect.stringContaining("Google quota exhausted") }),
    ]);
    expect(events.at(-1).why).toMatch(reason);
    const report = await row<any>(`SELECT summary FROM executive_reports WHERE day_id = '2026-12-03'`);
    expect(report.summary).toMatch(reason);
  });

  it("writes nothing when today's report is already delivered, and only for a briefing task", async () => {
    const task = await briefingTask();
    await env.DB.prepare(`INSERT INTO executive_reports (id, day_id, generated_at, task_id, status, sections) VALUES ('xr_test', '2026-12-03', ?, ?, 'complete', '[]')`).bind(at(4), task).run();
    let called = 0;
    const stub = (async () => { called++; return { state: "unavailable", why: "x" }; }) as never;
    expect(await writeBriefingOnFreeLane(env as never, task, at(4, 25), stub)).toMatchObject({ state: "skipped" });
    const other = await insertTask({ status: "failed", input: JSON.stringify({ delivers: "practice_week" }) });
    expect(await writeBriefingOnFreeLane(env as never, other, at(4, 25), stub)).toMatchObject({ state: "skipped" });
    expect(called).toBe(0);
  });

});

describe("Google's quota refusal", () => {
  it("records an actual 429, refuses the next job without another call or slot, and clears at Google's reset", async () => {
    const first = await briefingTask();
    const second = await insertTask({ status: "failed", input: BRIEFING });
    const now = Date.parse("2026-12-04T05:30:00Z"); // 11:30 p.m. Central, 9:30 p.m. Pacific.
    const configured = { ...env, GEMINI_API_KEY: "test-gemini-key" } as never;
    const request = vi.fn((req: Request) => req.url.startsWith(GEMINI_HOST)
      ? new Response('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}', { status: 429 })
      : new Response("unexpected request", { status: 500 }));
    const restore = stubFetch(request);
    const run = (id: string, at: number) =>
      runGroundedResearch(configured, { id, lane: "ops", title: "Public markets", sensitivity: "public" }, "Public markets", () => at);
    try {
      expect(await run(first, now)).toMatchObject({ state: "stop", code: "FREE_SEARCH_CAP" });
      expect(request).toHaveBeenCalled();
      expect(await row(`SELECT used, refused_at FROM free_search_quota_days WHERE service = ? AND day = '2026-12-03'`, GROUNDED_SERVICE))
        .toEqual({ used: 1, refused_at: now });
      request.mockClear();
      expect(await run(second, now + 60_000)).toMatchObject({ state: "stop", why: expect.stringContaining("already refused") });
      expect(await claimFreeSearch(env.DB, GROUNDED_SERVICE, Date.parse("2026-12-04T06:30:00Z"))).toMatchObject({ ok: false, refused: true, used: 0 });
      expect(request).not.toHaveBeenCalled();
      expect(await row(`SELECT used FROM free_search_quota_days WHERE service = ? AND day = '2026-12-03'`, GROUNDED_SERVICE))
        .toEqual({ used: 1 });
      expect(await claimFreeSearch(env.DB, GROUNDED_SERVICE, Date.parse("2026-12-04T08:05:00Z"))).toMatchObject({ ok: true, used: 1 });
    } finally { restore(); }
  });
  it("a per-minute 429 waits the named time and never marks the day refused", async () => {
    const task = await briefingTask();
    const now = Date.parse("2026-12-06T15:00:00Z");
    const configured = { ...env, GEMINI_API_KEY: "test-gemini-key" } as never;
    const restore = stubFetch((req: Request) => req.url.startsWith(GEMINI_HOST)
      ? new Response('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Please retry in 33.4s"}}', { status: 429 })
      : new Response("unexpected request", { status: 500 }));
    try {
      expect(await runGroundedResearch(configured, { id: task, lane: "ops", title: "Public markets", sensitivity: "public" }, "Public markets", () => now))
        .toMatchObject({ state: "stop", code: "FREE_SEARCH_CAP", resumeAt: now + 34_000 });
      expect(await row(`SELECT refused_at FROM free_search_quota_days WHERE service = ? AND day = '2026-12-06'`, GROUNDED_SERVICE))
        .toEqual({ refused_at: null });
    } finally { restore(); }
  });
});
