import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

export function readBrokerageGoogle(path: unknown, recheck: () => boolean | Promise<boolean>, ctx?: {
  env: Record<string, string | undefined>;
  now: number;
  fetch: typeof fetch;
}): Promise<{ ok: boolean; code?: string; receipt?: string; evidence?: string }>;

export function listenForSimoneTools(
  path: string,
  call: { id: string; lease: number; message?: { context?: string; thread_jobs?: unknown[] } },
  api: (method: string, path: string, body: { id: string; lease: number; tool: string; task?: unknown }) => Promise<{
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
    /** Files read into the copy ledger at the start (default: her sandbox's allowRead roots). */
    readRoots?: string[];
    readDraft?: (draft: { title: string; added: string }) => Promise<string | null> | string | null;
    github?: {
      run?: (command: string, args: string[], input?: string, cwd?: string) => Promise<string>;
      verified?: (repo: string) => void | Promise<void>;
    };
  },
): Promise<{ receipts: string[]; close: () => Promise<void> }>;
