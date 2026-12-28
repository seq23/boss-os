export type OwedState = "off" | "nothing_owed" | "done" | "waiting" | "stopped" | "unread" | "unproven";
export type Group = "jobs" | "repos";
export interface WorkRun {
  at: number; outcome: string; reason: string | null; done: number | null; owed: number | null;
  waitUntil: number | null; waitFor: string | null; downSince?: number | null;
}
export interface Outcome { state: OwedState; code?: string; proof: string; since?: number; zero?: boolean }
export interface Item extends Outcome { id: string; name: string; group: Group; duty?: string; reports?: boolean; okAt?: number | null; ranAt?: number | null }
export declare function outOfPlanRoom(code: unknown, line: unknown): boolean;
export declare function namesOf(jobs: { name: string }[]): string;
export declare function shortDay(ms: number): string;
export declare function unprovenLine(jobs: Item[]): string;
export declare const OWNER: Readonly<{ jobs: "emp_continuity"; repos: "emp_repo" }>;
export declare const OWNER_NAME: Readonly<{ emp_continuity: "Kendra"; emp_repo: "Danielle" }>;
export declare const PROBLEM: Set<OwedState>;
export declare const OWED_PREFIX: "output:owed:";
export declare function goodRunSince(item: Item, since: number): boolean;
export declare function owedLines(count: number | null | undefined, metric: string, why?: string): string;
export declare function workLines(log: unknown): { owed_count: number | null; wait_until: number | null; wait_for: string | null; owed_why?: string };
export declare function slotWork(log: unknown): ReturnType<typeof workLines> & { output_count: number | null };
export declare function maxQuietMs(slots: readonly string[] | undefined): number | null;
export declare function outcomeOf(input: {
  off: boolean; run: WorkRun | null; reports: boolean; quiet: number | null; since: number | null; now: number;
  floor?: number; metric?: string | null;
}): Outcome;
export declare function causeOf(item: Item): string | null;
export declare function causeLines(items: Item[]): { cause: string; owner: "emp_continuity" | "emp_repo"; jobs: string[]; text: string }[];
export declare function pastOneWorkingDay(first: number, now: number): boolean;
export declare function pastWorkingDays(first: number, now: number, count: number): boolean;
export const IDLE_STOPS: readonly string[];
export const OWED_UNREAD: -1;
