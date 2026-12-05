import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { handleRequest } from "../../src/worker/index";
import type { Env } from "../../src/worker/env";

/**
 * Kendra's red-jobs list (scripts/ops/red-jobs.mjs, 4 Dec 2026 redo plan) reads Boss OS duty failures
 * from /api/boss/employees/operations `local_jobs`. It needs each latest run's duty id (to skip a duty
 * launchd already shows red) and the duty's name. Driven through the production handler against the real
 * migrations; the duty is a seeded one (duty_risk_watch, migration 0288).
 */
const outer = {
  WP_OS_DB: env.DB, WP_OS_DOCUMENTS: env.VAULT, WP_OS_KV: env.SESSIONS, WP_OS_ENV: "local",
  BOSS_PASSCODE: env.BOSS_PASSCODE, BOSS_SESSION_SECRET: env.SESSION_SECRET,
  ASSETS: { fetch: async () => new Response("spa") },
} as unknown as Env;

describe("operations local_jobs carry the duty id and name (red-jobs reads them)", () => {
  it("the latest run per local job comes back with duty_id and the duty's name", async () => {
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind("dr_t_old", "duty_risk_watch", "risk-watch.mjs", now - 90_000_000, "ok", null, now),
      env.DB.prepare(`INSERT INTO duty_runs (id, duty_id, local_job, finished_at, outcome, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .bind("dr_t_new", "duty_risk_watch", "risk-watch.mjs", now - 1000, "failed", "NAMED STOP [BILLING_MAIL_UNREAD] x", now),
    ]);
    const { name } = (await env.DB.prepare(`SELECT name FROM standing_duties WHERE id = 'duty_risk_watch'`).first<{ name: string }>())!;
    const unlock = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/auth/unlock", {
      method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "198.51.100.8" }, body: JSON.stringify({ passcode: env.BOSS_PASSCODE }),
    }), outer);
    const cookie = (unlock.headers.get("set-cookie") ?? "").split(";")[0]!;
    const res = await handleRequest(new Request("https://boss.sequoiataylor.com/api/boss/employees/operations", { headers: { cookie } }), outer);
    expect(res.status).toBe(200);
    const body = await res.json<any>();
    const jobs = (body.data ?? body).local_jobs.filter((j: any) => j.local_job === "risk-watch.mjs");
    expect(jobs).toEqual([{ local_job: "risk-watch.mjs", outcome: "failed", finished_at: now - 1000, reason: "NAMED STOP [BILLING_MAIL_UNREAD] x", duty_id: "duty_risk_watch", name }]);
    expect(name).toBeTruthy();
  });
});
