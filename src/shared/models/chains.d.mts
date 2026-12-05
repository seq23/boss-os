export interface ChainStep { lane: string; model?: string; modelId: string | null; where?: "mac" | "anywhere"; maskedOnly?: boolean }
export const CHAINS: any;
export const LANE_IDS: readonly string[];
export const KIND_IDS: readonly string[];
export const COOLDOWN_MS: number;
export const CLAUDE_API_CAP: Readonly<{ warnCents: number; stopCents: number; stop: string; cycleStartDay: number }>;
export const GEMINI_KEY_POOL: readonly string[];
export const DEFAULT_KIND: string;
export function normalizeKind(kind: unknown): string | null;
export function modelFor(step: { lane: string; model?: string }): string | null;
export function chainFor(kind?: unknown): readonly ChainStep[];
export function stepUpFor(kind?: unknown, o?: { deal?: boolean }): readonly ChainStep[];
export function claudeApiCents(modelId: string, inTokens: number, outTokens: number): number | null;
