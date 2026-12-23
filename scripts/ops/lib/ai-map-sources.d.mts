/* eslint-disable @typescript-eslint/no-explicit-any */
export function wranglerAi(file: string, text: string | null): { file: string; accountPrefix: string | null } | null;
export function loadSources(root: string): any;
export function renderModel(src: any, opts?: { live?: any; now?: Date }): any;
export function searchLoopFacts(workflowTexts: string[], configText: string | null): any;
export function repoDir(name: string, home?: string): string | null;
export function readSiblings(m: any, opts?: { home?: string; root?: string; now?: Date }): Promise<any>;
export function macJobs(m: any, home?: string): Array<{ label: string; script: string }>;
