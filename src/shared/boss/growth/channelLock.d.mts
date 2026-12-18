export interface ChannelLock { why: string; since: string; by: "expert" | "her override"; kill: string }
export interface ChannelChange { date: string; op: "add" | "drop"; channel: string; basis: "data" | "her override"; quote: string; line: string }
export interface LockEntry { label: string; key?: string | null; channels: { channel: string; formats: string[]; note: string | null }[]; learned?: string | null; notes?: string | null; kill?: string | null }
export interface SignIn { platform: string; what: string; date: string }
export const SIGNED_IN: readonly SignIn[];
export const LOCK_BY: readonly ["expert", "her override"];
export const QUOTE_MIN: number;
export function lockOf(note: string | null | undefined): ChannelLock | null;
export function lockedPart(c: { channel: string; formats?: string[] }, lock: { why: string; since: string; by: string; kill: string }): string;
export function lockState(entry: LockEntry | null | undefined): { locked: boolean; any: boolean; channels: { channel: string; formats: string[]; lock: ChannelLock | null }[]; unlocked: string[] };
export function channelChanges(learned: string | null | undefined): { changes: ChannelChange[]; problems: string[] };
export function unbacked(change: ChannelChange | undefined, entry: LockEntry, before?: LockEntry | null): string | null;
export function entryLockProblems(before: LockEntry | null, after: LockEntry): string[];
export function channelChangeProblems(slug: string, beforeMd: string, afterMd: string, map?: unknown): string[];
export function familyChangeProblems(slug: string, nextMd: string, docs: Record<string, string>, map?: unknown): string[];
export function lockStatement(entry: LockEntry, since?: string, names?: Record<string, string>, opts?: { whys?: boolean }): string;
export function channelAsk(text: string, opts?: { signedIn?: readonly SignIn[] }): { stop: "CHANNEL_ASK" | "SIGNIN_ASKED_TWICE"; why: string } | null;
export function sectionChannelAsks(obj: { decide?: { title?: string; body?: string }[]; lines?: (string | { text?: string })[] } | null | undefined, opts?: { signedIn?: readonly SignIn[] }): string[];
