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
interface SimoneAttempt {
  log: string;
  successful: boolean;
  receipts?: string[];
  /** What the launcher returned; judged once by runOutcome (noelle.mjs). */
  launch?: {
    code: number | null;
    out?: string;
    err?: string;
    timedOut?: boolean;
    unavailable?: string | null;
    codexLimit?: { resets: string } | null;
  };
}

export function runSimone(options: {
  api: (method: string, path: string, body?: unknown) => Promise<{ call?: SimoneCall; replied?: boolean; refused?: boolean; released?: boolean }>;
  run: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  fallback?: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  hasCredential?: (text: string) => boolean;
}): Promise<{ state: 'idle' } | { state: 'done' | 'refused'; id: string; unit?: string } | { state: 'retry'; id: string; code: string; why?: string; zero?: true; kept?: number }>;
