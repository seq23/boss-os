export function chiefSignoff(pr: {
  head: string;
  branch: string;
  messages: string[];
  paths: string[];
  body?: string;
  comments?: string[];
}): string | null;
export const SIGNOFF_NEEDS: Readonly<Record<string, string>>;
export function protectedChiefPath(path: string): boolean;
export function simoneProtectedPath(path: string, repo: string, root?: string): boolean;
export function guardClosure(root?: string): Set<string>;
export const VERDICT_CONTEXT: string;
export function verdictStatus(reason: string | null): { state: "success" | "failure"; context: string; description: string };
