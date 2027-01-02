# Checkout-cancel and paywall-dismiss save flows

Most apps treat a cancelled purchase sheet or a closed paywall as a dead end — either showing a cold `"Purchase cancelled"` error banner or dropping the user back to the home screen with zero next step. Top-converting apps use a **calm, single-step save response** that respects the user's decision, answers the real objection, and stays 100% inside store and consumer-protection rules.

## 1. Two distinct moments (handle both cleanly)

1. **System purchase sheet cancelled (`PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR` / `error.userCancelled === true`):**
   - Never treat this as a failure or show a red error alert. The user simply tapped Cancel on the StoreKit / Play Billing sheet.
   - Return silently to the paywall with the CTA ready, OR — if eligible under cooldown — show a calm inline note or single save sheet.
2. **Paywall dismissed (`onClose` / Back button) after real consideration:**
   - Only trigger a save sheet when the user actually read the paywall (**dwell time `>= 5` seconds** or tapped a plan and cancelled the OS sheet). Never ambush a user who tapped Back in 1 second by accident.
   - Hard cap: **at most once per 30 days**, never during crisis/safety flows, and **never** obstruct closing (a single tap on "Not now" or `×` exits immediately).

## 2. Track A (Subscriptions) vs. Track B (One-Time / Lifetime)

| Track | What the calm save sheet may offer | What is strictly banned |
|---|---|---|
| **Track A: Subscriptions** | 1. **Lower-commitment or better-value alternative:** If they exited from the annual plan, highlight the monthly plan's exact price; if they exited from monthly, highlight the honest annual savings (15–20% off, exact math).<br>2. **Native StoreKit 2 / Play Billing Intro or Promotional Offer** (only when explicitly configured and approved in store consoles, showing exact post-intro renewal price and renewal date right beside the button).<br>3. **Calm free-tier continuation:** "Keep using the free features — your work stays saved." | Fake countdown clocks ("Offer ends in 09:59!"), confirmshaming ("No thanks, I prefer staying stuck"), stacked second save modals, or hiding/obstructing OS subscription cancellation (`Manage Subscriptions`). |
| **Track B: One-Time / Lifetime** | 1. **Clear ownership reassurance (zero discount):** Remind them what stays free right now and why a single one-time unlock beats recurring subscriptions elsewhere (honest comparison, never a fake discount).<br>2. **Smaller legitimate standalone pack** (only if the app genuinely sells a smaller one-time item, e.g., single-purpose kit vs full bundle, with no-double-charge top-up later).<br>3. **Calm exit:** "Your saved items stay on your device. Unlock anytime from Settings." | Artificial strike-through prices, surprise "Wait! 20% off!" popups that punish loyal buyers who paid full price, or pitching recurring subscriptions on one-time/self-help apps. |

## 3. Store and legal rules (non-negotiable)

- **Apple App Review 3.1.2 & Google Play Subscriptions** (https://developer.apple.com/app-store/review/guidelines/, https://support.google.com/googleplay/android-developer/answer/9858738): Any intro or promotional offer on a save sheet must show the **promotional price, duration, regular renewal price, billing period, and how to cancel** directly adjacent to the buy button. Never disguise a renewal price in tiny low-contrast text.
- **ROSCA & state auto-renewal laws (e.g., CA B&P 17600 et seq.):** Save flows apply **only** to pre-purchase paywall dismissal — never intercept or slow down an existing subscriber tapping **Manage Subscription** (route straight to the OS subscription sheet via `Linking.openURL` / `Purchases.showManageSubscriptions()`).
- **FTC Act Section 5** (https://www.ftc.gov/legal-library/browse/statutes/federal-trade-commission-act): Never fabricate urgency, fake "one-time-only" timers that reset on relaunch, or fake reference prices.

## 4. Drop-in TypeScript save-flow controller (Expo + RevenueCat)

```ts
import { PURCHASES_ERROR_CODE, type PurchasesError } from 'react-native-purchases';

export const SAVE_FLOW_COOLDOWN_MS = 30 * 24 * 3_600_000;
export const MIN_PAYWALL_DWELL_MS = 5_000;

export type SaveFlowTrack = 'subscription' | 'one_time';

export interface SaveFlowCheckInput {
  track: SaveFlowTrack;
  nowMs: number;
  paywallOpenedAtMs: number;
  userCancelledSystemSheet: boolean;
  lastSaveShownAtMs: number | null;
  inCrisisOrSafetyFlow: boolean;
  hasAlternativeOffer: boolean; // e.g. monthly/annual switch, approved intro offer, or smaller standalone pack
}

export type SaveFlowDecision =
  | { show: true; variant: 'alternative_offer' | 'calm_reassurance' }
  | { show: false; reason: string };

export function isRevenueCatUserCancelled(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as Partial<PurchasesError> & { userCancelled?: boolean };
  return (
    e.userCancelled === true ||
    e.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR
  );
}

export function decideSaveFlow(input: SaveFlowCheckInput): SaveFlowDecision {
  if (input.inCrisisOrSafetyFlow) return { show: false, reason: 'crisis_suppressed' };

  const dwellMs = input.nowMs - input.paywallOpenedAtMs;
  const showedRealIntent = input.userCancelledSystemSheet || dwellMs >= MIN_PAYWALL_DWELL_MS;
  if (!showedRealIntent) return { show: false, reason: 'quick_exit' };

  if (
    input.lastSaveShownAtMs !== null &&
    input.nowMs - input.lastSaveShownAtMs < SAVE_FLOW_COOLDOWN_MS
  ) {
    return { show: false, reason: 'cooldown_active' };
  }

  if (input.hasAlternativeOffer) {
    return { show: true, variant: 'alternative_offer' };
  }

  // On one-time apps without a smaller pack, never invent a discount; show at most a calm reassurance note.
  if (input.track === 'one_time') {
    return { show: true, variant: 'calm_reassurance' };
  }

  return { show: false, reason: 'no_alternative_offer' };
}
```

### UX checklist at 320 px and 390 px
- Single compact bottom sheet; primary CTA (`>= 48 px` tall) + clear secondary **"Not now"** button (`>= 44 pt` / `48 dp` hit target).
- System Back, Escape, backdrop tap, and `×` all dismiss cleanly without spawning a second modal.
- Zero red error toast when `isRevenueCatUserCancelled(error)` is true.
- All renewal terms sit above the fold on 390 px and remain readable at largest Dynamic Type size.

## 5. Required tests before shipping

- `isRevenueCatUserCancelled` catches both `userCancelled: true` and `PURCHASE_CANCELLED_ERROR` without showing an error alert.
- Dismissing the paywall in `< 5` seconds without tapping Buy returns `quick_exit` (no save modal).
- Save sheet fires at most once per 30 days and never fires in crisis mode.
- One-time apps never display a countdown timer, strike-through discount, or subscription upsell on dismiss.
- `Manage Subscription` opens OS subscription management directly with zero intermediate save-modal friction.
