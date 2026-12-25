import type { KeyResult } from "../../src/shared/boss/maps/aiKeys.mjs";
type Probe = { probe: string; detail: string | null; observed_tier: "paid" | "free" | null };
export const PROBERS: Record<string, (key: string, fetchImpl: typeof fetch, name: string, env: Record<string, string | undefined>) => Promise<Probe>>;
export const NO_FREE_PROBE: Record<string, string>;
export function probeRow(row: Record<string, any>, opts: { env: Record<string, string | undefined>; vaultNames: Set<string>; fetchImpl?: any }): Promise<KeyResult>;
export function readVaultNames(): Set<string> | null;
export function main(argv?: string[], deps?: { env?: Record<string, string | undefined>; fetchImpl?: any; readNames?: () => Set<string> | null }): Promise<void>;
