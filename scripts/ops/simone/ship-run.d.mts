export declare const PROJECT: string;
export declare function writeSheet(tasksDir: string, pr: number, head: string, state: string, step: string, now?: Date): void;
export declare function shipRun(input: { pr: number; head: string; tasksDir: string; words: string }, deps: {
  run: (command: string, args: string[], timeoutMs: number) => { status: number; out: string };
  log: string;
  sleep?: (ms: number) => void;
}): string;
