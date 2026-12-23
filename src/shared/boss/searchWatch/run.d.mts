export declare const UNREAD_STOP: number;
export declare function partlyRead(run: { notRead: string[]; judged: number }): boolean;
export declare const SURGE_QUIET_DAYS: number;
export declare const HISTORY_DAYS: number;
export declare function emptyState(): any;
export declare function readable(state: any, series: Record<string, any>): Record<string, any>;
export declare function advance(prior: any, series: Record<string, any>, today: string, opts?: { pages?: Record<string, any>; listed?: Record<string, number | null>; ours?: string[]; dropped?: string[]; t?: any }): any;
export declare function surgeDays(byDate: Record<string, number> | null | undefined, from: string, to: string, t?: any): { day: string; from: number; to: number }[];
