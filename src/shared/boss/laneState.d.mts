export declare const FRESH_MS: number;
export declare const LIMIT_MS: number;
export declare const SKEW_MS: number;
export declare const LIMIT_MAX_MS: number;
export declare const PLACES: readonly string[];
export declare const LANE_FAMILY: Readonly<Record<string, string>>;
export declare const FAMILIES: readonly string[];
export declare const LANE_PLAN: Readonly<Record<string, string>>;
export declare const PLANS: readonly string[];
export declare const AUTH_STOPS: readonly string[];
export declare const LIMIT_STOPS: readonly string[];
export declare function laneOut(stop: unknown): boolean;
export declare const OK_REASONS: readonly string[];

export interface LaneRow {
  place: string;
  family: string;
  state: "ok" | "limit" | "dead";
  until?: number | null;
  reason: string;
  used_pct?: number | null;
  read_at: number;
}

export declare function skipOf(rows: unknown, place: string, lane: string, now: number): string | null;
export declare function rowsForStop(place: string, lane: string, stop: unknown, now: number): LaneRow[];
export declare function rowsForAnswer(place: string, lane: string, now: number): LaneRow[];
export declare function rowForReading(reading: unknown): LaneRow | null;
export declare function rowForRateEvent(log: unknown, now: number): LaneRow | null;
export declare function rowsForProbes(probes: Array<{ id: string; state: string; refused?: boolean }> | null, now: number): LaneRow[];
export declare function checkRow(input: unknown, now: number): { row?: Required<LaneRow>; refused?: string };
export declare const STATUS_LINE: RegExp;
export declare const TURN_AGENTS: readonly string[];
export declare function checkTurn(input: unknown): { turn?: { place: string; agent: string; line: string; skipped: string; run_id: string | null }; refused?: string };
