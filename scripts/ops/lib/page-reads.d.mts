export type Parts = { title: string; heading: string; body: string };
export type Got = { status: number; text: string; final: string; type: string; error?: string; robots?: string };
export type PageRead = { url: string; site: string; status: string; parts?: Parts; address?: string };
export function pageParts(html: string): Promise<{ engine: true; parts?: undefined; canonical?: undefined } | { engine?: undefined; canonical: string; parts: Parts }>;
export function getPage(url: string, o?: { timeout?: number; fetchImpl?: typeof fetch }): Promise<Got>;
export function readOne(url: string, site: string, get: (url: string) => Promise<Got>): Promise<PageRead>;
export function readPages(domains: string[], pending?: Record<string, { site: string }>, o?: { get?: (url: string) => Promise<Got>; deadline?: number; now?: () => number; lanes?: number }): Promise<{ reads: PageRead[]; notRead: string[]; late: number }>;
export function pageFacts(html: string, base: string): Promise<{ links: string[]; robots: string; canonical: string; published: string | null }>;
