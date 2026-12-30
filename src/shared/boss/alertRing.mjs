/**
 * THE ONE ROUTING TABLE FOR BOSS OS ALERTS (30 Dec 2026).
 *
 * Every alert becomes a card for its owner first; Simone, the boss of every Boss OS agent, is rung when the card
 * is past its deadline. Before this table an alert was only an email to the owner, so it never became Simone's
 * work ("simone was the boss of everybody so it ultimately falls on her to do it or delegate").
 *
 *   lane    growth  selling, family, friend and client sites: Noelle. While she is off they wait in her queue,
 *                   with no acting growth director and nobody rung (her ruling 30 Dec 2026)
 *           worker  a worker's own job: the worker who sent it
 *           system  the machine itself: Simone
 *   urgency urgent  Simone is rung after one hour
 *           normal  Simone is rung at the next 06:30 Central
 *           record  a report, digest or question to the owner: recorded closed, never rings anyone
 *
 * `what` is the only description a model ever reads about a card. A card's subject and the mail's body are
 * never put in a turn: they can quote outside text.
 */
export const BOSS_SEAT = "emp_chief";
export const GROWTH_SEAT = "emp_growth";
export const UNKNOWN_KIND = "unclassified";

const kind = (lane, urgency, what) => Object.freeze({ lane, urgency, what });

export const ALERT_KINDS = Object.freeze({
  // Sites. Any job raises these through POST /api/boss/alarms/alert.
  "checkout-down": kind("growth", "urgent", "A selling site cannot open a checkout. Get its checkout working, or delegate it."),
  "site-down": kind("growth", "urgent", "A site is not serving. Get it serving, or delegate it."),
  "site-check": kind("growth", "normal", "A check on a site failed. Open the site, find why and get it fixed."),
  "youtube-comments": kind("growth", "normal", "New YouTube comments are waiting on an answer."),

  // A worker's own job.
  "job-alert": kind("worker", "normal", "A job sent a notice by hand. Read the job's log and make the job work."),
  "publish-note": kind("worker", "normal", "A publish step needs attention. Read the publish record and finish it."),

  // The machine.
  "mac-quiet": kind("system", "urgent", "The Mac has stopped reporting, so its jobs are not running. Find which jobs are waiting."),
  "money-at-risk": kind("system", "urgent", "Money is at risk. Read the risk record and stop the loss."),
  [UNKNOWN_KIND]: kind("system", "normal", "An alert with no known kind. Find the sender and add its kind to the routing table."),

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
  return Object.prototype.hasOwnProperty.call(ALERT_KINDS, name ?? "") ? name : UNKNOWN_KIND;
}

/** The kinds that are Noelle's, and so wait while she is off. */
export const GROWTH_KINDS = Object.freeze(Object.keys(ALERT_KINDS).filter((k) => ALERT_KINDS[k].lane === "growth"));

/** Who owns a card of this kind. `senderSeat` is the seat that sent the alert. */
export function alertOwner(name, { senderSeat = null } = {}) {
  const { lane } = ALERT_KINDS[alertKind(name)];
  if (lane === "growth") return GROWTH_SEAT;
  if (lane === "worker") return senderSeat || BOSS_SEAT;
  return BOSS_SEAT;
}
