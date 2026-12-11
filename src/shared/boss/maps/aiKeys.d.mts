type Row = Record<string, any>;
type AiKeysMap = { rows: Row[]; providers: Record<string, { label: string; account: string | null }>; tiers: Record<string, string>; private_text: Record<string, string>; [k: string]: any };
export interface KeyResult { name: string; probe: string; last4?: string | null; observed_tier?: "paid" | "free" | null; detail?: string | null }
export const AI_KEY_NAME: RegExp;
export const PROBES: readonly string[];
export const OBSERVED_TIERS: readonly string[];
export const VALUE_LIKE: ReadonlyArray<[RegExp, string]>;
export function aiKeyNames(names: string[]): string[];
export function tierClass(tier: string | null | undefined): "paid" | "free" | null;
export function coverageProblems(map: AiKeysMap, vaultNames: string[]): string[];
export function aiKeyShapeProblems(map: AiKeysMap, repoNames?: Set<string> | null): string[];
export function publicSafetyProblems(map: AiKeysMap): string[];
export function mismatches(map: AiKeysMap, results: KeyResult[]): { name: string; why: string }[];
export function reportProblems(map: AiKeysMap, results: unknown): string[];
export function quarterOf(ymd: string): string;
export function isBusinessDay(ymd: string): boolean;
export function firstBusinessDayOfQuarter(ymd: string): string | null;
export function checkDecision(todayYmd: string, lastCheckedDay: string | null): { run: boolean; reason: string; next: string | null };
