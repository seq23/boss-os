/** Types for Simone's Mac tick. See simone-commands.mjs. */
export const SUPABASE_KEY_NAME: string;
export function codeCalls(spec: Record<string, any>, base?: string): Array<{ method: string; url: string; prefer?: string; body?: Record<string, any> }>;
export function runCode(spec: Record<string, any>, o?: { key?: string; fetchImpl?: typeof fetch }): Promise<{ ok: true; done: boolean; already: boolean; missing: boolean; codes: Array<Record<string, any>> } | { ok: false; why: string }>;
export function lookupPrompt(spec: Record<string, any>): string;
export function draftPrompt(spec: Record<string, any>, o?: { changeNote?: string | null; previous?: string | null; reasons?: string | null }): string;
export function noticeArgs(id: string, notice: Record<string, any>, to?: string, opts?: { layout?: string | null }): any;
export function errandPrompt(spec: Record<string, any>, now?: number): string;
export function buildErrand(json: Record<string, any> | null, options?: { freeOnly?: boolean }): { subject: string; request: string; text: string; problems: string[] };
export function heldOnce(stops: string[], o?: { load?: () => any; save?: (state: any) => void }): string[];
export function runOwnSends(sends: Array<Record<string, any>>, api: { get: (path: string) => Promise<any>; post: (path: string, body: any) => Promise<any> }, o?: { fetchImpl?: typeof fetch }): Promise<{ did: number; failures: string[] }>;
export function runSendChecks(checks: Array<{ id: string; check: any }> | undefined, api: { post: (path: string, body: any) => Promise<any> }, o?: { gate?: (check: any) => Promise<any> }): Promise<number>;
