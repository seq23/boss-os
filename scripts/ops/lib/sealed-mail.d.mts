export type ReaderAsk = (prompt: string, o: { extraArgs?: readonly string[]; timeoutMs?: number }) => { text?: string; why?: string };
export const MAIL_KINDS: readonly string[];
export const READER_FLAGS: readonly string[];
export const READER_TIMEOUT_MS: number;
export function parseGmail(evidence: unknown): { messages: unknown[] } | { facts: Record<string, unknown> } | null;
export function readerPrompt(messages: unknown[]): string;
export function checkReader(text: unknown, ids: readonly string[]): unknown;
export function parseCalendar(evidence: unknown, hers?: boolean): { count: number; events: Record<string, unknown>[] } | null;
export function sealResult(tool: string, result: any, o?: { ask?: ReaderAsk }): any;
