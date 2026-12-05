import type { CapDecision } from "../../../src/shared/models/ledger.mjs";
export interface LedgerPaths { dir: string; state: string; queue: string; aiRunLog: string; log?: string }
export interface SpendRow { id: string; at: number; source: string; caller?: string | null; kind?: string | null; model?: string | null; inTokens?: number; outTokens?: number; cents: number; costKnown?: boolean }
export interface CallRow { id: string; at: number; lane: string; kind: string; source: string }
export interface GateResult extends CapDecision { totalCents: number | null; enforced: boolean; from: "boss-os" | "last-known" | "none" }
export interface MacLedger {
  gate(): Promise<GateResult>;
  spend(row: Partial<SpendRow> & { source: string; cents: number }): Promise<"posted" | "queued" | "dropped">;
  call(row: Partial<CallRow> & { lane: string; kind: string; source: string }): Promise<"posted" | "queued" | "dropped">;
  sync(): Promise<{ spend: number; calls: number }>;
  pendingCents(): number;
  paths: LedgerPaths;
}
export function ledgerPaths(env?: Record<string, string | undefined>): Required<LedgerPaths>;
export function aiRunRows(text: string, since?: number, seen?: string[]): { spend: SpendRow[]; calls: CallRow[]; last: number; lastIds: string[] };
export function macLedger(env?: Record<string, string | undefined>, deps?: { api?: { get(p: string): Promise<any>; post(p: string, b: unknown): Promise<any> }; paths?: LedgerPaths; now?: () => number }): MacLedger;
