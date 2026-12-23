export function fetchPage(url: string, fetchImpl?: typeof fetch): Promise<any>;
export function losers(now: any[], before: any[], n?: number): string[];
export function gather(domain: string, fellOn: string, opts: { token: string; siteUrl: string; repo: string | null; githubToken?: string; today: string; fetchImpl?: typeof fetch }): Promise<any>;
