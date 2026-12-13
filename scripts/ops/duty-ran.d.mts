/** Types for duty-ran.mjs. */
import type { Steps, Outputs } from "../../src/shared/boss/agents/measured.mjs";
export declare function runTrace(path: string | null): Promise<{ steps: Steps | null; outputs: Outputs | null }>;
