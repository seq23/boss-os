/** Types for lp-followups.mjs. See that file. */
export const PASS_LABELS: readonly string[];
export function daysWaiting(firstSeen: string, now?: number): number | null;
export function firstName(name: unknown): string;
export function chicagoInstant(ymd: string, hour: number, minute: number): number;
export function pickSlots(busy: [number, number][], now?: number, want?: number, zone?: string): number[];
export function slotLine(t: number | { start: number; zone: string }): string;
export function draftBody(args: { name?: string | null; bucket: string; slots: Array<number | { start: number; zone: string }> }): string;
export function againReply(a: { name?: string | null; said?: string | null; offered?: { start: number; zone: string }[]; slots?: { start: number; zone: string }[]; busy?: [number, number][] | null; now?: number; zoneOn?: ((ymd: string) => string | null) | null; quoted?: string | null }):
  { kind: "confirm" | "times" | "plain" | "ask_zone"; body: string; picked: { start: number; zone: string } | null; offered: { start: number; zone: string }[] };
export function hashOf(s: string): string;
export type UnansweredRow = { name: string; address: string; bucket: string; first_seen: string; draft: string; days?: number | null };
export function unansweredOrder(rows: UnansweredRow[], now?: number): (UnansweredRow & { days: number | null })[];
/** The reply reader: any-model's walker with `private: true` (never a free lane); `deps` swaps its lanes in a test. */
export function privateRead(input: Record<string, unknown>, env?: Record<string, string | undefined>, deps?: Record<string, unknown>): Promise<any>;
export function followUps(people: unknown[], opts?: { now?: number; skipped?: Set<string>; where?: { away_city?: string | null; away_until?: string | null } | null; offered?: Record<string, unknown>; calls?: Map<string, { start: number; held: boolean }>; unread?: Set<string>; reader?: (input: any, env: any) => Promise<any> }): Promise<{ rows: Record<string, any>[]; unanswered: (UnansweredRow & { days: number | null })[]; stops: string[]; counts: Record<string, number> }>;
export function draftRecipients(address: string, th: { recipients?: { to: string[]; cc: string[] } } | null | undefined): { to: string[]; cc: string[] };
export function keepHeldDraft(o: { had: any; exists: boolean; unedited: boolean; forAt: number | null; plan: { kind: string } | null; now?: number }): boolean;
