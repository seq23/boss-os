export type CameBack = { times: number; passed_on: string | null; failed_again_on: string | null };
export const LEDGER_VERSION: number;
export function emptyLedger(): { version: number; items: Record<string, any> };
export function readableLedger(raw: unknown): { version: number; items: Record<string, any> };
export function markCameBack(ledger: unknown, siteResults: any[], day: string): { ledger: { version: number; items: Record<string, any> }; cameBack: Record<string, CameBack> };
export function cameBackNote(c: CameBack | null | undefined): string | null;
