export type PageState = "paused" | "pausing" | "off" | "on" | "unchecked" | "cannot";
export type PageRow = {
  domain: string;
  state: PageState;
  why: string | null;
  makers: { id: string; what: string; state: "on" | "off" | "unread"; held: boolean }[];
  /** Other holders of these jobs (another site's pause, a stop, the watch). */
  heldBy: string[];
  mine: boolean;
  resumable: boolean;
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
export function sharedWith(domain: string, id?: string): string[];
export function pageHolder(domain: string): string;
export function watchHolder(domain: string): string;
export function pageHolderName(h: unknown): string | null;
export function watchExtras(domain: string): string[];
export function pageRows(a: { reads: Map<string, { v: any; at: number }>; wants: { key: string; holder: string; lifted_at: number | null }[]; now: number }): PageRow[];
export function pauseConfirm(domain: string): string;
