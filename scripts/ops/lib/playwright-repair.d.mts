export const MISSING_BROWSER: RegExp;
export function installBrowser(): boolean;
export function launchRepaired<T>(chromium: { launch(options?: unknown): Promise<T> }, options?: unknown, opts?: { install?: () => boolean; log?: (s: string) => void }): Promise<T>;
