/** Types for scripts/lib/briefing-links.mjs (plain ESM; tests import it). */
export declare const REDIRECT_HOSTS: string[];
export declare function resolveReportLinks(
  report: any,
  options?: { fetchImpl?: unknown; timeoutMs?: number; max?: number },
): Promise<{ report: any; blind: boolean; checked: number; droppedSources: number; droppedClaims: number }>;
