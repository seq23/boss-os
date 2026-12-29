export const ENGINES: readonly string[];
export const LANES: readonly string[];
export const NEXT_LANE: Readonly<Record<string, string | null>>;
export const MAX_FIX_ATTEMPTS: number;
export const WEEK_MAX_AGE_DAYS: number;
export const MIN_COMPLETED_SHARE: number;
export const MAX_PROMPTS: number;
export const OVER_PLAN_CREDITS: number;
export const STOPS: Readonly<Record<string, string>>;
export const AI_SITES: Readonly<Record<string, { business: string; repo: string; loop: boolean; configFile?: string }>>;
export const AI_CAPABILITIES: Readonly<Record<string, readonly { id: string; label: string }[]>>;
export const NO_LOOP_NOTE: string;
export const ENGINE_LABEL: Readonly<Record<string, string>>;
export function isoWeek(ms: number): string;
export const RUN_DAY_UTC: number;
export const RUN_HOUR_UTC: number;
export function expectedWeek(now: number): string;
export function domainOf(s: unknown): string | null;
export function pageOnHost(url: unknown, host: string, prefix?: string | null): boolean;
export function prefixOk(p: unknown): boolean;
export function missId(host: string, prompt: string): Promise<string>;
export interface AiMissIn {
  prompt_id: string; prompt: string; lane: string | null; why: string | null;
  page_url: string | null; fit_url: string | null; source_domain: string | null; channel: string | null; draft: string | null;
  engines_missed: string[]; rivals: string[]; cited_sources: string[];
}
export interface AiObs { prompt_id: string; prompt: string; engine: string; obs_id: string; status: string; mentioned: boolean | null; cited: boolean | null; rivals: string[]; sources: string[];
  answer_read: boolean; recommended: boolean | null; wrong_facts: { claim: string; fact: string }[] | null; capability: string | null }
export interface AiWrongFact { prompt_id: string; engine: string; prompt: string; claims: { claim: string; fact: string }[]; lane: string; source_domain: string | null; page_url: string | null; why: string | null }
export interface AiCapability { id: string; label: string; prompts: number; answered: number; mentioned: number; recommended: number; cited: number; rec_unread: number }
export interface AiRewrite { prompt_id: string; prompt: string; rewrite: string; queries: string[] }
export type SiteRead =
  | { status: "read"; week: string; run_id: string; run_at: number; prompts: number; answered: number; cited: number; mentioned: number; recommended: number;
      engines: Record<string, { answered: number; mentioned: number; cited: number; recommended: number; rec_unread: number }>; obs: AiObs[]; misses: AiMissIn[]; notes: string[];
      rec_unread: number; facts_checked: boolean; wrong: AiWrongFact[]; capabilities: AiCapability[]; untagged: number; rewrites: AiRewrite[] | null }
  | { status: "not_read"; stop: string; why: string; week?: string };
export function readSite(block: unknown, opts: { host: string; now?: number; prefix?: string | null; pages?: { engine: Set<string>; all: Set<string> } | null; facts?: string[] | null }): SiteRead;
export function extrasOf(r: Extract<SiteRead, { status: "read" }>): Record<string, unknown>;
export function creditsProblem(before: number, after: number): string | null;
export function planProblem(perSite: Record<string, number | null>, priceable?: string[]): { total: number | null; priced: string[]; unpriced: string[]; stop: string | null };
export function aiCard(reads: any[], now?: number): any;
export const OPENSEO_TOOL_RE: RegExp;
export function openseoReached(stream: string): boolean;
export function sessionTranscript(stream: string): { lines: string; final: string; raw: string; openseo: boolean };
