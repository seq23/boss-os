# Pricing tiers, native store offers, and external web-checkout rules

Your paywall's job is not to list every SKU — it is to make the right choice obvious in five seconds, price it honestly, and use native platform offer mechanisms without adding third-party SaaS overhead.

## 1. Track A: Subscription packaging and native offers

### Paywall structure (keep it crisp)
- **At most 2–3 tiers; 1 clear recommended default** (typically Annual, with Monthly beside it).
- **Honest annual savings:** 15–20% (or a clean verified fraction) calculated dynamically from RevenueCat's localized `product.price` and `product.priceString` — never hardcode currency figures or stale savings percentages in client strings.
- **Price shown is price charged:** Display the full localized `priceString`, billing interval, auto-renewal disclosure, and how to cancel right next to the primary CTA, plus a visible **Restore Purchases** button.

### Native store offers (zero paid paywall vendor needed)
Use RevenueCat Offerings + Apple StoreKit 2 / Google Play Billing native offers (https://www.revenuecat.com/docs/subscription-guidance/subscription-offers):

1. **Introductory Offers (first-time subscribers):** Free trial or reduced-price initial period configured in App Store Connect and Play Console. Always check eligibility (`Purchases.checkTrialOrIntroductoryPriceEligibility`) on iOS before showing trial copy — never promise a free trial to a user Apple will charge immediately.
2. **StoreKit 2 Win-Back Offers (iOS 18+ churned subscribers):** Native Apple win-back offers (https://developer.apple.com/documentation/storekit/win-back-offers) can be redeemed automatically on the App Store or fetched in-app via RevenueCat (`Purchases.getEligibleWinBackOffersForPackage`) for lapsed former subscribers.
3. **Google Play Developer-Determined Subscription Offers:** Mirror iOS win-back or promo offers on Android using Play Console base plans + offers (https://developer.android.com/google/play/billing/subscriptions).
4. **RevenueCat Offerings & Targeting:** Keep a clean default offering (`default`) and optional named offerings (e.g., `annual_focus`, `winback`) so you can swap package order or spotlight copy cleanly without shipping an emergency binary — while still pinning every live price change to owner approval.

## 2. Track B: One-time and lifetime packaging

For lifetime unlocks and finite-journey printable/kit apps:
- **Never fabricate a discount or crossed-out reference price.** Compare honestly against recurring alternatives only when sourced and dated.
- **Bundle and top-up parity (zero double-charging):** If a user buys a starter kit or base unlock first and later wants the full bundle, offer a dedicated **top-up SKU** that charges only the difference — and hide already-owned individual items automatically once the full bundle is entitled.
- **Never pitch recurring subscriptions** on one-time or self-service legal/credit apps.

## 3. External web-checkout routing (DEFAULT: OFF)

**Legal and operational rule:** Digital goods inside iOS and Android apps stay **IAP-only (StoreKit 2 / Play Billing via RevenueCat)** by default.

- **Why default-OFF:**
  - While Apple's U.S. storefront rules changed after U.S. court injunctions allowing external purchase links on the U.S. storefront (https://developer.apple.com/app-store/review/guidelines/#in-app-purchase), appellate commission rulings and non-U.S. storefront anti-steering rules remain complex and region-specific.
  - Shipping an external web-checkout link outside the U.S. storefront risks immediate App Review rejection.
  - Running web checkout shifts multi-state sales tax registration/remittance, chargeback disputes, refund handling, and card dunning onto the developer — which rarely beats Apple's and Google's reduced Small Business Program commission rate on early-stage or pre-revenue apps.
- **When to revisit:** Only after an app reaches meaningful recurring revenue where the fee delta exceeds Merchant-of-Record fees + conversion drop-off, with explicit owner + legal sign-off and strict storefront geo-gating (`(await Purchases.getStorefront())?.countryCode === 'USA'` on iOS; note Play returns 2-letter `'US'`).

## 4. Drop-in TypeScript snippets (RevenueCat + Expo)

### Track A: Safe intro-eligibility & localized savings helper

```ts
import Purchases, { type PurchasesPackage, INTRO_ELIGIBILITY_STATUS } from 'react-native-purchases';

export interface SubscriptionOptionView {
  pkg: PurchasesPackage;
  priceLabel: string;
  introEligible: boolean;
  annualSavingsPercent: number | null;
}

export async function buildSubscriptionViews(
  annualPkg: PurchasesPackage,
  monthlyPkg: PurchasesPackage,
  platformOS: 'ios' | 'android' | 'web',
): Promise<{ annual: SubscriptionOptionView; monthly: SubscriptionOptionView }> {
  let annualIntroEligible = Boolean(annualPkg.product.introPrice);
  let monthlyIntroEligible = Boolean(monthlyPkg.product.introPrice);

  // On iOS, verify eligibility with StoreKit so we never advertise a trial the user cannot get.
  if (platformOS === 'ios') {
    try {
      const eligibility = await Purchases.checkTrialOrIntroductoryPriceEligibility([
        annualPkg.product.identifier,
        monthlyPkg.product.identifier,
      ]);
      annualIntroEligible =
        eligibility[annualPkg.product.identifier]?.status ===
        INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE;
      monthlyIntroEligible =
        eligibility[monthlyPkg.product.identifier]?.status ===
        INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE;
    } catch {
      // Fail closed: do not promise a trial if eligibility could not be confirmed.
      annualIntroEligible = false;
      monthlyIntroEligible = false;
    }
  }

  const yearlyAtMonthlyRate = monthlyPkg.product.price * 12;
  const rawSavings =
    yearlyAtMonthlyRate > 0
      ? Math.round(((yearlyAtMonthlyRate - annualPkg.product.price) / yearlyAtMonthlyRate) * 100)
      : 0;

  return {
    annual: {
      pkg: annualPkg,
      priceLabel: annualPkg.product.priceString,
      introEligible: annualIntroEligible,
      annualSavingsPercent: rawSavings >= 5 ? rawSavings : null,
    },
    monthly: {
      pkg: monthlyPkg,
      priceLabel: monthlyPkg.product.priceString,
      introEligible: monthlyIntroEligible,
      annualSavingsPercent: null,
    },
  };
}
```

### Track B: No-double-charge bundle/top-up selector

```ts
export interface OneTimeCatalogState {
  ownedSkus: Set<string>;
  baseKitSku: string;
  fullBundleSku: string;
  topUpBundleSku: string;
}

export function selectUpgradeSku(state: OneTimeCatalogState): string | null {
  if (state.ownedSkus.has(state.fullBundleSku) || state.ownedSkus.has(state.topUpBundleSku)) {
    return null; // Already owns everything; never show an upgrade CTA.
  }
  if (state.ownedSkus.has(state.baseKitSku)) {
    return state.topUpBundleSku; // Charge only the difference; never double-charge.
  }
  return state.fullBundleSku;
}
```

## 5. Required tests before shipping

- iOS intro-eligibility lookup fails closed (`introEligible: false`) if StoreKit throws, so trial wording never appears dishonestly.
- Annual savings percentage is computed from live localized product prices, never hardcoded.
- Track B top-up selector returns `topUpBundleSku` when base kit is owned and `null` when full bundle is already owned.
- Zero external web-checkout links render in-app while default-OFF is active.
