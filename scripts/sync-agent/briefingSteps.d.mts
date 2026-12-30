/** Types for scripts/sync-agent/briefingSteps.mjs. */
export declare const BRIEFING_SEATS: string[];
export declare const BRIEFING_STEP_FILES: string[];
export declare const PERSONAL_SECONDS: number;
export declare const GRADE_SECONDS: number;
export declare const REPAIR_SECONDS: number;
export declare const MAX_REPAIRS: number;
export declare const WEEKLY_MAX_REPAIRS: number;
export declare const STEP_KEYS: string[];
export declare function briefingIssueKind(steps: unknown): "daily" | "weekly";
export declare function stepsRefusal(envelope: unknown): string | null;
export declare function readAnswers(text: string, count: number): { q: number; ok: boolean; fault?: string }[] | null;
export interface StepsIo {
  write(name: string, text: string): Promise<void>;
  read(name: string): Promise<string>;
  remove(name: string): Promise<void>;
}
export declare function runBriefingSteps(args: {
  steps: Record<string, unknown>;
  draft: Record<string, any> | null;
  run: (prompt: string, seconds: number, phase: "personal" | "grade" | "repair") => Promise<any>;
  io: StepsIo;
  now?: () => number;
}): Promise<{ delivers: any; commands: any[]; risks: string[] }>;
export declare function workspaceIo(cwd: string): StepsIo;
