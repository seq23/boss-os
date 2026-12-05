export interface AccountRow { account: string; where: string; posts: string; keeps: string; channels: string[]; businesses: string[]; cites: string[] }
export interface Block { text: string; cites: string[] }
export interface AccountsPlan {
  decided: string; planKey: string; brains: string[]; fullPlan: string; words: string;
  active: AccountRow[]; quiet: Block; notOnSocial: Block; rules: Block; handles: string[]; personalHandles: number;
}
export const ACCOUNTS_PLAN: AccountsPlan;
export function planCites(plan?: AccountsPlan): string[];
export function planLine(md: string | null | undefined, plan?: AccountsPlan): string | null;
export function lineProblems(line: string, plan?: AccountsPlan): string[];
export function checkAccountsPlan(readBrain: (slug: string) => string | null, plan?: AccountsPlan): { verdict: "PASS" | "DRIFT" | "UNREAD"; read: number; lines: string[]; rows: number };
