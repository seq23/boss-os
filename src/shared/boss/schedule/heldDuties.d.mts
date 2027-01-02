export function heldDutyIds(manifest?: unknown, map?: unknown): Map<string, { rowId: string; line: string }>;
export function heldRowIds(manifest?: unknown, map?: unknown): Set<string>;
export function pausedSentence(row: unknown): string | null;
export function rowHoldReason(rowId: string, manifest?: unknown, map?: unknown): string | null;
export function dutyHoldReason(dutyId: string, manifest?: unknown, map?: unknown): string | null;
