---
name: app-growth
description: Mobile app growth, conversion, retention, and organic acquisition playbooks for iOS and Android apps (Expo, React Native, StoreKit 2, Play Billing, RevenueCat). Use when designing or improving paywall timing, limit-hit upgrades, checkout-cancel save flows, subscription vs one-time offer packaging, lapsed-user re-entry, contextual notification priming and opt-out recovery, widget adoption, organic deep-link continuity, post-win share/referral loops, deterministic feed freshness, or future-ready paid-ad conversion signals.
---
<!-- methods-sync: copied from the shared methods library (seq23/seq-bin methods/app-growth at 5536e2cd9845). Do not edit here: change the method in seq-bin, or this repo's add-on in skills/addons/. -->
# App growth: conversion, retention, and organic acquisition

An AI coding agent can build a paywall screen in minutes. What separates apps that retain and convert from apps that stall is **timing, restraint, sequencing, and store-compliant execution**: when to ask, when to stay quiet, what happens the second someone cancels or backs out, what a returning user sees after weeks away, and how every organic win brings the next user at zero incremental acquisition spend.

This skill pack covers the **mobile in-app growth mechanics** not already covered by `ship-ready` (`app-review.md`), `expert-pov` (`store-aso.md`, `pricing.md`, `mobile-release.md`), and organic channel playbooks. **Extend existing live modules — never build parallel copies** of rating prompts, reminder schedulers, share sheets, or purchase wrappers that already exist in a repo.

## 1. Two monetization tracks (check before picking a playbook)

Never apply subscription playbooks to a one-time or lifetime app. Pick the track that matches the product's business model:

| Track | Model | What applies | What never applies |
|---|---|---|---|
| **Track A: Subscriptions** | Recurring monthly / annual plans (with optional free trials) | `OfferArbitrator`, limit-hit paywalls, calm dismiss save sheets, annual anchoring, StoreKit 2 / Play Billing intro, promotional, and win-back offers, renewal notices | Fake countdowns, obstructive cancel flows, hidden auto-renewal terms |
| **Track B: One-Time / Lifetime** | Single unlock, lifetime tier, or finite-journey printable/kit bundles | `OfferArbitrator`, progressive limit-hit warnings, honest one-time value anchoring, no-double-charge bundle/top-up upgrades, guilt-free return checklists, natural sharing | Recurring upsells, StoreKit subscription win-back offers, fake strike-through discounts, repeat charges on returning buyers |

## 2. Priority order (organic zero-budget growth first)

Build in this order so every hour goes into converting, keeping, and compounding users you already reach before spending a cent on paid acquisition:

| Priority | Focus | Reference file |
|---|---|---|
| **Tier 1 (Do first)** | Paywall timing, limit-hit upgrades, and single `OfferArbitrator` priority queue | [paywall-triggers-and-arbitration.md](paywall-triggers-and-arbitration.md) |
| **Tier 1 (Do first)** | Calm checkout-cancel and paywall-dismiss save flows | [cancel-and-exit-save-flows.md](cancel-and-exit-save-flows.md) |
| **Tier 1 (Do first)** | Contextual notification priming and silent Settings opt-out recovery | [notification-optout-and-priming.md](notification-optout-and-priming.md) |
| **Tier 1 (Do first)** | Natural post-win share and partner/referral loops | [share-and-referral-loops.md](share-and-referral-loops.md) |
| **Tier 1 (Do first)** | Content freshness and deterministic rules-over-AI arbitration | [rules-over-ai-and-freshness.md](rules-over-ai-and-freshness.md) |
| **Tier 1 (Do first)** | Organic deep-link continuity (bio links, pins, shorts, SEO, share cards to matching in-app screen) | [ad-to-paywall-and-meta-signals.md](ad-to-paywall-and-meta-signals.md) (Part A) |
| **Tier 2 (Next)** | Subscription vs one-time packaging, native StoreKit 2 / Play Billing offers, external-link legal rule | [pricing-tiers-and-offers.md](pricing-tiers-and-offers.md) |
| **Tier 2 (Next)** | Lapsed-user re-entry (7 / 14 / 30+ days away — what to show and what to hide) | [lapsed-user-reentry.md](lapsed-user-reentry.md) |
| **Tier 2 (Next)** | Home and lock screen widget adoption pre-prompts and privacy redaction | [widget-adoption.md](widget-adoption.md) |
| **Tier 3 (Dormant)** | Paid-ad conversion signals (server-side Conversions API, SKAdNetwork 4.0, ATT) — zero SDKs installed until paid ads launch | [ad-to-paywall-and-meta-signals.md](ad-to-paywall-and-meta-signals.md) (Part B) |

## 3. Universal store, legal, and UX floor (non-negotiable)

Every playbook in this pack operates strictly inside these bounds:

1. **Zero dark patterns.** Never ship fake countdown timers, fabricated scarcity, invented strike-through reference prices, confirmshaming copy ("No thanks, I want to fail"), or review gating (pre-asking "Are you happy?" before the native OS review sheet — banned by store policy and FTC 16 CFR Part 465: https://www.ftc.gov/legal-library/browse/rules/consumer-reviews-testimonials-rule).
2. **Store billing and transparent renewal terms.** Digital goods inside iOS and Android apps default to native IAP (StoreKit 2 / Play Billing via RevenueCat: https://www.revenuecat.com/docs/getting-started/quickstart). Every subscription CTA states price, billing period, auto-renewal, trial/intro conversion price, and how to cancel right next to the button, plus a visible working **Restore Purchases** control (Apple Review Guidelines 3.1.1 / 3.1.2: https://developer.apple.com/app-store/review/guidelines/; Google Play Payments: https://support.google.com/googleplay/android-developer/answer/9858738).
3. **Hard privacy fences.**
   - **Zero-tracking / offline-vault apps:** Zero analytics SDKs, zero URL/UTM link tagging, zero server-side attribution webhooks, zero ATT prompts, zero content-exposing lock-screen widgets. Every growth decision runs strictly from local device state.
   - **Health, wellness, or sensitive personal inputs:** Never pass health, weight, mood, or sensitive intake attributes into any attribution pipeline, ad webhook, third-party growth SDK, push payload, or lock-screen widget.
   - **Under-18 or unknown-age devices:** Zero ad attribution, zero behavioral profiling, zero crash telemetry, and zero commercial upsells on safety/crisis screens.
4. **Crisis and vulnerability hard-suppress.** If the user is on a crisis/helpline flow, late-night distressed session, or error recovery state, suppress **all** growth prompts, paywalls, save sheets, rating prompts, and notification asks immediately.
5. **Deterministic and zero-bloat first.** Use local TypeScript state machines and native platform APIs (`expo-notifications`, `expo-store-review`, `expo-sharing`, `expo-widgets`, `react-native-purchases`). Do not add paid third-party paywall or attribution SDKs while pre-revenue or running zero paid ads.
6. **Batch into one clean release.** Combine applicable playbooks into one consolidated release PR per app, updating `tap-through.json` (320 px and 390 px, light and dark, offline state) and promise-inventory tests in the same PR.

## 4. What this pack deliberately omits

- **In-app review prompt mechanics:** Covered by existing native `expo-store-review` implementations (post-win trigger, 90-day cooldown, no review gating). Only integrate them into `OfferArbitrator` so they never collide with a paywall or reminder prompt.
- **ASO screenshots and store rejection checks:** Covered by `ship-ready/app-review.md` and `expert-pov/cards/store-aso.md`.
- **Mobile-game dark patterns:** Losing-streak difficulty rigging and interstitial ad-load throttling are excluded.

## 5. How to apply this skill to an app

1. Read the app's **OS add-on fence matrix** (below) and check whether the app is **Track A (Subscription)** or **Track B (One-Time / Lifetime)** and whether any hard privacy, minor-safety, or statutory fence applies.
2. Inventory what the repo already ships (`ratingPrompt`, `localReminders`, `widget`, `share`, `billing`) so you extend instead of duplicating.
3. Wire `OfferArbitrator` first, then layer the highest-leverage Tier 1 playbooks for that app's exact user journey.
4. Verify at 320 px and 390 px (light, dark, large text, airplane mode) and add unit tests for every cooldown, suppression rule, and cancellation path before opening the PR.

<!-- methods-sync: this repo's add-on starts here (skills/addons/). Everything above is the shared method. -->

## Boss OS add-on

- This is Boss OS: her personal system. Work here serves her own life and her side businesses. West Peek's own
  business runs in West Peek OS, and nothing from here is copied into it. The Fund I LP jobs (the LP drip and
  the LP follow-ups) stay in Boss OS by her ruling (15 Dec 2026); they are not moved to West Peek OS.
- Facts come from `~/Brains/personal.md` and `~/Brains/team.md`, plus the brain of whichever business the work
  serves. `~/Brains` is on her Mac only, and no copy is in this repo (it is public): a cloud session says which
  brain it could not read and works from this repo's docs, never from memory. A new fact or ruling is saved in Boss OS's Brains screen, never in this repo and never in a shared method.
- Keys live only in the vault. Never write one into a file, a skill or a log.
- This repo is public. What goes into a commit is visible to anyone.

## Boss OS add-on: app-growth

These are the Boss OS portfolio specifics for `app-growth`. Before touching any app repo, check `src/shared/boss/business-map.json` (build nothing for `paused` or `parked` apps — e.g., `time-2-read` and `ket` stay untouched until unparked), read the app's brain (`~/Brains/<slug>.md`), and read `~/Brains/risk.md`.

### 1. Five-App Fence Matrix (live apps only)

| App (`repo`) | Track | Extend these live modules (never rebuild) | Hard fences (non-negotiable) |
|---|---|---|---|
| **A Player Mode** (`seq23/aplayer-mode`) | **Track A (Subscriptions)** | `apps/mobile/src/ratingPrompt.ts`, `apps/mobile/src/billing/purchases.ts`, `apps/mobile/src/integrations/push.ts`, `apps/mobile/src/content/consent.ts`, `services/api/src/renewalReminders.ts` | **Health privacy (R-PRV-06 / WA MHMDA):** Never pass health, weight, or energy inputs to any growth SDK, webhook, CAPI, push payload, or widget. **IAP-only:** Coach stays App Store / Play Store IAP-only (never web checkout). **Claims (R-ADV-05/06):** Zero income or weight-loss promises; AI coach disclosure clear; crisis helpline handoff never interrupted. |
| **Peace Be Still** (`seq23/peace-be-still`) | **Track A (Subscriptions)** | `app/src/ratingPrompt.ts`, `app/src/purchases/revenuecat.ts`, `app/src/reminders/`, `app/src/widget/` (`PBSWish`), `app/src/share/ShareCard.tsx`, `app/app/(onboarding)/age.tsx` | **Calm & crisis suppress:** Hard-suppress all growth modals on 3 AM distressed opens and crisis replies; never use broken-streak guilt. **Minor privacy:** Zero ad attribution, CAPI, or crash telemetry on under-18 or unknown-age devices; teens may see an inline upgrade invite only when the free cap ends (never on crisis). **Copy:** Lead with the exact private-AI daily message limit line followed by the free-backup disclosure. |
| **KeepMyProof** (`seq23/keepmyproof`) | **Track B (One-Time / Lifetime)** | `src/core/ratingPrompt.ts`, `src/billing/revenuecat.ts` | **Hard Zero-Network / Zero-Tracking Fence:** Permanently banned from Playbook 7 (zero analytics, zero UTM/link tagging, zero CAPI, zero ATT), banned from content-exposing widgets (Playbook 6), banned from cloud sync/server uploads without legal sign-off. **Pricing:** One-time lifetime unlock only — never subscriptions, never fake launch discounts. Playbooks 1, 2, and 4 run strictly from local device storage. |
| **ApprovalPrep** (`seq23/approvalprep`) | **Track B (One-Time Kits)** | `apps/mobile/src/ratingPrompt.ts`, `apps/mobile/src/localReminders.ts`, `apps/mobile/src/purchases/` (`revenuecat.ts`, `bundleOffers.ts`, `websiteUnlock.ts`) | **Hard CROA Fence (R-ADV-13):** Strictly self-service templates, one-time kit pricing only. Never pitch recurring, per-round, per-letter, or repeat charges; never ask returning buyers to pay again; never use score-boost promises or "round 2" / "keep disputing" / "until removed" copy. Mandatory self-help disclaimer stays adjacent to credit offers. Lock-screen reminders stay strictly free of creditor or debt details. |
| **Dream Wedding** (`seq23/dream-wedding-builder`) | **Track B (One-Time Kits)** | `apps/mobile/src/rating.ts`, `apps/mobile/src/localReminders.ts`, `apps/mobile/src/billing/offers.ts`, `apps/mobile/src/billing/revenuecat.ts`, `apps/mobile/src/sharing/` | **One-time parity:** Never double-charge (use top-up upgrade math in `offers.ts`); keep wedding-date changes and editable names free after purchase. **Calm re-entry:** Show due tasks under **"Start here"**, never guilt-tripping "Catch up". No email wall before first generated answer. Keep affiliate disclosures (R-END-01) if any link is added. |

### 2. Portfolio-wide Boss OS rules

- **Zero-budget organic first:** Use RevenueCat's free tier + local TypeScript `OfferArbitrator`. Do **not** install Superwall, Adapty, or paid attribution SDKs.
- **External web checkout (Playbook 3): DEFAULT OFF.** Keep all 5 live apps IAP-only (`ship-ready/app-review.md` check #1) unless explicitly reversed by owner + legal call.
- **Paid-ad signals (Playbook 7B): DORMANT.** Zero ad SDKs, zero ATT prompts, zero CAPI webhooks installed until paid ads launch and owner + legal sign off.
- **One consolidated release per app:** Batch applicable Tier 1 + Tier 2 playbooks into one clean release PR per app, updating `tap-through.json` (320 px and 390 px, light and dark, offline) and App Review check #13 promise-inventory tests in the same PR.
- **Scorecard & Growth tracking:** Record organic conversion and retention counts from App Store Connect, Play Console, and RevenueCat in Boss OS Growth (unread = `"not read"`, never `0`). Money is recorded without killing growth bets before 1 Jul 2027.
- **Owner approvals required before shipping:** Any live price change, new StoreKit 2 / Play Billing intro or win-back discount amount, paid ad spend, legal call override, or first public store release.
