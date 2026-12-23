export declare const UNREAD_SAID: number;
export declare const SURGE_QUIET_DAYS: number;
export declare const HISTORY_DAYS: number;
export declare function emptyState(): any;
export declare function readable(state: any, series: Record<string, any>): Record<string, any>;
export declare function advance(prior: any, series: Record<string, any>, today: string, opts?: { pages?: Record<string, any>; listed?: Record<string, number | null>; t?: any }): any;
export declare function surgeDays(byDate: Record<string, number> | null | undefined, from: string, to: string, t?: any): { day: string; from: number; to: number }[];
