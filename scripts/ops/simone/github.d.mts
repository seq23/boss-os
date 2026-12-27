export function simoneMayRepair(repo: string): boolean;
export const WEST_PEEK_BODY: string;
export function bodyProblem(body: unknown): string | null;
export function simoneGitHub(
  call: { id: string; message?: { source?: string; tech?: unknown } },
  text: unknown,
  hasCredential: (text: string) => boolean,
  deps?: {
    run?: (command: string, args: string[], input?: string, cwd?: string) => Promise<string>;
    verified?: (repo: string) => void | Promise<void>;
    recheck?: () => boolean | Promise<boolean>;
    readings?: import("./public-draft.mjs").RunReadings | null;
    readDraft?: (draft: { title: string; added: string }) => Promise<string | null> | string | null;
    exec?: (command: string, args: string[]) => Promise<{ code: number; out: string }>;
    ledgerFile?: string;
    tasksDir?: string;
    readClass?: (pr: { title: string; body: string; diff: string }) => Promise<string | null> | string | null;
    readVerdict?: (pr: { title: string; body: string; diff: string }) => Promise<{ class: string; reads: string | null } | null> | { class: string; reads: string | null } | null;
  },
): Promise<{ ok: boolean; code?: string; receipt?: string; head?: string; evidence?: string; state?: string; status?: string; paths?: number }>;
export function landTechPr(call: { id: string; message?: { source?: string; tech?: unknown } }, pr: number, head: string | null, hasCredential: (text: string) => boolean,
  deps?: NonNullable<Parameters<typeof simoneGitHub>[3]>): Promise<string | null>;
export function readGitHub(args: string[]): Promise<string>;
export function repairCheckout(call: { id: string; message?: { source?: string; tech?: unknown } }, dir: string,
  execute?: (args: string[]) => Promise<{ stdout: string }>, readRepo?: (repo: string) => Promise<string>): Promise<{ head: string; earlier: boolean } | null>;
