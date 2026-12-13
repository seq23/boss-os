/** Types for Zora's where-things-live check. See where-map.mjs. */
export function macCounts(home: string): Record<string, number | null>;
export function run(opts?: { argv?: string[]; home?: string; map?: any; look?: any; write?: (path: string, text: string) => void; now?: Date; log?: (line: string) => void }): number;
