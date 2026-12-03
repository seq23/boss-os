export declare const DIVINE_9_GOAL_MONTHLY_USD: 10000;
export declare const DIVINE_9_GOAL_DEADLINE: "2027-10-01";
export declare const CLIENT_BUSINESS_KEYS: Set<string>;
export interface BusinessGoal {
  id: string;
  name: string;
  group: string;
  monthlyGoalUsd: number;
  deadline: string;
  sources: string[];
}
export declare const DIVINE_9_GOALS: readonly BusinessGoal[];
export declare function evaluateBusinessGoals(
  goals: readonly BusinessGoal[] | null | undefined,
  readings?: Record<string, { amountUsd?: number | null; error?: string | null; source?: string }>,
  options?: { now?: number },
): { ok: boolean; stop: string | null; rows: Array<Record<string, unknown>> };
export declare function evaluateProjectDiscipline(
  projects: Array<{
    id: string;
    name: string;
    purpose?: string | null;
    specialItem?: boolean;
    metricValue?: number | null;
    metricError?: string | null;
    floor?: number;
    weeksMeasured?: number;
    changeAfterWeeks?: number;
    stopAfterWeeks?: number;
  }> | null | undefined,
): { ok: boolean; stop: string | null; results: Array<Record<string, unknown>> };
