/** Types for the Agents-measured rules. See measured.mjs. */
export type Period = "day" | "week" | "month";
export interface OwedItem { duty: string; what: string; per: Period; count: number }
export interface MRun { outcome: string; output_count: number | null; finished_at?: number }
export interface MDuty { id?: string; suspended?: number | null; removed_at?: number | null; created_at?: number | null; weekdays?: string | number[] | null }
export interface Tally { runs: number; made: number; ok_zero: number; unknown: number; failed: number; redone?: number }
export type Color = "green" | "amber" | "red" | "paused" | "not read";
export interface ItemLine extends OwedItem, Partial<Tally> { owed: number | null; made: number | null; color: Color; why: string }
export interface SeatVerdict { color: Color; why: string; made: number | null; owed: number | null; items: ItemLine[] }
export interface Seat { id: string | null; name: string; role: string; charter: string; owes: OwedItem[] | null; status: string; here: boolean; system?: string }
export interface ScoreRow { ok: number; total: number; scored_at: number }
export interface Steps { count: number; names: string[] }
export interface Outputs { count: number; refs: string[] }

export declare const DAY_MS: number;
export declare const WINDOW_DAYS: Record<Period, number>;
export declare const SCORE_STALE_DAYS: number;
export declare const TRACE_CAP: number;
export declare function parseOwes(raw: unknown): OwedItem[] | null;
export declare function owedIn(item: OwedItem, duty: MDuty | null | undefined, now: number): number;
export declare function tallyRuns(runs: MRun[] | null | undefined, per?: string): Tally;
export declare function itemVerdict(item: OwedItem, owed: number, t: Tally): { color: Color; why: string };
export declare function seatVerdict(a: { owes: OwedItem[] | null; items: { item: OwedItem; duty: MDuty | null; runs: MRun[] | null }[]; now: number }): SeatVerdict;
export declare function scoreCell(score: ScoreRow | null | undefined, now: number): { color: Color; text: string };
export declare function seatList(roster: { id: string; name: string; role: string; charter?: string | null; owes?: unknown }[], mapAgents: { name: string; role?: string; status: string; system?: string }[]): Seat[];
export declare function traceFromLog(text: unknown): { steps: Steps | null; outputs: Outputs | null };
export declare function cleanTrace(v: unknown, key: "names"): Steps | null;
export declare function cleanTrace(v: unknown, key: "refs"): Outputs | null;
