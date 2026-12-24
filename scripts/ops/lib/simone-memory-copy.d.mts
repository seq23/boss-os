type Api = (method: string, path: string, body?: unknown) => Promise<any>;
export function listGroup(home: string, group: string, fs?: unknown): Promise<{ path: string; size: number }[]>;
export function pushMemoryCopy(api: Api, o?: { home?: string; source?: "mac" | "cloud"; stampFile?: string; hasCredential?: (text: string) => boolean; fs?: unknown; say?: (line: string) => void }): Promise<string[]>;
export function pullMemoryCopy(api: Api, o: { dest: string; fs?: unknown }): Promise<Record<string, number>>;
