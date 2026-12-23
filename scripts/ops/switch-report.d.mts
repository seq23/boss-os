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
