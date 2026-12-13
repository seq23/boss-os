/** Types for seat-env.mjs — see that file for the defect it closes. */
export function isSeatOverride(name: string): boolean;
export function seatEnv(source?: Record<string, string | undefined>): Record<string, string | undefined>;
export const PLAN_TOKEN_NAMES: readonly string[];
export function onMac(env?: Record<string, string | undefined>, platform?: string): boolean;
export function planToken(source?: Record<string, string | undefined>): string | null;
export function planSeatEnv(source?: Record<string, string | undefined>, o?: { mac?: boolean }): Record<string, string | undefined> | null;
export function seatAuth(source?: Record<string, string | undefined>, o?: { mac?: boolean }): "plan token" | "Mac login" | null;
export function seatLine(source?: Record<string, string | undefined>, o?: { mac?: boolean }): string;
