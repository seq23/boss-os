export interface Mapping { secret_names: string[]; optional_secret_names?: string[] }
export interface Profile { bindings: Set<string>; vars: Set<string> }
export interface Repo { local: Profile; production: Profile; declared: string[]; mapping: Mapping }
export const SET_ON_THE_WORKER: Readonly<Record<string, string>>;
export const UNSET_ON_PURPOSE: Readonly<Record<string, string>>;
export function interfaceNames(source: string, name: string): string[];
export function profile(config: object): Profile;
export function requiredSecrets(mapping: Mapping): string[];
export function repoProblems(repo: Repo): string[];
export function liveProblems(options: { held: Set<string>; mapping: Mapping }): string[];
export function readRepo(root?: string): Repo;
