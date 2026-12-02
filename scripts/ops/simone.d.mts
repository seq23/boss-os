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
/** A named stop: why no model answered. */
export interface SimoneStop { code: string; line: string }
/** What the shared launcher's runAs hands back. */
export interface LaunchResult { code: number | null; out: string; err: string; timedOut: boolean; codexLimit: { resets: string } | null; unavailable: string | null }
export function launcherStop(log: string): SimoneStop | null;
export function launchStop(result: LaunchResult, log: string, safe?: (text: string) => boolean): SimoneStop | null;
export function codexExecStop(error: { code?: number | string | null; stdout?: string; stderr?: string; message?: string }, safe?: (text: string) => boolean): SimoneStop;
export interface SimoneAttempt { log: string; successful: boolean; receipts?: string[]; stop?: SimoneStop }
export function runSimone(options: {
  api: (method: string, path: string, body?: unknown) => Promise<{ call?: SimoneCall; replied?: boolean; refused?: boolean; released?: boolean }>;
  run: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  fallback?: (call: SimoneCall, prompt: string) => Promise<SimoneAttempt>;
  hasCredential?: (text: string) => boolean;
}): Promise<{ state: 'idle'; wait?: undefined } | { state: 'done' | 'refused'; id: string; unit?: string; wait?: undefined } | { state: 'retry'; id: string; code: string; zero?: true; kept?: number; wait?: string }>;
