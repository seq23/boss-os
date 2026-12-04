import type { readWorkerSource } from "../../../src/worker/boss/router/freeModel.ts";
type Input = Parameters<typeof readWorkerSource>[0] & { private?: boolean };
type Result = Awaited<ReturnType<typeof readWorkerSource>> | { status: "ok"; provider: string; text: string; [k: string]: any };
export const LANES: readonly ["claude", "codex", "free", "api"];
export const SEAT_MODEL: string;
export function usableAnswer(text: unknown, input: Input): boolean;
export function seatPrompt(input: Input): string;
export function claudeSeat(prompt: string, o?: { env?: Record<string, string | undefined>; run?: any }): string | null;
export function codexSeat(prompt: string, o?: { env?: Record<string, string | undefined>; run?: any; usable?: () => { ok: boolean; why?: string } }): string | null;
export function apiCredit(input: Input, env?: Record<string, string | undefined>, post?: typeof fetch): Promise<{ text: string } | null>;
export function readAnyModel(
  input: Input,
  credentials?: Record<string, string | undefined>,
  recordRead?: (result: any) => void | Promise<void>,
  deps?: { claude?: (p: string, o?: any) => string | null; codex?: (p: string, o?: any) => string | null; free?: typeof readWorkerSource; api?: (i: Input, env?: any) => Promise<{ text: string } | null> },
): Promise<Result>;
