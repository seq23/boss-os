export function stoppable(
  cmd: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined> },
  signal: AbortSignal,
  graceMs?: number,
): Promise<number>;
