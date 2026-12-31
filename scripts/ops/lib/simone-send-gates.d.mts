/** Types for simone-send-gates.mjs. */
export declare const GATES_TIMEOUT_MS: number;
export declare function runSendGates(post: unknown, opts?: { bin?: string; spawnImpl?: any; timeoutMs?: number }): Promise<any>;
export declare function neverBounceSaysValid(
  email: string,
  opts?: { env?: Record<string, string | undefined>; check?: any },
): Promise<{ valid: boolean; why: string }>;
export declare function outreachGate(
  check: any,
  opts?: { gates?: any; verify?: any; brain?: any; env?: Record<string, string | undefined> },
): Promise<any>;
export declare function planRoom(opts?: { dir?: string; now?: number }): Promise<boolean>;
