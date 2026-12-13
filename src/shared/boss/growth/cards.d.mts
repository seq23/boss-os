import type { Play } from "./roster.mjs";
export const NOTES_FIELD: string;
export const PLAYBOOK_FIELDS: ReadonlyArray<readonly [string, string]>;
export const BET_COLUMNS: ReadonlyArray<readonly [string, string]>;
export const NOTES_HEADER: string;
export const NOTE_MAX: number;
export interface Home { key: string; label: string; brain: string; status: string; held: string | null; unit: boolean; hasUnits: boolean }
export interface GrowthCard {
  key: string; label: string; home: string; brain: string; status: string; held: string | null;
  unread: string | null; playbook: boolean; fields: Array<{ name: string; label: string; text: string }>;
  missing: string[]; notes: string[]; plays: Play[]; playProblems: string[]; problem?: string;
}
export type BrainRead = { md: string; error?: undefined } | { error: string; md?: undefined };
export function noelleHomes(map?: any): Home[];
export function parseEntries(lines: string[], from?: number, to?: number): any[];
export function notesOf(field: { first: string; more: string[] } | undefined): string[];
export function growthCards(reads: Record<string, BrainRead>, map?: any): GrowthCard[];
export function cardFor(cards: GrowthCard[], name: string, map?: any): GrowthCard | null;
export function noteLines(text: string, day: string): string[];
export function addNote(md: string, card: Pick<GrowthCard, "key" | "home" | "label" | "brain">, text: string, day: string, map?: any): { md: string; already: boolean };
export const STRATEGY_FIELDS: readonly string[];
export function applyStrategy(md: string, card: Pick<GrowthCard, "key" | "home" | "label" | "brain">, edit: { learned?: string[]; current_bet?: string; channels?: string; plays?: PlayInput[]; why?: string }, day: string, map?: any): { md: string; changed: string[] };
export const PLAYS_MAX: number;
export const PLAY_PART_MAX: number;
export const PLAYS_FIELD: string;
export type PlayInput = Pick<Play, "channel" | "series" | "cadence" | "madeBy" | "judgedOn"> & { status: string };
export function playLine(p: PlayInput, i?: number): string;
export function applyPlays(md: string, card: Pick<GrowthCard, "key" | "home" | "label" | "brain">, plays: PlayInput[], why: string, map?: any): { md: string; changed: boolean };
export function setOwnField(md: string, card: Pick<GrowthCard, "key" | "home" | "label" | "brain">, field: string, lines: string[], map?: any): { md: string; before: string[] };
