export interface ChainStep { lane: string; model?: string; modelId: string | null; where?: "mac" | "anywhere"; maskedOnly?: boolean }
export const CHAINS: any;
export const LANE_IDS: readonly string[];
export const KIND_IDS: readonly string[];
export const COOLDOWN_MS: number;
export interface PoolKey { account: string; secret: string; heldBy: string[]; warnCents: number; stopCents: number; cycleStartDay: number; dollarsSetting: string; maxDollars: number }
export const CLAUDE_API_POOL: Readonly<{ stop: string; creditStop: string; failover: string; unreachable: string; keys: Record<string, PoolKey>; order: Record<string, string[]>; emergencyOnly: { why: string; setting: string; maxHours: number; stop: string; scopes: Record<string, string[]> }; westPeekSide: string; why: string }>;
export const POOL_KEY_IDS: readonly string[];
export const POOL_SCOPES: readonly string[];
export function poolKey(id?: string): PoolKey;
export const GEMINI_KEY_POOL: readonly string[];
export const DEFAULT_KIND: string;
export function normalizeKind(kind: unknown): string | null;
export function modelFor(step: { lane: string; model?: string }): string | null;
export function chainFor(kind?: unknown, options?: { overnight?: boolean }): readonly ChainStep[];
export function stepUpFor(kind?: unknown, o?: { deal?: boolean }): readonly ChainStep[];
export function claudeApiCents(modelId: string, inTokens: number, outTokens: number): number | null;
export function agentsChain(o?: { private?: boolean }): { steps: readonly ChainStep[]; skipped: { lane: string; why: string }[] };
export declare const API_LANE: "claude_api";
export declare const MAC_LANES_FIRST: "MAC_LANES_FIRST";
export declare const MAC_LANES_FIRST_WHY: string;
export declare function apiLastProblems(chains?: unknown): string[];
export const FREE_FALLBACK: readonly (readonly string[])[];
export const PRIVATE_KINDS: readonly string[];
export const PLAN_ONLY_KINDS: readonly string[];
export function freeFallbackProblems(chains?: any): string[];
