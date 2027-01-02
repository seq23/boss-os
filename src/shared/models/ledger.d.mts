export const LEDGER_TZ: string;
export const CAP_DOLLARS_SETTING: string;
export const CAP_DOLLARS_MAX: number;
export const CAP_DOLLARS_SETTINGS: Readonly<Record<string, string>>;
export function capFromSetting(value: unknown, key?: string): { stopCents: number; warnCents: number; capFrom: "default" | "setting" };
export const CLOUDFLARE_BUDGET_CENTS: number;
export const CLOUDFLARE_PLAN_CENTS: number;
export const CLOUDFLARE_OVERAGE_CAP_CENTS: number;
export const CLOUDFLARE_BILL_DAY: number;
export interface CloudflareCycle { first: string; last: string; today: string; days: number; daysDone: number; label: string }
export function cloudflareCycle(now?: number): CloudflareCycle;
export const WORKERS_AI_FREE_NEURONS_PER_DAY: number;
export const NEURON_CENTS: number;
export const UNKNOWN_RUN_CENTS: number;
export const OFFLINE_TRUST_MS: number;
export const LEDGER_SOURCES: readonly string[];
export interface NoticeLine { key: string; text: string }
export interface CapDecision { allow: boolean; warn: boolean; stop: string | null; line: string; key: string }
export interface PoolDecision { allow: boolean; key: string | null; stop: string | null; line: string; failover: { from: string; to: string; why: string } | null; unreachable: string[]; keys: Record<string, CapDecision> }
export function ledgerMonth(now?: number, key?: string): string;
export function ledgerDay(now?: number): string;
export function centralClock(now?: number): { hour: number; weekday: string };
export function capDecision(a: { totalCents: number | null | undefined; key?: string; creditOut?: boolean; stopCents?: number; warnCents?: number }): CapDecision;
export function poolDecision(a: { scope: string; decisions: Record<string, CapDecision>; emergency?: boolean }): PoolDecision;
export function emergencyOnlyKeys(scope: string): string[];
export function emergencyOn(value: unknown, now?: number): boolean;
export function claudeApiWarnLine(month: string, totalCents: number, stopCents?: number, key?: string): NoticeLine;
export function claudeApiStopLine(month: string, totalCents: number, stopCents?: number, key?: string): NoticeLine;
export function claudeApiCents(modelId: string, inTokens: number, outTokens: number): number | null;
export function workersAiOverageCents(neuronsByDay: Record<string, number> | null | undefined): number;
export function cloudflareBudgetLine(cycle: CloudflareCycle, cents: number): NoticeLine;
export function parseAiRunLine(line: string): { at: number; fields: Record<string, string> } | null;
export function aiRunLineCents(fields: Record<string, string>): { cents: number; known: boolean } | null;
export function aiRunLineLane(fields: Record<string, string>): string | null;
export function weeklyUsageLine(rows: { lane: string; kind: string; calls: number }[]): NoticeLine;
