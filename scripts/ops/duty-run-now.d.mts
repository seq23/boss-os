export function namesCause(reason: unknown): boolean;
export function parseArgs(argv: string[]): { id: string | null; parked: boolean };
export function runDutyNow(opts?: {
  id?: string | null;
  parked?: boolean;
  origin?: string;
  passcode?: string;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<unknown>;
  maxAttempts?: number;
  pollMs?: number;
  now?: () => number;
}): Promise<{ code: number; stdout: string[]; stderr: string[] }>;
