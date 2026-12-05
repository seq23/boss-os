export interface KitEntry {
  key: string; name: string; brain: string;
  owner: { seat: string; name: string; title: string };
  grid?: string[];
  scorecard?: { rows?: string[]; newRow?: Record<string, any> & { id: string } };
  never?: string;
}
export interface Kit {
  key: string; owner: { seat: string; name: string; title: string }; seat: string; brain: string;
  loop: { duty: string; script: string; signals: Array<{ kind: string; domain?: string; row?: string }> };
  scorecard: string[]; playbook: string;
}
export function seatOf(entry: { owner?: { seat?: string } }): string;
export const GROWTH_OWNER: { readonly seat: string; readonly name: string; readonly title: string };
export function teamFromBrain(md: string | null | undefined): string[] | null;
export function ownersOffTeam(roster: readonly KitEntry[], team: readonly string[] | null): string[];
export function loopDutyOf(entry: { key: string }): string;
export function loopScriptOf(entry: { key: string }): string;
export const PLAYBOOK_DIR: string;
export const MONEY_WORDS: RegExp;
export const ROSTER: readonly KitEntry[];
export function scorecardIds(entry: KitEntry): string[];
export function scorecardRowFor(entry: KitEntry, start?: string): Record<string, any> | null;
export function kitFor(entry: KitEntry, gridSites?: any[]): Kit;
export function businessKit(roster?: readonly KitEntry[], gridSites?: any[]): Kit[];
export function kitProblems(roster: readonly KitEntry[], env: { brainSlugs?: readonly string[]; scorecardRows?: any[]; gridSites?: any[]; fileExists?: (p: string) => boolean; team?: Array<{ id: string; name: string }>; duties?: Array<{ id: string; owner: string; localJob: string | null }> }): string[];
export function syncScorecard<M extends { rows: any[] }>(manifest: M, roster?: readonly KitEntry[], start?: string): M;
export function playbookStub(entry: KitEntry): string;
