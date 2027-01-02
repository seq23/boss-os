# Contextual notification priming and silent opt-out recovery

Asking for OS notification permission on cold launch burns your one system prompt before the user knows why they would ever want alerts. Once they tap "Don't Allow", iOS will never show the system prompt again — and most apps either give up forever or nag with annoying popups.

Top-retaining apps separate **value-first priming** from **silent Settings recovery**, while keeping lock-screen copy strictly private.

## 1. Contextual priming (when to ask — and when never to)

- **Never call `Notifications.requestPermissionsAsync()` on app launch or during onboarding before first value.**
- **Trigger only when the user creates or saves something worth reminding them about:**
  - Setting a daily routine, morning briefing, or evening wind-down time.
  - Recording a dated deadline or milestone (e.g., an upcoming event date or a 30-day follow-up window).
  - Turning on a reminder toggle inside a feature screen.
- **Two-step soft pre-prompt first:** Show a concise 2-line in-app card explaining the *exact* single alert they will get and how often (e.g., "One morning reminder at 8:00 AM — turn off anytime"), with **"Turn on reminders"** and **"Not now"**.
  - Only call the OS `requestPermissionsAsync()` when they tap **"Turn on reminders"**.
  - If they tap **"Not now"**, record a 14-day cooldown in `OfferArbitrator` (`notif_preprompt`) — you still preserve the real OS prompt for later!

## 2. Silent opt-out recovery (winning back users who tapped "Don't Allow")

When `Notifications.getPermissionsAsync()` returns `status === 'denied'` and `canAskAgain === false`:
- **Never show a blocking modal.**
- **Render a quiet, contextual inline Settings row** ONLY where the user is actually interacting with reminders or settings (e.g., "Reminders are off in phone Settings → Open Settings") calling `Linking.openSettings()`.
- **Re-check on foreground (`AppState` change to `'active'`):** The second the user returns from phone Settings after toggling notifications on, immediately re-read `getPermissionsAsync()`, reschedule their pending local reminders, and clear the inline warning banner without making them tap anything again.

## 3. Lock-screen privacy defaults (non-negotiable)

Notifications appear on locked screens where bystanders, spouses, coworkers, or children can read them.
- **Default to ambient, redacted wording:** Never put creditor names, debt amounts, dispute statuses, health/weight metrics, private journal text, or vault photo/folder names in a notification title or body.
- **Zero-network privacy vaults:** Send zero remote push tokens and zero vault-content alerts.
- **Local-first scheduling (`expo-notifications`):** Prefer local scheduled notifications (https://docs.expo.dev/versions/latest/sdk/notifications/) over remote push servers wherever reminders are date/time-based — zero server infrastructure, zero push-token tracking, and works offline.

## 4. Drop-in TypeScript priming and recovery helper (Expo)

```ts
import * as Notifications from 'expo-notifications';
import { Linking } from 'react-native';

export type NotifPermissionState = 'granted' | 'undetermined' | 'denied_recoverable';

export async function readNotificationState(): Promise<NotifPermissionState> {
  const perms = await Notifications.getPermissionsAsync();
  if (perms.granted) return 'granted';
  if (perms.status === 'denied' && perms.canAskAgain === false) {
    return 'denied_recoverable';
  }
  return 'undetermined';
}

export async function handleReminderEnableTap(): Promise<'granted' | 'opened_settings' | 'declined'> {
  const state = await readNotificationState();

  if (state === 'granted') return 'granted';

  if (state === 'denied_recoverable') {
    await Linking.openSettings();
    return 'opened_settings';
  }

  const requested = await Notifications.requestPermissionsAsync({
    ios: { allowAlert: true, allowBadge: false, allowSound: true },
  });

  return requested.granted ? 'granted' : 'declined';
}
```

### Extending existing reminder modules
- If a repo already has `localReminders.ts` or `push.ts`, **extend that file** to return `NotifPermissionState` and wire the `denied_recoverable` → `Linking.openSettings()` path plus foreground re-sync. Never create a second reminder service.

## 5. Required tests before shipping

- Cold app open never invokes `requestPermissionsAsync()`.
- Tapping "Not now" on the pre-prompt does not call `requestPermissionsAsync()` and sets a 14-day cooldown in `OfferArbitrator`.
- When `status === 'denied'` and `canAskAgain === false`, tapping the inline recovery row calls `Linking.openSettings()` instead of calling `requestPermissionsAsync()` into a no-op.
- Returning to foreground after granting permission in Settings immediately clears the inline warning and reschedules local reminders.
- Automated string test verifies zero sensitive keywords (health metrics, creditor names, vault labels) appear in scheduled notification templates.
