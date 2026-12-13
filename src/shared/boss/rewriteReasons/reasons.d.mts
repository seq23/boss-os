export const REASON_KINDS: readonly ["change", "hold", "skip", "undo", "note"];
export type ReasonKind = (typeof REASON_KINDS)[number];
export const PRIVATE_BUSINESSES: readonly string[];
export const PRIVATE_SURFACES: readonly string[];
export const RECENT_DAYS: number;
export const RECENT_LIMIT: number;
export const NOTE_MAX: number;
export function reasonIsPrivate(input: { business?: string | null; surface: string }): boolean;
export function cleanNote(note: unknown): string | null;
export function reasonsBlock(
  rows: Array<{ business: string | null; kind: string; note: string; private: number | boolean; created_at: number }>,
  options?: { keepPrivate?: boolean },
): string;
