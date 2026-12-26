export declare const PROJECT: string;
export declare function runOf(pr: number, repo?: string): { project: string; slug: string; checkout: string };
export declare function writeSheet(tasksDir: string, pr: number, head: string, state: string, step: string, now?: Date, repo?: string): void;
export declare function shipRun(input: { pr: number; head: string; tasksDir: string; words: string; repo?: string }, deps: {
  run: (command: string, args: string[], timeoutMs: number) => { status: number; out: string };
  log: string;
  sleep?: (ms: number) => void;
}): string;
