export function plan(
  result: { ok: true; data: unknown } | { ok: false; why: string },
  opts: { localJob: string; runner: string },
): { code: number; line: string; key: string | null };
