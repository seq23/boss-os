// Types for scorecard-monday.mjs (the Scorecard's Monday run).
export function readRow(row: any, record: any, ctx: any): Promise<any>;
export function runStop(results: any[]): string | null;
export function pauseOne(api: { post(p: string, b: unknown): Promise<any>; put(p: string, b: unknown): Promise<any> }, t: any, why: string, run?: (args: string[]) => string): Promise<{ line: string; ours: boolean }>;
export function applyApprovedPauses(api: { post(p: string, b: unknown): Promise<any> }, state: any, rows: any[], schedule: any, dry: boolean, deps?: { pause?: (api: any, t: any, why: string) => Promise<{ line: string; ours: boolean }>; fix?: (api: any, job: { title: string; prompt: string }) => Promise<string | null> }): Promise<string[]>;
export const ALARM_MIN_ROWS: number;
export function outcomeAlarms(a: { sc: any; state: any; ctx: any; today: string; dry: boolean; read?: (metric: any, ctx: any) => Promise<any>; write?: (section: string, data: any) => unknown }): Promise<number>;
export function main(argv?: string[]): Promise<number>;
export function judgedRows<T extends { id: string }>(rows: T[], map?: any, log?: (line: string) => void): T[];
export function bOwner(row: { agent?: string | null }, liveSeats?: Set<string>): string;
export function versionBTask(row: any, owner: string, bDays?: number): { title: string; lane: "ops"; employee_id: "emp_repo"; input: { origin: "repair"; repair_kind: "scorecard_version_b"; owner_seat: string; scorecard_row: string; prompt: string } };
export function askReview(a: { instruction: string; source: string }, env?: Record<string, string | undefined>): Promise<{ text: string | null; why?: string }>;
export function reviewProposals(api: { post(p: string, b: unknown): Promise<any> }, results: any[], rows: any[], opts: { today: string; channels: any; bDays?: number; ask?: (a: { instruction: string; source: string }) => Promise<{ text: string | null; why?: string }>; fix?: (api: any, job: { title: string; prompt: string }) => Promise<string | null> }): Promise<string[]>;
export function versionBWork(api: { post(p: string, b: unknown): Promise<any> }, results: any[], rows: any[], opts?: { liveSeats?: Set<string>; bDays?: number; fix?: (api: any, job: { title: string; prompt: string }) => Promise<string | null> }): Promise<string[]>;
export function liveSeatsOf(api: { get(p: string): Promise<any> }): Promise<Set<string>>;
export const POSTING_SENDERS: Readonly<Record<string, string[]>>;
export function holdVersionB<T extends { state: string; note: string; actions: any[]; record: any; values: any }>(result: T, row: any, posting: string | null): T;
export function readPosting(row: any, get?: (url: string, init?: any) => Promise<any>, origin?: string): Promise<"on" | "held" | "unreadable" | null>;
