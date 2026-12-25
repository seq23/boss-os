/** Types for mac-run-record.mjs. See that file. */
export type RunArgs = {
  label: string | null; exit: number | null; log: string | null; from: number | null;
  waitUntil: number | null; waitFor: string | null;
};
export declare function readRun(path: string | null, from: number | null): string | null;
export declare function args(argv: string[]): RunArgs;
export declare function reportBody(a: RunArgs, text?: string | null): Record<string, unknown>;
export declare function send(body: unknown, opts?: { fetcher?: typeof fetch; env?: Record<string, string | undefined> }): Promise<void>;
