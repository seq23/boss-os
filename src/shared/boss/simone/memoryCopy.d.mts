export interface MemoryGroup { root: string; files: string[]; dirs: string[] }
export const MEMORY_GROUPS: Readonly<Record<"simone" | "rules" | "tasks" | "handoff", MemoryGroup>>;
export const MEMORY_SOURCES: readonly ("mac" | "cloud")[];
export const FILE_MAX_BYTES: number;
export const GROUP_MAX_BYTES: number;
export const NOTES_KEPT: number;
export const MEMORY_COPY_PREFIX: string;
export function settingKey(group: string, source: string): string;
export interface CopiedFile { path: string; text: string; modified?: string }
export interface MemoryCopy { group: string; source: string; files: CopiedFile[]; left_out?: string[]; at?: number }
export function copyProblems(body: unknown): string[];
export function pickFiles(group: string, listing: { path: string; size: number }[]): { take: string[]; left_out: string[] };
export function mergedCopy(mac: MemoryCopy | null, cloud: MemoryCopy | null): (CopiedFile & { from: "mac" | "cloud"; at?: number })[];
