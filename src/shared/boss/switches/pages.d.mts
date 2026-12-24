export type PageState = "paused" | "pausing" | "off" | "on" | "unchecked" | "cannot";
export type PageRow = {
  domain: string;
  state: PageState;
  why: string | null;
  /** `own`: off in its own settings file, so it adds nothing whatever its workflow says. */
  makers: { id: string; what: string; state: "on" | "off" | "unread"; own: boolean; held: boolean; running: boolean }[];
  /** Other holders of these jobs (another site's pause, a stop, the watch). */
  heldBy: string[];
  mine: boolean;
  pausable: boolean;
  resumable: boolean;
  /** Why the search engine is off in its settings, in words; empty when it is not. */
  note: string;
  with: string[];
  confirm: string;
};
export const MAKERS: Readonly<Record<string, { what: string; engine?: boolean }>>;
export function ownSites(): string[];
export function makersOf(domain: string): string[];
export function noPauseReason(domain: string): string | null;
export function listedSites(): string[];
export function makerKey(id: string): string;
export function makerIds(): string[];
export function ghReadKey(id: string): string;
export function engineOf(domain: string): string | null;
export function settingsOf(domain: string): { repo: string; file: string; names: string } | null;
export function settingsReadKey(repo: string, file: string): string;
export function settingsFiles(): { repo: string; file: string }[];
export const GLOBAL_MODE: Readonly<{ repo: string; file: string }>;
export function readSettings(text: string): Record<string, "on" | "off" | "watch"> | null;
export function sharedWith(domain: string, id?: string): string[];
export function pageHolder(domain: string): string;
export function watchHolder(domain: string): string;
export function pageHolderName(h: unknown): string | null;
export function watchExtras(domain: string): string[];
export function pageRows(a: { reads: Map<string, { v: any; at: number }>; wants: { key: string; holder: string; lifted_at: number | null }[]; now: number }): PageRow[];
export function pauseConfirm(domain: string): string;
