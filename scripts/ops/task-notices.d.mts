/** Types for task-notices.mjs. See that file. */
import type { LaidOutEmail } from "../../src/shared/boss/mail/plain.mjs";
export const STOPPED_STATES: Set<string>;
export function stillStopped(task: { status?: string } | null): boolean;
export function logHeldForSimone(data: { held_for_simone?: number } | null | undefined, log?: (line: string) => void): void;
export function mergeNotices<T extends { from_name: string; subject: string }>(items: T[]): Array<{ first: T; also: T[] }>;
export function stoppedEmail(notice: { from_name: string; subject: string; body: string; task_id?: string }, task?: { title?: string } | null): LaidOutEmail;
export function sendNotice(notice: unknown, opts?: { fetchImpl?: typeof fetch; to?: string; task?: unknown }): Promise<string | null>;
export function askOrResolve(notice: unknown, opts?: unknown): Promise<{ resolved: boolean; body: string | null; searched?: string; plain?: { body: string } }>;
export function researchDoneEmail(notice: { kind?: string; from_name?: string; task_id?: string; subject: string; body: string }, page: unknown, who?: string): { subject: string; text: string; html: string; refs: string[]; kind?: string } | null;
export const GATE_HOLD: string;
export function gateHoldOf(status: number, text: string): string | null;
export function isGateHold(error: unknown): boolean;
export const ON_PAGE: string;
export const WITH_SIMONE: string;
export const ALARM_KINDS: readonly string[];
export function alarmNoticeEmail(notice: { kind?: string; from_name?: string; subject?: string; body?: string; task_id?: string }): (LaidOutEmail & { layout?: string }) | null;
export function morningDayOf(notice: { kind?: string; task_id?: string }): string | null;
/** A pause notice whose announced resume time has passed, or whose task runs or is done: the reason it is not sent, else null. */
export function pauseOver(notice: Record<string, any>, detail: { task: Record<string, any> | null; events?: Array<Record<string, any>> } | null, now?: number): string | null;
export function noticeOwner(notice: Record<string, any>): { layout: string; why: string; ref: string | null; act?: string };
export function repairTask(task: { input?: unknown } | null | undefined): boolean;
export function plainStopWhy(why: unknown): string | null;
export function neverStarted(task: { error?: unknown } | null | undefined): boolean;
export function keptForRest(notice: { kind?: string }, o?: { active?: () => boolean }): boolean;
