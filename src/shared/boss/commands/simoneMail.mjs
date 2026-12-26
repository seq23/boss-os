/**
 * SIMONE'S OWN-ADDRESS SENDING & DRAFTS FOR SEQUOIA'S YES (29 Nov 2026 Chief of Staff plan, PRs 3 & 4).
 *
 * Pure policy + validation shared between the Worker tools (`simoneTools.ts`) and tests:
 *  - `send_as_simone` (RETIRED 26 Dec 2026: it skipped the send gates; the tool refuses, `send_outreach` replaces it):
 *    writes freely from Simone's own address (simone@sequoiataylor.com) on an
 *    authorised task, capped per day, one message per recipient per task, NEVER in Sequoia's name,
 *    NEVER asking for money, NEVER from or to spry.vc, and ALWAYS logged on Decided for you.
 *  - `draft_for_her`: files a word-for-word draft for Sequoia's tap (Send / Change / Try again in
 *    Decide, or Gmail Drafts for personal Gmail). NEVER sends without her tap.
 */
export const SIMONE_OWN_MAILBOX = "simone@sequoiataylor.com";
export const SIMONE_OWN_SEND_DAILY_CAP = 5;
export const FORBIDDEN_SIMONE_DOMAINS = Object.freeze(["spry.vc"]);

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/**
 * Patterns that impersonate Sequoia or sign off in her name.
 * Simone writes as Simone ("— Simone, Chief of Staff to Sequoia Taylor" is fine, signing as Sequoia is NOT).
 */
const IN_HER_NAME_PATTERNS = [
  /(?:^|\n)\s*(?:—|–|--|-|best,|thanks,|thank you,|warmly,|sincerely,|regards,|cheers,)?\s*sequoia(?:\s+taylor)?\s*[.!]?\s*$/im,
  /\b(?:i am|i'm|this is)\s+sequoia\b/i,
  /\bfrom\s+sequoia(?:\s+taylor)?\b/i,
  /\bon behalf of sequoia(?:\s+taylor)?(?:\s*[:—-]\s*sequoia)?$/im,
];

export function isForbiddenDomain(address) {
  const domain = String(address ?? "").trim().toLowerCase().split("@")[1] ?? "";
  return FORBIDDEN_SIMONE_DOMAINS.includes(domain);
}

export function claimsSequoiaName(subject, body) {
  const combined = `${String(subject ?? "")}\n${String(body ?? "")}`;
  return IN_HER_NAME_PATTERNS.some((re) => re.test(combined));
}

/**
 * Validate a `send_as_simone` request. Returns `{ ok: true, to, subject, body, from, replyTo }`
 * or `{ ok: false, code, reason }`.
 */
export function validateSimoneOwnSend(input, { sentToday = 0, dailyCap = SIMONE_OWN_SEND_DAILY_CAP } = {}) {
  const from = String(input?.from ?? SIMONE_OWN_MAILBOX).trim().toLowerCase();
  const to = String(input?.to ?? "").trim().toLowerCase();
  const subject = String(input?.subject ?? "").trim();
  const body = String(input?.body ?? "").trim();

  if (isForbiddenDomain(from) || isForbiddenDomain(to) || /\bspry\.vc\b/i.test(`${from} ${subject}`)) {
    return { ok: false, code: "SPRY_VC_FORBIDDEN", reason: "spry.vc is never used by Simone's own-address sender." };
  }
  if (from !== SIMONE_OWN_MAILBOX) {
    return { ok: false, code: "SENDER_MUST_BE_SIMONE", reason: `Simone sends only from ${SIMONE_OWN_MAILBOX}, never in Sequoia's name.` };
  }
  if (!EMAIL_RE.test(to)) {
    return { ok: false, code: "INVALID_RECIPIENT", reason: "A valid recipient email address is required." };
  }
  if (!subject || subject.length > 140 || /[\r\n]/.test(subject)) {
    return { ok: false, code: "INVALID_SUBJECT", reason: "Subject must be a single line up to 140 characters." };
  }
  if (!body || body.length > 4000) {
    return { ok: false, code: "INVALID_BODY", reason: "Body is required and must be under 4,000 characters." };
  }
  if (claimsSequoiaName(subject, body)) {
    return { ok: false, code: "IN_SEQUOIA_NAME_FORBIDDEN", reason: "Simone never writes or signs in Sequoia's name; use draft_for_her instead." };
  }
  if (sentToday >= dailyCap) {
    return { ok: false, code: "SIMONE_DAILY_SEND_CAP", reason: `Daily send cap (${dailyCap}) reached.` };
  }

  return { ok: true, from: SIMONE_OWN_MAILBOX, replyTo: SIMONE_OWN_MAILBOX, to, subject, body };
}

/** Build the Decided-for-you decision payload for a `send_as_simone` send. */
export function simoneSendDecision({ to, subject, taskId, recipientName = null }) {
  const who = recipientName ? `${recipientName} (${to})` : to;
  return {
    by: "simone",
    business: "personal",
    kind: "public",
    what: `Sent email from Simone's address to ${who}: ${subject}`,
    why: "Sent as Simone (never in Sequoia's name, no money ask) to complete an authorised task.",
    undo: "Follow up or clarify from Simone's mailbox; outbound mail cannot be unsent.",
    source: "worker",
    source_ref: `simone_send:${taskId}:${to.toLowerCase()}`,
  };
}

/**
 * Validate a `draft_for_her` request (PR 4: drafts for Sequoia's yes).
 * Never sends — only validates the draft that will be shown in Decide (Send / Change / Try again)
 * or queued for Gmail Drafts (requires Sequoia's Google "Allow" for personal gmail.compose).
 */
export function validateDraftForHer(input) {
  const channel = input?.channel === "gmail_draft" ? "gmail_draft" : "decide";
  const from = String(input?.from ?? (channel === "gmail_draft" ? "personal_gmail" : "sequoia@sequoiataylor.com")).trim().toLowerCase();
  const to = String(input?.to ?? "").trim().toLowerCase();
  const subject = String(input?.subject ?? "").trim();
  const body = String(input?.body ?? "").trim();
  const recipientName = typeof input?.recipient_name === "string" && input.recipient_name.trim()
    ? input.recipient_name.trim().slice(0, 80)
    : null;

  if (isForbiddenDomain(from) || /\bspry\.vc\b/i.test(from)) {
    return { ok: false, code: "SPRY_VC_FORBIDDEN", reason: "spry.vc drafts require the broker-dealer sick-day path." };
  }
  // A tap on a draft from Simone's own address would send with no footer and no unsubscribe link.
  if (from === SIMONE_OWN_MAILBOX) {
    return { ok: false, code: "OWN_ADDRESS_USES_SEND_OUTREACH", reason: "Mail from Simone's own address goes through send_outreach, which holds it for Sequoia when it must." };
  }
  if (!EMAIL_RE.test(to)) {
    return { ok: false, code: "INVALID_RECIPIENT", reason: "A valid recipient email address is required." };
  }
  if (!subject || subject.length > 200 || /[\r\n]/.test(subject)) {
    return { ok: false, code: "INVALID_SUBJECT", reason: "Draft subject must be a single line up to 200 characters." };
  }
  if (!body || body.length > 8000) {
    return { ok: false, code: "INVALID_BODY", reason: "Draft body is required and must be under 8,000 characters." };
  }
  return {
    ok: true,
    channel,
    from,
    to,
    recipientName,
    subject,
    body,
    requiresTap: true,
    requiresGoogleAllow: channel === "gmail_draft",
  };
}
