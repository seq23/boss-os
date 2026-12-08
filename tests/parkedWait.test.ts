import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { claimableFrom, heldForReset, parkedWait, pollingHoursMs, NEVER_CLAIMED_POLLING_MS } from "../src/shared/boss/backends/parkedWait.mjs";
import { staleTaskVerdict, staleTaskText } from "../src/shared/boss/alarms/rules.mjs";
import { claimChances, unclaimedReason, unclaimedSentence, waitedFrom } from "../src/worker/boss/backends/claimDeadline";

/**
 * A PARKED RUN'S WAIT STARTS WHEN IT CAN BE CLAIMED (4 Dec 2026, Kendra's alarm task:tsk_m8y1jj4kpg6265y7).
 * The recorded instants: "Backlink prospecting" (duty_link_prospects) parked on bk_codex at its Thursday
 * 07:30 Central slot, 2026-12-03T13:29Z; her Codex plan was out of usage until 2026-12-04T12:59:00.047Z;
 * Kendra's check read it at 2026-12-04T13:00:59.461Z and said "has been waiting 23 h 31 min for bk_codex to
 * pick it up; no machine ever claimed it."
 */
const parkedAt = Date.parse("2026-12-03T13:29:59Z");
const reset = Date.parse("2026-12-04T12:59:00.047Z");
const alarmAt = Date.parse("2026-12-04T13:00:59.461Z");
const HOUR = 3_600_000;
const backlink = { title: "Backlink prospecting", started_at: parkedAt, parked_at: parkedAt, claimed_at: null, parked: true, seat_exhausted_until: reset, claimable_from: reset };

describe("one judgement over a parked run (shared/boss/backends/parkedWait.mjs)", () => {
  it("the run is claimable from the later of its parking and its recorded hold", () => {
    expect(claimableFrom({ parked_at: parkedAt, claimable_from: reset })).toBe(reset);
    expect(claimableFrom({ parked_at: parkedAt, claimable_from: null })).toBe(parkedAt);
    expect(claimableFrom({ started_at: parkedAt })).toBe(parkedAt);
    expect(claimableFrom({ parked_at: reset, claimable_from: parkedAt })).toBe(reset);
    expect(claimableFrom({})).toBeNull();
  });
  it("while the seat is out of usage the run is held and has waited nothing", () => {
    const w = parkedWait(backlink, reset - HOUR);
    expect(w).toMatchObject({ held: true, until: reset, kind: "report", waited: 0, polling: 0 });
    expect(heldForReset(backlink, reset - HOUR)).toEqual({ held: true, until: reset, kind: "report" });
  });
  it("carries the hold's kind ('report' vs 'device') and tracks device-held polling hours so a device hold cannot hide forever", () => {
    const deviceHeld = { ...backlink, seat_exhausted_until: Date.parse("2026-12-04T21:00:00Z"), seat_exhausted_by: "device" };
    expect(heldForReset(deviceHeld, parkedAt + HOUR)).toEqual({ held: true, until: deviceHeld.seat_exhausted_until, kind: "device" });
    // Under 4 polling hours of device hold: still waiting, quiet.
    const early = parkedWait(deviceHeld, parkedAt + HOUR);
    expect(early).toMatchObject({ held: true, kind: "device", waited: 0, polling: 0 });
    expect(early.held_polling).toBeLessThanOrEqual(NEVER_CLAIMED_POLLING_MS);
    expect(staleTaskVerdict(deviceHeld, null, parkedAt + HOUR)).toMatchObject({ stale: false, why: "waiting_for_reset", kind: "device" });
    // Past 4 polling hours of device hold: loud, naming the seat and the sign-in.
    const lateAt = Date.parse("2026-12-04T20:05:00Z");
    const late = staleTaskVerdict(deviceHeld, null, lateAt);
    expect(late).toMatchObject({ stale: true, why: "device_hold", kind: "device" });
    expect(staleTaskText({ title: backlink.title, parked_on: "bk_codex", hold_reason: "Codex CLI not signed in" }, late))
      .toMatch(/bk_codex.*Codex CLI not signed in.*Sign bk_codex back in/);
    // A 'report' hold at the exact same instant stays quiet because a plan reset ends by itself.
    const reportHeld = { ...deviceHeld, seat_exhausted_by: "report" };
    expect(staleTaskVerdict(reportHeld, null, lateAt)).toMatchObject({ stale: false, why: "waiting_for_reset", kind: "report" });
  });
  it("THIS alarm's instants: two minutes after the reset the run has waited two minutes, not 23 h 31 min", () => {
    const w = parkedWait(backlink, alarmAt);
    expect(w.held).toBe(false);
    expect(w.waited).toBe(alarmAt - reset);
    expect(w.after_hold).toBe(true);
    expect(w.polling).toBeLessThan(NEVER_CLAIMED_POLLING_MS);
    const v = staleTaskVerdict(backlink, null, alarmAt);
    expect(v).toMatchObject({ stale: false, why: "waiting_for_seat" });
  });
  it("the old clock, from the parking, is what raised the false alarm", () => {
    // Without the recorded fact the same instant is "never claimed": the shape this change removes.
    const v = staleTaskVerdict({ ...backlink, claimable_from: null }, null, alarmAt);
    expect(v).toMatchObject({ stale: true, why: "never_claimed" });
    expect(staleTaskText({ title: backlink.title, parked_on: "bk_codex" }, v))
      .toBe('"Backlink prospecting" has been waiting 23 h 31 min for bk_codex to pick it up; no machine ever claimed it.');
  });
  it("four polling hours after the reset the live fault keeps its voice", () => {
    // 12:59Z = 06:59 Central; the Mac rests 07:00-10:00 Central (13:00-16:00Z); four polling hours end at 19:59Z.
    expect(pollingHoursMs(reset, Date.parse("2026-12-04T19:59:00.047Z"))).toBe(4 * HOUR);
    const v = staleTaskVerdict(backlink, null, Date.parse("2026-12-04T20:05:00Z"));
    expect(v).toMatchObject({ stale: true, why: "never_claimed", after_hold: true });
    expect(staleTaskText({ title: backlink.title, parked_on: "bk_codex" }, v)).toMatch(/since its seat's usage reset for bk_codex/);
  });
  it("a run with no hold is judged exactly as before, from its parking", () => {
    const plain = { ...backlink, seat_exhausted_until: null, claimable_from: null };
    const w = parkedWait(plain, parkedAt + HOUR);
    expect(w).toMatchObject({ held: false, waited: HOUR, after_hold: false, claimable_from: parkedAt });
  });
});

describe("the reaper's deadline counts from when the run could be claimed", () => {
  const run = { claimed_at: null, started_at: parkedAt, input: JSON.stringify({ delivers: "link_prospects" }), seat_exhausted_until: reset, claimable_from: reset };
  it("half an hour after the reset (a day from the parking) the run is not reaped", () => {
    expect(unclaimedReason(run, null, parkedAt + 24 * HOUR + 60_000)).toBeNull();
    // The old shape: no recorded fact, a day from the parking, reaped.
    expect(unclaimedReason({ ...run, claimable_from: null, seat_exhausted_until: null }, null, parkedAt + 24 * HOUR + 60_000)).toBe("a_day");
  });
  it("a day after the reset it is reaped, and its sentence counts from the reset", () => {
    const now = reset + 24 * HOUR + 60_000;
    expect(unclaimedReason(run, null, now)).toBe("a_day");
    const from = waitedFrom(run, now);
    expect(from).toBe(reset);
    expect(unclaimedSentence("a_day", from, null, now, true)).toMatch(/^No device claimed this run in the 24 hours since its seat's usage reset/);
  });
  it("the day-long sentence says what the record knows and never asserts the claimer is broken (tsk_m8y39gk3nx0kc2j7)", () => {
    const now = reset + 24 * HOUR + 60_000;
    const never = unclaimedSentence("a_day", reset, null, now, true);
    expect(never).toMatch(/never been seen polling/);
    expect(never).toMatch(/Nothing on record shows a device ever asking for work/);
    const passed = unclaimedSentence("a_day", reset, reset + HOUR, now, true);
    expect(passed).toMatch(/asked for work while this was claimable and did not take it/);
    const silent = unclaimedSentence("a_day", reset, reset - HOUR, now, true);
    expect(silent).toMatch(/did not ask for work at any time while this was claimable/);
    for (const s of [never, passed, silent]) {
      expect(s).not.toMatch(/is not picking work up/);
      expect(s).toMatch(/^No device claimed this run/);
      expect(s).toMatch(/The work did not happen\.$/);
    }
  });
  it("a requeued task's sentence says it is queued again, not that the work did not happen (5 Dec 2026)", () => {
    const now = reset + 24 * HOUR + 60_000;
    const again = unclaimedSentence("a_day", reset, null, now, true, true);
    expect(again).toMatch(/It is queued again for one more go\.$/);
    expect(again).not.toMatch(/The work did not happen/);
  });
  it("the chances to claim it count only her Mac's polling hours, never its 07:00-10:00 rest (5 Dec 2026)", () => {
    // This failure's own clock: from the parking to the reaper's old instant, 24 h 30 min of wall clock,
    // three hours of which (07:00-10:00 Central on 4 Dec) her Mac does not poll.
    const reapedAt = parkedAt + 24 * HOUR + 30 * 60_000;
    expect(claimChances(parkedAt, reapedAt)).toBe(Math.floor(pollingHoursMs(parkedAt, reapedAt) / (5 * 60_000)));
    expect(claimChances(parkedAt, reapedAt)).toBeLessThan(Math.floor((reapedAt - parkedAt) / (5 * 60_000)));
    // 07:00 to 10:00 Central on 4 Dec (13:00Z-16:00Z): no polls, no chances.
    expect(claimChances(Date.parse("2026-12-04T13:00:00Z"), Date.parse("2026-12-04T16:00:00Z"))).toBe(0);
    // 10:00 to 11:00 Central: twelve.
    expect(claimChances(Date.parse("2026-12-04T16:00:00Z"), Date.parse("2026-12-04T17:00:00Z"))).toBe(12);
  });
  it("the morning's work keeps its clock from the parking: the briefing never waits on a seat", () => {
    const briefing = { ...run, input: JSON.stringify({ delivers: "executive_reports" }) };
    expect(waitedFrom(briefing, parkedAt + HOUR)).toBe(parkedAt);
    expect(unclaimedReason(briefing, null, parkedAt + HOUR)).toBe("seat_out");
  });
});

describe("the three readers share the one judgement, with no copy left behind", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  it("rules.mjs, claimDeadline.ts and today.ts read parkedWait; none defines its own clock", () => {
    expect(read("src/shared/boss/alarms/rules.mjs")).toMatch(/from "\.\.\/backends\/parkedWait\.mjs"/);
    expect(read("src/worker/boss/backends/claimDeadline.ts")).toMatch(/parkedWait/);
    expect(read("src/worker/boss/routes/today.ts")).toMatch(/parkedWait\(/);
    for (const p of ["src/shared/boss/alarms/rules.mjs", "src/worker/boss/backends/claimDeadline.ts", "src/worker/boss/routes/today.ts"]) {
      expect(read(p), p).not.toMatch(/export (function|const) (heldForReset|pollingHoursMs|NEVER_CLAIMED_POLLING_MS)\b/);
    }
  });
  it("one writer stamps the fact: the migration's triggers, and no hand-written claimable_from anywhere in the Worker", () => {
    const sql = read("migrations/0396_boss_a_parked_runs_wait_starts_when_it_can_be_claimed.sql");
    expect(sql).toMatch(/AFTER UPDATE OF exhausted_until ON execution_backends/);
    expect(sql).toMatch(/AFTER INSERT ON backend_runs/);
    for (const p of ["src/worker/boss/routes/backends.ts", "src/worker/boss/backends/dispatch.ts", "src/worker/boss/backends/spent.ts"]) {
      expect(read(p), p).not.toMatch(/claimable_from/);
    }
  });
});
