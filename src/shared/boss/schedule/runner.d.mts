export declare const RUNNER_BASE_SECRETS: readonly string[];
export declare const CONTAINER_EVENT_PREFIX: string;
export declare const RUNNER_MAX_TIMEOUT_MIN: number;
export declare function isContainerEvent(event: unknown): boolean;
export declare function containerRows(manifest: unknown): Array<{ id: string; trigger: Record<string, unknown> }>;
export declare function runnerSecretNames(manifest: unknown): string[];
export declare function runnerRowProblems(manifest: unknown): string[];
export declare function runnerSpec(
  manifest: unknown, job: unknown, key: unknown, held: Record<string, unknown> | undefined,
): { stop: string } | { env: Record<string, string>; timeoutMin: number };
