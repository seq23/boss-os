export declare const REPO_ROOT: string;
export declare const RUNNER_WRANGLER_REL: string;
export declare const SCHEDULE_REL: string;
export declare function parseRunnerWorkerName(tomlText: unknown): string | null;
export declare function parseRunnerVar(tomlText: unknown, varName: string): string | null;
export declare function planRunnerSync(opts: {
  manifest: unknown;
  secrets: Record<string, string | undefined>;
  tomlText: string;
  env?: Record<string, string | undefined>;
}): { error: string } | { workerName: string; configPath: string; names: string[]; noAgent: string[]; accountId: string; apiToken: string; error?: undefined };
export declare function syncRunnerSecrets(opts: {
  manifest?: unknown;
  secrets: Record<string, string | undefined>;
  tomlText?: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
  dryRun?: boolean;
  run?: (cmd: string, args: string[], opts: { cwd: string; input: string; encoding: string; env: Record<string, string | undefined>; stdio: string[] }) => { status: number | null; error?: { code?: string; message?: string }; stdout?: string; stderr?: string };
  log?: (line: string) => void;
}): { workerName: string; synced: string[]; planned: string[] };
