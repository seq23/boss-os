export const PSI_SCOPE: string;
export const PSI_CATEGORIES: readonly string[];
export type ServiceLogin = { ok: true; token: string } | { ok: false; why: string };
export function serviceToken(raw: string | undefined, scope: string, name: string, fetchImpl?: typeof fetch): Promise<ServiceLogin>;
export function pageSpeed(
  host: string,
  login: ServiceLogin,
  fetchImpl?: typeof fetch,
  timeoutMs?: number,
): Promise<{ ok: true; scores: Record<string, number> } | { ok: false; why: string }>;
