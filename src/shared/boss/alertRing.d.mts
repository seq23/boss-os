export declare const BOSS_SEAT: "emp_chief";
export declare const GROWTH_SEAT: "emp_growth";
export declare const UNKNOWN_KIND: "unclassified";

export interface AlertKind {
  lane: "growth" | "worker" | "system";
  urgency: "urgent" | "site" | "normal" | "record";
  what: string;
  uncapped: boolean;
}

export declare const ALERT_KINDS: Readonly<Record<string, Readonly<AlertKind>>>;
export declare function alertKind(name: unknown): string;
export declare const SENDER_CAP: number;
export declare const NOT_ALERTS: readonly string[];
export declare function alertOwner(name: unknown, opts?: { senderSeat?: string | null }): string;
