export const EDITS: Readonly<{ days: number; minViews: number; move: number; busyDays: number; together: number; giveUp: number }>;
export type Pending = { site: string; address?: string; from: string; first: string; last: string; days: number; what: string[]; gone?: boolean; tries?: number; tried?: string };
export type EditsState = { version: number; pages: Record<string, { title: string; heading: string; body: string; seen: string }>; pending: Record<string, Pending>; said: { day: string; lines: string[] } | null };
export type Read = { url: string; site: string; status: string; parts?: { title: string; heading: string; body: string }; address?: string };
export type Item = { url: string; site: string; first: string; last: string; what: string[]; kind: string; before?: number; after?: number };
export type Busy = { url: string; site: string };
/** Answers {ok: true, count} or {ok: false}; loose so a test can hand in its own. */
export type Views = (...args: any[]) => unknown;
export function emptyEdits(): EditsState;
export function noteReads(prev: EditsState | null, reads: Read[], today: string): { state: EditsState; busy: Busy[]; changed: number; first: boolean };
export function verdict(before: number, after: number): string;
export function judge(prev: EditsState, today: string, o: { newest: string | null; views: Views; deadline?: number; now?: () => number }): Promise<{ state: EditsState; items: Item[]; late: number }>;
export function editLines(items: Item[], busy?: Busy[]): string[];
export const CAUSE_NOTE: string;
export function runEdits(prev: EditsState | null, reads: Read[], today: string, o: { newest: string | null; views: Views; deadline?: number; now?: () => number }): Promise<{ state: EditsState; lines: string[]; changed: number; judged: number; waiting: number }>;
