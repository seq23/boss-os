/** Types for the where-things-live map's pure parts. See where.mjs. */
export interface WhereNeeds { paths: string[]; programs: string[]; npmScripts: string[] }
export interface WhereLook { exists(path: string): boolean; onPath(program: string): boolean; npmScripts: Set<string> }
export function expandHome(p: string, home: string): string;
export function codeSpans(text: string): string[];
export function needsOf(span: string): WhereNeeds;
export function manifestProblems(map: any): string[];
export function machineProblems(map: any, look: WhereLook, home: string): { checked: number; problems: string[] };
export function readmeText(map: any, counts: Record<string, number | null>, day: string): string;
export function runbookRows(map: any): string[][];
export function homeRows(map: any): string[][];
