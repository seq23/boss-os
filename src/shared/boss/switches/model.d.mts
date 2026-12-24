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
  /** What the Off button can do (flip.mjs). Absent on Buffer queues and pin feeds: they have no switch here. */
  flip?: SwitchFlip;
};
export type SwitchFlip = {
  /** Each switch this page can reach; `off` is what was READ BACK (true off, false on, null not seen). */
  reach: { key: string; kind: "duty" | "launchd"; off: boolean | null }[];
  /** Parts of the job this page has no switch for, in words. They are never shown as stopped. */
  cannot: string[];
  holders: string[];
  turning_off: boolean;
  turning_on: boolean;
  partly: boolean;
  confirm: string;
};
export type SwitchCount = { on: number; off: number; unknown: number; total: number };
export type SwitchView = {
  now: number;
  /** New pages by site (pages.mjs), added by routes/switches.ts. */
  pages?: import("./pages.mjs").PageRow[];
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
  wants?: { key: string; holder: string; was_on: number | null; lifted_at: number | null }[];
  /** What she has asked stopped, and when (switches/stopRead.ts). */
  stops?: { noelle: number | null; everything: number | null; keepsSearch: boolean } | null;
  now: number;
}): SwitchView;
