/* eslint-disable @typescript-eslint/no-explicit-any */
export const CASES: Array<[string, (s: any) => void, string]>;
export function problemsFor(src: any): string[];
export function selfTest(root: string): Promise<{ ok: boolean; n: number; failures: string[] }>;
