export const LAND_REPO: string;
export const LAND_PROJECT: string;
export const MAX_CLASS_DIFF: number;
export const REVIEW_CLASSES: string[];
export function defaultLedgerFile(): string;
export function defaultTasksDir(): string;
export function sheetSlug(pr: number): string;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type LedgerEntry = { branch?: string; opened?: string; landing?: { head: string; at: string }; [key: string]: any };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readLedger(file?: string): Record<string, any>;
export function writeLedger(ledger: Record<string, LedgerEntry>, file?: string): void;
export function recordReceipt(pr: { repo: string; number: number; branch: string }, file?: string, now?: number): void;
export function sheetLine(pr: number, tasksDir?: string): string | null;
export function pushHold(branch: string, opts?: { ledgerFile?: string; tasksDir?: string }): string | null;
export function declaredClass(body: unknown): string | null;
export function readClass(pr: { title: string; body: unknown; diff: string }, run?: unknown): string | null;
export function simoneLand(
  args: { repo?: unknown; action?: unknown; pr?: unknown; head?: unknown; [key: string]: unknown },
  deps?: {
    gh?: (args: string[]) => Promise<string>;
    git?: (args: string[], input?: string) => Promise<string>;
    exec?: (command: string, args: string[]) => Promise<{ code: number; out: string }>;
    repoUrl?: string;
    ledgerFile?: string;
    tasksDir?: string;
    readClassOf?: (pr: { title: string; body: string; diff: string }) => Promise<string | null> | string | null;
    verdictOf?: (pr: { title: string; body: string; diff: string }) => Promise<{ class: string; reads: string | null } | null> | { class: string; reads: string | null } | null;
    hasCredential?: (text: string) => boolean;
    owner?: { words?: string; source?: string };
    readAskOf?: (ask: { words: string; title: string; body: string; diff: string }) => unknown;
    detach?: (argv: string[]) => unknown;
    offMac?: boolean;
    record?: (pr: number, head: string) => unknown;
  },
): Promise<{ ok: boolean; code?: string; receipt?: string; head?: string; state?: string; status?: string; paths?: number; why?: string; land?: string }>;
export function recordLanded(pr: number, head: string, env?: Record<string, string | undefined>, now?: number): void;
