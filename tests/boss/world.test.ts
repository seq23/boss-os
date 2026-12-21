import { describe, expect, it } from "vitest";
import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import worker from "../../src/worker/boss/index";
import { apiJson, all, row } from "./helpers";

/**
 * THE WORLD PAGE AGAINST THE REAL ROUTE AND REAL D1 (her words 21 Dec 2026: "i need an overview of my world when
 * i log in to boss os"). Nothing is stubbed: runs are reported through the real /duties/ran, and a source that
 * cannot be read is made unreadable by renaming its table for the length of one call.
 */
const world = async () => {
  const r = await apiJson("/api/world");
  expect(r.status).toBe(200);
  return r.body.data;
};
const ranOk = (job: string, extra: Record<string, unknown> = {}) =>
  apiJson("/api/duties/ran", { method: "POST", body: { local_job: job, outcome: "ok", exit_code: 0, output_count: 1, output_metric: "things", ...extra } });

describe("GET /api/world", () => {
  it("is read-only: calling it twice changes no row anywhere it reads", async () => {
    const tables = ["duty_runs", "standing_duties", "practice_engagement", "audit_log", "tasks", "growth_readings"];
    const count = async () => Promise.all(tables.map(async (t) => (await row<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))!.n));
    const before = await count();
    await world(); await world();
    expect(await count()).toEqual(before);
  });

  it("every source is named, and a source with nothing recorded is 'not read', never a zero", async () => {
    await env.DB.prepare(`DELETE FROM duty_runs`).run();
    const w = await world();
    expect(w.sources.map((s: any) => s.key).sort()).toEqual(["growth", "health", "last_here", "runs", "seats", "today"]);
    expect(w.moving.ok).toBeNull();
    expect(w.moving.source).toMatchObject({ state: "not read" });
    expect(w.moving.source.reason).toMatch(/no job run/);
  });

  it("a Mac run reported through /duties/ran shows under 'moving on its own' with the owner's name", async () => {
    expect((await ranOk("risk-watch.mjs")).status).toBe(201);
    const w = await world();
    expect(w.moving.source.state).toBe("read");
    expect(w.moving.ok).toBeGreaterThanOrEqual(1);
    expect(w.moving.items.some((i: any) => i.who === "Toni")).toBe(true);
  });

  it("a failed run shows under 'not moving' with its reason and who unblocks it", async () => {
    await apiJson("/api/duties/ran", { method: "POST", body: { local_job: "credential-check.mjs", outcome: "failed", exit_code: 2, reason: "login refused by the bank" } });
    const w = await world();
    const f = w.stopped.items.find((i: any) => i.kind === "failed" && /login refused by the bank/.test(i.why));
    expect(f).toBeTruthy();
    expect(f.unblocks).toBeTruthy();
    expect(f.age).toBeTruthy();
  });

  it("the off seat (Noelle) is shown with what waits on her, and is never counted as running anyway", async () => {
    await ranOk("risk-watch.mjs");
    const w = await world();
    const n = w.offs.find((o: any) => o.name === "Noelle");
    expect(n).toBeTruthy();
    expect(n.waits.length).toBeGreaterThan(0);
    expect(n.runs_anyway.who).not.toContain("Noelle");
    expect(w.stopped.items.some((i: any) => i.kind === "off" && i.who === "Noelle" && i.unblocks === "you")).toBe(true);
  });

  it("paused businesses are quiet gray and never a fault", async () => {
    const w = await world();
    expect(w.quiet.some((q: any) => q.kind === "business" && q.status === "paused")).toBe(true);
    for (const q of w.quiet.filter((x: any) => x.kind === "business")) expect(w.stopped.items.some((i: any) => i.title === q.label)).toBe(false);
  });

  it("the waiting count is the Today badge's own count", async () => {
    const list = await apiJson("/api/practice/list");
    const w = await world();
    expect(w.waiting.count).toBe(list.body.data.needs_you);
    const carried = list.body.data.waiting.map((x: any) => x.title);
    if (w.waiting.items.length < 8) for (const t of carried) expect(w.waiting.items.map((i: any) => i.title)).toContain(t);
  });

  it("since you were last here: first visit says so; an earlier visit says how long and what ran since", async () => {
    await env.DB.prepare(`DELETE FROM practice_engagement WHERE kind = 'app_open' AND day_id < '2099-01-01'`).run();
    expect((await world()).since.state).toBe("first");
    await ranOk("risk-watch.mjs");
    const at = Date.now() - 3 * 86_400_000;
    await env.DB.prepare(`INSERT INTO practice_engagement (day_id, kind, first_at, last_at) VALUES ('2026-12-01', 'app_open', ?, ?)`).bind(at, at).run();
    const s = (await world()).since;
    expect(s.state).toBe("read");
    expect(s.line).toMatch(/last here 3 days ago/);
    expect(s.line).toMatch(/job runs finished ok/);
    await env.DB.prepare(`DELETE FROM practice_engagement WHERE day_id = '2026-12-01' AND kind = 'app_open'`).run();
  });

  it("a source that fails to read is 'not read' while the rest of the page still shows", async () => {
    await env.DB.prepare(`ALTER TABLE property_health_readings RENAME TO ph_gone`).run();
    try {
      const w = await world();
      expect(w.sources.find((s: any) => s.key === "health").state).toBe("not read");
      expect(w.stopped.unread).toContain("Site checks");
      expect(w.waiting.source.state).toBe("read");
    } finally {
      await env.DB.prepare(`ALTER TABLE ph_gone RENAME TO property_health_readings`).run();
    }
  });

  it("a failed Today read gives a null count, not zero", async () => {
    await env.DB.prepare(`ALTER TABLE gate_templates RENAME TO gt_gone`).run();
    try {
      const w = await world();
      expect(w.waiting.count).toBeNull();
      expect(w.waiting.source.state).toBe("not read");
    } finally {
      await env.DB.prepare(`ALTER TABLE gt_gone RENAME TO gate_templates`).run();
    }
  });
});

describe("GET /api/world/office/:id", () => {
  it("reads one seat: health with its source, last results, and what is blocked", async () => {
    const o = (await apiJson("/api/world/office/emp_risk")).body.data;
    expect(o.found).toBe(true);
    expect(o.health.source).toBe("Team seats");
    expect(["green", "amber", "red", "paused", "not read"]).toContain(o.health.color);
    expect(o.last_results.items.length).toBeLessThanOrEqual(3);
    expect(o.last_results.items.every((r: any) => ["ok", "failed"].includes(r.outcome))).toBe(true);
  });
  it("the off seat's office says how to switch her on", async () => {
    const o = (await apiJson("/api/world/office/emp_growth")).body.data;
    expect(o.health.color).toBe("paused");
    expect(o.can_change[0]).toMatch(/Switch Noelle on/);
  });
  it("an id that is not a seat is a 404, and a forged id with odd characters is refused", async () => {
    expect((await apiJson("/api/world/office/emp_nobody")).status).toBe(404);
    expect((await apiJson("/api/world/office/a'%20OR%201=1")).status).toBe(404);
  });
  it("an unsigned call is refused, never served", async () => {
    const ctx = createExecutionContext();
    const res = await worker.fetch(new Request("https://boss.test/api/world"), env, ctx);
    await waitOnExecutionContext(ctx);
    expect([401, 403]).toContain(res.status);
    expect(await res.text()).not.toMatch(/needs_you|moving/);
  });
});
