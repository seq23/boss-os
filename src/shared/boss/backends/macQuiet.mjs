/**
 * HER MAC HAS GONE QUIET: ONE EMAIL (owner, 16 Dec 2026, Week 1 of the system plan she approved: "an
 * email to me when the Mac has been quiet for a few hours", built on the check that already flags
 * queued work when the Mac stops checking in, not a new system).
 *
 * That check is `macLastSeen` (queue/freeRung.ts: the newest check-in of her private device), counted
 * in the hours her Mac's poll runs (`pollingHoursMs`, parkedWait.mjs), the same clock the reaper's
 * `mac_silent` reason reads (backends/claimDeadline.ts). The reaper writes that reason into each run's
 * record after four polling hours; nothing told HER. This tells her once, after three, before that work
 * is stopped: one email per quiet spell (a spell is named by the check-in it follows, so a Mac that
 * comes back and goes quiet again is a new spell). It is sent by the cloud errand-reminders tick
 * (GitHub, scripts/ops/errand-reminders.mjs), never by her Mac's notice drain: that is the machine
 * that is quiet.
 *
 * Pure: no clock, no database. No node imports: the Worker bundles this file.
 */
import { pollingHoursMs } from "./parkedWait.mjs";

/** Three of the poll's hours with no check-in is "quiet". The reaper stops never-claimed work at four. */
export const MAC_QUIET_POLLING_MS = 3 * 3_600_000;
/** The settings key that records the spell already emailed (its last check-in, in ms). */
export const MAC_QUIET_SETTING = "mac_quiet_emailed_for";
/** The first notice of a spell, kept so a retry sends the very same words under the same idempotency key. */
export const MAC_QUIET_PENDING_SETTING = "mac_quiet_pending_notice";
/** The sender's idempotency key for a spell: one email per quiet spell even when the sent-mark is lost. */
export const macQuietSendKey = (spell) => `mac-quiet-${spell}`;

/**
 * Is the quiet-Mac email due? `lastSeenAt` is the Mac's last check-in (ms, null when no Mac is on
 * record), `mailedFor` the spell already emailed. Returns `{ due, reason?, spell?, quiet_polling_ms? }`.
 * Pure.
 */
export function macQuietVerdict({ lastSeenAt, now, mailedFor = null }) {
  const seen = Number(lastSeenAt);
  if (lastSeenAt === null || lastSeenAt === undefined || !Number.isFinite(seen) || seen <= 0) return { due: false, reason: "no_mac_on_record" };
  const quiet = pollingHoursMs(seen, now);
  if (quiet < MAC_QUIET_POLLING_MS) return { due: false, reason: "mac_checked_in", quiet_polling_ms: quiet };
  const spell = String(Math.floor(seen));
  if (String(mailedFor ?? "") === spell) return { due: false, reason: "already_emailed_this_spell", spell, quiet_polling_ms: quiet };
  return { due: true, spell, quiet_polling_ms: quiet };
}

/** "Tue 3:15 PM", Central. Pure. */
export function centralWhen(ms) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(ms));
}

/**
 * The email's words, for the alarm layout (C): what broke, anything lost, what is being done, the one
 * thing to do. `waiting` is how many runs sit parked for a machine to claim them. Pure.
 */
export function macQuietNotice({ lastSeenAt, now, waiting = 0 }) {
  const hours = Math.max(1, Math.floor((Number(now) - Number(lastSeenAt)) / 3_600_000));
  const n = Math.max(0, Math.floor(Number(waiting) || 0));
  const when = centralWhen(Number(lastSeenAt));
  const jobs = n === 0 ? "No job is waiting for it right now" : n === 1 ? "1 job is waiting for it to pick it up" : `${n} jobs are waiting for it to pick them up`;
  return {
    subject: `Your Mac has not checked in for ${hours} hour${hours === 1 ? "" : "s"}`,
    why: `Your Mac last checked in with Boss OS at ${when} Central, ${hours} hour${hours === 1 ? "" : "s"} ago`,
    act: "Wake your Mac and check it is online",
    broke: `Your Mac stopped checking in with Boss OS at ${when} Central. ${jobs}, and the jobs that run only on your Mac are not running.`,
    lost: n ? "Nothing yet. Work left waiting for about four of your Mac's hours is stopped, so now is the time to wake it." : "Nothing yet.",
    doing: "The jobs that run in the cloud keep running. This email is sent once for this quiet spell.",
    decide: [{ title: "Wake your Mac", body: "Open it or wake it, and check it is on the internet. It checks in by itself within five minutes. Nothing else to do." }],
  };
}
