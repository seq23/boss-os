export interface GrowthHome { slug: string; rulings: string; name: string }
export function growthHomes(map?: unknown): Map<string, GrowthHome>;
export const GROWTH_BRAINS: readonly string[];
export const PLAYBOOK_FIELDS: readonly string[];
export const FIELDS: readonly string[];
export const REQUIRED: readonly string[];
export const PRIVATE_CUT_BRAINS: readonly string[];
export const GROWTH_ONLY_BRAINS: readonly string[];
export const TIERS: readonly string[];
export const REQUIRED_BY_TIER: Readonly<Record<string, readonly string[]>>;
export const CLIENT_KEYS: readonly string[];
export const SPEND_ACTIONS: readonly string[];
export const NEVER_ACTIONS: Readonly<Record<string, string>>;
export interface RosterEntry { label: string; brain: string; home: string; key: string | null; tier: string; strategy: string | null; customer: string | null; offer: string | null; bet: string | null; good: string | null; kill: string | null; learned: string | null; notes: string | null; channels: { channel: string; formats: string[]; note: string | null }[]; channelsNone: boolean; channelsUnread: string[]; languages: string[]; voice: string | null; design: string | null; limits: string[]; limitsText: string | null; season: string | null; linked: string[]; linkedNotes: Record<string, string>; paused: string | null; plays: Play[]; playsWritten: boolean; playProblems: string[]; problems: string[] }
export const FOCUS: readonly string[];
export type PlayStatus = "live" | "next" | "testing" | "paused";
export interface Play { channel: string; series: string; cadence: string; madeBy: string; judgedOn: string; status: PlayStatus; statusNote: string | null }
export const PLAY_STATUSES: readonly PlayStatus[];
export const PLAY_PARTS: readonly string[];
export function parsePlays(first: string | null | undefined, more?: readonly string[]): { plays: Play[]; problems: string[] };
export function growthSection(slug: string, md: string): string | null;
export function parseChannels(v: string): { channel: string; formats: string[]; note: string | null }[];
export function unreadChannelParts(v: string | null | undefined): string[];
export function parseRoster(body: string, home: string, map?: unknown): RosterEntry[];
export function rosterProblems(entries: RosterEntry[]): string[];
export const SHARED_RULINGS: readonly string[];
export const CHANNEL_RULINGS: Readonly<Record<string, string>>;
export const BRAIN_NAMES: Readonly<Record<string, string>>;
export interface RulingGroup { heading: string; body: string }
export interface Rulings { notRead: string | null; own: RulingGroup[]; shared: RulingGroup[]; problems: string[] }
export function headingGroups(body: string): RulingGroup[];
export function rulingsFor(entry: RosterEntry, md: string | null, appMd?: string | null): Rulings;
export function mayAct(roster: RosterEntry[], a: { business: string; channel?: string; format?: string; action?: string }): { ok: true; newFormat?: boolean } | { ok: false; stop: string; why: string };
