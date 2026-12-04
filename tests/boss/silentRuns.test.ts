import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { all, insertTask, row, uid } from "./helpers";
import { isSilent, isUnclaimed, reapSilentRuns, silenceAllowedMs, REAP_FLOOR_MS, UNCLAIMED_ALLOWED_MS, MORNING_CLAIM_ALLOWED_MS } from "../../src/worker/boss/backends/reap";
import { CLAIM_POLLS, silenceDeadline, unclaimedReason } from "../../src/worker/boss/backends/claimDeadline";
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
  it("end to end: thirty hours parked on a spent bk_codex stays running; after the reset it is reaped", async () => {
    const now = Date.now();
    const task = await insertTask({ status: "running", title: "Practice — the week ahead" });
    const id = uid("brn");
    await env.DB
      .prepare(`INSERT INTO backend_runs (id, task_id, backend_id, requested, started_at, finished_at, status) VALUES (?,?,'bk_codex','{}',?,NULL,'running')`)
      .bind(id, task, now - 30 * HOUR)
      .run();
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_codex'`).bind(now + 4 * 24 * HOUR).run();
    let r = await reapSilentRuns(env as never, now);
    expect(r.reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, task)).status).toBe("running");
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_codex'`).bind(now - 60_000).run();
    r = await reapSilentRuns(env as never, now);
    expect(r.reaped).toContain(id);
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id = 'bk_codex'`).run();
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

    const r = await reapSilentRuns(env as never, Date.now());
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
    expect(never.error).toMatch(/com\.seq\.boss-agent/);
    expect(never.error).not.toMatch(/never reported/);
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, briefTask)).status).toBe("failed");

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
    expect((await reapSilentRuns(env as never)).reaped).toEqual([silent]);
    expect((await reapSilentRuns(env as never)).reaped).toEqual([]);
  });
});

describe("a reaped briefing recovers the morning, only when something can claim the retry", () => {
  // 4 Nov 2026 is CST: 16:30Z is 10:30 Central, inside the claimer's hours; 15:00Z is 09:00, her Mac's rest.
  it.each([
    ["briefing before noon", "2026-11-04T16:30:00Z", true, 1, 1, true],
    ["several briefings queue only one retry", "2026-11-04T16:30:00Z", true, 2, 1, true],
    ["other work", "2026-11-04T16:30:00Z", false, 1, 0, true],
    ["briefing at noon", "2026-11-04T18:00:00Z", true, 1, 0, true],
    ["briefing after noon", "2026-11-04T19:00:00Z", true, 1, 0, true],
    ["three attempts already", "2026-11-04T16:30:00Z", true, 3, 0, true],
    ["briefing while her Mac rests (09:00)", "2026-11-04T15:00:00Z", true, 1, 0, true],
    ["briefing with her Mac not seen", "2026-11-04T16:30:00Z", true, 1, 0, false],
  ])("%s", async (_label, clock, briefing, count, expected, macThere) => {
    const now = Date.parse(clock);
    await seenMac(macThere ? now - 60_000 : null);
    for (let i = 0; i < count; i++) {
      const task = await insertTask({ status: "running", input: JSON.stringify({ delivers: briefing ? "executive_reports" : "other" }) });
      await env.DB.prepare(`UPDATE tasks SET created_at = ? WHERE id = ?`).bind(now - 2 * HOUR, task).run();
      await claimedRun({ task_id: task, claimed_at: now - 2 * HOUR });
    }
    const result = await reapSilentRuns(env as never, now);
    expect(result.reaped).toHaveLength(count);
    const queued = await all<any>(`SELECT id, input FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`);
    expect(queued).toHaveLength(expected);
    if (expected) expect(JSON.parse(queued[0].input).delivers).toBe("executive_reports");
    await reapSilentRuns(env as never, now);
    expect(await all<any>(`SELECT id FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`)).toHaveLength(expected);
    await seenMac(null);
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
  it("the pure rule: passed over with her Mac polling, held with her Mac away until 07:00", () => {
    const run = { claimed_at: null, started_at: at(4), input: BRIEFING };
    expect(unclaimedReason(run, at(4, 20), at(4, 20))).toBe("passed_over");
    expect(unclaimedReason(run, at(4, 15), at(4, 15))).toBeNull();
    expect(unclaimedReason(run, at(4, 10), at(6, 55))).toBeNull();
    expect(unclaimedReason(run, null, at(6, 55))).toBeNull();
    expect(unclaimedReason(run, null, at(7, 0))).toBe("hours_closed");
    // Ordinary work at the same moment, her Mac polling: untouched.
    expect(unclaimedReason({ ...run, input: JSON.stringify({ delivers: "practice_week" }) }, at(7, 20), at(7, 25))).toBeNull();
    expect(isUnclaimed({ ...run, input: JSON.stringify({ delivers: "practice_week" }) }, at(7, 25), at(7, 20))).toBe(false);
  });
});

describe("the reaper on the five-minute tick and the morning's briefing", () => {
  it("a briefing parked 25 minutes with her Mac polling is failed, says so with the facts, and is retried", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(at(4, 25));
    const { id, task } = await parkedBriefing(at(4));
    const r = await reapSilentRuns(env as never, at(4, 25));
    expect(r.reaped).toContain(id);
    const run = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, id);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/No device claimed this run in the 25 minutes since it was parked \(5 chances to claim it\)/);
    expect(run.error).toMatch(/last seen polling at .*04:25 Central/);
    expect(run.error).toMatch(/polling but not taking this work/);
    expect((await row<any>(`SELECT status FROM tasks WHERE id = ?`, task)).status).toBe("failed");
    const queued = await all<any>(`SELECT id FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`);
    expect(queued).toHaveLength(1);
    const ev = await row<any>(`SELECT detail FROM system_events WHERE event = 'run_never_claimed' AND entity_id = ? ORDER BY ts DESC LIMIT 1`, task);
    expect(JSON.parse(ev.detail)).toMatchObject({ reason: "passed_over", waited_minutes: 25, claim_chances: 5, mac_last_seen_at: at(4, 25) });
    await seenMac(null);
  });

  it("the same with her Mac unseen is left claimable until 07:00, then failed with no retry nothing could claim", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(null);
    const { id } = await parkedBriefing(at(4));
    expect((await reapSilentRuns(env as never, at(4, 25))).reaped).not.toContain(id);
    expect((await reapSilentRuns(env as never, at(6, 55))).reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    expect((await reapSilentRuns(env as never, at(7, 0))).reaped).toContain(id);
    const run = await row<any>(`SELECT error FROM backend_runs WHERE id = ?`, id);
    expect(run.error).toMatch(/Her Mac has never been seen polling/);
    expect(run.error).toMatch(/hours for taking work closed at 07:00 Central/);
    expect(await all<any>(`SELECT id FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`)).toHaveLength(0);
  });

  it("ordinary work parked 25 minutes with her Mac polling is untouched", async () => {
    await seenMac(at(4, 25));
    const { id } = await parkedBriefing(at(4), JSON.stringify({ delivers: "practice_week" }));
    expect((await reapSilentRuns(env as never, at(4, 25))).reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    await seenMac(null);
  });
});

/*
 * A WAIT THAT CANNOT END IN TIME IS NOT A WAIT (4 Dec 2026). The briefing parked at 04:00 on a seat out
 * of usage until 06:59 Central was held as a wait all morning (the 30 Nov rule) and the email went at
 * its 07:45 cap without it. Morning work whose reset lands at or after the morning's last start (06:55,
 * clock.mjs) is judged now, with the seat and its reset in the sentence.
 */
describe("a briefing held for a usage reset that cannot make the morning", () => {
  it("the pure rule: judged when the reset lands at or after 06:55, still a wait when it lands before", () => {
    const run = { claimed_at: null, started_at: at(4), input: BRIEFING };
    expect(unclaimedReason({ ...run, seat_exhausted_until: at(6, 59) }, at(4, 5), at(4, 5))).toBe("reset_too_late");
    expect(unclaimedReason({ ...run, seat_exhausted_until: at(6, 55) }, at(4, 5), at(4, 5))).toBe("reset_too_late");
    expect(unclaimedReason({ ...run, seat_exhausted_until: at(6, 54) }, at(4, 5), at(4, 5))).toBeNull();
    // Her 30 Nov rule stands for work with no morning to miss.
    expect(unclaimedReason({ ...run, input: JSON.stringify({ delivers: "practice_week" }), seat_exhausted_until: at(12) }, at(4, 5), at(4, 5))).toBeNull();
  });

  it("the reaper fails it with the seat and its reset, and queues no retry while every briefing seat is out", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(at(4, 25));
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id IN ('bk_claude_code','bk_codex')`).bind(at(6, 59)).run();
    const { id, task } = await parkedBriefing(at(4));
    const r = await reapSilentRuns(env as never, at(4, 25));
    expect(r.reaped).toContain(id);
    const run = await row<any>(`SELECT status, error FROM backend_runs WHERE id = ?`, id);
    expect(run.status).toBe("failed");
    expect(run.error).toMatch(/parked on bk_claude_code, which is out of usage until .*06:59 Central: too late for the morning/);
    expect((await row<any>(`SELECT status, error FROM tasks WHERE id = ?`, task)).status).toBe("failed");
    const ev = await row<any>(`SELECT detail FROM system_events WHERE event = 'run_never_claimed' AND entity_id = ? ORDER BY ts DESC LIMIT 1`, task);
    expect(JSON.parse(ev.detail)).toMatchObject({ reason: "reset_too_late", seat_exhausted_until: at(6, 59) });
    expect(await all<any>(`SELECT id FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`)).toHaveLength(0);
    const retry = await row<any>(`SELECT detail FROM system_events WHERE event = 'reaped_briefing_retry' ORDER BY ts DESC LIMIT 1`);
    expect(JSON.parse(retry.detail).why).toMatch(/every AI seat that writes the briefing is out of usage/);
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id IN ('bk_claude_code','bk_codex')`).run();
    await seenMac(null);
  });

  it("with Codex's seat free, the reaped briefing is retried and walks the ladder from the top", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(at(4, 25));
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_claude_code'`).bind(at(6, 59)).run();
    const { id } = await parkedBriefing(at(4));
    expect((await reapSilentRuns(env as never, at(4, 25))).reaped).toContain(id);
    expect(await all<any>(`SELECT id FROM tasks WHERE status = 'queued' AND input LIKE '%"delivers":"executive_reports"%'`)).toHaveLength(1);
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id = 'bk_claude_code'`).run();
    await seenMac(null);
  });

  it("a reset that lands in time is still a wait: the run stays parked", async () => {
    await env.DB.prepare(`DELETE FROM tasks WHERE input LIKE '%executive_reports%'`).run();
    await seenMac(at(4, 25));
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = ? WHERE id = 'bk_claude_code'`).bind(at(5, 30)).run();
    const { id } = await parkedBriefing(at(4));
    expect((await reapSilentRuns(env as never, at(4, 25))).reaped).not.toContain(id);
    expect((await row<any>(`SELECT status FROM backend_runs WHERE id = ?`, id)).status).toBe("running");
    await env.DB.prepare(`UPDATE execution_backends SET exhausted_until = NULL WHERE id = 'bk_claude_code'`).run();
    await seenMac(null);
  });
});

describe("a claimed morning run's silence is judged by the morning's last start", () => {
  it("capped at 06:55 when it asked for long, never under the floor, untouched for other work", () => {
    const long = 3 * HOUR;
    expect(silenceDeadline(at(4), long, REAP_FLOOR_MS, BRIEFING)).toBe(at(6, 55));
    expect(silenceDeadline(at(4), long, REAP_FLOOR_MS, JSON.stringify({ delivers: "practice_week" }))).toBe(at(4) + long);
    expect(silenceDeadline(at(6, 30), long, REAP_FLOOR_MS, BRIEFING)).toBe(at(6, 30) + REAP_FLOOR_MS);
    expect(isSilent({ claimed_at: at(4), requested: JSON.stringify({ max_seconds: 5400 }), input: BRIEFING }, at(6, 56))).toBe(true);
    expect(isSilent({ claimed_at: at(4), requested: JSON.stringify({ max_seconds: 5400 }), input: null }, at(6, 56))).toBe(false);
  });
});
