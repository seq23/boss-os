export function techToolAllowed(repo: string, tool: string, task: unknown): boolean;
export const TECH_NOT_HERS: string;
export const TECH_HOLDS: Record<string, string> & { PROTECTED_PATH: string; TECH_HELD_FOR_PERSON: string; LAND_NEEDS_REVIEW: string };
export const SECOND_CHECKS: string[];
export const TECH_SECOND_CANNOT: Record<string, string>;
export function techHeld(files: { filename?: string; previous_filename?: string; status?: string }[]): string[];
