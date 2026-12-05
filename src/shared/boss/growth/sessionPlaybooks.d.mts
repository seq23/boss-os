export interface SessionPlaybook { label: string; held: boolean; text: string }
export function playbookText(card: { key: string; label: string; fields: { label: string; text: string }[]; missing?: string[]; notes?: string[] }): string;
export function homeBrains(map?: unknown): string[];
export function sessionPlaybooks(reads: Record<string, { md?: string; error?: string }>, map?: unknown, screen?: (text: string) => string | null): { playbooks: Record<string, SessionPlaybook>; stops: string[] };
export interface FoldedSignal { label: string; duty: string; line: string | null; why: string | null }
export function foldedSignals(row: { day?: string; body?: string; error?: string } | null, today: string, screen?: (text: string) => string | null): Record<string, FoldedSignal>;
