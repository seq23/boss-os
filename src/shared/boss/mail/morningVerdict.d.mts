/** Types for the parts of the morning verdict the Worker reads. See morningVerdict.mjs. */
export interface StillGroups { shown: any[]; more: number; paymentRows: any[]; paymentCount: number; replies: number; other: number; isReply: (d: any) => boolean; invites: string | null; payments: string | null }
export declare function stillGroups(rows: any[]): StillGroups;
export declare function verdictLine(counts?: { decide?: number; owed?: number; other?: number; payments?: number; faults?: number; missed?: number | null }): string;
export declare function plainFault(text: unknown): string;
export declare function isUnchecked(line: unknown): boolean;
export declare function systemBlock(input?: { faults?: unknown[]; unchecked?: number; systemsUrl?: string | null }): { line: string; faults: string[]; more: { text: string; url: string | null } | null; count: number };
export declare function briefingForYou(briefing: any): string | null;
export declare const DROP_KINDS: readonly string[];
export declare function dropsHere(kind: string): boolean;
export declare function isFault(line: unknown): boolean;
export declare function plainOutcome(text: unknown): string;
export declare const MAX_FAULT_LINES: number;
export declare const MAX_STILL_LINES: number;
