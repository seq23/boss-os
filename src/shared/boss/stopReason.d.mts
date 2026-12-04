export const WHY_MAX: number;
export const STOP_RECORD_MAX: number;
export const WHY_WITHHELD: string;
export function lastEventWords(log: string): string;
export function stopWhy(sources?: { err?: string; out?: string; log?: string }, env?: object): string | null;
export function cleanWhy(text: unknown, env?: object): string | null;
export function stopRecord(code: string, why?: string | null): string;
export function stopCode(error: unknown): string;
