export const ACCOUNT_CHANNELS: Readonly<Record<string, string>>;
export const ACCOUNT_ELSEWHERE: Readonly<Record<string, string>>;
export function checkPlaybooks(readBrain: (slug: string) => string | null, map?: unknown, social?: unknown): { verdict: "PASS" | "FAIL" | "UNREAD"; read: number; entries: number; lines: string[]; warnings: string[]; plays?: number; playProblems?: number };
export const PLAYS_WANTED: readonly string[];
export const brainReader: (dir: string) => (slug: string) => string | null;
