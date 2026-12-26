/** The two exports TypeScript reads from noelle-linkedin.mjs. */
export const TOKEN_KEY: string;
export function publishLinkedIn(
  text: string,
  options?: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch },
): Promise<{ urn?: string; code?: string; why?: string; clear?: boolean }>;
