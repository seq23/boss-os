/** Types for the plain email layout. See plain.mjs for the rules. */
export type DetailItem = string | { heading: string };
export interface Button { label: string; url: string }
export interface DecideItem { title: string; body?: string; details?: string[]; draft?: { heading?: string; text: string } | null; buttons?: Button[] }
export interface ProseRun { text: string; bold?: boolean; cite?: Array<{ n: number; url: string | null }> }
export interface EmailSection {
  title: string; note?: string | null; boxed?: boolean; tone?: "done" | "decide" | null; textLinks?: boolean;
  items?: Array<string | { text?: string; runs?: ProseRun[]; links?: Button[] }>;
  full?: { summary?: string; blocks: Array<{ heading?: string; lines: Array<string | { runs: ProseRun[] }> }> } | null;
  rows?: { columns: Array<{ key: string; label: string }>; data: Array<Record<string, unknown>> } | null;
  cards?: Array<DecideItem | string>;
  link?: Button | null;
  empty?: string | null;
}
export interface LaidOutEmail { subject: string; text: string; html: string; refs: string[]; kind: "plain" | "problem" | "morning" | "report"; problems: string[]; layout?: string; minimum?: import("./ownerLayout.mjs").OwnerMinimum }
export const ACRONYMS: Set<string>;
/** Phrases kept in capitals wherever she reads them; the cleaner and the subject gate both read it. */
export const KEPT_CAPITALS: readonly string[];
export const BARE_PR_RE: RegExp;
export const MAX_CLEAN_ROUNDS: number;
export const JARGON: Array<{ ban: RegExp; find: RegExp; plain: string | ((...a: string[]) => string); sample: string }>;
export const REF_RE: RegExp;
export const REF_CODE_RE: RegExp;
export function refCode(jobRef: unknown): string | null;
export const NOTHING_TO_DO: string;
export const DECIDE_HEADING: string;
export const NOTHING_TO_DECIDE: string;
export const PROBLEM_PARTS: { happened: string; did: string; status: string; lost: string };
export const MAX_TEXT_CHARS: number;
export const MORNING_MAX_TEXT_CHARS: number;
export const PROSE_MARK: string;
export function proseRuns(line: string, sourceUrl?: (n: number) => string | null): ProseRun[];
export function proseText(runs: ProseRun[]): string;
export const MAX_SUBJECT_CHARS: number;
export const MAX_DECIDE: number;
export function clockWords(h: string | number, m: string | number): string;
export function utcClockWords(h: string | number, m: string | number, now?: number): string;
export function cleanText(input: unknown, opts?: { prose?: boolean }): string;
export function quotedSentence(words: unknown): string;
export function proseProblems(seen: string): string[];
export function dedupeList(segment: string): string;
export function cleanSubject(input: unknown): string;
export function refsIn(text: unknown): string[];
export function linkLabel(url: string): string;
export function layoutEmail(input: {
  who: string; subject: string; happened: string; decide?: Array<DecideItem | string>; needs?: string[] | string;
  details?: DetailItem[]; sections?: EmailSection[]; refs?: string[]; footer?: string | null; footerLinks?: Button[]; postscript?: string | null; aiLine?: string | null; moreDecide?: string | null; maxDecide?: number; kind?: "plain" | "morning"; lead?: string | null; leadNotes?: string[]; detailsTitle?: string | null; detailsFirst?: boolean; decideTitle?: string | null;
}): LaidOutEmail;
export function layoutProblem(input: {
  who: string; subject: string; happened: string; did: string; status?: string; done?: boolean; decide?: Array<DecideItem | string>; refs?: string[]; happenedLabel?: string; lead?: string | null; lost?: string | null;
}): LaidOutEmail;
export function fromLegacy(input: { who: string; subject: string; text: string; refs?: string[] }): LaidOutEmail;
export function legacyParts(input: { who: string; subject: string; text: string; refs?: string[] }): { who: string; subject: string; happened: string; needs: string[]; details: DetailItem[]; refs: string[] };
export function visibleText(input: { subject?: string; text?: string; html?: string | null }, opts?: { prose?: "keep" | "drop" | "only" }): string;
export function linksIn(input: { text?: string; html?: string | null }): string[];
export function plainProblems(input: { subject?: string; text?: string; html?: string | null; kind?: string | null; layout?: string | null }): string[];
export function simplifyForOwner(input: { subject?: string; text?: string; html?: string | null; kind?: string | null }): { subject: string; text: string; html: string; kind: string | null; details: string[] };
export function lineProblems(line: unknown): string[];
export function gmailSearchLink(subject: string): string;
export function toYou(text: unknown): string;
