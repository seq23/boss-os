type Api = (method: string, path: string, body?: unknown) => Promise<any>;
export function listGroup(home: string, group: string, fs?: unknown): Promise<{ path: string; size: number }[]>;
export function pushMemoryCopy(api: Api, o?: { home?: string; source?: "mac" | "cloud"; stampFile?: string; hasCredential?: (text: string) => boolean; fs?: unknown; say?: (line: string) => void; waits?: number[] }): Promise<string[]>;
export function reportCopy(api: Api, error: unknown, o?: { file?: string; fs?: unknown; say?: (line: string) => void }): Promise<void>;
export function pullMemoryCopy(api: Api, o: { dest: string; fs?: unknown }): Promise<Record<string, number>>;
export function macMemoryCopy(api: Api, o?: { push?: typeof pushMemoryCopy; report?: typeof reportCopy; hasCredential?: (text: string) => boolean; say?: (line: string) => void; bad?: (line: string) => void }): Promise<unknown>;
