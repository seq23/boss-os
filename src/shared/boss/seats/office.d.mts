/** Types for the office rules. See office.mjs. */
export type OwesTone = "green" | "amber" | "red" | "quiet";
export interface OwesItem { duty: string; what: string; per: string; count: number; tone: OwesTone; word: string; why: string }
export interface OwesLine { tone: OwesTone; text: string; items: OwesItem[] }
export declare const SEAT_MAIL_DOMAIN: string;
export declare const SEAT_ADDRESSES: Readonly<Record<string, string>>;
export declare const SEAT_ALSO: Readonly<Record<string, readonly string[]>>;
export declare function seatAddresses(id: string): string[];
export declare function isRetiredSeat(e: { lifecycle?: string | null; status?: string | null } | null | undefined): boolean;
export declare function owesLine(seat: any): OwesLine;
export declare function businessesRunBy(seatId: string, kit?: readonly any[], find?: (k: string) => any): { name: string; status: string }[];
