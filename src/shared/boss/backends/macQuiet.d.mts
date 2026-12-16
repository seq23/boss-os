/** Types for the quiet-Mac email. See macQuiet.mjs. */
export const MAC_QUIET_POLLING_MS: number;
export const MAC_QUIET_SETTING: string;
export const MAC_QUIET_PENDING_SETTING: string;
export function macQuietSendKey(spell: string): string;
export interface MacQuietVerdict {
  due: boolean;
  reason?: "no_mac_on_record" | "mac_checked_in" | "already_emailed_this_spell";
  spell?: string;
  quiet_polling_ms?: number;
}
export function macQuietVerdict(input: { lastSeenAt: number | null | undefined; now: number; mailedFor?: string | null }): MacQuietVerdict;
export function centralWhen(ms: number): string;
export interface MacQuietNotice {
  subject: string;
  why: string;
  act: string;
  broke: string;
  lost: string;
  doing: string;
  decide: Array<{ title: string; body: string }>;
}
export function macQuietNotice(input: { lastSeenAt: number; now: number; waiting?: number }): MacQuietNotice;
