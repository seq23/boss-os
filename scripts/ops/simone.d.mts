import type { FreeDraft, FreeDraftDeps, FreeDraftResult } from "./lib/free-draft.mjs";

export interface SimoneCall {
  id: string;
  lease: number;
  pendingHandoffs?: { employee: string; words: string }[];
  constraints?: string[];
  roster: { id: string; name: string; role: string; department: string }[];
  message: { body: string; context?: string; source?: string; simone_done?: { lease: number; text: string; work: string[] }[]; unit?: string; simone_draft?: FreeDraft };
}

export function codexAgentArgs(socket: string, options?: { spoken?: boolean }): string[];
export function codexAnswer(log: string): string;
export function voiceWalls(settingsJson: string): string;
export function runAgent(call: SimoneCall, prompt: string, api: (method: string, path: string, body?: unknown) => Promise<unknown>, lane?: string, model?: string | null,
  deps?: { runAsImpl?: (who: string, options: { env: Record<string, string>; prompt: string; out: string }) => Promise<{ code: number | null; stdout?: string; stderr?: string }>; checkout?: (call: SimoneCall, dir: string) => Promise<{ head: string; earlier: boolean } | null> }): Promise<SimoneAttempt>;
export function checkoutPrompt(tech: { repo: string }, copy: { head: string; earlier: boolean }): string;
export function techNote(log: string | undefined): string | null;
export function codexWebReceipts(log: string): string[];
export function completedTools(log: string): string[];
export function simonePrompt(call: any): string;
export function runLine(result: { state?: string; unit?: string; unchanged?: boolean; stuck?: boolean; booked?: boolean; grader?: boolean }): string;
export function techPrompt(call: any): string;
export function techWalls(settingsJson: string): string;
export function splitHandoff(text: string, call: any): { reply: string; assignments: { employee: string; words: string; delivery?: string }[]; dropped: string[] };
export function salvageHandoff(directive: string, call: Pick<SimoneCall, 'roster'> & { message: { body: string; thread_jobs?: unknown[] } }): { assignments: { employee: string; words: string }[]; dropped: string[] };
export function simoneMemory(home: string, o?: { now?: number; taken?: number }): Promise<string>;
export const SIMONE_TOOLS: readonly string[];
export function childEnvironment(env: NodeJS.ProcessEnv, home: string, settings: string, promptFile: string, options?: { credit?: boolean; spoken?: boolean; mcpConfig?: string | null }): NodeJS.ProcessEnv;
export function claudeMcpConfig(socket: string): { mcpServers: { simone: { command: string; args: string[]; timeout: number; alwaysLoad: boolean } } };
export function toolsUnreachable(log: string): "TOOLS_UNREACHABLE" | null;
/** The Codex shape of toolsUnreachable: every call to her broker in the log was cancelled or failed with no result. */
export function codexToolsUnreachable(log: string): "TOOLS_UNREACHABLE" | null;
export function claudeStreamLimit(log: string): boolean;
export function isCodexUsageLimit(stdout: string, stderr?: string): boolean;
export function launcherStop(result: {
  code: number | null;
  out?: string;
  err?: string;
  log?: string;
  timedOut?: boolean;
  unavailable?: string | null;
  codexLimit?: { resets: string } | boolean | null;
  claudeLimit?: boolean;
}): string | null;
export function runOnCodex(options: {
  home: string;
  work: string;
  logDir?: string;
  socket: string;
  prompt: string;
  spoken?: boolean;
  execImpl?: (file: string, args: string[], options: Record<string, unknown>) => Promise<{ stdout: string; stderr: string }> & { child?: { stdin?: { on: (e: string, cb: () => void) => void; end: (s: string) => void } } };
}): Promise<SimoneAttempt>;

interface SimoneAttempt {
  log: string;
  successful: boolean;
  receipts?: string[];
  stop?: string | null;
}

export const MAC_ONLY: "MAC_ONLY";

export function runSimone(options: {
  api: (method: string, path: string, body?: unknown) => Promise<{ call?: SimoneCall; replied?: boolean; refused?: boolean; released?: boolean }>;
  run?: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  fallback?: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  lanes?: SimoneLane[];
  hasCredential?: (text: string) => boolean;
  github?: boolean;
  landTech?: (call: SimoneCall, pr: number, head: string | null) => Promise<string | null>;
  readSecond?: (ask: any) => Promise<any>;
  limits?: { stopOf(lane: string): unknown; mark(lane: string, stop?: string): unknown; clear(lane: string): unknown; rateEvent?(log: unknown): unknown } | null;
}): Promise<{ state: 'idle' } | { state: 'done' | 'refused'; id: string; unit?: string; code?: string } | { state: 'retry'; id: string; code: string; zero?: true; kept?: number }>;

/** A lane with tools runs the turn; a free lane only drafts (lib/free-draft.mjs). */
export type SimoneLane =
  | { lane: string; free?: false; run: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt> }
  | { lane: string; free: true; run: (call: SimoneCall, deps: FreeDraftDeps) => Promise<FreeDraftResult> };
export function simoneLanes(runFor: (lane: string, modelId: string | null) => (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>, log?: (line: string) => void,
  draftFor?: (lane: string) => (call: SimoneCall, deps: FreeDraftDeps) => Promise<FreeDraftResult>, rows?: Record<string, { floor?: string }>): SimoneLane[];
export const AGY_PRINT_TIMEOUT_S: number;
export function agyStop(o: { code: number | null; out?: string; err?: string; timedOut?: boolean }): string | null;
export function agyLaneEnv(o: { home: string; settings: string; promptFile: string; lane: string; model: string }): Record<string, string>;
export function runOnAgy(o: {
  home: string; id: string; work: string; lane?: string; model: string | null; socket: string; rules: string; persona: string; context: string;
  spawnImpl?: unknown; bin?: string;
}): Promise<SimoneAttempt>;
export function planReading(file?: string): unknown;
export function macTurn(options: { api: (method: string, path: string, body?: unknown) => Promise<any>; lanes: { lane: string; run: (...args: any[]) => any }[]; store: unknown; hasCredential?: (text: string) => boolean }): Promise<{ state: string; code?: string }>;
