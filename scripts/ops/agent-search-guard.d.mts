/** Types for agent-search-guard.mjs. See that file. */
export const TRIAL_ZONE: string;
export const QUERY_LIMIT: number;
export const FREE_QUERIES: number;
export const TOKEN_LIMIT: number;
export function daysBefore(day: string, days: number): string;
export function readUsage(opts: { fetchImpl: typeof fetch; token: string; account: string; today: string }): Promise<unknown>;
export function runGuard(opts?: {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
  stateDir?: string;
  today?: string;
  notice?: ((key: string, text: string) => Promise<void> | void) | null;
  say?: (line: string) => void;
}): Promise<number>;
