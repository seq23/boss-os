import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { all, insertTask, row, stubFetch, uid } from "./helpers";
import { isSilent, isUnclaimed, reapRuns, reapSilentRuns, requeuesUnclaimed, silenceAllowedMs, REAP_FLOOR_MS, UNCLAIMED_ALLOWED_MS, MORNING_CLAIM_ALLOWED_MS, UNCLAIMED_REQUEUE_STARTS } from "../../src/worker/boss/backends/reap";
import { CLAIM_POLLS, unclaimedReason } from "../../src/worker/boss/backends/claimDeadline";
import { MAC_POLL_EVERY_MS } from "../../src/shared/boss/schedule/clock.mjs";

/**
 * A RUN THE MACHINE CLAIMED AND NEVER REPORTED IS FAILED, NOT LEFT `running`.
 *
 * `brn_m2ecxghymfgwg7xf` in production: claimed by `dev_mac_seq` on 13 September at 22:10, never
 * reported, its task `running` for two and a half days with nothing able to end it. The runner
 * had asked for 900 seconds.
 */
const HOUR = 3_600_000;

async function claimedRun(over: { task_id?: string | null; claimed_at?: number; requested?: string; claimed_by?: string | null } = {}) {
  const id = uid("brn");
  await env.DB
    .prepare(
      `INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status, claimed_at, claimed_by)
       VALUES (?,?,?,?,?,NULL,'running',?,?)`,
    )
    .bind(
      id, over.task_id ?? null, "bk_claude_code",
      over.requested ?? JSON.stringify({ max_seconds: 900 }),
      over.claimed_at ?? Date.now() - 3 * HOUR, over.claimed_at ?? Date.now() - 3 * HOUR,
      over.claimed_by === undefined ? "dev_mac_seq" : over.claimed_by,
    )
    .run();
  return id;
}

describe("the silence a run is allowed", () => {
  it("is twice what it asked for, and never under an hour", () => {
    expect(silenceAllowedMs(JSON.stringify({ max_seconds: 900 }))).toBe(REAP_FLOOR_MS);
    expect(silenceAllowedMs(JSON.stringify({ max_seconds: 3600 }))).toBe(2 * HOUR);
    expect(silenceAllowedMs(null)).toBe(REAP_FLOOR_MS);
    expect(silenceAllowedMs("not json")).toBe(REAP_FLOOR_MS);
  });
  it("judges the production row silent and a fresh claim not", () => {
    const now = Date.parse("2026-09-16T04:16:00Z");
    const production = { claimed_at: Date.parse("2026-09-13T22:10:27.887Z"), requested: JSON.stringify({ max_seconds: 900 }) };
    expect(isSilent(production, now)).toBe(true);
    expect(isSilent({ claimed_at: now - 20 * 60_000, requested: JSON.stringify({ max_seconds: 900 }) }, now)).toBe(false);
    // A never-claimed run is UNCLAIMED, not silent. Treating a null claim as the epoch would reap a
    // run parked five minutes ago, which is the opposite of the fault being fixed.
    expect(isSilent({ claimed_at: null, requested: JSON.stringify({ max_seconds: 900 }) }, now)).toBe(false);
  });
});

/**
 * AND THE RUN NOBODY EVER CLAIMED, 18 SEPTEMBER 2026.
 *
 * `brn_m2t69hnweb7bw9c0` — the Executive Intelligence Report — was parked at 12:01:38 UTC and never
 * claimed, because the claimer on her Mac was exiting 1 before claiming anything. It sat `running`
 * with `claimed_at` null, which the reaper's `claimed_at IS NOT NULL` put beyond its reach entirely:
 * nothing could ever end it and nothing said so. She got no brief and no reason.
 */
describe("the wait a parked run is allowed before anybody claims it", () => {
  it("is a full day for work with no morning to miss, so a Mac away for a night is never a wall of failures", () => {
    const now = Date.now();
    expect(UNCLAIMED_ALLOWED_MS).toBe(24 * HOUR);
    // Ordinary work parked twelve hours ago, her Mac away overnight: still waiting.
    expect(isUnclaimed({ claimed_at: null, started_at: now - 12 * HOUR }, now)).toBe(false);
    expect(isUnclaimed({ claimed_at: null, started_at: now - 25 * HOUR }, now)).toBe(true);
    // A claimed run is never judged by this rule, however old.
    expect(isUnclaimed({ claimed_at: now - 99 * HOUR, started_at: now - 99 * HOUR }, now)).toBe(false);
  });
});

describe("a parked run held for a usage reset is not reaped (30 Nov 2026, alarm alm_m8n6c6sw9w181gf0)", () => {
  it("the pure rule: held while the seat's reset is ahead, unclaimed again once it passes", () => {
    const now = Date.now();
    expect(isUnclaimed({ claimed_at: null, started_at: now - 30 * HOUR, seat_exhausted_until: now + 4 * 24 * HOUR }, now)).toBe(false);
    expect(isUnclaimed({ claimed_at: null, started_at: now - 30 * HOUR, seat_exhausted_until: now - 1 }, now)).toBe(true);
    expect(isUnclaimed({ claimed_at: null, started_at: now - 30 * HOUR, seat_exhausted_until: null }, now)).toBe(true);
  });
  it("end to end: thirty hours parked on a spent bk_codex stays running; a day after the reset it is reaped", async () => {
    const now = Date.now();
    const task = await insertTask({ status: "running", title: "Practice — the week ahead" });
    const id = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_codex','{}',?,NULL,'running')`)
      .bind(id, task, now - 30 * HOUR)
      .run();
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_codex'`).bind(now + 4 * 24 * HOUR).run();
    let r = await reapRuns(env as never, now);
    expect(r.reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, task)).status).toBe("running");
    // The run now carries the reset (migration 0396's trigger), so its wait starts there: minutes after
    // the reset it is a fresh wait, not a machine that failed to claim it (4 Dec 2026, alarm
    // task:tsk_m8y1jj4kpg6265y7); a day after the reset it is reaped, as before.
    const reset = now + 4 * 24 * HOUR;
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, id)).claimable_from).toBe(reset);
    r = await reapRuns(env as never, reset + 60_000);
    expect(r.reaped).not.toContain(id);
    r = await reapRuns(env as never, reset + 25 * HOUR);
    expect(r.reaped).toContain(id);
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id = 'bk_codex'`).run();
  });
});

describe("a run whose hold ended is judged from the reset, not the parking (4 Dec 2026, alarm task:tsk_m8y1jj4kpg6265y7)", () => {
  it("parked 23.5 hours on a spent bk_codex: minutes after the reset it is not reaped; a day after it is, said from the reset", async () => {
    const now = Date.now();
    const task = await insertTask({ status: "running", title: "Backlink prospecting" });
    const id = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status, claimable_from) VALUES (?,?,'bk_codex','{}',?,NULL,'running',?)`)
      .bind(id, task, now - 24 * HOUR - 60_000, now - 30 * 60_000)
      .run();
    let r = await reapRuns(env as never, now);
    expect(r.reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    const later = now + 24 * HOUR;
    r = await reapRuns(env as never, later);
    expect(r.reaped).toContain(id);
    const failed = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, id);
    expect(failed.status).toBe("failed");
    // 24 h 30 min since the reset (from the parking it would read 49 hours).
    expect(failed.error).toMatch(/^No device claimed this run in the 25 hours since its seat's usage reset/);
  });
  it("a seat going spent stamps every run still parked on it (the database's own trigger), and never moves a wait earlier", async () => {
    const now = Date.now();
    const parked = uid("brn");
    const claimed = uid("brn");
    const later = uid("brn");
    await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,NULL,'bk_codex','{}',?,NULL,'running')`).bind(parked, now - HOUR).run();
    await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status, claimed_at) VALUES (?,NULL,'bk_codex','{}',?,NULL,'running',?)`).bind(claimed, now - HOUR, now - 50 * 60_000).run();
    await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status, claimable_from) VALUES (?,NULL,'bk_codex','{}',?,NULL,'running',?)`).bind(later, now - HOUR, now + 9 * HOUR).run();
    // Exactly the statement every route in routes/backends.ts already runs: the trigger does the rest.
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ?, exhausted_reason = ? WHERE id = ?`).bind(now + 5 * HOUR, "weekly limit", "bk_codex").run();
    expect((await row<any>(`SELECT exhausted_until, exhausted_reason FROM execution_backends WHERE id = 'bk_codex'`)).exhausted_until).toBe(now + 5 * HOUR);
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, parked)).claimable_from).toBe(now + 5 * HOUR);
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, claimed)).claimable_from).toBeNull();
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, later)).claimable_from).toBe(now + 9 * HOUR);
    // A run parked on the seat while it is out of usage is born carrying the reset (the dispatch INSERT, unchanged).
    const born = uid("brn");
    await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,NULL,'bk_codex','{}',?,NULL,'running')`).bind(born, now).run();
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, born)).claimable_from).toBe(now + 5 * HOUR);
    // The seat getting its usage back never erases the record of a wait that already happened.
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL, exhausted_reason = NULL WHERE id = 'bk_codex'`).run();
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, parked)).claimable_from).toBe(now + 5 * HOUR);
    // A run parked on a seat with usage left is claimable from its parking (NULL).
    const free = uid("brn");
    await env.DB.prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,NULL,'bk_codex','{}',?,NULL,'running')`).bind(free, now).run();
    expect((await row<any>(`SELECT claimable_from FROM backend_runs WHERE id = ?`, free)).claimable_from).toBeNull();
    await env.DB.prepare(`UPDATE backend_runs SET status = 'cancelled', finished_at = ? WHERE id IN (?,?,?,?,?)`).bind(now, parked, claimed, later, born, free).run();
  });
});

describe("a task nobody claimed goes back in the queue once (5 Dec 2026, repair of tsk_m8y1jj4kpg6265y7)", () => {
  it("the pure rule: one more go for ordinary work, never for the morning's briefing, never past the cap", () => {
    const base = { task_id: "tsk_x", input: null, task_status: "running", task_attempts: 1 };
    expect(requeuesUnclaimed(base)).toBe(true);
    expect(requeuesUnclaimed({ ...base, task_attempts: UNCLAIMED_REQUEUE_STARTS })).toBe(false);
    expect(requeuesUnclaimed({ ...base, input: JSON.stringify({ delivers: "executive_reports" }) })).toBe(false);
    expect(requeuesUnclaimed({ ...base, task_id: null })).toBe(false);
    expect(requeuesUnclaimed({ ...base, task_status: "cancelled" })).toBe(false);
  });

  it("Backlink prospecting: the run fails with its sentence, the task is queued again; a second miss fails it for good", async () => {
    const now = Date.now();
    const task = await insertTask({ status: "running", title: "Backlink prospecting", input: JSON.stringify({ duty_id: "duty_link_prospects" }) });
    await env.DB.prepare(`UPDATE tasks SET attempts = 1 WHERE id = ?`).bind(task).run();
    const first = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_codex','{}',?,NULL,'running')`)
      .bind(first, task, now - 25 * HOUR)
      .run();
    expect((await reapRuns(env as never, now)).reaped).toContain(first);
    const run1 = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, first);
    expect(run1.status).toBe("failed");
    expect(run1.error).toMatch(/It is queued again for one more go\.$/);
    const t1 = await row<any>(`SELECT status, error, finished_at FROM tasks WHERE id = ?`, task);
    expect(t1).toMatchObject({ status: "queued", error: null, finished_at: null });
    const ev = await all<any>(`SELECT detail FROM task_events WHERE task_id = ? AND event = 'requeued'`, task);
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0].detail)).toMatchObject({ by: "reaper", run_id: first, reason: "a_day" });

    // The consumer starts it again (attempts 2) and it parks again; nobody claims it a second time.
    await env.DB.prepare(`UPDATE tasks SET status = 'running', attempts = 2 WHERE id = ?`).bind(task).run();
    const second = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_codex','{}',?,NULL,'running')`)
      .bind(second, task, now - 25 * HOUR)
      .run();
    expect((await reapRuns(env as never, now + 60_000)).reaped).toContain(second);
    const t2 = await row<any>(`SELECT status, error FROM tasks WHERE id = ?`, task);
    expect(t2.status).toBe("failed");
    expect(t2.error).toMatch(/^No device claimed this run .* The work did not happen\.$/);
    expect(await all<any>(`SELECT id FROM task_events WHERE task_id = ? AND event = 'requeued'`, task)).toHaveLength(1);
  });
});

describe("the reaper", () => {
  it("fails a silent run and its task, audits it, and leaves everything else alone", async () => {
    const task = await insertTask({ status: "running", title: "Executive Intelligence Report" });
    const silent = await claimedRun({ task_id: task, claimed_at: Date.now() - 61 * HOUR });
    const fresh = await claimedRun({ claimed_at: Date.now() - 10 * 60_000 });
    const briefTask = await insertTask({ status: "running", title: "Executive Intelligence Report" });
    const unclaimedId = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_claude_code','{}',?,NULL,'running')`)
      .bind(unclaimedId, briefTask, Date.now() - 80 * HOUR)
      .run();
    // Parked this morning and still legitimately waiting for the next claimer fire.
    const waitingId = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,NULL,'bk_claude_code','{}',?,NULL,'running')`)
      .bind(waitingId, Date.now() - 2 * HOUR)
      .run();

    const r = await reapRuns(env as never, Date.now());
    expect([...r.reaped].sort()).toEqual([silent, unclaimedId].sort());

    const run = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, silent);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/dev_mac_seq claimed this run 61 hours ago and never reported/);
    const t = await row<any>(`SELECT status, error, finished_at FROM tasks WHERE id = ?`, task);
    expect(t.status).toBe("failed");
    expect(t.finished_at).toBeTruthy();

    /*
     * THE RUN NOBODY CLAIMED IS FAILED TOO, AND SAYS SOMETHING DIFFERENT. "A device claimed this and
     * went quiet" sends her to a machine that ran; this one sends her to the claimer, which is where
     * the fault actually was on 18 September.
     */
    const never = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, unclaimedId);
    expect(never.status).toBe("failed");
    expect(never.error).toMatch(/No device claimed this run in the 80 hours since it was parked/);
    // Her Mac never seen: the record says so, and the claimer is never named broken (5 Dec 2026, tsk_m8y39gk3nx0kc2j7).
    expect(never.error).toMatch(/Nothing on record shows a device ever asking for work/);
    expect(never.error).not.toMatch(/is not picking work up/);
    expect(never.error).not.toMatch(/never reported/);
    // Its task is not morning work and had one start: it goes back in the queue once (5 Dec 2026).
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, briefTask)).status).toBe("queued");

    // A recent claim, and a run parked two hours ago that is still legitimately waiting, are untouched.
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, fresh)).status).toBe("running");
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, waitingId)).status).toBe("running");

    const audits = await all<any>(`SELECT action FROM audit_log WHERE entity_id = ? AND action = 'backend_run_reaped'`, silent);
    expect(audits.length).toBe(1);
    const neverAudits = await all<any>(`SELECT action FROM audit_log WHERE entity_id = ? AND action = 'backend_run_never_claimed'`, unclaimedId);
    expect(neverAudits.length).toBe(1);
  });

  it("is idempotent: a reaped run is not reaped twice", async () => {
    const silent = await claimedRun({ claimed_at: Date.now() - 5 * HOUR });
    expect((await reapRuns(env as never)).reaped).toEqual([silent]);
    expect((await reapRuns(env as never)).reaped).toEqual([]);
  });
});

describe("reaped runs go through morning recovery", () => {
  const briefingTasks = () => all(`SELECT id FROM tasks WHERE input LIKE '%"delivers":"executive_reports"%'`);
  const clear = () => env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
  const freeStarts = () => all(`SELECT id FROM task_events WHERE event = 'briefing_free_lane'`);

  it.each([
    { label: "one claimed silent briefing stops without another full write", now: at(5, 10), briefing: true, claimed: true, count: 1, retries: 0 },
    { label: "two claimed silent briefings do not launch a third", now: at(5, 10), briefing: true, claimed: true, count: 2, retries: 0 },
    { label: "one never-claimed briefing gets exactly one redispatch", now: at(5, 10), briefing: true, claimed: false, count: 1, retries: 1 },
    { label: "two never-claimed tasks hit the daily admission cap", now: at(5, 10), briefing: true, claimed: false, count: 2, retries: 0 },
    { label: "the writing window has closed", now: at(11, 31), briefing: true, claimed: true, count: 1, retries: 0 },
    { label: "ordinary work stays out of briefing recovery", now: at(5, 10), briefing: false, claimed: true, count: 1, retries: 0 },
  ])("$label", async ({ now, briefing, claimed, count, retries }) => {
    await clear();
    await seenMac(now - 60_000);
    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      for (let i = 0; i < count; i++) {
        const id = await insertTask({ status: "running", input: JSON.stringify({ delivers: briefing ? "executive_reports" : "other" }) });
        await env.DB.prepare(`UPDATE tasks SET created_at = ? WHERE id = ?`).bind(now - HOUR, id).run();
        const run = await claimedRun({ task_id: id, claimed_at: now - HOUR - 60_000 });
        if (!claimed) await env.DB.prepare("UPDATE backend_runs SET claimed_at = NULL, claimed_by = NULL WHERE id = ?").bind(run).run();
      }
      const result = await reapRuns(env as never, now);
      expect(result.reaped).toHaveLength(count);
      expect((await reapRuns(env as never, now)).reaped).toHaveLength(0);
      expect(await briefingTasks()).toHaveLength(briefing ? count + retries : 0);
      expect(await freeStarts()).toHaveLength(0);
    } finally { restore(); await seenMac(null); }
  });

  /*
   * THE TICK'S ENTRY CARRIES THE MORNING'S FLOOR (11 Dec 2026). The five-minute tick calls reapSilentRuns; after the
   * reaper it runs the day's briefing guarantee, so a morning with no report and nothing to reap still asks a plan
   * seat again, and a reaper that throws neither stops the guarantee nor is hidden by it.
   */
  it("the tick's reaper entry runs the briefing guarantee, even when the reaper throws", async () => {
    await clear();
    await seenMac(at(5, 8));
    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      // The day's seat attempt failed and nothing is left to reap: only the guarantee can still ask a seat.
      const failed = await insertTask({ status: "failed", input: JSON.stringify({ delivers: "executive_reports" }) });
      await env.DB.prepare(`UPDATE tasks SET created_at = ? WHERE id = ?`).bind(at(4), failed).run();
      const db = env.DB;
      const broken = { ...env, DB: {
        prepare: (sql: string) => { if (/b.exhausted_until AS seat_exhausted_until/.test(sql)) throw new Error("reaper read failed"); return db.prepare(sql); },
        batch: (statements: D1PreparedStatement[]) => db.batch(statements),
        exec: (sql: string) => db.exec(sql),
      } };
      await expect(reapSilentRuns(broken as never, at(5, 10))).rejects.toThrow("reaper read failed");
      expect(await briefingTasks()).toHaveLength(2);
    } finally { restore(); await seenMac(null); }
  });
});

/**
 * ─── THE MORNING'S WORK IS JUDGED IN THE CLAIMER'S OWN POLLS, 2 DECEMBER 2026 ─────────
 *
 * Camille's briefing was not there by 07:45 Central. Due 04:00, her Mac polling every five minutes since
 * 27 Nov, and still a run nobody claimed was judged against 24 hours, so it read `running` all morning,
 * the email waited on it and no retry could be queued. 2 Dec 2026 is CST: 04:00 Central = 10:00Z.
 */
const at = (h: number, m = 0) => Date.UTC(2026, 11, 2, h + 6, m);
const BRIEFING = JSON.stringify({ delivers: "executive_reports" });

async function seenMac(lastSeen: number | null) {
  await env.DB.prepare(`DELETE FROM sync_device WHERE device_id = 'fixture-mac'`).run();
  if (lastSeen !== null) {
    await env.DB.prepare(`INSERT INTO sync_device (device_id, kind, label, last_seen_at) VALUES ('fixture-mac', 'private', 'Fixture Mac', ?)`)
      .bind(lastSeen).run();
  }
}

async function parkedBriefing(parkedAt: number, input: string | null = BRIEFING) {
  const task = await insertTask({ status: "running", title: "Executive Intelligence Report", input });
  await env.DB.prepare(`UPDATE tasks SET created_at = ? WHERE id = ?`).bind(parkedAt, task).run();
  const id = uid("brn");
  await env.DB
    .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_claude_code','{}',?,NULL,'running')`)
    .bind(id, task, parkedAt)
    .run();
  return { id, task };
}

describe("the morning's deadline is the claimer's own cadence", () => {
  it("is CLAIM_POLLS of her Mac's polls, never a literal", () => {
    expect(MORNING_CLAIM_ALLOWED_MS).toBe(CLAIM_POLLS * MAC_POLL_EVERY_MS);
    expect(MORNING_CLAIM_ALLOWED_MS).toBe(20 * 60_000);
  });
  it("the pure rule: after CLAIM_POLLS polls a briefing is judged whatever kept it; other work is not", () => {
    const run = { claimed_at: null, started_at: at(4), input: BRIEFING };
    expect(unclaimedReason(run, at(4, 20), at(4, 20))).toBe("passed_over");
    expect(unclaimedReason(run, at(4, 15), at(4, 15))).toBeNull();
    // Her Mac not seen since the deadline: judged at the deadline, never held to 07:00 (the 30 Nov-4 Dec shape).
    expect(unclaimedReason(run, at(4, 10), at(4, 20))).toBe("mac_silent");
    expect(unclaimedReason(run, null, at(4, 20))).toBe("mac_silent");
    // Every seat out of usage until after the morning: judged at the deadline, not held for the reset.
    expect(unclaimedReason({ ...run, seat_exhausted_until: at(12, 59) }, at(4, 20), at(4, 20))).toBe("seat_out");
    expect(unclaimedReason({ ...run, seat_exhausted_until: at(12, 59) }, at(4, 15), at(4, 15))).toBeNull();
    // Ordinary work at the same moment, her Mac polling: untouched, and still held for its reset.
    expect(unclaimedReason({ ...run, input: JSON.stringify({ delivers: "practice_week" }) }, at(7, 20), at(7, 25))).toBeNull();
    expect(unclaimedReason({ ...run, input: null, seat_exhausted_until: at(4) + 30 * HOUR }, null, at(4) + 25 * HOUR)).toBeNull();
    expect(unclaimedReason({ ...run, input: null }, null, at(4) + 25 * HOUR)).toBe("a_day");
    expect(isUnclaimed({ ...run, input: JSON.stringify({ delivers: "practice_week" }) }, at(7, 25), at(7, 20))).toBe(false);
  });
});

describe("the reaper on the five-minute tick and the morning's briefing", () => {
  it("a briefing parked 25 minutes with her Mac polling is failed, says so with the facts, and a plan seat is asked again", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(at(4, 25));
    const seen: string[] = [];
    const restore = stubFetch((req) => { seen.push(new URL(req.url).host); return new Response("down", { status: 503 }); });
    try {
      const { id, task } = await parkedBriefing(at(4));
      const r = await reapRuns(env as never, at(4, 25));
      expect(r.reaped).toContain(id);
      const run = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, id);
      expect(run.status).toBe("failed");
      expect(run.error).toMatch(/No device claimed this run in the 25 minutes since it was parked \(5 chances to claim it\)/);
      expect(run.error).toMatch(/last seen polling at .*04:25 Central/);
      expect(run.error).toMatch(/polling but not taking this work/);
      const ev = await row<any>(`SELECT detail FROM system_events WHERE event = 'run_never_claimed' AND entity_id = ? ORDER BY ts DESC LIMIT 1`, task);
      expect(JSON.parse(ev.detail)).toMatchObject({ reason: "passed_over", waited_minutes: 25, claim_chances: 5, mac_last_seen_at: at(4, 25) });
      // A second attempt is asked of a plan seat, and no free model is called (owner, 24 Dec 2026).
      expect(await all<any>(`SELECT id FROM tasks WHERE input LIKE '%"delivers":"executive_reports"%'`)).toHaveLength(2);
      expect(await all<any>(`SELECT id FROM task_events WHERE event = 'briefing_free_lane' AND task_id = ?`, task)).toHaveLength(0);
      expect(seen.filter((host) => /googleapis|openrouter|brave/.test(host))).toEqual([]);
    } finally { restore(); await seenMac(null); }
  });

  it("the same with her Mac unseen, or every seat out, is judged at the deadline, never held to 07:00", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(null);
    const restore = stubFetch(() => new Response("down", { status: 503 }));
    try {
      const { id } = await parkedBriefing(at(4));
      expect((await reapRuns(env as never, at(4, 15))).reaped).not.toContain(id);
      expect((await reapRuns(env as never, at(4, 25))).reaped).toContain(id);
      const run = await row<any>(`SELECT error FROM backend_runs WHERE id = ?`, id);
      expect(run.error).toMatch(/Her Mac has never been seen polling/);
      expect(run.error).toMatch(/did not check for work in that time/);
    } finally { restore(); }
  });

  it("ordinary work parked 25 minutes with her Mac polling is untouched", async () => {
    await seenMac(at(4, 25));
    const { id } = await parkedBriefing(at(4), JSON.stringify({ delivers: "practice_week" }));
    expect((await reapRuns(env as never, at(4, 25))).reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    await seenMac(null);
  });

  it("at a day, the sentence distinguishes her Mac seen while claimable from her Mac not seen while claimable", async () => {
    const parked = Date.UTC(2026, 11, 2, 10, 0);
    const reapedAt = parked + 25 * HOUR;

    // Mac seen BEFORE it was parked (not seen while claimable): says her Mac did not ask for work.
    await seenMac(parked - HOUR);
    const silentRun = await parkedBriefing(parked, JSON.stringify({ delivers: "sourcing_candidates" }));
    expect((await reapRuns(env as never, reapedAt)).reaped).toContain(silentRun.id);
    const silentErr = (await row<any>(`SELECT error FROM backend_runs WHERE id = ?`, silentRun.id)).error;
    expect(silentErr).toMatch(/did not ask for work at any time while this was claimable/);
    expect(silentErr).not.toMatch(/is not picking work up/);

    // Mac seen AFTER it was parked (seen while claimable): says her Mac asked for work and did not take it.
    await seenMac(parked + 2 * HOUR);
    const passedRun = await parkedBriefing(parked, JSON.stringify({ delivers: "sourcing_candidates" }));
    expect((await reapRuns(env as never, reapedAt)).reaped).toContain(passedRun.id);
    const passedErr = (await row<any>(`SELECT error FROM backend_runs WHERE id = ?`, passedRun.id)).error;
    expect(passedErr).toMatch(/asked for work while this was claimable and did not take it/);
    expect(passedErr).not.toMatch(/is not picking work up/);
    await seenMac(null);
  });
});
