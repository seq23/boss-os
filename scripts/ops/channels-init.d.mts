import type { InitEntry, Pick } from "../../src/shared/boss/growth/channelInit.mjs";
export function findPlaybook(key: string, read: (slug: string) => string | null, map?: unknown): { entry: InitEntry; home: string; md: string };
export function pickChannels(args: { entry: InitEntry; md: string; read: (slug: string) => string | null; ask: (input: Record<string, unknown>) => Promise<{ status: string; text?: string }> }): Promise<Pick>;
export function withLockedChannels(md: string, entry: { key?: string | null; label: string }, line: string): string;
export function withOverride(md: string, entry: { key?: string | null; label: string }, diff: { added: string[]; dropped: string[] }, words: string, day: string): string;
