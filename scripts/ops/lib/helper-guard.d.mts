export const HELPER_MARKER: "BOSS_HELPER_RUN";
export const HELPER_REFUSAL: string;
export function commands(line: string): string[][];
export function refusal(line: string, deps?: { dir?: string | null; home?: string; branchOf?: (dir: string) => string | null }): string | null;
export function hookRefusal(stdin: string, deps?: { home?: string; branchOf?: (dir: string) => string | null }): string | null;
