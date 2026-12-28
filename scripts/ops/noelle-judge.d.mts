export type JudgeAnswer = { ok: boolean; code?: string; why?: string; reads?: string };
type Pull = { repo: string; number: number; head: string | undefined; title?: string; body?: unknown; labels?: Array<{ name?: string }> };
type Deps = { git?: (args: string[]) => string; map?: any; verdictOf?: (...args: any[]) => unknown };
export declare function noelleStop(repo: string, map?: any): JudgeAnswer | null;
export declare function judgeHead(pr: Pull, deps?: Deps): JudgeAnswer;
export declare function judgeInClone(pr: Pull, deps?: Deps): JudgeAnswer;
