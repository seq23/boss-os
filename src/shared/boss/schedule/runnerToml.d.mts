export declare function readToml(tomlText: unknown): { doc?: Record<string, unknown>; error?: string };
export declare function parseRunnerWorkerName(tomlText: unknown): string | null;
export declare function parseRunnerVar(tomlText: unknown, varName: string): string | null;
export declare function hasJobsRunnerBinding(rootWranglerToml: unknown, expectedService?: string): boolean;
export declare function runnerBindingProblems(manifest: unknown, rootWranglerToml: unknown, runnerWranglerToml?: unknown): string[];
