/** Types for the pure Decided for you rules. See decisions.mjs. */
export type Kind = "money" | "public" | "data" | "account" | "business-rule" | "hard-to-undo" | "her-taste";
export interface Decision {
  id: string; at: number; by: string; business: string; what: string; why: string; alternatives: string | null; undo: string;
  kind: Kind; link: string | null; source: "pr" | "cli" | "agent"; source_ref: string; status: "standing" | "changed" | "undone";
  her_answer: string | null; answered_at: number | null; created_at: number;
}
export type Answer = { answer: "keep" | "change" | "undo"; text: string | null };
export const KINDS: readonly Kind[];
export const KIND_WORDS: Readonly<Record<Kind, string>>;
export const STATUSES: readonly string[];
export const SOURCES: readonly string[];
export const ANSWERS: readonly string[];
export const PAGE_PATH: string;
export const ALL: string;
export const FUND_SLUG: string;
export const FUND_REFUSED: string;
export const SECTION: string;
export const MAX_EMAIL_LINES: number;
export function brainFor(business: string): string;
export function decisionProblems(b: unknown, opts?: { slugs?: readonly string[] }): string[];
export function cleanDecision(b: any, now?: number): Omit<Decision, "id" | "status" | "her_answer" | "answered_at" | "created_at">;
export function readAnswer(b: unknown): Answer | { problem: string };
export function herAnswerWords(a: Answer): string;
export function statusAfter(answer: string): Decision["status"];
export function dayWordsAt(at: number): string;
export function settledLine(d: Pick<Decision, "id" | "by" | "what" | "at">, a: Answer, now?: number): string;
export function alreadyWritten(sectionText: string | null | undefined, d: Pick<Decision, "id">): boolean;
export function withLine(sectionText: string | null | undefined, line: string, missing?: string): string;
export function loopFor(d: Pick<Decision, "id" | "what" | "undo" | "business">, a: Answer): { title: string; finish_line: string; next_step: string; owner: string; business: string };
export function groupByDay<T extends { at: number; id: string }>(rows: T[] | null | undefined): Array<{ day: string; words: string; rows: T[] }>;
export function morningSection(rows: Array<Pick<Decision, "id" | "at" | "by" | "what" | "kind">> | null | undefined, opts?: { origin?: string; failed?: boolean }): { title: string; lines: Array<{ key?: string; text: string; links?: Array<{ label: string; url: string }> }>; link: { label: string; url: string } };
export function simoneDecision(tool: string, result: any, args?: Record<string, any> | null): { what: string; kind: Kind; undo: string } | null;
export function simoneWhy(message: { source?: string; subject?: string; body?: string } | null | undefined): string;
export function noelleDecision(n: { label: string; what: string; where: string; link?: string | null; key: string; why?: unknown; business: string }): Record<string, any>;
