export function loadedLabels(out: string): Set<string>;
export function disabledLabels(out: string): Set<string>;
export function pausedList(text: string): Map<string, { until: string; why: string }>;
export function workerName(source: string): string | null;
export function buildReport(reads: {
  manifest: { rows: unknown[] };
  launchctlList: () => string;
  launchctlDisabled: () => string;
  readPaused: () => string;
  plistExists: (label: string) => boolean;
  readWrangler: (repo: string, file: string) => string;
  cloudflare: (name: string) => Promise<string[]>;
}): Promise<{
  launchd: { label: string; loaded: boolean; paused?: { until: string; why: string }; returns?: boolean }[];
  cloudflare: { repo: string; file: string; crons: string[] }[];
  error: string | null;
}>;
