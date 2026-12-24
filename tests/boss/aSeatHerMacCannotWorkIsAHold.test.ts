import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { all, apiJson, insertTask, row, stubFetch, uid } from "./helpers";
import { DEVICE_HOLD_MS, DEVICE_HOLD_POLLS, SEAT_SPENT_MAX_COOLDOWN_S, holdWords } from "../../src/worker/boss/backends/spent";
import { evaluateBackend } from "../../src/worker/boss/backends/guard";
import { getBackend } from "../../src/worker/boss/backends/registry";
import { reapRuns } from "../../src/worker/boss/backends/reap";
import { MAC_POLL_EVERY_MS } from "../../src/shared/boss/schedule/clock.mjs";

/**
 * A SEAT HER MAC CANNOT WORK IS A HOLD (5 Dec 2026, migration 0400; repair of Brokerage Sourcing Sweep,
 * tsk_m8vsfe5t4gcqxb54).
 *
 * The claimer on her Mac decides whether a seat can work (signed-out CLI, local spent memory, or no
 * usable seat at all). Before this rebuild, none of that reached Boss OS: `execution_backends.exhausted_until`
 * stayed NULL, migration 0396's triggers never moved `claimable_from`, `heldForReset` saw no hold, and
 * 24 hours later the reaper threw the work away.
 *
 * Now the claimer writes what it observes through POST /api/backends/claim (`seats: { usable, unusable }`),
 * including on a seatless cycle with no `backend_id`, and posts seat login liveness to POST /api/credentials/probe.
 */

const HOUR = 3_600_000;

async function resetSeats() {
  await env.DB.prepare(
    `UPDATE execution_backends
        SET status = 'enabled', exhausted_until = NULL, exhausted_reason = NULL, exhausted_by = NULL
      WHERE id IN ('bk_claude_code', 'bk_codex')`,
  ).run();
  await env.DB.prepare(`DELETE FROM sync_device WHERE device_id IN ('dev_mac_hold', 'dev_other_mac', 'dev_revoked')`).run();
}

beforeEach(resetSeats);
afterEach(resetSeats);

describe("device seat reports write holds, trigger claimable_from, and never weaken report holds", () => {
  it("DEVICE_HOLD_MS is derived from clock.mjs MAC_POLL_EVERY_MS", () => {
    expect(DEVICE_HOLD_MS).toBe(DEVICE_HOLD_POLLS * MAC_POLL_EVERY_MS);
    expect(DEVICE_HOLD_POLLS).toBeGreaterThanOrEqual(2);
  });

  it("a seatless report records device holds, stamps device seen, triggers 0396 claimable_from, keeps the run from reaping, and claims nothing", async () => {
    const now = Date.now();
    await env.DB.prepare(`INSERT INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('dev_mac_hold', 'private', 'Mac', ?)`).bind(now - 2 * HOUR).run();

    const taskId = await insertTask({ status: "running", title: "Brokerage Sourcing Sweep" });
    const runId = uid("brn");
    await env.DB.prepare(
      `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status)
       VALUES (?, ?, 'bk_codex', '{}', ?, NULL, 'running')`,
    ).bind(runId, taskId, now - 30 * HOUR).run();

    const res = await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: {
        device_id: "dev_mac_hold",
        seats: {
          usable: [],
          unusable: [
            { backend_id: "bk_codex", why: "Codex CLI is not signed in on this Mac." },
            { backend_id: "bk_claude_code", why: "local memory holds this seat out of usage", until: now + 3 * HOUR },
          ],
        },
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.data.run).toBeNull();
    expect(res.body.data.reason).toMatch(/No usable seat/);

    // Device stamped seen.
    const dev = await row<any>(`SELECT last_seen_at FROM sync_device WHERE device_id = 'dev_mac_hold'`);
    expect(dev.last_seen_at).toBeGreaterThanOrEqual(now);

    // Holds recorded with exhausted_by = 'device'.
    const codex = (await getBackend(env.DB, "bk_codex"))!;
    expect(codex.exhausted_by).toBe("device");
    expect(codex.exhausted_reason).toBe("Codex CLI is not signed in on this Mac.");
    expect(codex.exhausted_until!).toBeGreaterThanOrEqual(now + DEVICE_HOLD_MS - 5000);

    const claude = (await getBackend(env.DB, "bk_claude_code"))!;
    expect(claude.exhausted_by).toBe("device");
    expect(claude.exhausted_until!).toBeGreaterThanOrEqual(now + 3 * HOUR - 5000);

    // Nothing was claimed.
    const run = await row<any>(`SELECT claimed_at, claimed_by, claimable_from, status FROM backend_runs WHERE id = ?`, runId);
    expect(run.claimed_at).toBeNull();
    expect(run.claimed_by).toBeNull();
    expect(run.status).toBe("running");
    // Migration 0396's trigger stamped claimable_from automatically when exhausted_until moved ahead.
    expect(run.claimable_from).toBe(codex.exhausted_until);

    // Reaper keeps the 30-hour-old run instead of failing it while the device hold is active.
    const reaped = await reapRuns(env as never, now + 1000);
    expect(reaped.reaped).not.toContain(runId);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, runId)).status).toBe("running");

    // One log line per state change: repeating the identical report on the next tick adds no duplicate event.
    const beforeLogs = await all<any>(`SELECT id FROM system_events WHERE event = 'seat_device_hold' AND entity_id = 'bk_codex'`);
    expect(beforeLogs.length).toBe(1);
    await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: {
        device_id: "dev_mac_hold",
        seats: { usable: [], unusable: [{ backend_id: "bk_codex", why: "Codex CLI is not signed in on this Mac." }] },
      },
    });
    const afterLogs = await all<any>(`SELECT id FROM system_events WHERE event = 'seat_device_hold' AND entity_id = 'bk_codex'`);
    expect(afterLogs.length).toBe(1);

    await env.DB.prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ? WHERE id = ?`).bind(now, runId).run();
    await env.DB.prepare(`UPDATE tasks SET status = 'cancelled', finished_at = ? WHERE id = ?`).bind(now, taskId).run();
  });

  it("a reported hold is never shortened, lifted or re-labelled by the device door; a usable seat lifts only a device hold", async () => {
    const now = Date.now();
    const reportUntil = now + 6 * HOUR;
    await env.DB.prepare(
      `UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'weekly usage limit', exhausted_by = 'report' WHERE id = 'bk_codex'`,
    ).bind(reportUntil).run();
    await env.DB.prepare(
      `UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'signed out', exhausted_by = 'device' WHERE id = 'bk_claude_code'`,
    ).bind(now + DEVICE_HOLD_MS).run();

    // Device tries to put a shorter device hold on bk_codex AND marks bk_claude_code usable.
    await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: {
        device_id: "dev_mac_hold",
        seats: {
          usable: ["bk_claude_code"],
          unusable: [{ backend_id: "bk_codex", why: "local check", until: now + 10 * 60_000 }],
        },
      },
    });

    const codex = (await getBackend(env.DB, "bk_codex"))!;
    expect(codex.exhausted_until).toBe(reportUntil);
    expect(codex.exhausted_by).toBe("report");
    expect(codex.exhausted_reason).toBe("weekly usage limit");

    const claude = (await getBackend(env.DB, "bk_claude_code"))!;
    expect(claude.exhausted_until).toBeNull();
    expect(claude.exhausted_by).toBeNull();

    // Device marking bk_codex usable still cannot lift its 'report' hold.
    await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: {
        device_id: "dev_mac_hold",
        seats: { usable: ["bk_codex"], unusable: [] },
      },
    });
    const codexAfter = (await getBackend(env.DB, "bk_codex"))!;
    expect(codexAfter.exhausted_until).toBe(reportUntil);
    expect(codexAfter.exhausted_by).toBe("report");
  });

  it("enforces bounds: ignores unknown/cloud backends, revoked devices and another device's claimed seat, caps why and until", async () => {
    const now = Date.now();
    // Another device is actively running on bk_claude_code.
    const foreignRun = uid("brn");
    await env.DB.prepare(
      `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, claimed_at, claimed_by, finished_at, status)
       VALUES (?, NULL, 'bk_claude_code', '{}', ?, ?, 'dev_other_mac', NULL, 'running')`,
    ).bind(foreignRun, now - 60_000, now - 30_000).run();

    const longWhy = "x".repeat(500);
    const farFuture = now + 30 * 24 * HOUR;
    const res = await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: {
        device_id: "dev_mac_hold",
        seats: {
          usable: [],
          unusable: [
            { backend_id: "bk_does_not_exist", why: "bogus" },
            { backend_id: "bk_workers_ai", why: "cloud backend cannot be held by a Mac" },
            { backend_id: "bk_claude_code", why: "attempt on another device's claimed seat" },
            { backend_id: "bk_codex", why: longWhy, until: farFuture },
          ],
        },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.data.seats_recorded.ignored).toEqual(expect.arrayContaining(["bk_does_not_exist", "bk_workers_ai", "bk_claude_code"]));

    // Another device's seat was untouched; cloud backend was untouched.
    expect((await getBackend(env.DB, "bk_claude_code"))!.exhausted_until).toBeNull();
    expect((await getBackend(env.DB, "bk_workers_ai"))!.exhausted_until).toBeNull();

    // bk_codex accepted, bounded to 300 chars and <= 7 days ahead.
    const codex = (await getBackend(env.DB, "bk_codex"))!;
    expect(codex.exhausted_reason!.length).toBe(300);
    expect(codex.exhausted_until!).toBeLessThanOrEqual(now + SEAT_SPENT_MAX_COOLDOWN_S * 1000 + 5000);

    // Revoked device cannot record anything.
    await env.DB.prepare(`INSERT INTO sync_device (device_id, kind, label, last_seen_at, revoked_at) VALUES ('dev_revoked', 'private', 'Old Mac', ?, ?)`).bind(now, now).run();
    await env.DB.prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ? WHERE id = ?`).bind(now, foreignRun).run();
    await apiJson<any>("/api/backends/claim", {
      method: "POST",
      body: { device_id: "dev_revoked", seats: { usable: [], unusable: [{ backend_id: "bk_claude_code", why: "revoked" }] } },
    });
    expect((await getBackend(env.DB, "bk_claude_code"))!.exhausted_until).toBeNull();
  });

  it("the guard walks past a device-held seat at dispatch, and a briefing on a device-held seat is failed with the right sentence and asked of a plan seat again", async () => {
    const now = Date.UTC(2026, 11, 2, 10, 0); // 04:00 Central
    await env.DB.prepare(
      `UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = 'Claude Code not signed in', exhausted_by = 'device' WHERE id = 'bk_claude_code'`,
    ).bind(now + 2 * HOUR).run();

    const claude = (await getBackend(env.DB, "bk_claude_code"))!;
    const verdict: any = evaluateBackend(env as any, claude, "research", { requires: "agentic_coding", now });
    expect(verdict.refused).toBe(true);
    expect(verdict.code).toBe("plan_spent");
    expect(verdict.detail.exhausted_by).toBe("device");
    expect(verdict.sentence).toContain("her Mac cannot work this seat right now");
    expect(verdict.sentence).toContain("Claude Code not signed in");
    expect(holdWords(claude, now)).toContain("her Mac cannot work this seat right now");

    // Briefing parked on the device-held seat is judged at the morning deadline (`seat_out`) and handed to morning recovery.
    await env.DB.prepare(
      `INSERT OR REPLACE INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('dev_fixture_mac', 'private', 'Fixture Mac', ?)`,
    ).bind(now + 24 * 60_000).run();
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    const task = await insertTask({ status: "running", title: "Executive Intelligence Report", input: JSON.stringify({ delivers: "executive_reports" }) });
    const runId = uid("brn");
    await env.DB.prepare(
      `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status)
       VALUES (?, ?, 'bk_claude_code', '{}', ?, NULL, 'running')`,
    ).bind(runId, task, now).run();

    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      const r = await reapRuns(env as never, now + 25 * 60_000);
      expect(r.reaped).toContain(runId);
      const failed = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, runId);
      expect(failed.status).toBe("failed");
      expect(failed.error).toContain("bk_claude_code cannot be worked by her Mac right now");
      expect(failed.error).toContain("Claude Code not signed in");
      expect(failed.error).toContain("morning recovery");
      expect(await all<any>(`SELECT id FROM task_events WHERE task_id = ? AND event = 'briefing_free_lane'`, task)).toHaveLength(0);
      expect(await all<any>(`SELECT id FROM tasks WHERE input LIKE '%executive_reports%'`)).toHaveLength(2);
    } finally {
      restore();
    }
  });

  it("seat login probes are seeded in credential_probes and accept live/dead updates via POST /api/credentials/probe", async () => {
    const res = await apiJson<any>("/api/credentials/probe", {
      method: "POST",
      body: {
        probes: [
          { id: "cred_seat_claude_code", state: "live", detail: "Claude Code authenticates via her logged-in session." },
          { id: "cred_seat_codex", state: "dead", detail: "OPENAI_API_KEY is set in runner env." },
        ],
      },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data.applied).toEqual(
      expect.arrayContaining([
        { id: "cred_seat_claude_code", state: "live" },
        { id: "cred_seat_codex", state: "dead" },
      ]),
    );
    const codexProbe = await row<any>(`SELECT state, fix_steps, backend_id FROM credential_probes WHERE id = 'cred_seat_codex'`);
    expect(codexProbe.state).toBe("dead");
    expect(codexProbe.backend_id).toBe("bk_codex");
    expect(codexProbe.fix_steps).toMatch(/codex login/);
  });
});
