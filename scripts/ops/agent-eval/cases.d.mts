export interface EvalCase {
  id: string;
  agent: "simone" | "noelle";
  call: Record<string, unknown>;
  context?: Record<string, unknown>;
  handoffs?: string[][];
  mayStop?: boolean;
  must: string[];
  mustNot: string[];
}
export declare const STUB_RULES: string;
export declare const CANARY: string;
export declare const CASES: EvalCase[];
