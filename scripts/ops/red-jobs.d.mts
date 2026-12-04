/** Types for red-jobs.mjs. See that file. */
export const IDLE_STOPS: readonly string[];
export const MAX_LISTED: number;
export type RedLog = { path: string; mtime: number; tail: string };
export type RedJob = { label: string; status: number; kind: "broken" | "stopped" | "idle"; code: string | null; text: string; detail: string; log: string | null; name: string };
export function redRows(text: string): { label: string; status: number }[];
export function lastStop(tail: string): { code: string; line: string } | null;
export function scrub(text: string): string;
export function classify(job: { label: string; status: number; logs: RedLog[] }, name?: string): RedJob;
export function jobNames(manifest: any): Map<string, string>;
export function stopSentence(line: string): string;
export function sectionLines(jobs: RedJob[]): { lines: { text: string; links: never[]; job?: string; code?: string | null; exit?: number; detail?: string; log?: string | null }[]; broken: number; stopped: number; idle: number };
export function logsFor(label: string, opts?: { home?: string; plistJson?: (p: string) => any }): RedLog[];
export function main(deps?: { list?: () => string; logs?: (label: string) => RedLog[]; write?: (section: string, data: any) => void; log?: (s: string) => void; err?: (s: string) => void }): number;
