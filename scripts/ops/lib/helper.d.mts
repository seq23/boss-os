export const HELPER_TOOLS: readonly string[];
export const HELPER_DENY: readonly string[];
export const HELPER_MAX_TURNS: number;
export const HELPER_TIMEOUT_MS: number;
export const HELPER_ANSWER_MAX: number;
export const HELPER_TASK_MAX: number;
export const HELPER_RULES: string[];
export const HELPER_GUARD: string;
export function commandGuardPath(home?: string): string;
export function helperGuardMissing(exists?: (p: string) => boolean, home?: string): string;
export function helperSettings(home?: string): { permissions: { allow: string[]; deny: string[] }; hooks: { PreToolUse: { matcher: string; hooks: { type: string; command: string }[] }[] } };
export function helperClaudeArgs(input?: { model?: string; home?: string }): string[];
export function helperCodexArgs(output: string): string[];
export const HELPER_NO_PRIVATE: string;
export function helperPrompt(task: string, asker: string, keepPrivate?: boolean): string;
export function streamResult(stdout: string): string;
export type HelperRun = (cmd: string, args: string[], opts: { input: string; env: Record<string, string | undefined>; cwd: string; timeoutMs: number }) => Promise<{ code: number; out: string; why?: string }>;
export function runHelper(
  input?: { task?: string; asker?: string; model?: string; keepPrivate?: boolean },
  deps?: { run?: HelperRun | ((...a: any[]) => any); env?: Record<string, string | undefined>; home?: string; exists?: (p: string) => boolean },
): Promise<{ ok: true; receipt: "helper"; seat: "claude" | "codex"; answer: string } | { ok: false; code: string; why: string }>;
