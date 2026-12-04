export interface SimoneCall {
  id: string;
  lease: number;
  pendingHandoffs?: { employee: string; words: string }[];
  constraints?: string[];
  roster: { id: string; name: string; role: string; department: string }[];
  message: { body: string; context?: string; source?: string; simone_done?: { lease: number; text: string; work: string[] }[]; unit?: string };
}

export function codexAgentArgs(output: string, socket: string): string[];
export function codexWebReceipts(log: string): string[];
export function completedTools(log: string): string[];
export function salvageHandoff(directive: string, call: Pick<SimoneCall, 'roster'> & { message: { body: string; thread_jobs?: unknown[] } }): { assignments: { employee: string; words: string }[]; dropped: string[] };
export function simoneMemory(home: string): Promise<string>;
export const SIMONE_TOOLS: readonly string[];
export function childEnvironment(env: NodeJS.ProcessEnv, home: string, settings: string, promptFile: string): NodeJS.ProcessEnv;
export function launcherStop(result: {
  code: number | null;
  out?: string;
  err?: string;
  timedOut?: boolean;
  unavailable?: string | null;
  codexLimit?: { resets: string } | null;
}): string | null;
export const WHY_MAX: number;
export function stopWhy(input: { provider?: 'claude' | 'codex'; stop: string; how: string; words?: string; log?: string }): string;
export function launcherWhy(result: {
  code: number | null;
  out?: string;
  err?: string;
  timedOut?: boolean;
  unavailable?: string | null;
  codexLimit?: { resets: string } | null;
  provider?: 'claude' | 'codex';
  log?: string;
}): string | null;

interface SimoneAttempt {
  log: string;
  successful: boolean;
  receipts?: string[];
  stop?: string | null;
  /** One plain line: which seat stopped, how, the launcher's last words and its log (never a credential). */
  why?: string;
}

export function runSimone(options: {
  api: (method: string, path: string, body?: unknown) => Promise<{ call?: SimoneCall; replied?: boolean; refused?: boolean; released?: boolean }>;
  run: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  fallback?: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  hasCredential?: (text: string) => boolean;
}): Promise<{ state: 'idle' } | { state: 'done' | 'refused'; id: string; unit?: string } | { state: 'retry'; id: string; code: string; zero?: true; kept?: number; why?: string }>;
