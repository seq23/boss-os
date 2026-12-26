/** Types for the one command the tests import from noelle.mjs. */
export function cmdCard(
  tool: string,
  file: string,
  options?: {
    call?: (method: string, path: string, body?: unknown) => Promise<unknown>;
    env?: Record<string, string | undefined>;
  },
): Promise<void>;

/** data <tool> <json file>: her calendar and add-only live data. */
export const CALENDAR_STAMP: string;
export function cmdData(
  tool: string,
  file: string,
  options?: {
    call?: (method: string, path: string, body?: unknown) => Promise<unknown>;
    env?: Record<string, string | undefined>;
    now?: () => Date;
  },
): Promise<void>;
