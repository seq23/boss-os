/**
 * THE ONE ROUTING TABLE FOR BOSS OS ALERTS (30 Dec 2026).
 *
 * Every alert becomes a card for its owner first; Simone, the boss of every Boss OS agent, is rung when the card
 * is past its deadline. Before this table an alert was only an email to the owner, so it never became Simone's
 * work ("simone was the boss of everybody so it ultimately falls on her to do it or delegate").
 *
 *   lane    growth  Noelle's own cards (records only: an outage is never a growth duty)
 *           worker  a worker's own job: the worker who sent it
 *           system  the machine itself: Simone
 *   urgency urgent  due in one hour, any hour (lead forms, outages, money, an alert nobody named)
 *           site    due in two business hours (Monday to Friday, 09:00 to 17:00 Central)
 *           normal  due at the next 06:30 Central
 *           record  a report, digest or question to the owner: recorded closed, never rings anyone
 *
 * `what` is the only description a model ever reads about a card. A card's subject and the mail's body are
 * never put in a turn: they can quote outside text.
 */
export const BOSS_SEAT = "emp_chief";
export const GROWTH_SEAT = "emp_growth";
export const UNKNOWN_KIND = "unclassified";

const kind = (lane, urgency, what, uncapped = false) => Object.freeze({ lane, urgency, what, uncapped });

/** Open cards one sender may hold of one kind; the next alert is folded into the newest. Outages and lead forms are never folded. */
export const SENDER_CAP = 5;

/** Sent with a kind so the sender list stays complete, but not part of the alert door. */
export const NOT_ALERTS = Object.freeze(["youtube-comments"]);

export const ALERT_KINDS = Object.freeze({
  // Outages and lead forms are Simone's. Any job raises these through POST /api/boss/alarms/alert.
  "checkout-down": kind("system", "urgent", "A selling site cannot open a checkout. Get its checkout working, or delegate it.", true),
  "site-down": kind("system", "urgent", "A site is not serving. Get it serving, or delegate it.", true),
  "site-check": kind("system", "site", "A check on a site failed. Open the site, find why and get it fixed."),
  "draft-waiting": kind("system", "urgent", "An ask she emailed has waited a day and is not done; a backup model may have drafted it, and a draft is never sent. The ref is mail-task:<task id>. Read that task, do the work, and answer her.", true),
  "sign-in-dead": kind("system", "urgent", "An AI sign-in was refused and the agents are skipping it. The ref is lane:<place>:<family>. Get the sign-in renewed; the card closes by itself once the sign-in answers.", true),
  "lead-watch": kind("system", "urgent", "A lead form is not bringing leads through. Check the form and the lead's record.", true),
  "form-mailer": kind("system", "urgent", "A form's mail did not go out. Check the form and get the message through.", true),
  // Uncapped: a folded card's ref never reaches Simone.
  "night-step": kind("system", "urgent", "A night-shift step failed and the night shift has let go of it. The ref is night:<plan>/<step>/<digest>, naming the plan and the step. Get it fixed: file a repair, or open a card for a seat, with that plan and step.", true),

  "tiktok-lost": kind("system", "urgent", "Buffer was asked to take a TikTok video and nothing shows whether it did. It is stopped and never sent again by itself. Open Buffer and look for it on that account, then find why the answer was lost.", true),
  "tiktok-queue": kind("system", "urgent", "A business's TikTok was turned off and Buffer has not shown its queue empty. Open Buffer, remove that business's scheduled TikTok posts, then find why the removal failed.", true),

  // A worker's own job.
  "job-alert": kind("worker", "normal", "A job sent a notice by hand. Read the job's log and make the job work."),
  "publish-note": kind("worker", "record", "A publishing note: a post went out, or one waits for her yes."),

  // The machine.
  "mac-quiet": kind("system", "urgent", "The Mac has stopped reporting, so its jobs are not running. Find which jobs are waiting."),
  "money-at-risk": kind("system", "urgent", "Money is at risk. Read the risk record and stop the loss."),
  [UNKNOWN_KIND]: kind("system", "urgent", "An alert with no known kind. Find the sender and add its kind to the routing table."),

  // Reports, digests and questions to the owner. Recorded so the list is complete; nothing rings.
  "daily-email": kind("system", "record", "A morning email or briefing."),
  "weekly-report": kind("worker", "record", "A weekly report."),
  "growth-card": kind("growth", "record", "Noelle's weekly or launch card."),
  "finds": kind("worker", "record", "A list of finds for the owner to choose from."),
  "reminder": kind("worker", "record", "A reminder to the owner."),
  "owner-question": kind("worker", "record", "A question only the owner can answer."),
  "task-notice": kind("worker", "record", "A task notice. Stopped work already reaches Simone before this mail is sent."),
  "repo-change": kind("worker", "record", "The state of a change the owner asked for."),
  "meeting-prep": kind("worker", "record", "Preparation for a meeting."),
});

/** A kind nobody wrote down is Simone's, never dropped. */
export function alertKind(name) {
  const written = String(name ?? "").replaceAll("_", "-");
  return Object.prototype.hasOwnProperty.call(ALERT_KINDS, written) ? written : UNKNOWN_KIND;
}

/** Who owns a card of this kind. `senderSeat` is the seat that sent the alert. */
export function alertOwner(name, { senderSeat = null } = {}) {
  const { lane } = ALERT_KINDS[alertKind(name)];
  if (lane === "growth") return GROWTH_SEAT;
  if (lane === "worker") return senderSeat || BOSS_SEAT;
  return BOSS_SEAT;
}
