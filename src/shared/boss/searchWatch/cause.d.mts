export const CAUSE: any;
export function host(url: string): string;
export function robotsBlocks(text: string): boolean;
export function readPage(html: string, headers?: Record<string, string>): { noindex: boolean; canonical: string | null };
export function faults(domain: string, ev: any, c?: any): string[];
export function classify(domain: string, ev: any, c?: any): { kind: string; words: string; unchecked: string[]; short: string | null; seen: string | null };
