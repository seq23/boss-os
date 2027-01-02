export declare const TURN_MINUTES: number;
export declare const TURN_ENTRY: string[];
export declare function agentTurnSpec(
  turn: unknown, env: Record<string, unknown>,
): { stop: string; env?: undefined } | { stop?: undefined; env: Record<string, string> };
export declare function beginTurn(ctx: unknown, env: Record<string, unknown>, turn: unknown, now?: number): Promise<{ status: number; detail: string }>;
export declare function stopTurn(ctx: unknown): Promise<{ status: number; detail: string }>;
export declare function turnAlarm(ctx: unknown, now?: number): Promise<void>;
