/** Types for Kendra's pure alarm rules. See rules.mjs. */
export declare const KENDRA: "emp_continuity";
export declare const DEFAULT_OUTPUT_RUNS: number;
export declare function parseOutputLine(text: unknown): { count: number; metric: string } | null;
export declare function outputLine(count: number, metric: string): string;

export interface FloorRun { outcome?: string; output_count?: number | null; finished_at?: number; honest_zero?: boolean }
export interface FloorDuty { name?: string; output_metric?: string | null; output_floor?: number | null; output_runs?: number | null }
export interface FloorVerdict { alarm: boolean; low: number; needed: number; newest: FloorRun | null; clear: string | null }
export declare const CLEAR_NO_FLOOR: string;
export declare const CLEAR_HONEST_ZERO: string;
export declare const CLEAR_MET: string;
export declare const CLEAR_SAID: string;
export declare function runIsLow(run: FloorRun, floor: number | null | undefined): boolean;
export declare function floorVerdict(duty: FloorDuty, runs: FloorRun[]): FloorVerdict;
export declare function producedWords(run: FloorRun | null, metric: string): string;
export declare function floorAlarmText(duty: FloorDuty & { name: string }, verdict: FloorVerdict): string;

export declare function centralDay(ms: number, days?: number): string;
export declare function firstRunLoop(job: { id: string; name: string; created_at: number; output_metric?: string | null; output_floor?: number | null }): {
  source_key: string; title: string; finish_line: string; next_step: string; owner: string; next_date: string;
};
export declare function firstRunMet(run: FloorRun | null | undefined, floor: number | null | undefined): boolean;

export declare const STALE_ABSOLUTE_MS: number;
export declare const USUAL_MIN_SAMPLES: number;
export declare const STALE_FLOOR_MS: number;
export declare function usualDuration(durations: number[]): number | null;
export interface StaleVerdict {
  stale: boolean;
  why: "twice_usual" | "no_progress" | "never_claimed" | "device_hold" | "waiting_for_seat" | "waiting_for_reset" | "fine" | "not started";
  age?: number; quiet?: number; usualMs?: number; waited?: number; polling?: number; until?: number | null;
  kind?: "report" | "device" | null;
  claimable_from?: number | null; after_hold?: boolean;
}
export declare function staleTaskVerdict(
  task: { started_at: number | null; claimed_at?: number | null; parked?: boolean; parked_at?: number | null; last_progress_at?: number | null; seat_exhausted_until?: number | null; seat_exhausted_by?: string | null; claimable_from?: number | null },
  usualMs: number | null, now: number,
): StaleVerdict;
export declare function staleTaskText(task: { title: string; seat?: string | null; parked_on?: string | null; hold_reason?: string | null }, verdict: StaleVerdict): string;

export declare const MAIL_FAILS_IN_A_ROW: number;
export declare function errorClass(detail: unknown): string;
export declare function subjectKind(subject: unknown): string;
export interface MailAttempt { app: string; subject: string; ok: boolean; detail?: string | null; at: string }
export interface MailVerdict { key: string; app: string; subject: string; errorClass: string; fails: number; last_at: string; hers: boolean }
export declare function appSlug(app: unknown): string;
export declare function shortHash(s: string): string;
export declare function mailSeriesKey(app: string, subject: unknown): string;
export declare function ownerMailVerdicts(attempts: MailAttempt[]): MailVerdict[];
export declare function ownerMailText(v: MailVerdict): string;
