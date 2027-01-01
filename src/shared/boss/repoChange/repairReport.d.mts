export const MAX_WORDS_PER_LINE: number;
export const CODE_WORDS: readonly string[];
export function ownerTextProblems(text: unknown): string[];
export function plainSentence(s: unknown): string | null;
export const STOCK: Readonly<Record<string, { broke: string; did: string }>>;
export function dayWords(ms: number, tz?: string | null): string;
export function repairReport(input: { kind: string | null | undefined; whatBroke?: unknown; whatWeDid?: unknown; live: boolean | "unproven"; at?: number; who?: string; facts?: string | readonly string[] | null }): { subject: string; whatBroke: string; whatWeDid: string; status: string; text: string };
