/** Types for the World page's model. See world.mjs. */
export type Read<T> = { ok: true; at: number; data: T } | { ok: false; reason: string };
export interface Source { key: string; label: string; state: "read" | "stale" | "not read"; reason: string | null; at: number | null; age: string | null }
export interface WorldInput {
  now: number;
  today: Read<{ needs_you: number; items: { title: string; href: string | null }[] }>;
  runs: Read<{ ok: number; failed: number; since_ok?: number; since_failed?: number; by_employee: Record<string, { ok: number; failed: number }>; failed_duties: { duty: string; name: string; employee_id: string | null; reason: string | null; at: number | null }[] }>;
  seats: Read<any[]>;
  growth: Read<{ newest_day: string | null; businesses: { key: string; brain: string; state: string }[] }>;
  health: Read<{ blocked: number; warn: number }>;
  last_here: Read<{ at: number | null }>;
  owned: Read<Record<string, { duties: number; held: number }>>;
}
export declare const HOUR: number;
export declare const DAY: number;
export declare const INTERVAL: Readonly<Record<string, number>>;
export declare function ageWords(ms: number): string;
export declare function sourceOf(key: string, label: string, read: Read<unknown> | null | undefined, now: number): Source;
export declare function sinceLine(lastHere: Read<{ at: number | null }>, runs: Read<any>, today: Read<any>, now: number): { state: string; line: string; last_at: number | null };
export declare function buildWorld(input: WorldInput, map?: any): any;
