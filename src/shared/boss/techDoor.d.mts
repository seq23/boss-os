export function techToolAllowed(repo: string, tool: string, task: unknown): boolean;
export const TECH_NOT_HERS: string;
export function techHeld(files: { filename?: string; previous_filename?: string; status?: string }[]): string[];
