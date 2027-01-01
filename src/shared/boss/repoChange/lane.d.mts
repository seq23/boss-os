/** Types for the repo-change lane. See lane.mjs for why every constant lives there. */

export const TASK_KIND: "repo_change";
export const EXECUTOR_SCRIPT: "repo-change.sh";
export const REPO_CHANGE_SEAT: "emp_repo";
export const MAC_LANE: { kind: string; executor: string; runner: string; prompt: string; route: string; seat: string };
export const PHASES: readonly string[];
export const RUNNABLE_PHASES: readonly ("plan" | "build" | "preview" | "land")[];
export const PHASE_MODELS: { plan: string; build: string; land: string };
export const PHASE_MAX_TURNS: { plan: number; build: number; land: number };
export const PHASE_TIMEOUT_MIN: { plan: number; build: number; land: number };
/** Reworks a failed post-land step gets before the owner is written to. One number for the Worker and the Mac runner. */
export const MAX_REWORKS: number;
export const NOT_TESTED_RC: number;
export function postLandExit(rc: unknown): number | null;
export function postLandVerdict(rc: unknown): "passed" | "not_tested" | "failed";
export function liveCheckRecorded(liveProof: unknown): boolean;
export const MAX_NOT_TESTED: number;
export function proofGivenUp(row: RepoChangeRowLike | null | undefined): boolean;
export function proofRecheckDelayMs(timesNotTested: number): number;
export const CLAIM_LEASE_MS: number;
export const ASK_POLICY: { ask: readonly string[]; decide: readonly string[] };

export type RepoChangePhase = "plan" | "asking" | "build" | "preview" | "previewing" | "landing" | "land" | "done" | "failed";

export interface RepoChangeParse {
  repo: string | null;
  /** owner/name on GitHub — the grid owner for a grid repo, the address she wrote for a registered one. */
  github_repo: string | null;
  /** True when the repo is not on the grid and registered from her GitHub address (R24). */
  registered: boolean;
  property: string | null;
  drive_folder: string | null;
  drive_url: string | null;
  instruction: string;
  pre_approved_phrase: string | null;
  force_phrase: string | null;
}
export interface RepoChangeExcluded {
  excluded: { repo: string; why: string };
}

export interface RepoChangeRowLike {
  phase?: string | null;
  plan_text?: string | null;
  answered_at?: number | null;
  answers_text?: string | null;
  pr_url?: string | null;
  pr_number?: number | null;
  checks_green_at?: number | null;
  claimed_at?: number | null;
  publish_ready?: number | null;
  preview_forced?: number | null;
  preview_sent_at?: number | null;
  land_approved_at?: number | null;
  land_approval_text?: string | null;
  forced_by?: string | null;
  forced_at?: number | null;
}

export interface GuardVerdict { ok: boolean; why: string }

export const PRE_APPROVAL_PHRASES: readonly string[];
export function preApprovalIn(text: string | null | undefined): string | null;
export function forcePhraseIn(text: string | null | undefined): string | null;
export function changeToken(id: string): string;
export function tokenIn(text: string | null | undefined): string | null;
export function driveFolderIn(text: string | null | undefined): { id: string; url: string } | null;
export function gridRepoNames(): string[];
export function repoIn(text: string | null | undefined): string | null;
export function excludedRepoIn(text: string | null | undefined): { repo: string; why: string } | null;
export function registeredRepoIn(text: string | null | undefined): { repo: string; github_repo: string } | null;
export const REGISTERED_REPOS: readonly { readonly name: string; readonly github_repo: string; readonly since: string }[];
export function registeredByNameIn(text: string | null | undefined): { repo: string; github_repo: string } | null;
export function repoNamedIn(text: string | null | undefined): { repo: string; github_repo: string } | null;
export type RepairTarget = { repo: string; github_repo: string } | RepoChangeExcluded;
/** The repository a repair declared in `input.repair_target`, or null. */
export function repairTargetOf(input: unknown): RepairTarget | null;
export function repairTargetFor(failed?: { error?: string | null; githubRepo?: string | null }): string;
export function failedRepairTarget(task: unknown): string;
export function parseRepoChange(text: string | null | undefined, opts?: { buildAsk?: boolean; target?: RepairTarget | null }): RepoChangeParse | RepoChangeExcluded | null;
export const SYSTEM_REPO: Readonly<{ name: string; github_repo: string }>;
/** A high-risk system repair read as a repo change: a `~/GitHub/<name>` checkout, else Boss OS's own. */
export function systemRepoChange(text: string | null | undefined): RepoChangeParse | RepoChangeExcluded | null;
export const APPROVAL_WORDS: readonly string[];
export const HOLD_PREFIXES: readonly string[];
export const APPROVED_DEFAULTS_TEXT: string;
export const PREVIEW_WORDS: readonly string[];
export const PREVIEW_DEFAULTS_TEXT: string;
export function herWords(text: string | null | undefined): string;
import type { ReplyMode } from "../intake/intents.mjs";
export type { ReplyMode };
export function readReply(text: string | null | undefined, read?: ReplyMode | null): { mode: ReplyMode | "empty"; text: string; by: "FIRST_READ" | "KEYWORD" };
export const FORCE_WORDS: readonly string[];
export const FORCED_TEXT: string;
export function isForced(row: RepoChangeRowLike | null | undefined): boolean;
export function needsPreview(row: RepoChangeRowLike | null | undefined): boolean;
export function previewApproved(row: RepoChangeRowLike | null | undefined): boolean;
export function canPreview(row: RepoChangeRowLike | null | undefined): GuardVerdict;
export function canEnterBuild(row: RepoChangeRowLike | null | undefined): GuardVerdict;
export function canLand(row: RepoChangeRowLike | null | undefined, now?: number): GuardVerdict;
export function claimablePhase(row: RepoChangeRowLike | null | undefined): "plan" | "build" | "preview" | "land" | null;
export function claimIsLive(row: RepoChangeRowLike | null | undefined, now?: number): boolean;
export const REPAIR_KINDS: readonly string[];
export const REPAIR_ANSWER_TEXT: string;
export const REPAIR_APPROVED_BY: string;
export function repairOriginOf(input: unknown): { origin: "owner" | "repair"; repair_kind: string | null };
export const SYSTEM_ORIGINS: Readonly<Record<string, string>>;
export function reworkKind(row: { rework_count?: number | null; pr_url?: string | null } | null | undefined): "checks_red" | "post_land" | null;
export function redChecksAction(row: { rework_count?: number | null; origin?: string | null } | null | undefined): "rework" | "record" | "email";
export function isRepair(row: { origin?: string | null } | null | undefined): boolean;
export function planWaitsForOwner(row: { origin?: string | null; pre_approved_phrase?: string | null; pre_approved_by?: string | null } | null | undefined): boolean;
export function loopIdOfTask(taskInput: unknown): string | null;
export function openLoopRepairStale(
  row: { origin?: string | null; repair_kind?: string | null; pr_url?: string | null } | null | undefined,
  taskInput: unknown,
  loop: { status?: string | null; section?: string | null; next_date?: string | null; title?: string | null; closed_reason?: string | null } | null | undefined,
  today: string,
): { why: string } | null;
export function namesPostLandStep(text: string | null | undefined): boolean;

export function anchoredReading(read: ReplyMode, words: string): ReplyMode;
