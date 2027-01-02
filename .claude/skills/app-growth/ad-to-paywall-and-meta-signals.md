# Deep-link continuity and future-ready paid-ad conversion signals

This playbook has **two strict parts**:
- **Part A (Active now — zero-budget organic growth):** Match every organic entry link (social bio links, short-form videos, pins, search landing pages, and share cards) directly to the matching in-app screen and offering — zero paid SDKs, zero PII.
- **Part B (Dormant reference — zero SDKs installed until paid ads launch):** The exact server-side trial-to-paid signal architecture used by top consumer apps when running paid acquisition campaigns, pre-fenced for privacy and store compliance so you never retrofit it under pressure later.

---

## Part A: Active now — Organic deep-link continuity (zero-budget)

When someone taps a link from a video, pin, search comparison page, or friend's share card, dropping them on a generic cold home screen wastes half your intent. Route them straight into the matching experience with **Universal Links (iOS)** and **App Links (Android)** (https://docs.expo.dev/linking/into-your-app/).

### Safe organic continuity rules
- **Zero-PII route intents only:** Pass coarse, non-identifying route intents (e.g., `/start?intent=sleep`, `/start?intent=checklist`, `/start?intent=weekly-review`) — never personal identifiers, emails, or cross-app tracking IDs.
- **Hard exclusion for zero-tracking privacy apps:** Never tag links, read UTM/referrer params, or run attribution matching on apps that commit to zero tracking or zero analytics.
- **Headline continuity:** The first screen after an intent link mirrors the promise of the link that brought the user in, delivers the first value immediately, and — when they reach the upgrade point — selects the matching RevenueCat offering if one exists (falling back gracefully to `default`).

### Drop-in TypeScript intent router (Expo Linking)

```ts
import * as Linking from 'expo-linking';

export type AllowedIntent = 'default' | 'sleep' | 'checklist' | 'weekly_review' | 'shared_plan';

const ALLOWED_INTENTS = new Set<string>([
  'default',
  'sleep',
  'checklist',
  'weekly_review',
  'shared_plan',
]);

export function parseSafeIntentFromUrl(
  url: string | null,
  options: { allowLinkRouting: boolean },
): AllowedIntent {
  if (!options.allowLinkRouting || !url) return 'default';
  try {
    const parsed = Linking.parse(url);
    const raw = typeof parsed.queryParams?.intent === 'string' ? parsed.queryParams.intent : '';
    const cleaned = raw.trim().toLowerCase();
    return ALLOWED_INTENTS.has(cleaned) ? (cleaned as AllowedIntent) : 'default';
  } catch {
    return 'default';
  }
}
```

---

## Part B: Dormant reference — Paid-ad trial-to-paid signals (DO NOT INSTALL SDKs YET)

> **Activation gate:** Keep Part B **100% dormant** (zero ad SDKs installed, zero ATT popups, zero CAPI webhooks active) until the owner explicitly launches a paid ad campaign and clears the legal + store-privacy-label checklist below.

### Why naive ad campaigns fail — and what top apps do instead
If you optimize an ad platform solely for **Install** or **Free Trial Started**, the ad algorithm finds cheap clickers who install and immediately cancel before paying. Top mobile growth teams solve this with three mechanisms:

1. **Optimize for qualified downstream purchase events, not raw installs:**
   - Send **server-side conversion events** from RevenueCat webhooks (https://www.revenuecat.com/docs/integrations/webhooks) through your own backend/Worker to the ad platform's Conversions API (CAPI) **only** on real monetization milestones:
     - `INITIAL_PURCHASE` (actual paid subscription start — highest-signal event)
     - `RENEWAL` with `is_trial_conversion: true` (free trial turned into a real paid subscription — fixes "ad platforms keep sending trial cancellers")
     - `NON_RENEWING_PURCHASE` (paid one-time or lifetime unlock)
     - Subsequent `RENEWAL` events (proves retained LTV, not one-cycle refunders)
     - Optional trial-start signals **only** when weighted conservatively or delayed past the early-cancel window.
2. **SKAdNetwork 4.0 conversion value schema (iOS privacy-preserving attribution):**
   - Configure Apple's SKAdNetwork 4.0 postback windows (Window 1: 0–2 days, Window 2: 3–7 days, Window 3: 8–35 days; https://developer.apple.com/documentation/storekit/skadnetwork) to map coarse values cleanly:
     - `low`: Installed + completed first value (no purchase yet)
     - `medium`: Started trial (not yet converted) or purchased starter one-time pack
     - `high`: Converted paid subscription or full lifetime/bundle purchase
   - Use fine conversion values (`0–63`) in Window 1 to separate high-intent paid conversions from immediate trial cancellations.
3. **Ad-to-paywall creative matching (when paid ads run):**
   - Match the ad's angle (e.g., "save time on Monday planning" vs "cheaper alternative to coaching") to the onboarding headline and paywall value bullets using coarse campaign-group slugs, so the user sees one unbroken story from ad tap to StoreKit sheet.

### Hard privacy and legal fences (BEFORE ever activating Part B)
1. **Zero-tracking privacy apps are permanently excluded.** Never install an ad SDK, ATT prompt, or CAPI webhook on an app promising zero analytics/tracking.
2. **Zero health, sensitive, or minor conversion forwarding:** Under state consumer health privacy laws with private rights of action (such as Washington My Health My Data Act, RCW 19.373, and similar state statutes), apps that collect health, weight, mood, or medical inputs are barred from forwarding **any** conversion or CAPI events (even standard `Purchase` or `Subscribe` events, not merely custom health parameters) to ad networks without prior counsel review and statutory authorization. Likewise, never send credit/debt or private-topic attributes, and never fire any ad event or SKAN update on under-18 or unknown-age sessions.
3. **ATT and privacy labels (Apple 5.1.2 / Play Data Safety):** If linking device or user identifiers (IDFA, click ID, hashed email) across apps or websites for ad attribution on iOS, request App Tracking Transparency (`NSUserTrackingUsageDescription`), require affirmative ATT authorization (e.g., RevenueCat's system `$attConsentStatus` or explicit opt-in), and honor `denied` strictly; update App Store Privacy Nutrition Labels and Google Play Data Safety declarations **before** shipping the build.

### Dormant Cloudflare Worker blueprint (RevenueCat Webhook → Filtered Conversion Event)

Keep this pattern on the shelf until paid ads are live; wire only for explicitly allowlisted adult, non-health, non-privacy-vault apps:

```ts
export interface RevenueCatWebhookEvent {
  type: 'INITIAL_PURCHASE' | 'RENEWAL' | 'NON_RENEWING_PURCHASE' | 'CANCELLATION' | string;
  app_id: string;
  environment: 'PRODUCTION' | 'SANDBOX';
  period_type?: 'TRIAL' | 'INTRO' | 'NORMAL' | 'PROMOTIONAL' | string;
  is_trial_conversion?: boolean;
  price_in_purchased_currency?: number;
  currency?: string;
  store: 'APP_STORE' | 'PLAY_STORE' | string;
  subscriber_attributes?: Record<string, { value: string }>;
}

const ALLOWED_CAPI_EVENTS = new Set(['INITIAL_PURCHASE', 'RENEWAL', 'NON_RENEWING_PURCHASE']);

export function mapWebhookToSafeConversion(
  event: RevenueCatWebhookEvent,
  allowlistedAppIds: Set<string>,
  options: { linksCrossAppIdentifiers?: boolean } = {},
): { forward: false; reason: string } | { forward: true; eventName: string; value: number; currency: string } {
  if (event.environment !== 'PRODUCTION') return { forward: false, reason: 'sandbox_ignored' };
  if (!allowlistedAppIds.has(event.app_id)) return { forward: false, reason: 'app_not_allowlisted' };
  if (!ALLOWED_CAPI_EVENTS.has(event.type)) return { forward: false, reason: 'non_paid_event' };
  if (event.period_type === 'TRIAL') return { forward: false, reason: 'unconverted_trial_ignored' };

  // Custom RevenueCat attributes MUST NOT start with `$` (reserved for system keys like `$attConsentStatus`).
  const adultVerified = event.subscriber_attributes?.['adult_verified']?.value === 'true';
  const trackingOptedOut = event.subscriber_attributes?.['ad_opt_out']?.value === 'true';
  if (!adultVerified || trackingOptedOut) return { forward: false, reason: 'privacy_fenced' };

  // Apple Guideline 5.1.2: linking device/user IDs on iOS requires affirmative ATT authorization.
  if (options.linksCrossAppIdentifiers && event.store === 'APP_STORE') {
    const attStatus = event.subscriber_attributes?.['$attConsentStatus']?.value;
    if (attStatus !== 'authorized') return { forward: false, reason: 'att_not_authorized' };
  }

  const value = typeof event.price_in_purchased_currency === 'number' ? event.price_in_purchased_currency : 0;
  if (value <= 0) return { forward: false, reason: 'zero_value_event' };

  // Fail closed if ISO-4217 currency is absent (ad APIs reject non-ISO fallback strings).
  const currency = typeof event.currency === 'string' && /^[A-Z]{3}$/.test(event.currency) ? event.currency : null;
  if (!currency) return { forward: false, reason: 'missing_currency' };

  return {
    forward: true,
    eventName: event.type === 'RENEWAL' && !event.is_trial_conversion ? 'Subscribe' : 'Purchase',
    value,
    currency,
  };
}
```

## Required tests before shipping

- **Part A:** Unrecognized or malformed `intent` query params safely fall back to `'default'`; apps with `allowLinkRouting: false` always return `'default'` without parsing external URLs.
- **Part B (only if ever activated):** Sandbox events, non-allowlisted apps, `period_type: 'TRIAL'` events, zero-value events, missing/invalid ISO currency, opted-out users (`ad_opt_out`), missing `adult_verified` flags, and iOS cross-app-linked events without `$attConsentStatus === 'authorized'` all return `{ forward: false }` and emit zero outbound requests.
