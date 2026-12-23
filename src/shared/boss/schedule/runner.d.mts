export declare const RUNNER_BASE_SECRETS: readonly string[];
export declare const RUNNER_OPTIONAL_SECRETS: readonly string[];
export declare const CONTAINER_EVENT_PREFIX: string;
export declare const RUNNER_MAX_TIMEOUT_MIN: number;
export declare const STATE_DIR_RE: RegExp;
export declare function isContainerEvent(event: unknown): boolean;
export declare function containerRows(manifest: unknown): Array<{ id: string; trigger: Record<string, unknown> }>;
export declare function runnerSecretNames(manifest: unknown): string[];
export declare function runnerStateDirs(manifest: unknown): string[];
export declare function runnerRowProblems(manifest: unknown): string[];
export declare function parseRetiredLaunchd(text: unknown): Array<{ label: string; jobId: string; jobIds: string[]; reason: string }>;
export declare function retiredSyncProblems(manifest: unknown, retiredText: unknown, installedLabels?: Iterable<string>): string[];
export declare function hasJobsRunnerBinding(rootWranglerToml: unknown, expectedService?: string): boolean;
export declare function runnerBindingProblems(manifest: unknown, rootWranglerToml: unknown, runnerWranglerToml?: unknown): string[];
export declare function runnerSpec(
  manifest: unknown, job: unknown, key: unknown, held: Record<string, unknown> | undefined,
): { stop: string } | { env: Record<string, string>; timeoutMin: number };
export declare const CLAIM_RUNNERS: readonly string[];
export declare const CLAIM_MARGIN_MIN: number;
export declare function dutyRunInvocations(text: unknown): Array<{ token: string; claim: string | null; onlyIfDue: boolean }>;
export declare function hasBackup(row: unknown): boolean;
export declare function claimTtlMinutes(manifest: unknown, dutyId: string): number;
export declare function backupPairProblems(manifest: unknown, installerText: unknown): string[];
