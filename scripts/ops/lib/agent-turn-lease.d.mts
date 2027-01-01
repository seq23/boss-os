export const RENEW_MS: number;
export const UNREACHABLE_MS: number;

export function runLeased(opts: {
  renew: () => unknown;
  end: (ok: boolean) => unknown;
  work: (signal: AbortSignal) => Promise<number>;
  log: (line: string) => void;
  onStopSignal?: (halt: (why: string) => void) => void;
  now?: () => number;
  every?: (fn: () => Promise<void>, ms: number) => () => void;
}): Promise<number>;
