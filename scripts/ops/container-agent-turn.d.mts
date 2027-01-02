export function stoppable(
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> },
  signal: AbortSignal,
  graceMs?: number,
): Promise<number>;

export const SANDBOX_PROBE: [string, string[]];

export function main(
  env?: Record<string, string | undefined>,
  deps?: {
    fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
    run?: typeof stoppable;
    log?: (line: string) => void;
    onSignal?: (name: string, fn: () => void) => void;
    fetchLimit?: number;
  },
): Promise<number>;

export const FETCH_LIMIT_MS: number;
export const SAVED_CODE_MAX_AGE_MS: number;
