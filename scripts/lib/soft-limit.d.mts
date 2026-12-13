/** Types for scripts/lib/soft-limit.mjs (plain ESM; tests and validators import it). */
export declare const NEAR: number;
export declare function warnSoft(message: string): void;
export declare function softMax(label: string, value: number, limit: number, warn?: (message: string) => void): "ok" | "near" | "over";
export declare function softMin(label: string, value: number, floor: number, warn?: (message: string) => void): "ok" | "near" | "under";
