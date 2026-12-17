// Types for scorecard-monday.mjs (the Scorecard's Monday run).
export function readRow(row: any, record: any, ctx: any): Promise<any>;
export function runStop(results: any[]): string | null;
export function pauseOne(api: { post(p: string, b: unknown): Promise<any>; put(p: string, b: unknown): Promise<any> }, t: any, why: string, run?: (args: string[]) => string): Promise<{ line: string; ours: boolean }>;
export function applyApprovedPauses(api: { post(p: string, b: unknown): Promise<any> }, state: any, rows: any[], schedule: any, dry: boolean, deps?: { pause?: (api: any, t: any, why: string) => Promise<{ line: string; ours: boolean }>; fix?: (api: any, job: { title: string; prompt: string }) => Promise<string | null> }): Promise<string[]>;
export const ALARM_MIN_ROWS: number;
export function outcomeAlarms(a: { sc: any; state: any; ctx: any; today: string; dry: boolean; read?: (metric: any, ctx: any) => Promise<any>; write?: (section: string, data: any) => unknown }): Promise<number>;
export function main(argv?: string[]): Promise<number>;
export function judgedRows<T extends { id: string }>(rows: T[], map?: any, log?: (line: string) => void): T[];
