export type Answer = { state: "listed" | "missing" | "unchecked"; words: string; crawled?: string };
export type MainPage = { url: string; published?: string | null; lastmod?: string | null; unread?: boolean };
export type Missing = { url: string; words: string };
export type Judged = {
  listed: string[]; missing: Missing[]; young: (Missing & { since: string })[]; unchecked: Missing[];
  back: string[]; fresh: string[]; lost: string[]; keep: string[]; seen: Record<string, string>;
};
export type SiteMemory = { week: string | null; checked: string; listed: string[]; missing: Missing[]; seen: Record<string, string>; opened: string | null; told: string[]; carded: string[]; said?: string };
export type Memory = { version: 1; sites: Record<string, SiteMemory>; outageSince: string | null; line: { day: string; text: string } | null };
export type FileBody = { action: "raise" | "clear"; domain: string; opened: string; missing?: string[]; back?: string[] };
export type Hands = {
  read: (domain: string, known: string[]) => Promise<{ ok: true; pages: MainPage[] } | { ok: false; why: string }>;
  ask: (domain: string, url: string) => Promise<{ ok: true; result: any } | { ok: false; why: string }>;
  file: (body: FileBody) => Promise<{ done?: boolean; why?: string } | void>;
  card: (body: { title: string; prompt: string }) => Promise<unknown>;
  domains?: string[]; deadline?: number; now?: () => number; lanes?: number; noelleOff?: boolean;
};
export type Checked = {
  memory: Memory; report: (Judged & { domain: string })[]; checked: number; notChecked: { domain: string; why: string }[];
  failed: { domain: string; why: string }[]; outage: boolean; late: number; due: number; line: string; checkedThisWeek: boolean;
};
export const MAIN: Readonly<{ linked: number; days: number; outageDays: number }>;
export const PAGES_PREFIX: string;
export const ALL_LISTED: string;
export const REPORTED_LISTED: string;
export function sellingSites(map?: any): string[];
export function workFor(domain: string, map?: any, businesses?: any[]): { file: boolean; card: boolean; repo: string | null };
export function sitePage(address: string, domain: string): string | null;
export function answerOf(r: unknown): Answer;
export function liveSince(today: string, ...days: (string | null | undefined)[]): string;
export function oldEnough(since: string, today: string): boolean;
export function weekOf(day: string): string;
export function judgeSite(prior: Partial<SiteMemory> | undefined, pages: (MainPage & { answer: Answer })[], today: string): Judged;
export function sharedOutage(judged: { listed: unknown[]; missing: unknown[]; young: unknown[]; lost: unknown[]; hadListed: boolean }[], total?: number): boolean;
export function pagesText(o: { domain: string; missing: string[]; back?: string[]; card: boolean; noelleOff: boolean }): string;
export function pagesCard(o: { domain: string; repo: string | null; pages: Missing[] }): { title: string; prompt: string };
export function morningLine(o: { worse: { domain: string; count: number; file: boolean; card: boolean }[]; recovered: string[]; newer?: { domain: string; count: number }[]; stuck?: { domain: string; why: string }[]; noelleOff: boolean }): string;
export function emptyMemory(): Memory;
export function checkMainPages(memory: Memory | null, today: string, hands: Hands): Promise<Checked>;
