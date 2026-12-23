export const EASE_DAYS: number;
export const CONFIG: string;
export const ACTIONS: readonly string[];
export function applyHold(text: string, domain: string, change: { action: string; date: string; reason?: string }): { done: boolean; why: string; text?: string | null };
