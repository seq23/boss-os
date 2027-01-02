export declare function noellePersona(home: string): string;
export declare function noellePrompt(turn: { rules: string; persona: string; call?: unknown; context?: unknown; place?: string }): string;
type TurnEnv = Record<string, string | undefined>;
type TurnApi = (method: string, path: string, body?: unknown) => Promise<any>;
export declare function noelleTurn(env: TurnEnv, deps?: { api?: TurnApi; runAsImpl?: (key: string, options: { prompt: string }) => Promise<{ code: number; out: string }>; facts?: object }): Promise<{ state: string; code: string }>;
export declare function simoneTurn(env: TurnEnv, facts?: object, deps?: { api?: TurnApi; lanes?: unknown }): Promise<{ state: string; code: string }>;
