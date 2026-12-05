/** Types for email-plain.mjs. See that file. */
export const INBOX: Array<{ why: RegExp; e: { subject: string; text: string } }>;
export function morningSample(): unknown;
export function senderSamples(): unknown;
export function check(): { fails: string[]; examined: number };
export const COMMAND_CORPUS: string[];
export const LIVE_LINES: string[];
export function jargonShapes(jargon?: ReadonlyArray<{ ban: RegExp; sample: string }>): Array<{ ban: string; line: string }>;
export function cleanerProblems(line: string, opts?: { problems?: (s: string) => string[]; clean?: (s: string) => string }): string[];
export function sectionTexts(obj: unknown): string[];
export function liveSections(opts?: { dir?: string; now?: number }): Array<{ name: string; obj: unknown; unread?: boolean }> | null;
