export interface Pick { channels: { channel: string; formats?: string[]; why?: string; kill?: string }[]; passed?: { channel: string; why: string }[] }
export interface InitEntry { key?: string | null; label: string; tier?: string; channels: { channel: string; formats: string[]; note?: string | null }[]; plays?: { channel: string; status: string }[]; customer?: string | null; offer?: string | null; strategy?: string | null; learned?: string | null; notes?: string | null }
export const KNOWN_CHANNELS: readonly string[];
export const INIT_SCHEMA: Record<string, unknown>;
export function mapGrowthScope(key: string | null | undefined, map?: unknown): { only?: string[]; none?: string; why: string } | null;
export function standingRule(entry: Partial<InitEntry> | null | undefined, map?: unknown): { only?: string[]; none?: string; why: string } | null;
export function ruledChannels(entry: Partial<InitEntry> | null | undefined, plan?: unknown): { channel: string; account: string }[];
export function liveChannels(entry: Partial<InitEntry> | null | undefined): string[];
export function initPrompt(entry: InitEntry, opts?: { accounts?: string[]; rule?: unknown }): string;
export function initSource(entry: InitEntry, rulings?: string): string;
export function plainCell(t: string | null | undefined): string;
export function plainPick<T>(pick: T): T;
export function initProblems(entry: InitEntry, pick: Pick | null | undefined): string[];
export const NO_ACCOUNT_REASON: RegExp;
export const COVERED_REASON: RegExp;
export function accountOnlyReason(why: unknown): boolean;
export function lockedLine(pick: Pick, day: string, entry?: Partial<InitEntry> | null): string;
export function againstNow(entry: InitEntry, pick: Pick): { kept: string[]; added: string[]; dropped: string[] };
export function initStatement(entry: InitEntry, pick: Pick): string;
export function carryMarks(oldNote: string | null | undefined, why: string): string;
