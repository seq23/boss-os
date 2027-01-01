export type Proof = { path: string; shows: string };
export type Said = { words: string; brain: string; date: string; said_as?: string };
export type Entry =
  | { state: "have"; proof: Proof[]; note?: string; limits?: (Said & { what: string })[] }
  | { state: "missing"; loop: string; due: string; why?: string; limits?: (Said & { what: string })[] }
  | ({ state: "her_ruling"; limits?: (Said & { what: string })[] } & Said);
export type FullAgentData = {
  about?: string;
  ruling: Said;
  capabilities: { id: string; what: string }[];
  agents: Record<string, Record<string, any>>;
};
export type MissingRow = { agent: string; id: string; what: string; due: string; loop: string };
export const FULL_AGENTS: FullAgentData;
export const STATES: readonly ["have", "missing", "her_ruling"];
export function centralToday(now?: number): string;
export function problems(data: unknown, opts: { today: string; read: (path: string) => string | null; mapAgents?: string[] }): string[];
export function missingCapabilities(data?: unknown): MissingRow[];
export const LANE_ORDER_FILE: string;
export function laneOrderProblems(data: unknown, opts: { read: (path: string) => string | null }): string[];
