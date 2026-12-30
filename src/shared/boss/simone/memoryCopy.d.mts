export interface MemoryGroup { root: string; files: string[]; dirs: string[] }
export const MEMORY_GROUPS: Readonly<Record<"simone" | "rules" | "tasks" | "handoff", MemoryGroup>>;
export const MEMORY_SOURCES: readonly ("mac" | "cloud")[];
export const FILE_MAX_BYTES: number;
export const GROUP_MAX_BYTES: number;
export const NOTES_KEPT: number;
export const FILES_MAX: number;
export const BODY_MAX_BYTES: number;
export const LEFT_OUT_MAX: number;
export const MEMORY_COPY_PREFIX: string;
export function settingKey(group: string, source: string): string;
export interface CopiedFile { path: string; text: string; modified?: string }
export interface MemoryCopy { group: string; source: string; files: CopiedFile[]; left_out?: string[]; at?: number }
export function copyProblems(body: unknown): string[];
export interface ListedFile { path: string; size: number; mtime?: number }
export function copyOrder(group: string): (a: ListedFile, b: ListedFile) => number;
export function fitCopy(group: string, source: string, ranked: CopiedFile[], leftOut: string[]): { body: MemoryCopy & { left_out: string[] }; left: number };
export function pickFiles(group: string, listing: ListedFile[], reserved?: { files: number; bytes: number }): { take: string[]; left_out: string[] };
export const INDEX_PREFIX: string;
export const INDEX_MAX_BYTES: number;
export const LINE_MAX: number;
export function sheetIndex(sheets: { path: string; line: string; mtime?: number }[]): { files: CopiedFile[]; listed: number; bytes: number };
export function mergedCopy(mac: MemoryCopy | null, cloud: MemoryCopy | null): (CopiedFile & { from: "mac" | "cloud"; at?: number })[];
export const COPY_SEEN_KEY: string;
export const COPY_WATCH_KEY: string;
