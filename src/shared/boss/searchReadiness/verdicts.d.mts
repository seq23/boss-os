import type { findEntry } from "../businessMap.mjs";

export const RECURRING_CHECKS: Set<string>;
export function newPagesPausedSince(site: any, now?: number, find?: typeof findEntry | ((name: string) => any)): string | null;
export function heldBusiness(site: any, find?: typeof findEntry | ((name: string) => any), now?: number): any;
export function applyRulings(results: any[], opts: { site: any; checklist: any; find?: (name: string) => any; now?: number }): any[];
export function isSiteProblem(r: any): boolean;
export function isLate(r: any): boolean;
export function tally(results: any[] | undefined): { problems: any[]; late: any[]; notChecked: any[]; paused: any[]; offOnPurpose: any[] };
export function knownLimit(site: any, id: string, now?: number): any;
export function knownWords(limit: any): string;
export function notSiteWords(siteResults: any[]): string;
