/** Types for the pure morning-section rules. See morningSections.mjs. */
import type { MorningSection, MorningDecide } from "./morning.mjs";
export const MORNING_SECTIONS: readonly string[];
export interface MorningSectionSpec { name: string; label: string; expect: readonly string[] | null; catchUp?: string; catchUpWhy?: string; catchUpLongWhy?: string; business?: string; jobs?: readonly string[] }
export const MORNING_SECTION_SPECS: readonly MorningSectionSpec[];
export function pausedSections(specs?: readonly MorningSectionSpec[], map?: any): Set<string>;
export function sectionPausedWhy(spec: MorningSectionSpec | undefined, map?: any): string | null;
export function heldSections(specs?: readonly MorningSectionSpec[], manifest?: any, map?: any): Set<string>;
export const MORNING_EMAIL_HOUR: number;
export const MORNING_EMAIL_MINUTE: number;
export function morningEmailSlot(now?: number): number;
export const REPORT_IN_MS: number;
export function sectionsNotReported(sections: Record<string, MorningSection> | null | undefined, opts: { weekday: string; paused?: Set<string>; held?: Set<string>; now?: number; judgeAt?: number }): { sections: Record<string, MorningSection>; missing: Array<{ name: string; label: string }> };
export function notReportedLine(missing: Array<{ name: string; label: string }> | null | undefined): string | null;
export interface CatchUpPlan { commands: string[]; cannotCatchUp: Array<{ name: string; label: string; why: string }> }
export function catchUpPlan(missing: Array<{ name: string; label: string }> | null | undefined, opts?: { long?: boolean }): CatchUpPlan;
export const STALE_MS: number;
export const APPEND_FRESH_MS: number;
export function morningSectionProblems(obj: unknown): string[];
export function appendToSection(prev: MorningSection | null, section: string, add: { lines?: MorningSection["lines"]; decide?: MorningDecide[]; settled?: string[] | null }, now?: number): MorningSection;
export function newerSections(...sources: Array<Record<string, MorningSection> | null | undefined>): Record<string, MorningSection>;
export function simoneActivityLine(input?: { runs?: number; spendCents?: number }): string;
