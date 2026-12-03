/**
 * DAILY "MAIL THAT NEEDS YOU" FROM PERSONAL GMAIL (29 Nov 2026 Chief of Staff plan, PR 5).
 *
 * Pure selector + morning-section builder:
 *  - Unreadable inbox -> NAMED STOP [PERSONAL_GMAIL_UNREAD], never "0".
 *  - Empty day (0 threads needing Sequoia) -> returns null (no section posted).
 *  - Selects real human threads waiting on Sequoia (never bulk/newsletters/no-reply),
 *    prioritizing senders she writes to or opens (reusing the inbox-tidy engagement math),
 *    each paired with a word-for-word draft ready for her tap.
 *  - Step 0 inbox clean-out remains strictly dry-run until Sequoia's explicit OK.
 */

export const MAX_MAIL_NEEDS_YOU = 5;
export const INBOX_TIDY_MODE = "dry-run";

const AUTOMATED_SENDER_RE = /\b(?:no-?reply|donotreply|notifications?|mailer-daemon|newsletter|digest|marketing|promo|updates?|billing|receipts?)\b/i;

export function isHumanThreadNeedingReply(thread) {
  if (!thread || typeof thread !== "object") return false;
  if (thread.hasListUnsubscribe) return false;
  if (thread.lastMessageFromOwner) return false;
  if (thread.isAutomated || AUTOMATED_SENDER_RE.test(String(thread.from ?? ""))) return false;
  if (!thread.from || !thread.subject) return false;
  // Reuses inbox-tidy engagement math: keep senders she writes to, opens, or explicitly starred/important.
  const engaged = Boolean(thread.ownerRepliedBefore || thread.ownerOpenedBefore || thread.important || thread.directQuestion);
  return engaged;
}

/**
 * Build the morning-email section for "Mail that needs you".
 * Returns:
 *  - `{ stop: "NAMED STOP [PERSONAL_GMAIL_UNREAD] ...", section: null }` when inbox is unreadable
 *  - `{ stop: null, section: null, count: 0 }` on an empty day (no section posted)
 *  - `{ stop: null, section, count }` with up to MAX_MAIL_NEEDS_YOU Decide cards + ready drafts
 */
export function buildMailNeedsYouSection(threads, { inboxUnreadError = null, tapBaseUrl = "https://boss.sequoiataylor.com/tap" } = {}) {
  if (inboxUnreadError) {
    return {
      stop: `NAMED STOP [PERSONAL_GMAIL_UNREAD] Could not read personal Gmail: ${String(inboxUnreadError)}`,
      section: null,
      count: null,
    };
  }
  if (!Array.isArray(threads)) {
    return {
      stop: "NAMED STOP [PERSONAL_GMAIL_UNREAD] Personal Gmail returned no thread list.",
      section: null,
      count: null,
    };
  }

  const waiting = threads
    .filter(isHumanThreadNeedingReply)
    .sort((a, b) => (Number(b.ownerRepliedBefore) - Number(a.ownerRepliedBefore)) || ((b.receivedAt ?? 0) - (a.receivedAt ?? 0)))
    .slice(0, MAX_MAIL_NEEDS_YOU);

  if (waiting.length === 0) {
    return { stop: null, section: null, count: 0 };
  }

  const cards = waiting.map((t) => {
    const draftText = String(t.draftText ?? "").trim();
    const token = t.tapToken ? String(t.tapToken) : null;
    return {
      title: `${t.fromName ? `${t.fromName} (${t.from})` : t.from}: ${t.subject}`,
      body: t.summary ? String(t.summary) : "Waiting on your reply in personal Gmail. Nothing goes until you tap Send.",
      draft: draftText
        ? { heading: "Draft reply, word for word (nothing sends without your tap)", text: draftText }
        : null,
      buttons: token
        ? [
            { label: "Send", url: `${tapBaseUrl}/${token}/send` },
            { label: "Change", url: `${tapBaseUrl}/${token}/change` },
            { label: "Try again", url: `${tapBaseUrl}/${token}/retry` },
          ]
        : [],
    };
  });

  return {
    stop: null,
    count: waiting.length,
    section: {
      title: `Mail that needs you (${waiting.length})`,
      note: "Personal Gmail threads waiting on you, with drafts ready. Inbox clean-out remains in dry-run until your OK.",
      cards,
    },
  };
}
