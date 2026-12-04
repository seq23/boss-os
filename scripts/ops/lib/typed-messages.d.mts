export interface TypedMessage { at: number; text: string }
export const PROJECTS_ROOT: string;
export function contentText(content: unknown): string;
export function isTypedMessage(rec: any): boolean;
export function transcriptsSince(root: string, sinceMs: number): string[] | null;
export function readTypedMessages(opts?: { root?: string; sinceMs: number; untilMs?: number }): Promise<TypedMessage[] | null>;
export function localDay(at: number, tz?: string): string;
export function activeHours(messages: TypedMessage[], day: string, tz?: string): number;
export function perDay(messages: TypedMessage[], tz?: string): Record<string, number>;
