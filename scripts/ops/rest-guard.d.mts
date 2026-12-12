export const REST_HOURS: number;
export const REST_SENDER: string;
export function restDir(): string;
export function holdFile(dir?: string): string;
export function toldFile(day: string, dir?: string): string;
export function restHoldActive(o?: { dir?: string; now?: number }): boolean;
export function restNote(hours: number): { subject: string; layout: { happened: string; details: string[] }; owner: { layout: string; why: string; act: null } };
export function restGuard(o: { now?: number; dir?: string; read?: (o: { sinceMs: number; untilMs?: number }) => Promise<{ at: number; text: string }[] | null>; send: (note: any) => Promise<{ ok: boolean; error?: string }>; dry?: boolean; log?: (s: string) => void }): Promise<{ code: number; hours: number | null; held: boolean; told: boolean }>;
export function main(argv?: string[]): Promise<number>;
