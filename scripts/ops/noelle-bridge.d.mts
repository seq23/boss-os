// Types for scripts/ops/noelle-bridge.mjs, her Agent Bridge run's claim, prompt and end.
export const BRIDGE_CHARTER: string;
export const STOP_CODES: readonly string[];
export function bridgePrompt(items: { kind: string; id: string }[]): string;
export function claimBridge(
  runsDir: string,
  io?: { call?: (method: string, path: string, body?: unknown) => Promise<unknown>; print?: (line: string) => void },
): Promise<void>;
export function endBridge(
  runId: string,
  state: string,
  code?: string,
  io?: { call?: (method: string, path: string, body?: unknown) => Promise<unknown>; print?: (line: string) => void },
): Promise<void>;
