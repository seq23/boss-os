export type SlipMemory = { version: number; sites: Record<string, { opened: string; from: number }> };
export function emptySlips(): SlipMemory;
export function readableSlips(raw: unknown): SlipMemory;
export function isSlipping(outcome: any): boolean;
export function feedSlips(o: { memory: unknown; siteResults: any[]; day: string; post: (body: any) => Promise<any>; info?: (domain: string) => any }): Promise<{ memory: SlipMemory; lines: string[]; did: { raised: number; closed: number; failed: number }; owners: Record<string, string> }>;
