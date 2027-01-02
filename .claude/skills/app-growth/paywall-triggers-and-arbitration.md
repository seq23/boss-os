# Paywall triggers, limit-hit upgrades, and offer arbitration

Showing a paywall on cold launch converts poorly and drives instant uninstalls. Showing a paywall, a notification permission sheet, and a rating prompt in the same session destroys trust. Top-converting apps use **two deterministic rules**:

1. **Ask only after a real value moment or a clear user-initiated boundary** (never on first open before first value, never during a crisis, error, or distressed session).
2. **Route every non-user-initiated growth surface through one `OfferArbitrator`** so at most **one** growth surface fires per session, with strict cross-prompt cooldowns.

## 1. When to ask vs. when to stay quiet

### High-converting moments to show an upgrade surface
- **First value completed (`firstValueCompleted === true`):** Right after the user sees a concrete, personalized output (completed plan, saved item, finished session, generated draft) — never before.
- **Progressive limit-hit path (free cap approaching and reached):**
  - **At ~80% of free limit (soft inline meter):** Quiet progress line inside the screen ("20 of 25 free items used — upgrade anytime for unlimited"). Never a blocking modal.
  - **At ~95% / 1 slot remaining (heads-up card):** Calm inline card naming what happens next and the exact one-time or recurring price.
  - **At 100% / user taps a paid feature (user-initiated paywall):** Full paywall opens immediately because the user asked for the locked action. Lead with the **one quantified value fact** (what unlocks right now and the exact price), never an apologetic "Sorry, you hit the limit."
- **Post-aha natural pause:** When a user finishes a core workflow and returns to the home tab on session 2+, eligible under `OfferArbitrator` caps.

### Hard-suppress moments (never show any prompt)
- **First cold open before `firstValueCompleted`.**
- **Crisis, safety, or helpline flows** (e.g., emergency handoff, distress response, legal disclaimer read).
- **First 60 seconds of a lapsed return** (7+ days away — let the user re-orient first; see `lapsed-user-reentry.md`).
- **Error, offline failure, or loading states.**
- **Under-18 or unknown-age sessions** on any commercial surface barred by product policy (only allow policy-compliant inline cap notices where explicitly permitted).
- **Already entitled** (always verify active entitlement via local cache / RevenueCat before evaluating any upgrade trigger).

## 2. Priority queue and session caps

Every growth prompt in the app — paywall nudges, notification pre-prompts, widget adoption cards, native store review prompts (`expo-store-review`), and lapsed re-entry banners — asks `OfferArbitrator` before rendering.

| Priority | Surface | Bypass session cap? | Minimum cooldown after shown |
|---|---|---|---|
| 0 (Highest) | Crisis / safety / legal notice | Yes (suppresses everything else) | None |
| 1 | User-initiated paywall or hard limit-hit | Yes (user tapped a locked feature) | None (still suppresses secondary prompts that session) |
| 2 | Contextual notification pre-prompt | No | 14 days if dismissed |
| 3 | Widget adoption pre-prompt | No | 21 days if dismissed |
| 4 | Native OS store review (`requestReview`) | No | 90 days (plus platform cap: 3 per 365 days on iOS) |
| 5 | Calm lapsed-user re-entry banner | No | Once per lapse episode (7+ days away) |
| 6 | Non-user-initiated soft upgrade nudge | No | 7 days after dismiss |

**Global session cap:** Maximum **1** non-user-initiated surface (priorities 2–6) per session, and minimum **72 hours** between different non-user-initiated surfaces so a user never feels nagged across back-to-back days.

## 3. Drop-in TypeScript `OfferArbitrator` (local-first, offline-safe)

Zero network calls, zero third-party SDKs, safe for offline privacy apps, and 100% unit-testable.

```ts
export type GrowthSurface =
  | 'soft_upgrade'
  | 'notif_preprompt'
  | 'widget_preprompt'
  | 'store_review'
  | 'lapsed_banner';

export interface ArbitratorContext {
  nowMs: number;
  isEntitled: boolean;
  firstValueCompleted: boolean;
  inCrisisOrSafetyFlow: boolean;
  secondsSinceSessionStart: number;
  isLapsedReturn: boolean;
  shownThisSession: boolean;
}

export interface ArbitratorState {
  lastAnySurfaceAtMs: number | null;
  lastShownBySurface: Partial<Record<GrowthSurface, number>>;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const GLOBAL_COOLDOWN_MS = 72 * HOUR_MS;

const SURFACE_COOLDOWN_MS: Record<GrowthSurface, number> = {
  notif_preprompt: 14 * DAY_MS,
  widget_preprompt: 21 * DAY_MS,
  store_review: 90 * DAY_MS,
  lapsed_banner: 7 * DAY_MS,
  soft_upgrade: 7 * DAY_MS,
};

const PRIORITY_ORDER: GrowthSurface[] = [
  'notif_preprompt',
  'widget_preprompt',
  'store_review',
  'lapsed_banner',
  'soft_upgrade',
];

export type ArbitratorDecision =
  | { allow: true; surface: GrowthSurface }
  | { allow: false; reason: string };

export function decideNextSurface(
  candidates: GrowthSurface[],
  ctx: ArbitratorContext,
  state: ArbitratorState,
): ArbitratorDecision {
  if (ctx.inCrisisOrSafetyFlow) return { allow: false, reason: 'crisis_suppressed' };
  if (ctx.shownThisSession) return { allow: false, reason: 'session_cap_reached' };

  const eligible = candidates.filter((surface) => {
    // Entitled users never see upgrade nudges.
    if (surface === 'soft_upgrade' && ctx.isEntitled) return false;
    // Never interrupt first cold open before first value (lapsed_banner exempt only on returning sessions).
    if (surface !== 'lapsed_banner' && !ctx.firstValueCompleted) return false;
    // Protect first 60s of a lapsed return from commercial/rating/permission prompts.
    if (ctx.isLapsedReturn && surface !== 'lapsed_banner' && ctx.secondsSinceSessionStart < 60) {
      return false;
    }
    // Cross-surface 72h quiet window (except calm lapsed_banner on a true return).
    if (
      surface !== 'lapsed_banner' &&
      state.lastAnySurfaceAtMs !== null &&
      ctx.nowMs - state.lastAnySurfaceAtMs < GLOBAL_COOLDOWN_MS
    ) {
      return false;
    }
    const lastForSurface = state.lastShownBySurface[surface];
    if (lastForSurface !== undefined && ctx.nowMs - lastForSurface < SURFACE_COOLDOWN_MS[surface]) {
      return false;
    }
    return true;
  });

  for (const surface of PRIORITY_ORDER) {
    if (eligible.includes(surface)) {
      return { allow: true, surface };
    }
  }
  return { allow: false, reason: 'no_eligible_candidate' };
}

export function recordSurfaceShown(
  state: ArbitratorState,
  surface: GrowthSurface,
  nowMs: number,
): ArbitratorState {
  return {
    lastAnySurfaceAtMs: surface === 'lapsed_banner' ? state.lastAnySurfaceAtMs : nowMs,
    lastShownBySurface: {
      ...state.lastShownBySurface,
      [surface]: nowMs,
    },
  };
}
```

### Progressive limit-hit helper

```ts
export type LimitStage = 'quiet' | 'soft_meter' | 'heads_up' | 'hard_wall';

export function getLimitStage(used: number, maxFree: number, isEntitled: boolean): LimitStage {
  if (isEntitled || maxFree <= 0 || used <= 0) return 'quiet';
  if (used >= maxFree) return 'hard_wall';
  if (used >= maxFree - 1) return 'heads_up';
  if (used / maxFree >= 0.8) return 'soft_meter';
  return 'quiet';
}
```

## 4. What to measure (and offline/privacy rule)

- **Standard apps:** Compare store/RevenueCat conversion rate before and after wiring `OfferArbitrator` + progressive limit meters (28-day window; unread = `"not read"`, never `0`).
- **Zero-tracking privacy apps:** Measure strictly from App Store Connect, Google Play Console, and RevenueCat purchase counts — zero in-app funnel telemetry events.

## 5. Required tests before shipping

- Crisis flag suppresses every surface regardless of candidates.
- First open (`firstValueCompleted: false`) blocks paywall nudges, notification pre-prompts, widget prompts, and store reviews.
- At most one non-user-initiated surface fires per session; a second request in the same session returns `session_cap_reached`.
- 72-hour cross-surface cooldown prevents stacking review + notification + soft upgrade across consecutive days.
- Existing `ratingPrompt.ts` checks `decideNextSurface(['store_review'], ...)` before calling `requestReview()`.
