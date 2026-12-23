export type SwitchState = "on" | "off" | "unknown";
export type SwitchOwner = "yours" | "west-peek" | "friends";
export type SwitchReason = { from: string; why: string; until?: string };
export type SwitchItem = {
  id: string;
  name: string;
  what: string;
  group: string;
  /** false on a job filed with posting jobs that itself publishes nothing (it writes or prepares). */
  posts?: false;
  business: string;
  owner: SwitchOwner;
  state: SwitchState;
  /** When the state was read; for "unknown" with `was`, when it was last seen. */
  at?: number;
  was?: "on" | "off";
  reasons: SwitchReason[];
  said_off: boolean;
  when: string;
};
export type SwitchCount = { on: number; off: number; unknown: number; total: number };
export type SwitchView = {
  now: number;
  places: { label: string; ok: boolean; at: number | null; error: string | null }[];
  totals: SwitchCount;
  said_off: string[];
  groups: (SwitchCount & { key: string; label: string })[];
  items: SwitchItem[];
  unlisted: { id: string; name: string; repo: string; state: SwitchState; friends: boolean }[];
  unlisted_complete: boolean;
  /** Buffer accounts the reader knows, and how many answered lately. */
  buffer: { listed: number; checked: number };
};
export type SwitchRead = { v: any; at: number };
export const STALE_MS: number;
export const MAC_STALE_MS: number;
export const GROUPS: readonly { key: string; label: string }[];
export function pathsFor(row: any, ctx: any): { on: boolean | null; at?: number; was?: boolean }[];
export function judge(paths: { on: boolean | null; at?: number; was?: boolean }[]): { state: SwitchState; at?: number; was?: "on" | "off" };
export function reasonsFor(row: any, ctx: any): SwitchReason[];
export function ownerOf(row: any, ctx: any): SwitchOwner;
export function viewFor(input: {
  manifest: { rows: any[] };
  reads: Map<string, SwitchRead>;
  duties: Map<string, { suspended: boolean }>;
  friends: Set<string>;
  map: any;
  held: (rowId: string) => boolean;
  accounts?: readonly { env: string; label: string; business: string; owner: SwitchOwner }[];
  now: number;
}): SwitchView;
