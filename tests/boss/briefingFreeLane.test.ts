import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { all, insertTask, row, stubFetch } from "./helpers";
import {
  FREE_LANE_SECTIONS, briefingFreeLaneToResume, freeLaneInstruction, reportFromGroundedPage, writeBriefingOnFreeLane,
} from "../../src/worker/boss/duties/briefingFreeLane";
import { groundedSections, type GroundedOutcome } from "../../src/worker/boss/research/grounded";

/**
 * CAMILLE'S BRIEFING IS WRITTEN ON THE FREE GOOGLE LANE WHEN NO SEAT TAKES IT (4 Dec 2026 rebuild).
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
      const phases = (await all<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'briefing_free_lane' ORDER BY ts`, task)).map((e) => JSON.parse(e.detail).phase);
      expect(phases).toEqual(["started", "delivered"]);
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

  it("OUTAGE: a lane that throws, and the free allowance used up, end by name too", async () => {
    const task = await briefingTask();
    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      const thrown = await writeBriefingOnFreeLane(env as never, task, at(4, 25), (async () => { throw new Error("socket hang up"); }) as never);
      expect(thrown).toMatchObject({ state: "stopped", code: "BRIEFING_FREE_LANE_DOWN" });
      await env.DB.prepare(`DELETE FROM executive_reports`).run();
      const capped = await writeBriefingOnFreeLane(env as never, task, at(4, 30), (async () => ({ state: "stop", code: "FREE_SEARCH_CAP", why: "NAMED STOP [FREE_SEARCH_CAP] the free Google search allowance for today is used", resumeAt: null })) as never);
      expect(capped).toMatchObject({ state: "stopped", code: "FREE_SEARCH_CAP" });
      expect((await row<any>(`SELECT error FROM tasks WHERE id = ?`, task)).error).toMatch(/NAMED STOP \[FREE_SEARCH_CAP\]/);
    } finally { restore(); }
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

  it("a free-lane run whose Worker died is found again after 20 minutes, not before", async () => {
    const task = await briefingTask();
    await env.DB.prepare(`UPDATE tasks SET status = 'running' WHERE id = ?`).bind(task).run();
    await env.DB.prepare(`INSERT INTO task_events (id, task_id, ts, event, detail) VALUES ('tev_fl1', ?, ?, 'briefing_free_lane', '{"phase":"started"}')`).bind(task, at(4, 25)).run();
    expect(await briefingFreeLaneToResume(env as never, at(4, 40))).toBeNull();
    expect(await briefingFreeLaneToResume(env as never, at(4, 46))).toBe(task);
  });
});
