import type { SpawnSyncReturns } from "node:child_process";

type Run = (bin: string, args: string[], options: Record<string, unknown>) => Partial<SpawnSyncReturns<string>>;
type Result = { ok: boolean; code?: string; why?: string; receipt?: string; [key: string]: unknown };

export const RESEARCH_TOOLS: readonly string[];
export const RESEARCH_HOME: string;
export const MAX_TRANSCRIPT: number;
export function researchEnv(home: string): Record<string, string>;
export const SANDBOX_EXEC: string;
export function researchSandbox(home: string, toolDir: string): string;
export function entryPath(tool: "last30days" | "youtube_to_agent", root?: string): string;
export function topicProblem(topic: unknown, hasCredential?: (text: string) => boolean): string | null;
export function videoId(url: unknown): string | null;
export function readLast30Days(stdout: string): Result;
export function runLast30Days(topic: unknown, options?: { run?: Run; root?: string; sandbox?: string; hasCredential?: (text: string) => boolean }): Result;
export function readVideoCorpus(dir: string): Result;
export function runVideoNotes(url: unknown, options?: { run?: Run; root?: string; sandbox?: string }): Result;
export function createSimoneResearch(options?: {
  ownerText?: string; searchLog?: string | null; hasCredential?: (text: string) => boolean; run?: Run; root?: string; sandbox?: string;
}): { handle: (tool: string, task: unknown) => Promise<Result> };
