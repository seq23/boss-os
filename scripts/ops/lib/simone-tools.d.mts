import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

export function readBrokerageGoogle(path: unknown, recheck: () => boolean | Promise<boolean>, ctx?: {
  env: Record<string, string | undefined>;
  now: number;
  fetch: typeof fetch;
}): Promise<{ ok: boolean; code?: string; receipt?: string; evidence?: string }>;

export function listenForSimoneTools(
  path: string,
  call: { id: string; lease: number; message?: { context?: string; thread_jobs?: unknown[] } },
  api: (method: string, path: string, body: { id: string; lease: number; tool: string; task?: unknown; sealed?: boolean }) => Promise<{
    ok: boolean;
    receipt?: string;
    rows?: unknown[];
    code?: string;
    query?: string;
    brokerageRead?: string;
  }>,
  hasCredential: (text: string) => boolean,
  runConnector?: (bin: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) => Partial<SpawnSyncReturns<string>>,
  options?: {
    /** Stands in for the no-tools mail reader of the daily run (tests). */
    askReader?: import("./sealed-mail.mjs").ReaderAsk;
    /** Stands in for the reader that answers whether her words ask for an outward action (tests). */
    askOwner?: (prompt: string) => unknown;
    /** Stands in for the send gates and address check run on this Mac (tests). */
    outreachGate?: (check: unknown) => Promise<unknown>;
    /** publish_post: the gates, the post and her email, all on the Mac. */
    publish?: (check: unknown, deps: { request: (extra?: Record<string, unknown>) => Promise<unknown> }) => Promise<unknown>;
    /** Files read into the copy ledger at the start (default: her sandbox's allowRead roots). */
    readRoots?: string[];
    /** Her Claude seat only: tool output keeps confidential spans (brain.mjs). Every other caller gets it cut. */
    keepPrivate?: boolean;
    readDraft?: (draft: { title: string; added: string }) => Promise<string | null> | string | null;
    /** The run's transcript, where her WebSearch result links are read from (Claude runs only). */
    searchLog?: string | null;
    /** Where each browse step's outcome and host are appended (default ~/Library/Logs/simone-browse.log; null: none). */
    browseLog?: string | null;
    /** Where each research call's tool, outcome and size are appended (default ~/Library/Logs/simone-research.log; null: none). */
    researchLog?: string | null;
    /** Replaces Simone's research tools (tests). */
    createResearch?: (input: { ownerText: string; searchLog: string | null; hasCredential: (text: string) => boolean }) => {
      handle: (tool: string, task: unknown) => Promise<Record<string, unknown>>;
    };
    /** Replaces the full-powered helper (tests): Simone's own task words in, an answer out. */
    runHelper?: (input: { task: string; asker: string; keepPrivate?: boolean }) => Promise<Record<string, unknown>>;
    /** Replaces Simone's browser (tests). */
    createBrowser?: (input: { ownerText: string; searchLog: string | null; hasCredential: (text: string) => boolean }) => {
      handle: (task: unknown) => Promise<Record<string, unknown>>;
      close: () => Promise<void>;
    };
    github?: {
      run?: (command: string, args: string[], input?: string, cwd?: string) => Promise<string>;
      verified?: (repo: string) => void | Promise<void>;
      /** Where the land ledger and the task sheets live (tests). */
      ledgerFile?: string;
      tasksDir?: string;
    };
  },
): Promise<{ receipts: string[]; pr?: number | null; head?: string | null; held?: string | null; close: () => Promise<void> }>;
