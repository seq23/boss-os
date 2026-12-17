// Types for review.mjs (the review before a pause).
export const REVIEW_SCHEMA: Record<string, any>;
export function reviewFacts(a: { row: any; rec: any; today: string; channels?: any; lessons?: any[]; bDays?: number }): Record<string, any>;
export function reviewInstruction(row: any, channels?: any): string;
export const numbersIn: (text: unknown) => string[];
export const datesIn: (text: unknown) => string[];
export function checkReview(text: unknown, facts: any): { ok: true; review: { skeptic: string; cause: string; recommendation: "pause" | "keep"; keepCost: string; pauseLoss: string } } | { ok: false; problems: string[] };
export function reviewerScore(rows: any, today: string, min?: number): { decisions: number; agreed: number; saidPause: number; checkable: number; right: number; ready: boolean; line: string | null };
