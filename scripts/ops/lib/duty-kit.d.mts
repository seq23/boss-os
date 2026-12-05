/** Types for duty-kit.mjs. See that file. */
export type Reading = { key: string; state: string; line: string; [k: string]: unknown };
export const ORIGIN: string;
export const OWNER_TO: string;
export function statePath(name: string): string;
export function loadState(name: string): Record<string, any>;
export function saveState(name: string, state: unknown): void;
export function movedReadings(readings: Reading[], prev?: Record<string, string>): (Reading & { was: string | null })[];
export function stateMap(readings: Reading[]): Record<string, string>;
export function readNothingStop(readings: Reading[], code: string): string | null;
export function fixJob(api: { post(p: string, b: unknown): Promise<unknown> }, job: { title: string; prompt: string; touches?: "money" | "outreach" | "none" | null }): Promise<string | null>;
export function bossApi(fetchImpl?: typeof fetch, env?: Record<string, string | undefined>): Promise<{ get(p: string): Promise<any>; post(p: string, b: unknown): Promise<any>; put(p: string, b: unknown): Promise<any> }>;
export function sendAs(who: string, msg: { subject: string; text: string; html?: string; to?: string }, fetchImpl?: typeof fetch): Promise<boolean>;
export function googleToken(scope: string, sub: string, fetchImpl?: typeof fetch): Promise<string>;
export function gmailHeaders(token: string, q: string, max?: number, fetchImpl?: typeof fetch): Promise<{ id: string; from: string; subject: string; date: string }[]>;
export function fromDomain(from: unknown): string;
export function askClaudeJson(prompt: string, opts?: { model?: string; maxTurns?: number; timeoutMs?: number; requireTool?: RegExp | null; toolSearch?: string | null; toolSearchFallback?: string | null; attempts?: number; evidence?: string | null; evidenceDir?: string; ephemeral?: boolean; env?: NodeJS.ProcessEnv; run?: unknown }): { ok: true; json: any; refused?: string[] } | { ok: false; why: string };
export const PERSONAL_GMAIL: Readonly<{ toolSearch: string; toolSearchFallback: string; requireTool: RegExp; attempts: number; maxTurns: number }>;
export function readClaudeStream(stdout: string, requireTool?: RegExp | null): { ok: true; json: any } | { ok: false; why: string };
