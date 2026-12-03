export declare const CHASE_AFTER_DAYS: 3;
export interface SearchAlert {
  source: "gsc" | "ahrefs";
  site: string;
  severity: "high" | "normal";
  subject: string;
  summary: string;
}
export declare function classifySearchAlert(input: { from?: string; subject?: string; body?: string }): SearchAlert | null;
export declare function routeSearchAlert(alert: SearchAlert | null): {
  owner: "danielle";
  action: "fix_at_source";
  chaser: "noelle";
  chaseAfterDays: number;
  verifier: "simone";
  verifyCadence: "monthly";
  source: "gsc" | "ahrefs";
  site: string;
  severity: "high" | "normal";
  summary: string;
} | null;
export declare function auditSearchAlertChain(
  alerts: Array<{ id: string; source: string; site: string; receivedAt: number }> | null | undefined,
  options?: {
    danielleFixes?: Array<{ alertId: string; status: string }>;
    noelleChases?: Array<{ alertId: string; chasedAt?: number }>;
    now?: number;
    chaseAfterDays?: number;
  },
): { ok: boolean; stop: string | null; checked?: number; issues: string[] };
