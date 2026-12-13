/** Types for ai-search-usage.mjs. See that file. */
export type AiSearchInstance = { id: string; host: string; paused: boolean };
export type IngestRow = { date: string; instanceId: string; tokens: number };
export type QueryRow = { date: string; instanceId: string; count: number };
export const AI_SEARCH_FREE_TOKENS_PER_MONTH: number;
export const AI_SEARCH_CENTS_PER_MILLION: number;
export const AI_SEARCH_BILLED_FROM: string;
export const AI_SEARCH_READABLE_DAYS: number;
export function readInstances(accountId: string | undefined, token: string | undefined, fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>): Promise<{ instances: AiSearchInstance[] | null; why: string | null }>;
export function readUsage(accountId: string | undefined, token: string | undefined, since: string, until: string, fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>): Promise<{ ingest: IngestRow[] | null; queries: QueryRow[] | null; why: string | null }>;
export function priceIngestion(rows: IngestRow[], from: string, to: string, opts?: { free?: number; centsPerMillion?: number; billedFrom?: string }): { byInstance: Record<string, { tokens: number; cents: number }>; tokens: number; cents: number };
export function searchesByInstance(rows: QueryRow[], from: string, to: string): Record<string, number>;
export function projectAiSearchCents(tokensSoFar: number, ratePerDay: number, daysDone: number, daysInMonth: number, opts?: { free?: number; centsPerMillion?: number }): { soFarCents: number; projectedTokens: number; projectedCents: number };
export function liveDailyRate(instances: AiSearchInstance[], ingest: IngestRow[], until: string, days?: number): number;
export function usd(cents: number): string;
