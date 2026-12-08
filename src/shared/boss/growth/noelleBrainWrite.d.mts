export const NOELLE_WRITE_BRAINS: readonly string[];
export const NEVER_WRITE_BRAINS: readonly string[];
export const WRITE_SECTION_ONLY: Readonly<Record<string, string>>;
export const WRITE_SECTIONS: Readonly<Record<string, string>>;
export const LOCKED_FIELDS: readonly string[];
export const WRITE_MAX: number;
export const NUMBERS_MAX_ROWS: number;
export const QUESTIONS_MAX: number;
export const CELL_MAX: number;
export class BrainWriteStop extends Error {
  code: string;
  constructor(code: string, why: string);
}
export type BrainWrite = { slug: string; kind: "growth" | "numbers" | "questions"; section: string; entry: string; field: string; lines: string[] };
export function checkBrainWrite(slug: unknown, section: unknown, text: unknown): BrainWrite;
export function applyBrainWrite(md: string, w: BrainWrite, day: string, map?: unknown): { md: string; note: string };
export function untouchedElsewhere(before: string, after: string, w: Pick<BrainWrite, "kind" | "section" | "field">): void;
