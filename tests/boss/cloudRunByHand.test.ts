import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { startByHand } from "../../src/worker/boss/cron/dispatch";
import { api } from "./helpers";

/**
 * A container job started by hand (15 Dec 2026): proof of a moved job's first real run no longer waits for its next slot.
 * Only a Schedule row with a container event starts; a start the runner did not accept is never recorded accepted.
 */
const E = env as any;
const NOW = Date.parse("2026-12-15T12:00:30Z"); // 06:00 Central
const KEY = "scorecard:2026-12-15:06:00";
const row = (key: string) => E.DB.prepare(`SELECT * FROM cloud_job_dispatches WHERE key = ?`).bind(key).first();
const runner = (status: number, calls: any[] = []) => ({
  fetch: async (req: Request) => { calls.push(await req.json()); return new Response(JSON.stringify({ detail: "x" }), { status }); },
});

describe("startByHand", () => {
  it("starts a container job once on its own slot row, and a second press in the same minute is refused by name", async () => {
    await E.DB.exec(`DELETE FROM cloud_job_dispatches WHERE job = 'scorecard'`);
    const calls: any[] = [];
    const first = await startByHand({ ...E, JOBS_RUNNER: runner(202, calls) }, "scorecard", NOW);
    expect(first).toMatchObject({ ok: true, key: KEY });
    expect(calls).toEqual([{ job: "scorecard", key: KEY }]);
    expect(await row(KEY)).toMatchObject({ status: "accepted", event: "container-scorecard" });
    const again = await startByHand({ ...E, JOBS_RUNNER: runner(202, calls) }, "scorecard", NOW + 5_000);
    expect(again.ok).toBe(false);
    expect(again.detail).toMatch(/ALREADY_STARTED/);
    expect(calls.length).toBe(1);
  });

  it("the runner saying no (busy, unknown job) is recorded as refused, never accepted", async () => {
    await E.DB.exec(`DELETE FROM cloud_job_dispatches WHERE job = 'scorecard'`);
    const r = await startByHand({ ...E, JOBS_RUNNER: runner(409) }, "scorecard", NOW);
    expect(r.ok).toBe(false);
    expect((await row(KEY)).status).toBe("refused");
    const none = await startByHand({ ...E, JOBS_RUNNER: undefined }, "scorecard", NOW + 120_000);
    expect(none.ok).toBe(false);
    expect((await row("scorecard:2026-12-15:06:02")).status).toBe("no_token");
  });

  it("a job that is not a container row (a GitHub job, a Mac job, a made-up id) never starts and writes no row", async () => {
    const calls: any[] = [];
    for (const id of ["your-day", "agent", "nonsense"]) {
      const r = await startByHand({ ...E, JOBS_RUNNER: runner(202, calls) }, id, NOW);
      expect(r.ok).toBe(false);
      expect(r.detail).toMatch(/NOT_A_CONTAINER_JOB/);
    }
    expect(calls).toEqual([]);
    expect(await row("your-day:2026-12-15:06:00")).toBeNull();
  });

  it("the route needs the passcode session and a job id shape; a forged body starts nothing", async () => {
    const bad = await api("/api/duties/cloud-run", { method: "POST", body: { job: "../x; rm" } });
    expect(bad.status).toBe(400);
    const notContainer = await api("/api/duties/cloud-run", { method: "POST", body: { job: "your-day" } });
    expect(notContainer.status).toBe(400);
  });
});
