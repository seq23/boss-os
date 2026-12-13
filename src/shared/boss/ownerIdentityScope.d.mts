export interface EmployeeSeat {
  id: string;
  lane: string;
  name: string;
  role: string;
  status: "active" | "retired";
}

export interface ReplayedSeats {
  active: EmployeeSeat[];
  retired: EmployeeSeat[];
}

export function canonicalBusinessKey(k: string): string;
export function replayEmployeeSeats(migrationSqls: string[]): ReplayedSeats;
export function businessEntries(businessMap: any): Array<Record<string, any>>;

export function ownerAndRoleProblems(ctx: {
  businessMap: any;
  roster?: ReadonlyArray<any>;
  seats: ReplayedSeats;
}): string[];

export function companyNameProblems(ctx: {
  businessMap: any;
  repos?: any;
  schedule?: any;
  scorecard?: any;
  emailMap?: any;
  roster?: ReadonlyArray<any>;
  divine9Goals?: ReadonlyArray<any>;
  readiness?: any;
}): string[];

export function accountRecordProblems(ctx: {
  businessMap: any;
  repos: any;
  accounts: any;
  accountsPlan?: any;
}): string[];

export function repoScopeConfigProblems(ctx: {
  businessMap: any;
  repos: any;
  herRepos: ReadonlyArray<string>;
  repoBusiness: Record<string, ReadonlyArray<string>>;
  simoneRepos: ReadonlyArray<string>;
  gridRepos: ReadonlyArray<string>;
  registeredRepos?: ReadonlyArray<string>;
  isExcluded?: (repo: string) => boolean;
  noAutoFixRepos?: ReadonlyArray<string>;
}): string[];

export function checkTaskRepoScope(
  task: { owner: string; repo: string; business?: string | null; title?: string | null },
  ctx: {
    businessMap: any;
    repos: any;
    seats: ReplayedSeats;
    herRepos: ReadonlyArray<string>;
    repoBusiness: Record<string, ReadonlyArray<string>>;
    simoneRepos: ReadonlyArray<string>;
    isExcluded?: (repo: string) => boolean;
    noAutoFixRepos?: ReadonlyArray<string>;
  },
): { ok: boolean; problems: string[] };

export function ownerProjectLabels(ctx: { businessMap: any; readiness?: any }): Set<string>;
export function checkProjectLabel(
  label: string,
  ownerLabels: Set<string>,
  opts?: { key?: string | null; never?: ReadonlyArray<string> },
): string | null;

export function projectLabelProblems(ctx: {
  businessMap: any;
  readiness?: any;
  projects: ReadonlyArray<{ key?: string; name?: string; lane?: string }>;
  roster?: ReadonlyArray<{ key?: string; name?: string }>;
  divine9Goals?: ReadonlyArray<{ id?: string; name?: string }>;
}): string[];
