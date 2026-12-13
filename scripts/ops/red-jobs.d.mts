/** Types for red-jobs.mjs. See that file. */
import type { PausedJobs } from "./lib/schedule.mjs";
export const IDLE_STOPS: readonly string[];
export const MAX_LISTED: number;
export type RedLog = { path: string; mtime: number; tail: string };
export type RedJob = { label: string; status: number | "duty"; kind: "broken" | "stopped" | "idle"; code: string | null; text: string; detail: string; log: string | null; name: string };
export function redRows(text: string): { label: string; status: number }[];
export function lastStop(tail: string): { code: string; line: string } | null;
export function scrub(text: string): string;
export function classify(job: { label: string; status: number; logs: RedLog[] }, name?: string): RedJob;
export function jobNames(manifest: any): Map<string, string>;
export function stopSentence(line: string): string;
export function sectionLines(jobs: RedJob[]): { lines: { text: string; links: never[]; job?: string; code?: string | null; exit?: number | "duty"; detail?: string; log?: string | null }[]; broken: number; stopped: number; idle: number };
export function logsFor(label: string, opts?: { home?: string; plistJson?: (p: string) => any }): RedLog[];
export const DUTY_WINDOW_MS: number;
export type DutyRun = { local_job?: string; duty_id?: string | null; name?: string | null; outcome: string; finished_at: number; reason?: string | null };
export function dutyFailures(localJobs: unknown, opts?: { now?: number; manifest?: any; macRed?: Set<string>; held?: PausedJobs }): RedJob[];
export function main(deps?: { list?: () => string; logs?: (label: string) => RedLog[]; duties?: () => Promise<unknown> | unknown; manifest?: () => any; paused?: () => PausedJobs | null; now?: number; write?: (section: string, data: any) => void; log?: (s: string) => void; err?: (s: string) => void }): Promise<number>;
