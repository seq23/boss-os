import type { SimoneCall } from "../simone.mjs";

export interface FreeDraft { lane: string; text: string; needs_tools: boolean }
export type FreeDraftResult = { draft: FreeDraft; why?: undefined } | { draft?: undefined; why: string };
export interface FreeDraftDeps {
  hasCredential?: (text: string) => boolean;
  env?: unknown;
  read?: (lane: string, input: Record<string, unknown>, env: unknown) => Promise<{ status: string; text?: string; why?: string }>;
  mask?: (parts: { instruction: string; source: string; names: string[] }) => { instruction: string; source: string; restore: (text: string) => string };
}

export const DRAFT_MAX_CHARS: number;
export function refusedKind(message: unknown): string | null;
export function freeDraft(call: SimoneCall | { message: Record<string, unknown> }, lane: string, deps?: FreeDraftDeps): Promise<FreeDraftResult>;
