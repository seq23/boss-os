export const DRIVE_METADATA: string;
export function driveAddress(o: { fetchImpl?: typeof fetch; access: string }): Promise<string>;
export function driveToken(o?: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch }): Promise<string>;
export function runDriveGrant(o?: { env?: Record<string, string | undefined>; fetchImpl?: typeof fetch; openBrowser?: (url: string) => Promise<void>; save?: (map: Record<string, string>) => Promise<void>; say?: (line: string) => void; timeoutMs?: number }): Promise<{ saved: string[] }>;
