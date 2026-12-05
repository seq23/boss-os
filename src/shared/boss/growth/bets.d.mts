export const JUDGE_AFTER_DAYS: number;
export const VERDICTS: readonly string[];
export const CLOSING: readonly string[];
export const VERSION_RE: RegExp;
export interface BetRow { id: string; business: string; channel: string; number: string; floor: string; start_day: string; judge_day: string; verdict: string | null; reading: string | null; lesson: string | null; changed_of: string | null; playbook_version: string }
export function addDays(day: string, n: number): string;
export function receiptFor(version: unknown, business: string): string | null;
export function liveHome(business: string, map?: any): { home: any; error?: undefined } | { error: string; home?: undefined };
export function newBet(body: any, ctx: { today: string; open?: BetRow | null; parent?: BetRow | null; map?: any }): { row: Omit<BetRow, "id" | "verdict" | "reading" | "lesson">; error?: undefined } | { error: string; row?: undefined };
export function judgeBet(body: any, ctx: { today: string; bet: BetRow | null; map?: any }): { update: { verdict: string; reading: string; lesson: string | null; playbook_version: string; closed: boolean }; error?: undefined } | { error: string; update?: undefined };
export function betRows(rows: BetRow[], today: string, labels?: Record<string, string>): Record<string, string>[];
export function dueBets(rows: BetRow[], today: string): BetRow[];
