import type { LaidOutEmail } from "../../src/shared/boss/mail/plain.mjs";

type Mail = Partial<LaidOutEmail> & { to?: string; subject: string };
export const BRIEFING_URL: string;
export const EMAIL_HTML_BUDGET: number;
export const BRIEF_TEXT_BUDGET: number;
export const BRIEF_NOT_BEFORE_MINUTE: number;
export const NO_BRIEF_LATEST_MINUTE: number;
export const LAST_TICK_MINUTE: number;
export function briefingReady(briefing: unknown, today: string): boolean;
export function briefingSourceUrl(briefing: unknown): (n: number) => string;
export function briefingFull(briefing: unknown): { key: string; heading: string; lines: unknown[] }[];
export function composeDailyBrief(briefing: unknown, day: string, opts?: { to?: string }): { msg: Mail & { owner: { sections: unknown[] } }; bytes: number; chars: number };
export function composeNoBrief(why: string, day: string, minute: number, opts?: { to?: string }): Mail;
export function composeHeldBrief(day: string, opts?: { to?: string }): Mail;
export function noBriefWhy(briefing: unknown, unavailable: string | null): string;
export function briefDecision(briefing: unknown, now: number, opts?: { day?: string; unavailable?: string | null }): "report" | "none" | "wait" | "unread";
export function sendOnce(msg: Mail, key: string, fetchImpl?: typeof fetch): Promise<{ ok: boolean; held?: boolean; elsewhere?: boolean; error?: string }>;
export function mailTheBriefing(args: {
  openApi: () => Promise<{ get: (path: string) => Promise<unknown> }>;
  dir: string;
  now?: number;
  fetchImpl?: typeof fetch;
  unavailableReason?: (briefing: unknown) => "paused" | "quota" | null;
}): Promise<{ did: string; stop?: string }>;
