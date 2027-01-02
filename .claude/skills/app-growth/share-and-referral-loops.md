# Natural post-win share and referral loops

The highest-leverage zero-budget acquisition loop in consumer mobile apps is turning a user's **genuine win** into an artifact they *actually want* to send to one specific person (a partner, spouse, friend, or teammate) — never begging them to spam their contacts list.

## 1. Pick the right loop for the app (never force viral mechanics)

| App type | Natural zero-budget share loop | What NEVER to build |
|---|---|---|
| **Faith, calm, or daily reading apps** | **Post-win visual share card:** After finishing a reading, prayer, or reflection, offer a 1-tap **"Send to someone who needs this"** button rendering a crisp square/vertical card with a subtle app link footer via native OS sharing (`expo-sharing` / `Share.share`). | "Invite 5 friends to unlock prayers" gates, contact-book scraping. |
| **Collaborative / event planners** | **Co-planner handoff invite:** Right after generating a dated plan or checklist, offer **"Share with your partner or helper"** with a read/collaborate link that shows immediate utility before prompting install. | Paywalling partner viewing or forcing the recipient to create an account just to read a shared checklist. |
| **Executive / productivity apps** | **Clean artifact export or quiet referral link:** Let users share a redacted weekly summary/template or copy a plain invite link from Settings/Post-win — status-safe for agency and corporate users. | Spammy MLM-style invite popups or leaking private tasks/health metrics in shared previews. |
| **Private vault or credit self-help apps** | **Low-key Settings-only "Tell a friend" link:** People do not broadcast divorce proof or credit disputes on social feeds. Keep sharing completely optional, quiet, and strictly free of personal data. | Pushing in-flow "Share your dispute!" or "Share your vault!" modals. |

## 2. Recipient experience (where most share loops leak 80% of installs)

Every shared card or link should land on a fast web page that:
1. **Delivers the promised artifact immediately** (the quote, checklist preview, or clear 1-sentence explanation of what the sender uses) — zero forced signup wall.
2. **Shows one clear App Store / Google Play CTA** right below the artifact.
3. **Passes a safe coarse intent** (Part A of `ad-to-paywall-and-meta-signals.md`) for non-privacy-vault apps so the recipient lands on the matching screen after install.

## 3. Store and FTC rules (non-negotiable)

- **Never gate store reviews or tie rewards to ratings** (Apple App Review Guidelines 3.2.2(vi) and 5.6.1: https://developer.apple.com/app-store/review/guidelines/; Google Play policy; FTC 16 CFR Part 465: https://www.ftc.gov/legal-library/browse/rules/consumer-reviews-testimonials-rule).
- **No incentivized referrals without clear disclosure:** If an app ever grants free days or credits for inviting a friend, include a plain disclosure on the invite message/landing page (FTC Endorsement Guides, 16 CFR Part 255: https://www.ftc.gov/legal-library/browse/rules/endorsement-guides). Pure non-incentivized natural sharing (verse cards, co-planner links) avoids reward-fraud and endorsement overhead entirely.
- **Zero unsolicited contact access:** Never request `Contacts` permission just to suggest friends unless the app's core feature requires contact selection; use the native OS Share Sheet so the user picks the recipient in Messages, WhatsApp, or Email with zero permission friction.

## 4. Drop-in TypeScript native share helper (Expo)

```ts
import { Platform, Share } from 'react-native';
import * as Sharing from 'expo-sharing';

export interface ShareTextPayload {
  message: string;
  url?: string;
  title?: string;
}

export async function shareTextSafely(payload: ShareTextPayload): Promise<'shared' | 'dismissed' | 'failed'> {
  try {
    // On iOS, passing both `url` and a URL inside `message` duplicates the link in Messages/Mail.
    const content =
      Platform.OS === 'ios'
        ? { title: payload.title, message: payload.message, url: payload.url }
        : {
            title: payload.title,
            message: payload.url ? `${payload.message}\n${payload.url}` : payload.message,
          };
    const result = await Share.share(content);
    if (result.action === Share.sharedAction) return 'shared';
    return 'dismissed';
  } catch {
    return 'failed';
  }
}

export async function shareImageFileSafely(
  localFileUri: string,
  dialogTitle: string,
): Promise<'shared' | 'unavailable' | 'failed'> {
  try {
    const available = await Sharing.isAvailableAsync();
    if (!available) return 'unavailable';
    await Sharing.shareAsync(localFileUri, { dialogTitle });
    return 'shared';
  } catch {
    return 'failed';
  }
}
```

### Extending existing share modules
- If a repo already ships `ShareCard.tsx` or a `sharing/` co-planner module, **extend it** by surfacing the share CTA cleanly right after the user's highest-pride win (respecting dark mode, 320/390 px layout, and one success haptic tap) rather than building a second share flow.

## 5. Required tests before shipping

- Share helper handles user dismissal (`Share.dismissedAction`) and platform errors silently without showing a crash or red error alert.
- Shared messages and image previews contain zero private user inputs (no vault files, creditor names, or health/weight data).
- Zero `Contacts` permission prompts are added to the binary for basic referral sharing.
- Share CTAs never promise rewards in exchange for an App Store or Google Play review.
