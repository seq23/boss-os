export declare const STALE_SITEMAP_DAYS: number;
export declare const MANUAL: string;
export declare const PENALTY: string;
export declare const YOURS: string;
export declare function views(n: number | null | undefined): string;
export declare function shortDay(iso: string): string;
export declare function pauseWords(r: { done: boolean; why: string; also?: string[] }, site: string): string;
export declare function letsGo(action: string, r: { done: boolean; why: string }): boolean;
export declare function pauseShort(r: { done: boolean; why: string; also?: string[] }, site: string): string;
export declare function cardFor(site: string, repo: string, e: any, cause: { words: string; short?: string | null; seen?: string | null; kind?: string }): { title: string; prompt: string };
export declare function respond(run: any, prior: any, today: string, deps: {
  check: (site: string, opened: string) => Promise<any>;
  publish: (site: string, action: string) => Promise<{ done: boolean; why: string }>;
  card: (card: { title: string; prompt: string }) => Promise<unknown>;
  resubmit: (site: string, url: string) => Promise<{ ok: boolean }>;
  save: (state: any) => unknown;
  info?: (site: string) => { tell: boolean; act: boolean; repo: string | null };
}): Promise<{ state: any; lines: string[]; did: Record<string, number> }>;
