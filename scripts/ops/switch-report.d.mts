export function loadedLabels(out: string): Set<string>;
export function disabledLabels(out: string): Set<string>;
export function pausedList(text: string): Map<string, { until: string; why: string }>;
export function workerNames(raw: unknown): string[];
export function buildReport(reads: {
  manifest: { rows: unknown[] };
  launchctlList: () => string;
  launchctlDisabled: () => string;
  readPaused: () => string;
  plistExists: (label: string) => boolean;
  readWrangler: (repo: string, file: string) => unknown;
  workers: () => Promise<string[]>;
  cloudflare: (name: string) => Promise<string[]>;
}): Promise<{
  launchd: { label: string; loaded: boolean; paused?: { until: string; why: string }; returns?: boolean }[];
  cloudflare: { repo: string; file: string; crons: string[]; missing?: boolean }[];
  error: string | null;
  cloudflare_error: string | null;
}>;
export function scheduleWorkflows(rows: unknown[]): Set<string>;
export function knownWorkflows(rows: unknown[]): Set<string>;
type Gh = {
  state(id: string): string | Promise<string>;
  disable(id: string): unknown;
  enable(id: string): unknown;
  liveRuns(id: string): number[] | Promise<number[]>;
  cancel(id: string, run: number): unknown;
};
type WorkflowRecord = { has(id: string): boolean; add(id: string): void; remove(id: string): void };
export function applyWorkflows(input: { work?: { off?: string[]; restore?: string[] }; known: Set<string>; gh: Gh; record: WorkflowRecord }): Promise<{ changed: number; failed: string[] }>;
export function ghFor(run: (args: string[]) => string): Gh;
export function workflowRecord(path: string): WorkflowRecord;
export function applyPlan(input: {
  work: { off?: { label: string; holders?: string[] }[]; restore?: string[] };
  paused: Map<string, { until: string; why: string }>;
  loaded: Set<string>;
  manifestLabels: string[];
  today?: string;
}): { commands: { label: string; args: string[] }[]; skipped: { label: string; why: string }[] };
export function switchesOwed(manifest: { rows: unknown[] }): number;
export function main(opts?: { argv?: string[]; reads?: any }): Promise<void>;
