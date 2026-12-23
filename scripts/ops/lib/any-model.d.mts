import type { readWorkerSource } from "../../../src/worker/boss/router/freeModel.ts";
/** readWorkerSource's input plus this file's routing fields: `kind` (chains.json; default 3) and `deal` (always step up). */
type Input = Parameters<typeof readWorkerSource>[0] & { kind?: string | number; deal?: boolean; private?: boolean; onlyLanes?: readonly string[] };
type Result = Awaited<ReturnType<typeof readWorkerSource>> | { status: "ok"; provider: string; text: string; [k: string]: any };
/** A lane's answer: `{ text }`, `{ unsure: true }`, or `{ why }` (with `skipped` when it was never tried). */
type LaneResult = { text?: string; why?: string; skipped?: boolean; unsure?: boolean; exhausted?: string; refused?: boolean; result?: any; inTokens?: number; outTokens?: number };
type Env = Record<string, string | undefined>;
export const AGY_PRINT_TIMEOUT_S: number;
/** A private read: first_read with every free lane skipped, the capped API last (rule private-data-routes). */
export const PRIVATE_TEXT_READ: { readonly kind: "first_read"; readonly private: true };
export function usableAnswer(text: unknown, input: Input): boolean;
export function seatPrompt(input: Input): string;
export function claudeSeat(prompt: string, o?: { env?: Env; run?: any; model?: string; mac?: boolean; extraArgs?: readonly string[]; timeoutMs?: number }): LaneResult;
export function codexSeat(prompt: string, o?: { env?: Env; run?: any; usable?: () => { ok: boolean; why?: string } }): LaneResult;
export function agyUsage(o?: { run?: any }): Record<string, number> | null;
export function agySeat(prompt: string, o?: { env?: Env; run?: any; model?: string }): LaneResult;
export function apiCredit(input: Input, env?: Env, post?: typeof fetch, model?: string, ledger?: import("./model-ledger.mjs").MacLedger, kind?: string | null): Promise<LaneResult>;
export const PRODUCTION_LANES: Record<string, (step: any, input: Input, ctx: any) => LaneResult | Promise<LaneResult>>;
export function resetAnyModel(): void;
export function readAnyModel(
  input: Input,
  credentials?: Env,
  recordRead?: (result: any) => void | Promise<void>,
  deps?: {
    lanes?: Record<string, (step: any, input: Input, ctx: any) => LaneResult | Promise<LaneResult>>;
    now?: () => number; mac?: boolean; agyUsage?: () => Record<string, number> | null;
    log?: (lane: string, reason: string, next: string | null) => void;
  },
): Promise<Result>;
