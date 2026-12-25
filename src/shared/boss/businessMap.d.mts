export type MapStatus = "live" | "paused" | "parked" | "off";
export interface MapEntry {
  key: string; label: string; kind: "business" | "unit" | "agent" | "switch"; status: MapStatus;
  until?: string | null; trigger?: string; aliases?: string[]; askEvery?: string; parent?: string;
  ruling?: { brain: string; date: string; words: string };
  [k: string]: unknown;
}
export const BUSINESS_MAP: any;
export function mapEntries(map?: any): MapEntry[];
export function findEntry(name: string, map?: any): MapEntry | null;
export function dayWords(day: string): string;
export function reasonOf(e: MapEntry | null): string;
export function brokeragePauseLine(map?: any): string | null;
export function pausedReason(key: string, map?: any): string | null;
export function statusOf(key: string, map?: any): MapStatus | "unknown";
export function mapDecisionSettled(key: unknown, today: string, map?: any): boolean;
export function mapLinesFor(today: string, map?: any): Array<{ key: string; text: string }>;
export function isPausedBusiness(business: string | null | undefined, map?: unknown): boolean;
export function isPausedRow(row: any, map?: unknown): boolean;
export function pausedBy(kind: "rows" | "scorecard" | "decide" | "outreach", id: string, map?: any): { key: string; label: string; status: MapStatus; line: string } | null;
