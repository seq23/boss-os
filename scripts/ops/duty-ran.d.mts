/** Types for duty-ran.mjs. */
import type { Steps, Outputs } from "../../src/shared/boss/agents/measured.mjs";
export declare function runTrace(path: string | null): Promise<{ steps: Steps | null; outputs: Outputs | null }>;
export declare function runWork(path: string | null): Promise<{ owed_count?: number | null; wait_until?: number | null; wait_for?: string | null }>;
