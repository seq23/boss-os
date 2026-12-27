export function requireIsolation(
  repo: string, options: { directPush?: boolean; forkOnly?: boolean; env?: Record<string, string | undefined> },
  run: (command: string, args: string[], more?: unknown) => { ok: boolean; out?: string; err?: string }, machine?: { login: string; token: string } | null,
): void;
