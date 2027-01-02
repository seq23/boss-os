export interface ServiceCost {
  service_id: string; amount_cents: number; every: "month" | "year" | "usage" | "once" | "free"; proof: "receipt" | "stated";
  charged_on: string | null; renews_on: string | null; note: string | null; source: string | null; checked_on: string;
}
export declare const EVERY: readonly string[];
export declare const PROOF: readonly string[];
export declare function costProblems(rows: unknown, ids: Set<string>): string[];
export declare function money(cents: number): string;
export declare function costShort(rows: ServiceCost[]): string;
export declare function costWords(row: ServiceCost, today: string): string;
export declare function costSummary(rows: ServiceCost[], total: number): string;
