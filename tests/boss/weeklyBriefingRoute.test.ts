import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, apiJson } from "./helpers";

/**
 * THE WEEKLY PAGE'S READ (21 Dec 2026): the route behind /?view=weekly, through the real Worker with a real session.
 * Every headline and name below is invented.
 */

async function put(forDay: string, no: number, status: string, headline: string) {
  await env.DB.prepare(
    `INSERT INTO weekly_briefings (id, for_day, issue_no, window_start, window_end, generated_at, status, headline, sections, sources)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(`wk_${forDay}`, forDay, no, "2026-12-14", "2026-12-20", 1, status, headline, JSON.stringify([{ title: "Examplecorp tender" }]), "not json").run();
}

beforeEach(async () => { await env.DB.prepare(`DELETE FROM weekly_briefings`).run(); });

describe("GET /api/weekly-briefing", () => {
  it("is refused without a session", async () => {
    const res = await (await import("../../src/worker/boss/index")).default.fetch(new Request("https://boss.test/api/weekly-briefing"), env as any, { waitUntil() {}, passThroughOnException() {} } as any);
    expect(res.status).toBe(401);
  });

  it("says no issue yet as null, with the duty's own state", async () => {
    const { status, body } = await apiJson("/api/weekly-briefing");
    expect(status).toBe(200);
    const data = body.data ?? body;
    expect(data.issue).toBeNull();
    expect(data.duty.id).toBe("duty_exec_weekly");
  });

  it("prefers the newest issue that did not fail over a newer failed one", async () => {
    await put("2026-12-21", 4, "complete", "Examplecorp week");
    await put("2026-12-28", 5, "failed", "failed one");
    const data = (await apiJson("/api/weekly-briefing")).body as any;
    const d = data.data ?? data;
    expect(d.issue.issue_no).toBe(4);
    expect(d.issues.map((i: any) => i.status)).toEqual(["failed", "complete"]);
  });

  it("names a failed issue when nothing else exists, and a JSON column that will not parse is an empty list", async () => {
    await put("2026-12-28", 5, "failed", "only one");
    const d = (await apiJson("/api/weekly-briefing")).body as any;
    const issue = (d.data ?? d).issue;
    expect(issue.status).toBe("failed");
    expect(issue.sources).toEqual([]);
    expect(issue.sections).toHaveLength(1);
  });

  it("returns the issue filed under ?day=, null for a Monday with none, and 400 for a malformed day", async () => {
    await put("2026-12-21", 4, "complete", "Examplecorp week");
    const hit = (await apiJson("/api/weekly-briefing?day=2026-12-21")).body as any;
    expect((hit.data ?? hit).issue.headline).toBe("Examplecorp week");
    const miss = (await apiJson("/api/weekly-briefing?day=2026-11-02")).body as any;
    expect((miss.data ?? miss).issue).toBeNull();
    expect((await api("/api/weekly-briefing?day=21-12-2026")).status).toBe(400);
    expect((await api("/api/weekly-briefing?day=2026-12-21'%20OR%201=1")).status).toBe(400);
  });
});
