export const MIN_TEXT: number;
export const PASSAGE: number;
export const SHOWN: number;
export function hostOf(url: string): string;
export function onSite(h: string, site: string): boolean;
export function notReadWhy(res: { status?: number; type?: string; error?: string } | undefined, text: string): string | null;
export function passageOf(text: string, needle: string): string | null;
export function findOnPage(page: { text: string; links: string[] }, site: string, names?: string[]): { kind: "linked" | "by_address" | "by_name" | "none"; passage?: string };
export function mentionLines(o: {
  day: string; found: { site: string; url: string; how: string; fresh?: boolean; rival?: boolean }[];
  unsure: number; pages: number; read: number; notRead: number; sitesNotRead: string[];
}): { text: string; links: { label: string; url: string }[] }[];
