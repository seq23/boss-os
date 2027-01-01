/** Types for scripts/ops/lib/training-setting.mjs (the Mac scripts are plain ESM; tests import them). */
export type TrainingVerdict = { state: "live" | "dead" | "unknown"; detail: string };
export declare const FRESH_MS: number;
export declare const NOT_READABLE_HERE: string[];
export declare function claudeTrainingState(text: string | null, now: number): TrainingVerdict;
export declare function probeTraining(options?: {
  home?: string;
  now?: number;
  read?: (file: string) => string;
}): Array<TrainingVerdict & { id: string }>;
export declare function isTrainingProbe(probe: { id?: string } | null | undefined): boolean;
