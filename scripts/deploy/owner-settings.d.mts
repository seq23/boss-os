type Place = "vault" | "worker" | "mail-fanout" | "cloud";
interface Ran { status: number | null; stdout: string }
type Run = (cmd: string, args: string[], input?: string) => Ran;
export interface SettingsCheck { lines: string[]; missing: { place: Place; name: string; problem: string; fix: string }[]; unread: string[] }
export const PLACES: Readonly<Record<Place, { label: string; fix: string; wrangler?: string[] }>>;
export function namesFor(place: string): string[];
export function namesIn(place: string, options?: { run?: Run; env?: object }): Set<string> | null;
export function checkSettings(options: { places: string[]; read: (place: string) => Set<string> | null; env?: object }): SettingsCheck;
export function stopWords(result: Pick<SettingsCheck, "missing" | "unread">): { code: number; text: string } | null;
export function pushSettings(options?: { env?: object; run?: Run; say?: (line: string) => void }): void;
