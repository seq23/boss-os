import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { runCloudClock } from "../../src/worker/boss/cron/dispatch";

/**
 * A ROW THE BUSINESS MAP HOLDS IS NOT STARTED (hostile review 18 Dec 2026). KDP is paused and Time-2-Read parked:
 * their daily loops would only skip inside the container, so the clock starts no container for them and counts
 * the slot as held, not failed. A live row beside them is still started.
 */
const E = env as any;
const KDP_SLOT = Date.parse("2026-12-18T11:28:30Z"); // 05:28 Central, business-loop-kdp
const T2R_SLOT = Date.parse("2026-12-18T11:22:30Z"); // 05:22 Central, business-loop-time-2-read
const runner = (calls: any[]) => ({ fetch: async (req: Request) => { calls.push(await req.json()); return new Response(JSON.stringify({ detail: "x" }), { status: 202 }); } });

describe("the clock leaves map-held rows alone", () => {
  it("KDP's 05:28 loop is held: no container, no ledger row", async () => {
    await E.DB.exec(`DELETE FROM cloud_job_dispatches WHERE job = 'business-loop-kdp'`);
    const calls: any[] = [];
    const r = await runCloudClock({ ...E, JOBS_RUNNER: runner(calls) }, KDP_SLOT);
    expect(r.held).toContain("business-loop-kdp:2026-12-18:05:28");
    expect(r.dispatched.some((k) => k.startsWith("business-loop-kdp"))).toBe(false);
    expect(calls.some((c) => c.job === "business-loop-kdp")).toBe(false);
    expect(await E.DB.prepare(`SELECT 1 FROM cloud_job_dispatches WHERE job = 'business-loop-kdp'`).first()).toBeNull();
    expect(r.failed.filter((f) => f.key.startsWith("business-loop-kdp"))).toEqual([]);
    expect(r.output).toMatch(/held by the business map [1-9]/);
  });

  it("Time-2-Read's 05:22 loop is held too, while a live business's loop at its own slot still starts", async () => {
    await E.DB.exec(`DELETE FROM cloud_job_dispatches WHERE job IN ('business-loop-time-2-read', 'business-loop-wkys')`);
    const calls: any[] = [];
    const r = await runCloudClock({ ...E, JOBS_RUNNER: runner(calls) }, T2R_SLOT);
    expect(r.held).toContain("business-loop-time-2-read:2026-12-18:05:22");
    expect(calls.some((c) => c.job === "business-loop-time-2-read")).toBe(false);
  });
});
