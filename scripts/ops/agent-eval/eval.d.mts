import type { EvalCase } from "./cases.mjs";
export declare const RECORDINGS: string;
export declare function buildPrompt(testCase: EvalCase, options: { rules: string; home: string }): { system: string; prompt: string };
export declare function fingerprint(testCase: EvalCase): string;
export declare function judge(testCase: EvalCase, reply: string): string[];
export declare function toolless(log: string): boolean;
export declare function record(testCase: EvalCase, options?: { runAsImpl?: (seat: string, call: Record<string, unknown>) => Promise<{ code: number; out: string; err: string }> }): Promise<string>;
