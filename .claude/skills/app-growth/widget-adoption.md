# Home and lock screen widget adoption

A user who installs your home-screen or lock-screen widget sees your app dozens of times a day without a single push notification — cutting churn dramatically at zero ongoing cost. Yet almost nobody discovers a widget on their own unless the app **shows them their own live widget first** right after a meaningful win.

## 1. What to do BEFORE asking someone to add your widget

Never drop a generic "We have a widget!" popup on day one. Follow this three-step sequence:

1. **Wait for a real win (`firstValueCompleted === true` and session 2+):** Trigger only after the user has saved or created the exact content the widget will display (e.g., chosen a daily focus, saved a daily reading/quote, or set an upcoming event countdown).
2. **Show a real mini-preview populated with their own live data:** Render a crisp 1:1 visual preview card (styled like the iOS/Android widget at 320 px and 390 px) showing *their* actual next item, countdown, or quote — not lorem ipsum or placeholder art.
3. **Give a 2-step OS instruction card (and respect cooldown):**
   - Step 1: Long-press an empty spot on your Home Screen and tap **Edit / +**.
   - Step 2: Search for the app name and pick **Small** or **Medium**.
   - Include a clear **"Done"** and **"Not now"** button (`>= 44 pt` / `48 dp`). On dismiss, set a 21-day cooldown in `OfferArbitrator` (`widget_preprompt`).

## 2. Privacy and lock-screen redaction rules (non-negotiable)

- **Zero-content rule for privacy vaults and sensitive legal/credit apps:** Never ship a widget that exposes private proof photos, file counts, vault folder names, debt/creditor reminders, or health/weight measurements on a Home Screen or Lock Screen. For privacy-vault apps, skip widgets entirely.
- **Lock-screen privacy toggle:** For productivity, focus, or faith/mindfulness widgets, provide a simple **"Hide sensitive details on Lock Screen"** option (using iOS `privacySensitive()` / redacted placeholder view when the device is locked; https://developer.apple.com/documentation/widgetkit/creating-a-widget-extension).

## 3. Refresh budgets and offline behavior

- **Respect OS timeline budgets:** Apple WidgetKit caps timeline reloads (roughly 40–70 reloads per day); Android `AppWidgetProvider` throttles updates to conserve battery (https://developer.android.com/develop/ui/views/appwidgets/overview). Schedule a clean timeline of upcoming local entries (e.g., next 24 hours or next 7 days) instead of polling a server every 15 minutes.
- **Sync on key local mutations:** Call widget timeline reload only when the user updates the underlying data (new focus block, updated event date, changed daily preference) — never on every screen focus.
- **Offline resilience:** Store the widget payload in shared local storage (iOS App Group `UserDefaults` / Android `SharedPreferences`) so the widget always renders cleanly in airplane mode.

## 4. Drop-in TypeScript widget-adoption gate

```ts
export interface WidgetAdoptionInput {
  platformSupportsWidgets: boolean;
  appAllowsWidgets: boolean; // false for privacy vaults or sensitive lock-screen categories
  alreadyHasWidgetInstalled: boolean;
  sessionCount: number;
  hasLiveWidgetData: boolean;
  inCrisisOrSafetyFlow: boolean;
}

export function isEligibleForWidgetPreprompt(input: WidgetAdoptionInput): boolean {
  if (!input.platformSupportsWidgets) return false;
  if (!input.appAllowsWidgets) return false;
  if (input.alreadyHasWidgetInstalled) return false;
  if (input.inCrisisOrSafetyFlow) return false;
  if (input.sessionCount < 2) return false;
  if (!input.hasLiveWidgetData) return false;
  return true;
}
```

### Extending existing widget modules
- If a repo already has an `expo-widgets` / WidgetKit extension and `WidgetSync` + `WidgetSettings`, **extend it** by adding the post-win visual pre-prompt sheet gated by `OfferArbitrator` (`widget_preprompt`) rather than rewriting the extension.
- Track widget presence where supported (e.g., `WidgetCenter.getCurrentConfigurations` on iOS) so users who already added the widget never see the adoption prompt again.

## 5. Required tests before shipping

- `isEligibleForWidgetPreprompt` returns `false` on session 1, when `hasLiveWidgetData` is `false`, when `alreadyHasWidgetInstalled` is `true`, or when `appAllowsWidgets` is `false`.
- Pre-prompt passes through `OfferArbitrator` (`widget_preprompt`, 21-day cooldown) and never collides with a paywall, notification prompt, or rating ask in the same session.
- Preview card renders cleanly at 320 px and 390 px in light and dark mode without horizontal overflow.
- Redaction toggle hides personal/private strings when lock-screen privacy is enabled.
