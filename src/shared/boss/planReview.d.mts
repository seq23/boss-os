export const STRATEGY_INPUTS: readonly string[];
export const NOT_ABBREVIATIONS: readonly string[];
export function constraintSource(line: string): string | null;
export function planSections(md: string): { head: string[]; sections: Record<string, string[]> };
export function ownedBy(agent: string, map?: any): { agent: string; areas: any[] } | null;
export function undefinedAbbreviations(md: string): string[];
export function reviewPlan(md: string, opts?: { map?: any }): { fails: string[]; questions: string[]; owner: string | null; kind: string | null };
