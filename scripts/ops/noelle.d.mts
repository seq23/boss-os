/** Types for the one command the tests import from noelle.mjs. */
export function cmdCard(
  tool: string,
  file: string,
  options?: {
    call?: (method: string, path: string, body?: unknown) => Promise<{ ok?: boolean; code?: string } & Record<string, unknown>>;
    env?: Record<string, string | undefined>;
  },
): Promise<void>;
