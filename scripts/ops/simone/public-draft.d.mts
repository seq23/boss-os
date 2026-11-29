export interface RunReadings { add(value: unknown): void; addFiles(roots: string[]): void; copiesIn(draft: string, limit?: number): string[]; readonly overflow: boolean }
export function runReadings(): RunReadings;
export function sandboxReadRoots(home?: string, settings?: string): string[];
export function repoKnownRuns(git: (args: string[]) => Promise<string>, rev: string): (runs: string[]) => Promise<Set<string>>;
export function readDraft(draft: { title: string; added: string }, run?: unknown): string | null;
export function publicDraftProblem(input: {
  title: string; patch?: string; readings: RunReadings | null; hasCredential: (text: string) => boolean;
  knownAddress: (address: string) => Promise<boolean>; knownRuns?: (runs: string[]) => Promise<Set<string>>; read?: (draft: { title: string; added: string }) => Promise<string | null> | string | null;
}): Promise<string | null>;
