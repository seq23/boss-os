import { MAC_POLL_EVERY_MS } from "../../../shared/boss/schedule/clock.mjs";

/**
 * A SEAT THAT CANNOT WORK RIGHT NOW (29 Sep 2026, migration 0274; 5 Dec 2026, migration 0400).
 *
 * The cooldown a runner's report asks for, bounded both ways; the short hold her Mac's claimer sets
 * when a seat cannot authenticate or is held out of usage locally (derived from `clock.mjs`
 * `MAC_POLL_EVERY_MS`, never a hand-picked constant); and the one wording every reader shares so the
 * guard, the printed ladder, the reaper, Kendra and Today never disagree about why a seat is held.
 *
 * MUST MATCH `scripts/lib/seat-usage-limit.mjs` (DEFAULT/MIN/MAX_COOLDOWN_SECONDS); `tests/boss`
 * pins the two to each other.
 */
export const SEAT_SPENT_DEFAULT_COOLDOWN_S = 30 * 60;
export const SEAT_SPENT_MIN_COOLDOWN_S = 60;
export const SEAT_SPENT_MAX_COOLDOWN_S = 7 * 24 * 60 * 60;

/**
 * How many claimer polls a device-reported hold lasts when her Mac gave no reset timestamp of its own.
 * Derived from `clock.mjs` `MAC_POLL_EVERY_MS` (3 polls = 15 min today): long enough not to flap across
 * one missed tick, short enough that a Mac going away cannot leave an indefinite hold behind.
 */
export const DEVICE_HOLD_POLLS = 3;
export const DEVICE_HOLD_MS = DEVICE_HOLD_POLLS * MAC_POLL_EVERY_MS;

export type ExhaustedBy = "report" | "device";

/** Seconds to skip a spent seat: the notice's own reset time when it gave one, bounded; a default when not. */
export function spentCooldownSeconds(requested: unknown): number {
  const n = typeof requested === "number" ? requested : Number(requested);
  if (!Number.isFinite(n) || n <= 0) return SEAT_SPENT_DEFAULT_COOLDOWN_S;
  return Math.min(SEAT_SPENT_MAX_COOLDOWN_S, Math.max(SEAT_SPENT_MIN_COOLDOWN_S, Math.round(n)));
}

/** Is this backend inside a live hold (spent plan or device-reported unavailability) at `now`? Pure. */
export function isPlanSpent(row: { exhausted_until?: number | null } | null | undefined, now: number): boolean {
  const until = row?.exhausted_until;
  return typeof until === "number" && Number.isFinite(until) && until > now;
}

/** Who placed the active hold on this seat: her Mac's claimer ('device') or a run report ('report'). Pure. */
export function holdKind(row: { exhausted_by?: string | null } | null | undefined): ExhaustedBy {
  return row?.exhausted_by === "device" ? "device" : "report";
}

/** "in about 25 minutes" — a person's sentence, not a timestamp. */
export function untilWords(untilMs: number, now: number): string {
  const s = Math.max(0, Math.round((untilMs - now) / 1000));
  if (s < 90) return `${s} second${s === 1 ? "" : "s"}`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minute${m === 1 ? "" : "s"}`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  const d = Math.round(h / 24);
  return `${d} days`;
}

/**
 * One shared phrase for why a seat is held, so the guard, the printed ladder, the reaper, Kendra and
 * Today say a device hold and a spent-plan hold the same way without copying the wording. Pure.
 */
export function holdWords(
  row: { exhausted_until?: number | null; exhausted_reason?: string | null; exhausted_by?: string | null },
  now: number,
): string {
  const until = Number(row.exhausted_until);
  const when = Number.isFinite(until) && until > now ? untilWords(until, now) : "shortly";
  const reason = row.exhausted_reason ? row.exhausted_reason.trim().slice(0, 160) : "";
  if (holdKind(row) === "device") {
    return reason
      ? `her Mac cannot work this seat right now (${reason}; held for about ${when})`
      : `her Mac cannot work this seat right now (held for about ${when})`;
  }
  return reason
    ? `its plan is out of usage, tried again in about ${when} (${reason})`
    : `its plan is out of usage, tried again in about ${when}`;
}
