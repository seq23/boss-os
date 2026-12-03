export declare const DEFAULT_SAMPLE_SIZE: 3;
export declare const SPOT_CHECK_CADENCE: "monthly";
export declare function modelFamily(modelName: unknown): string | null;
export declare function pickSpotCheckReader(
  agentModel: unknown,
  availableModels?: readonly string[],
):
  | { ok: true; stop: null; readerModel: string; readerFamily: string | null }
  | { ok: false; stop: string };
export declare function evaluateSpotCheckSample(input: {
  agent: string;
  agentModel: string;
  readerModel: string;
  outputs: Array<{ id: string; kind?: string; url?: string; verdict: "pass" | "weak" | "broken"; fixed?: boolean; note?: string }> | null | undefined;
  outputNoun?: string;
  targetSampleSize?: number;
}): {
  ok: boolean;
  passed: boolean;
  stop: string | null;
  verdict?: "PASS" | "NOT WORKING";
  readCount?: number;
  weakCount?: number;
  fixedCount?: number;
  line: string | null;
};
