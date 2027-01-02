# Lapsed-user re-entry (7 / 14 / 30+ days away)

When a user returns after two weeks away, most apps punish them: broken-streak shame, a backlog of "14 overdue tasks", a stale modal stack, or an immediate paywall before they remember why they liked the app. Top-retaining apps do the opposite: **hide guilt, suppress commercial walls for the first 60 seconds, and hand the user one effortless "Start here" action.**

## 1. Days-away buckets (what to show and what to hide)

Measure `daysAway` strictly from **local device storage** (`lastActiveAtMs` updated on foreground/session end). Zero server call required — works identically in offline and zero-tracking privacy apps.

| Bucket | Days away | What to SHOW | What to HIDE |
|---|---|---|---|
| **Active** | `< 7` days | Normal home screen | Any "Welcome back" banner |
| **Short lapse** | `7–13` days | Optional subtle 1-line resume card: "Pick up where you left off" pointing to their single next step | Broken-streak warnings, red overdue badges, first-60-second paywalls |
| **Medium lapse** | `14–29` days | Compact inline **"Start here"** card (`<= 96 px` tall at 390 px, 1-tap dismiss `×`) with 1 fresh primary action and silent date/schedule recalibration | Full-screen onboarding restarts, "Catch up" guilt copy, stacked notification/rating/upgrade popups |
| **Long lapse** | `30+` days | Calm fresh-start card ("Ready for a fresh start today?") with one clear first win — or, for milestone/deadline apps, a helpful check-in ("Did your milestone happen?") | Stale 30-day-old alerts, broken-streak counters, immediate paywall on cold open |

## 2. Category-specific guardrails

- **Calm / mindfulness / late-night apps:** Never show a "Welcome back" banner during distressed or crisis flows; never shame a missed streak.
- **Event / checklist planners:** Recalculate due items silently under **"Start here"**, never "You're behind" or "Catch up". Keep date changes free.
- **Finite-journey self-help apps:** If the user previously logged a dated milestone (e.g., 30 days after mailing a letter), open calmly to the free next-step checklist — never pitch a repeat purchase on return.
- **Zero-network privacy vaults:** Open straight to unlock/vault with zero external-facing banner or account/sync pitch.

## 3. Drop-in TypeScript lapsed-reentry detector (local-only)

```ts
export type LapseBucket = 'active' | 'short_lapse' | 'medium_lapse' | 'long_lapse';

export interface LapsedReentryState {
  bucket: LapseBucket;
  daysAway: number;
  shouldShowResumeCard: boolean;
  suppressPaywallSeconds: number;
  hideStreakGuilt: boolean;
}

const DAY_MS = 24 * 3_600_000;

export function evaluateLapse(
  lastActiveAtMs: number | null,
  nowMs: number,
  options: { inCrisisFlow?: boolean; dismissedThisReturn?: boolean } = {},
): LapsedReentryState {
  if (lastActiveAtMs === null || nowMs <= lastActiveAtMs) {
    return {
      bucket: 'active',
      daysAway: 0,
      shouldShowResumeCard: false,
      suppressPaywallSeconds: 0,
      hideStreakGuilt: false,
    };
  }

  const daysAway = Math.floor((nowMs - lastActiveAtMs) / DAY_MS);

  if (daysAway < 7) {
    return {
      bucket: 'active',
      daysAway,
      shouldShowResumeCard: false,
      suppressPaywallSeconds: 0,
      hideStreakGuilt: false,
    };
  }

  const bucket: LapseBucket =
    daysAway >= 30 ? 'long_lapse' : daysAway >= 14 ? 'medium_lapse' : 'short_lapse';

  const shouldShowResumeCard = !options.inCrisisFlow && !options.dismissedThisReturn;

  return {
    bucket,
    daysAway,
    shouldShowResumeCard,
    suppressPaywallSeconds: 60,
    hideStreakGuilt: true,
  };
}
```

### Wiring with `OfferArbitrator`
1. On app foreground, compute `evaluateLapse(lastActiveAtMs, Date.now())` **before** overwriting `lastActiveAtMs` with `Date.now()`.
2. Pass `isLapsedReturn: lapse.daysAway >= 7` and `secondsSinceSessionStart` into `OfferArbitrator` so paywalls, notification prompts, and rating sheets stay quiet during the user's first 60 seconds back.
3. Render the inline resume card above the fold only when `lapse.shouldShowResumeCard` is true and `decideNextSurface(['lapsed_banner'], ...)` allows it.

## 4. Required tests before shipping

- First-ever launch (`lastActiveAtMs === null`) returns `active` with `shouldShowResumeCard: false`.
- `6` days away returns `active`; `7`, `14`, and `30` days away map to `short_lapse`, `medium_lapse`, and `long_lapse` with `hideStreakGuilt: true` and `suppressPaywallSeconds: 60`.
- `inCrisisFlow: true` sets `shouldShowResumeCard: false`.
- Updating `lastActiveAtMs` happens *after* evaluating the return so the banner is not immediately swallowed on open.
- Banner wraps cleanly at 320 px and 390 px with a `>= 44 pt` / `48 dp` dismiss tap target.
