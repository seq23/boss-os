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

/** send <json file>: one business email through Boss OS's gated send, as Noelle. */
export function cmdSend(
  file: string,
  options?: {
    call?: (method: string, path: string, body?: unknown) => Promise<unknown>;
    env?: Record<string, string | undefined>;
    gates?: unknown;
  },
): Promise<void>;

/** publish <json file>: one post through the same gated path as Simone's, as Noelle. */
export function cmdPublish(
  file: string,
  options?: {
    call?: (method: string, path: string, body?: unknown) => Promise<unknown>;
    env?: Record<string, string | undefined>;
    publish?: unknown;
  },
): Promise<void>;
