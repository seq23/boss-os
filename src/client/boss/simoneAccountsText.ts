import type { ConnectReason } from "../../shared/boss/simone/connectReasons.mjs";

/** One plain sentence per reason code the sign-in callback can carry (?google=error&reason=<code>). Never Google's own words. */
export const CONNECT_SENTENCES: Record<ConnectReason, string> = {
  expired: "That sign-in ran out or belonged to another visit. Press Connect again and finish it within 30 minutes.",
  scopes: "Tick all three boxes — mail, calendar and Drive — when Google asks, then Connect again.",
  address: "Google did not confirm which address that was. Use an address Google has verified, then Connect again.",
  brokerage: "Simone is never connected to the Spry Ventures brokerage account. Pick a different address.",
  vault: "Boss OS could not store the sign-in safely, so nothing was saved. Try again; if it repeats, tell Simone.",
  already: "That account is already connected. Disconnect it first if you want to connect it again.",
  google: "Google did not finish the sign-in (it was cancelled or refused). Try again.",
};

export const CONNECT_FALLBACK = "Couldn’t connect this account. Try again.";

/** The sentence for ?reason=<code>; an unknown or missing code gets the general line, never the raw text. */
export function connectSentence(reason: string | null): string {
  return reason && Object.prototype.hasOwnProperty.call(CONNECT_SENTENCES, reason)
    ? CONNECT_SENTENCES[reason as keyof typeof CONNECT_SENTENCES] : CONNECT_FALLBACK;
}

/** A day on her Central clock (never the browser's), e.g. "Dec 21, 2026". */
export const centralDate = (ms: number) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric" }).format(new Date(ms));

export const refusedSentence = (refusedAt: number) =>
  `Google refused Simone’s saved sign-in on ${centralDate(refusedAt)} — Disconnect, then Connect it again.`;

/** The line under an account that Google refused, or null: never for an account that was not refused or is being disconnected. */
export const refusedLineFor = (account: { refusedAt: number | null; disconnecting: boolean }): string | null =>
  account.refusedAt !== null && !account.disconnecting ? refusedSentence(account.refusedAt) : null;
