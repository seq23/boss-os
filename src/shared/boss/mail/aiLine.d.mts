export type SendApproval = "none" | "partner" | "typed";
export const AI_LINE_STYLE: string;
export function aiLineFor(business: string, agent?: string | null): string;
export function endsWithAiLine(text: string): boolean;
export function takeAiLine(text: string | null | undefined): { rest: string; line: string | null };
export function placeAiLine(text: string, fallback?: string | null): string;
export function htmlWithAiLine(html: string, line: string): string;
export function htmlLines(html: string): string;
export function aiLineProblem(input: { text: string; html?: string | null; approval: SendApproval | undefined }): string | null;
