export const NOELLE_CONTROL_KEY: string;
export const CONTROL_STATES: readonly ["run", "paused", "stopped"];
export const DEFAULT_CONTROL: { state: string; redirect: string; caps: Record<string, number> };
export const REDIRECT_MAX: number;
export type NoelleControl = { state: "run" | "paused" | "stopped"; redirect: string; caps: Record<string, number>; by?: string; at?: number; unreadable?: boolean };
export function readControl(raw: string | null | undefined): NoelleControl;
export function switchStop(raw: string | null | undefined): "" | "NOELLE_SWITCH_MISSING" | "NOELLE_SWITCH_MALFORMED" | "NOELLE_PAUSED" | "NOELLE_STOPPED";
export function applyControl(current: string | null | undefined, change: unknown, by: string, now?: number): { value?: NoelleControl; error?: string };
