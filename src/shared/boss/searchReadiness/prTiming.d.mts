export type Job = { conclusion: string | null; created_at: string | null; started_at: string | null; completed_at: string | null };
export function timeRun(jobs: Job[]): { runMs: number; waitMs: number; nothing?: undefined } | { nothing: true; runMs?: undefined; waitMs?: undefined } | null;
export function timePrRuns(
  gh: (args: string[]) => { status: number | null; stdout: string },
  repo: string,
  want?: number,
): { prRunMinutes: number[] | null; prWaitMinutes: number[] | null; prRunWhy: string | null };
