/**
 * A PARKED RUN'S WAIT, THE ONE JUDGEMENT (4 Dec 2026, alarm task:tsk_m8y1jj4kpg6265y7).
 *
 * ─── What happened ─────────────────────────────────────────────────────────
 *
 * "Backlink prospecting" (duty_link_prospects) parked on bk_codex at its Thursday 07:30 Central slot,
 * 2026-12-03T13:29Z. Her Codex plan was out of usage until 2026-12-04T12:59Z and her rule of 3 Nov 2026
 * ("Codex is the worker, Claude only the brain") keeps Codex-limited work on Codex's seat, so for 23
 * and a half hours nothing was ALLOWED to claim it. 1 min 59 s after the reset Kendra said "has been
 * waiting 23 h 31 min ... no machine ever claimed it": the wait was counted from the parking, so the
 * moment the hold ended the whole hold became polling hours. The reaper (24 h from `started_at`) and
 * Today ("nothing picked it up") read the same wrong clock, three readers each rebuilding the answer
 * from raw columns. It was the fourth patch of one shape in a month (9 Nov parked is not running;
 * 30 Nov `heldForReset`; 2 Dec the claimer's own polls).
 *
 * ─── The rule ──────────────────────────────────────────────────────────────
 *
 * The run carries the fact: `backend_runs.claimable_from` (migration 0396), the moment it first became
 * claimable, written by ONE writer, the database: that migration's two triggers stamp a run parked on an
 * already-spent seat, and every run still parked on a seat that goes spent later. A run's wait is counted from
 * `claimableFrom` — the later of its parking and that fact — and every reader (Kendra's stale-task
 * check, the five-minute reaper, Today's stuck-duty line) phrases THIS answer and nothing else.
 *
 * Pure: no clock, no database. No node imports: the Worker bundles this file.
 */
import { wallClock, macLooksAt, MAC_POLL_CLASS } from "../schedule/clock.mjs";

/** A run parked on a seat and claimed by no machine through this many polling hours is said. */
export const NEVER_CLAIMED_POLLING_MS = 4 * 3_600_000;

/**
 * WORK PARKED ON A SEAT IS CLAIMED ONLY WHEN HER MAC LOOKS (scripts/ops/agent-claim.sh --poll, every
 * five minutes, behind mac-window at the poll's class), so a wait is measured in those hours. The hours
 * are the one definition in schedule/clock.mjs (27 Nov 2026).
 *
 * The milliseconds between `from` and `to` that fall inside the hours the poll runs (MAC_POLL_CLASS) in
 * Central. Central's offset is whole hours and the Mac's day turns on the hour, so each UTC hour lies
 * wholly inside or outside it. Pure.
 */
export function pollingHoursMs(from, to) {
  let a = Number(from);
  const b = Number(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  let total = 0;
  // At most 60 days of hours; a longer wait is long past every floor anyway.
  for (let i = 0; a < b && i < 24 * 60; i += 1) {
    const next = Math.min(b, (Math.floor(a / 3_600_000) + 1) * 3_600_000);
    if (macLooksAt(MAC_POLL_CLASS, wallClock(a).h * 60)) total += next - a;
    a = next;
  }
  return total;
}

/**
 * A PARKED RUN HELD FOR A USAGE RESET OR DEVICE HOLD (30 Nov 2026, alarm alm_m8n6c6sw9w181gf0;
 * 5 Dec 2026, migration 0400): the same test as the claim route's `isPlanSpent` (worker
 * backends/spent.ts), `exhausted_until > now` on the parked run's own seat. Returns
 * `{ held, until, kind }`; `until` is the hold end in ms when held, else null; `kind` is `'device'`
 * when her Mac's claimer set the hold, `'report'` when a run reported its plan spent, else null. Pure.
 */
export function heldForReset(run, now) {
  if (!run?.parked) return { held: false, until: null, kind: null };
  const until = Number(run.seat_exhausted_until);
  if (run.seat_exhausted_until == null || !Number.isFinite(until) || until <= now) return { held: false, until: null, kind: null };
  const kind = run.seat_exhausted_by === "device" ? "device" : "report";
  return { held: true, until, kind };
}

const finitePositive = (v) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * When the run first became claimable: the later of its parking (`parked_at`, else `started_at`) and
 * its recorded `claimable_from`. Null when neither is known. Pure.
 */
export function claimableFrom(run) {
  const parked = finitePositive(run?.parked_at) ?? finitePositive(run?.started_at);
  const recorded = finitePositive(run?.claimable_from);
  if (parked === null) return recorded;
  return recorded !== null && recorded > parked ? recorded : parked;
}

/**
 * THE judgement over a parked run at `now`:
 *   { parked, parked_at, claimable_from, held, until, kind, waited, polling, held_waited, held_polling, after_hold }
 *   - `held`/`until`/`kind`: its seat is held now (`heldForReset`, `'report'` or `'device'`); nothing may claim it.
 *   - `waited`: ms since it became claimable (0 while held or before then).
 *   - `polling`: the part of `waited` inside her Mac's polling hours.
 *   - `held_waited`/`held_polling`: while held, ms (and polling hours) since parking, so a device hold
 *     nothing can lift by itself cannot stay silent for ever.
 *   - `after_hold`: a recorded hold moved the clock (claimable_from is later than the parking).
 * Pure.
 */
export function parkedWait(run, now) {
  const parked = Boolean(run?.parked);
  const parkedAt = finitePositive(run?.parked_at) ?? finitePositive(run?.started_at);
  const from = claimableFrom(run);
  const hold = heldForReset(run, now);
  const start = from ?? now;
  const waited = hold.held ? 0 : Math.max(0, now - start);
  const polling = hold.held ? 0 : pollingHoursMs(start, now);
  const heldWaited = hold.held && parkedAt !== null ? Math.max(0, now - parkedAt) : 0;
  const heldPolling = hold.held && parkedAt !== null ? pollingHoursMs(parkedAt, now) : 0;
  return {
    parked,
    parked_at: parkedAt,
    claimable_from: from,
    held: hold.held,
    until: hold.until,
    kind: hold.kind,
    waited,
    polling,
    held_waited: heldWaited,
    held_polling: heldPolling,
    after_hold: from !== null && parkedAt !== null && from > parkedAt,
  };
}
