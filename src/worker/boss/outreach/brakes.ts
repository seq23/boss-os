/**
 * THE BRAKES. Pure functions, so every one of them is tested directly and breaking one fails a test.
 *
 * There is no human review of outreach (owner, 9 Oct 2026). These are what stands in its place:
 *   · a per-domain daily cap that starts at 10 and ramps slowly;
 *   · an automatic pause on a bounce rate over 3% (once 20 sends are in the window; 3 bounces
 *     before that) or on ANY complaint; a bounce pause lifts itself when the window no longer
 *     justifies it, a complaint pause never does;
 *   · a global kill switch and a sending flag, checked before every send;
 *   · a sending window (weekdays, 09:00–16:59 America/Chicago) so mail lands in working hours.
 */
import { CENTRAL, dayOf, wallClock } from "../../../shared/boss/schedule/clock.mjs";

export const DAY_MS = 86_400_000;

/**
 * EVERY SWITCH HOLDING A BUSINESS, in plain words, for the Outreach screen (23 Dec 2026: a business the business map
 * held showed "route proven" and was counted as sending). The engine already refuses on each of these; this names them.
 */
export function screenHold(
  map: { label: string; status: string } | null,
  st: { paused_at?: number | null; pause_reason?: string | null; scorecard_paused_at?: number | null; scorecard_pause_reason?: string | null },
  tracking: string | null = null,
): { paused: boolean; pause_reason: string | null } {
  const why: string[] = [];
  if (map) why.push(`Held by the business map: ${map.label} is ${map.status}.`);
  if (st.paused_at) why.push(`Held by this sender's pause: ${st.pause_reason ?? "no reason recorded."}`);
  if (st.scorecard_paused_at) why.push(`Held by the Scorecard: ${st.scorecard_pause_reason ?? "paused with your approval."}`);
  if (tracking) why.push(tracking);
  return { paused: why.length > 0, pause_reason: why.join(" ") || null };
}

/** Week 1: 10/day. Week 2: 15. Week 3: 20. Week 4: 30. After that: 40, and never more. */
export const RAMP = [10, 15, 20, 30, 40] as const;
export const MAX_DAILY = 40;
export const BOUNCE_PAUSE_RATE = 0.03;
/**
 * The rate is only meaningful on a sample. Below this many sends in the window, one bounce is
 * 20% or 50% and paused a whole domain (uscisexam 1 of 5, dentistryguides 1 of 2 on 13 Oct 2026).
 * Under the floor, an absolute count pauses instead, so a dead list still stops.
 */
export const BOUNCE_MIN_SAMPLE = 20;
export const BOUNCE_ABSOLUTE_PAUSE = 3;
/** Bounce rate is judged over this window of sends. */
export const BOUNCE_WINDOW_MS = 14 * DAY_MS;

export function dailyCap(rampStartedAt: number | null, now: number): number {
  if (!rampStartedAt || rampStartedAt > now) return RAMP[0] as number;
  const week = Math.floor((now - rampStartedAt) / (7 * DAY_MS));
  return Math.min(RAMP[Math.min(week, RAMP.length - 1)] ?? MAX_DAILY, MAX_DAILY);
}

export interface Health {
  sent: number;
  bounced: number;
  complaints: number;
}

/** A reason to pause, or null. Any complaint pauses; bounces pause strictly above 3%. */
export function pauseReason(h: Health): string | null {
  if (h.complaints > 0) {
    return `Paused automatically: ${h.complaints} spam complaint${h.complaints === 1 ? "" : "s"}. Any complaint pauses the domain.`;
  }
  if (h.sent >= BOUNCE_MIN_SAMPLE && h.bounced / h.sent > BOUNCE_PAUSE_RATE) {
    const pct = ((h.bounced / h.sent) * 100).toFixed(1);
    return `Paused automatically: bounce rate ${pct}% (${h.bounced} of ${h.sent} in 14 days) is over 3%.`;
  }
  if (h.sent < BOUNCE_MIN_SAMPLE && h.bounced >= BOUNCE_ABSOLUTE_PAUSE) {
    return `Paused automatically: ${h.bounced} bounces in ${h.sent} sends (14 days); ${BOUNCE_ABSOLUTE_PAUSE} or more pause the domain before the ${BOUNCE_MIN_SAMPLE}-send sample is reached.`;
  }
  return null;
}

/** Wall-clock parts in America/Chicago, never a UTC hour (read from schedule/clock.mjs, the one clock). */
export function chicagoParts(now: number): { weekday: number; hour: number; day: string } {
  const w = wallClock(now, CENTRAL);
  return { weekday: w.dow, hour: w.h, day: dayOf(now, CENTRAL) };
}

export function inSendWindow(now: number): boolean {
  const { weekday, hour } = chicagoParts(now);
  return weekday >= 1 && weekday <= 5 && hour >= 9 && hour <= 16;
}

/** How many to send on this hourly tick: the rest of today's cap spread over the hours left. */
export function sendsThisTick(cap: number, sentToday: number, now: number): number {
  const left = cap - sentToday;
  if (left <= 0 || !inSendWindow(now)) return 0;
  const hoursLeft = Math.max(1, 17 - chicagoParts(now).hour);
  return Math.max(1, Math.ceil(left / hoursLeft));
}

export type Sending = "off" | "test_only" | "live";

export interface Gate {
  killSwitch: boolean;
  sending: Sending;
  routeReady: boolean;
  hasPostalAddress: boolean;
  pausedReason: string | null;
  /** null when SPF, Google DKIM and DMARC all exist for the sender's domain (see mailauth.ts). */
  mailAuthMissing: string | null;
  isTestRecipient: boolean;
}

/**
 * May this one email go? Returns null for yes, or the reason for no. Order matters only for which
 * reason is shown; every check is a hard no.
 */
export function refusal(g: Gate): string | null {
  if (g.killSwitch) return "The global kill switch is on.";
  if (g.sending === "off") return "Sending is off.";
  if (!g.routeReady) return "This domain's sending address is not proven yet.";
  if (g.isTestRecipient) return null;
  if (g.sending === "test_only") return "Sending is test-only: only the test recipients may be written to.";
  if (g.mailAuthMissing) return g.mailAuthMissing;
  if (!g.hasPostalAddress) return "No postal address is set for this business, and CAN-SPAM requires one in every email.";
  if (g.pausedReason) return g.pausedReason;
  return null;
}
