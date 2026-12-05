/** Types for the one parked-run judgement. See parkedWait.mjs. */
export interface ParkedRunFacts {
  parked?: boolean;
  parked_at?: number | null;
  started_at?: number | null;
  claimable_from?: number | null;
  seat_exhausted_until?: number | null;
}
export interface ParkedWait {
  parked: boolean;
  parked_at: number | null;
  claimable_from: number | null;
  held: boolean;
  until: number | null;
  waited: number;
  polling: number;
  after_hold: boolean;
}
export declare const NEVER_CLAIMED_POLLING_MS: number;
export declare function pollingHoursMs(from: number, to: number): number;
export declare function heldForReset(
  run: { parked?: boolean; seat_exhausted_until?: number | null } | null | undefined, now: number,
): { held: boolean; until: number | null };
export declare function claimableFrom(run: ParkedRunFacts | null | undefined): number | null;
export declare function parkedWait(run: ParkedRunFacts | null | undefined, now: number): ParkedWait;
