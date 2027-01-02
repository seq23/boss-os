export const MAX_CLASS_DIFF: number;
export const REVIEW_CLASSES: string[];
export type ChangedFile = { path: string; status: string };
export type Verdict = { class: string; reads: string | null };
type Refusal = { ok: false; code: string; why: string };
export function declaredClass(body: unknown): string | null;
export function bodyStop(pr: { labels?: Array<{ name?: string }>; body: unknown }): Refusal | null;
export function neverNone(files: ChangedFile[], diff: unknown): string | null;
export function readsLine(reads: unknown): string | null;
export function readVerdict(pr: { title?: string; body?: unknown; diff: string }, run?: unknown): Verdict | null;
export function readClass(pr: { title?: string; body?: unknown; diff: string }, run?: unknown): string | null;
export function judgeDiff(
  pr: { repo: string; title?: string; body?: unknown; files: ChangedFile[] | null; diff: string },
  deps?: { verdictOf?: (pr: { title: string; body: unknown; diff: string }) => Promise<Verdict | null> | Verdict | null },
): Promise<{ ok: true; reads: string } | Refusal>;
export function changedFiles(nameStatus: unknown): ChangedFile[] | null;
export function isCodeTest(path: string): boolean;
export function changesTheLander(path: string, repo: unknown): boolean;
