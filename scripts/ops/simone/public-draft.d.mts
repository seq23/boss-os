export interface RunReadings { add(value: unknown): void; addFiles(roots: string[]): void; copiedInto(draft: string): string | null; readonly overflow: boolean }
export function runReadings(): RunReadings;
export function sandboxReadRoots(home?: string, settings?: string): string[];
export function readDraft(draft: { title: string; added: string }, run?: unknown): string | null;
export function publicDraftProblem(input: {
  title: string; patch?: string; readings: RunReadings | null; hasCredential: (text: string) => boolean;
  knownAddress: (address: string) => Promise<boolean>; read?: (draft: { title: string; added: string }) => Promise<string | null> | string | null;
}): Promise<string | null>;
