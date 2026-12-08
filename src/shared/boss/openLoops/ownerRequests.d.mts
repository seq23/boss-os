export type TrackingState = "open" | "parked" | "unproven" | "decide" | "applied";
export type ItemKind = "owner-request" | "approved-decision";

export interface ExtractedOwnerRequest {
  id: string;
  kind: ItemKind;
  item: string;
  source: string;
  expectedStates: TrackingState[];
  date: string | null;
  until: string | null;
  loop: string | null;
  owner: string | null;
}

export interface OpenLoopTrackingRow {
  id: string;
  kind: ItemKind;
  item: string;
  source: string;
  state: TrackingState;
  date: string;
  until?: string | null;
  loop?: string | null;
  proof_pr?: string | null;
  owner?: string | null;
  note?: string | null;
}

export interface OpenLoopsTrackingFile {
  about?: string;
  rows: OpenLoopTrackingRow[];
}

export interface OwnerRequestSources {
  businessMap?: Record<string, any>;
  fullAgents?: Record<string, any>;
  accountsPlan?: Record<string, any>;
  accountsSetup?: Record<string, any>;
}

export const TRACKING_STATES: readonly TrackingState[];
export const ITEM_KINDS: readonly ItemKind[];
export const SOURCE_PATHS: Readonly<{
  businessMap: string;
  fullAgents: string;
  accountsPlan: string;
  accountsSetup: string;
}>;

export function isRealDay(s: unknown): boolean;
export function extractOwnerRequests(sources?: OwnerRequestSources): ExtractedOwnerRequest[];
export function ownerRequestsProblems(
  sources: OwnerRequestSources,
  openLoopsFile: OpenLoopsTrackingFile | null | undefined,
  opts?: { statusMarkdown?: string | null },
): string[];
export function renderOwnerRequestsStatus(
  sources: OwnerRequestSources,
  openLoopsFile: OpenLoopsTrackingFile,
): string;
