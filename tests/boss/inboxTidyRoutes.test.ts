import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../../src/worker/boss/index";
import { sessionFingerprint } from "../../src/worker/boss/auth";
import { uid } from "./helpers";

/**
 * The inbox clean-out's switch and report (18 Dec 2026). The switch is the settings row `inbox_tidy_live`; the cloud
 * container reads it through these routes (a file under ~/.boss-os never reached it). Only the boolean true is live.
 */
async function call(path: string, init: RequestInit = {}, signedIn = true): Promise<Response> {
  const token = uid("ses");
  await env.SESSIONS.put(`session:${token}`, JSON.stringify({ id: token, issuedAt: Date.now(), fp: await sessionFingerprint(env as any) }));
  const req = new Request(`https://boss.test${path}`, { ...init, headers: { ...(signedIn ? { cookie: `boss_session=${token}` } : {}), ...(init.headers ?? {}) } });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
const json = (b: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });

describe("inbox clean-out switch and report routes", () => {
  it("the switch starts off, turns on only for the boolean true, and a bad body changes nothing", async () => {
    await env.DB.prepare(`DELETE FROM settings WHERE key = 'inbox_tidy_live'`).run();
    expect(((await (await call("/api/duties/inbox-tidy/config")).json()) as any).data.live).toBe(false);
    for (const bad of [{ live: "true" }, { live: 1 }, {}, { live: null }]) {
      expect((await call("/api/duties/inbox-tidy/config", json(bad))).status).toBe(400);
    }
    expect(((await (await call("/api/duties/inbox-tidy/config")).json()) as any).data.live).toBe(false);
    expect((await call("/api/duties/inbox-tidy/config", json({ live: true }))).status).toBe(200);
    expect(((await (await call("/api/duties/inbox-tidy/config")).json()) as any).data.live).toBe(true);
    await call("/api/duties/inbox-tidy/config", json({ live: false }));
    expect(((await (await call("/api/duties/inbox-tidy/config")).json()) as any).data.live).toBe(false);
  });

  it("a stray value in the settings row is read as off, never live", async () => {
    await env.DB.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('inbox_tidy_live', 'yes', 1) ON CONFLICT(key) DO UPDATE SET value = 'yes'`).run();
    expect(((await (await call("/api/duties/inbox-tidy/config")).json()) as any).data.live).toBe(false);
  });

  it("refuses the switch and the report without her session", async () => {
    expect((await call("/api/duties/inbox-tidy/config", json({ live: true }), false)).status).toBeGreaterThanOrEqual(401);
    expect((await call("/api/duties/inbox-tidy/report", json({ day: "2026-12-18", mode: "dry", text: "x" }), false)).status).toBeGreaterThanOrEqual(401);
  });

  it("saves the run's report and shows it as plain text; an incomplete report is refused and saves nothing", async () => {
    await env.DB.prepare(`DELETE FROM settings WHERE key = 'inbox_tidy_report'`).run();
    const empty = await (await call("/api/duties/inbox-tidy/report?format=text")).text();
    expect(empty).toMatch(/No inbox clean-out report/);
    for (const bad of [{ day: "today", mode: "dry", text: "x" }, { day: "2026-12-18", mode: "maybe", text: "x" }, { day: "2026-12-18", mode: "live", text: "  " }]) {
      expect((await call("/api/duties/inbox-tidy/report", json(bad))).status).toBe(400);
    }
    expect(await (await call("/api/duties/inbox-tidy/report?format=text")).text()).toMatch(/No inbox clean-out report/);
    const ok = await call("/api/duties/inbox-tidy/report", json({ day: "2026-12-18", mode: "live", text: "## Promotions (3)\n- Shop — Sale" }));
    expect(ok.status).toBe(200);
    const text = await (await call("/api/duties/inbox-tidy/report?format=text")).text();
    expect(text).toMatch(/LIVE of 2026-12-18/);
    expect(text).toContain("Shop — Sale");
  });
});
