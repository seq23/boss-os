/**
 * SIMONE'S OWN-ADDRESS SENDING & DRAFTS FOR SEQUOIA'S YES (29 Nov 2026 Chief of Staff plan, PRs 3 & 4).
 *
 * Pure policy + validation shared between the Worker tools (`simoneTools.ts`) and tests:
 *  - `send_as_simone` (RETIRED 26 Dec 2026: it skipped the send gates; the tool refuses, `send_outreach` replaces it):
 *    writes freely from Simone's own address (simone@sequoiataylor.com) on an
 *    authorised task, capped per day, one message per recipient per task, NEVER in Sequoia's name,
 *    NEVER asking for money, NEVER from or to spry.vc, and ALWAYS logged on Decided for you.
 *  - `draft_for_her`: files a word-for-word draft for Sequoia's tap (Send / Change / Try again in
 *    Decide). A Gmail draft is refused: this tool has no writer for one. NEVER sends without her tap.
 */

import { findEntry } from "../businessMap.mjs";
import { DEFAULT_MAILBOX, WORKSPACE_MAILBOXES } from "./parse.mjs";

const WEST_PEEK_KEYS = ["west-peek", "west-peek-ventures"];

export const SIMONE_OWN_MAILBOX = "simone@sequoiataylor.com";
export const SIMONE_OWN_SEND_DAILY_CAP = 5;
export const NOELLE_OWN_MAILBOX = "noelle@sequoiataylor.com";
/**
 * The assistants that send from an address of their own. Both go through one gated path and share one
 * daily cap. A mail answers to the name that signed it: each address is received by Boss OS.
 */
export const ASSISTANT_SENDERS = Object.freeze({
  simone: Object.freeze({ key: "simone", name: "Simone", mailbox: SIMONE_OWN_MAILBOX, source: "simone_send" }),
  noelle: Object.freeze({ key: "noelle", name: "Noelle", mailbox: NOELLE_OWN_MAILBOX, source: "noelle_send" }),
});
/** Addresses the Mac job sends from: a row from one of these waits in 'outbox', never a Worker mailbox. */
export const ASSISTANT_MAILBOXES = Object.freeze(Object.values(ASSISTANT_SENDERS).map((s) => s.mailbox));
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
export function validateSimoneOwnSend(input, { sentToday = 0, dailyCap = SIMONE_OWN_SEND_DAILY_CAP, sender = "simone" } = {}) {
  const who = ASSISTANT_SENDERS[sender];
  if (!who) return { ok: false, code: "UNKNOWN_SENDER", reason: "No assistant by that name sends mail." };
  const from = String(input?.from ?? who.mailbox).trim().toLowerCase();
  const to = String(input?.to ?? "").trim().toLowerCase();
  const subject = String(input?.subject ?? "").trim();
  const body = String(input?.body ?? "").trim();

  if (isForbiddenDomain(from) || isForbiddenDomain(to) || /\bspry\.vc\b/i.test(`${from} ${subject}`)) {
    return { ok: false, code: "SPRY_VC_FORBIDDEN", reason: "spry.vc is never used by Simone's own-address sender." };
  }
  if (from !== who.mailbox) {
    return { ok: false, code: `SENDER_MUST_BE_${who.key.toUpperCase()}`, reason: `${who.name} sends only from ${who.mailbox}, never in Sequoia's name.` };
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
    return { ok: false, code: "IN_SEQUOIA_NAME_FORBIDDEN", reason: `${who.name} never writes or signs in Sequoia's name; use draft_for_her instead.` };
  }
  if (sentToday >= dailyCap) {
    return { ok: false, code: `${who.key.toUpperCase()}_DAILY_SEND_CAP`, reason: `Daily send cap (${dailyCap}, shared by Sequoia's assistants) reached.` };
  }

  return { ok: true, from: who.mailbox, replyTo: who.mailbox, to, subject, body };
}

/** Build the Decided-for-you decision payload for an assistant's own-address send. */
export function simoneSendDecision({ to, subject, taskId, recipientName = null, sender = "simone" }) {
  const who = recipientName ? `${recipientName} (${to})` : to;
  const assistant = ASSISTANT_SENDERS[sender] ?? ASSISTANT_SENDERS.simone;
  return {
    by: assistant.key,
    business: "personal",
    kind: "public",
    // The list takes 300 characters; a longer line is refused and the send would not show at all.
    what: `Sent email from ${assistant.name}'s address to ${who}: ${subject}`.slice(0, 300),
    why: `Sent as ${assistant.name} (never in Sequoia's name, no money ask) to complete an authorised task.`,
    undo: `Follow up or clarify from ${assistant.name}'s mailbox, where replies go; outbound mail cannot be unsent.`,
    source: "agent",
    source_ref: `${assistant.source}:${taskId}:${to.toLowerCase()}`,
  };
}

/**
 * Validate a `draft_for_her` request (PR 4: drafts for Sequoia's yes).
 * Never sends — only validates the draft that will be shown in Decide (Send / Change / Try again).
 * The gmail_draft channel passes here and is refused by the tool, which has no writer for it.
 */
export function validateDraftForHer(input) {
  const channel = input?.channel === "gmail_draft" ? "gmail_draft" : "decide";
  const business = findEntry(String(input?.business ?? ""))?.key;
  const fallback = channel === "gmail_draft" ? "personal_gmail" : WEST_PEEK_KEYS.includes(business) ? DEFAULT_MAILBOX : "";
  const from = String(input?.from || fallback).trim().toLowerCase();
  const to = String(input?.to ?? "").trim().toLowerCase();
  const subject = String(input?.subject ?? "").trim();
  const body = String(input?.body ?? "").trim();
  const recipientName = typeof input?.recipient_name === "string" && input.recipient_name.trim()
    ? input.recipient_name.trim().slice(0, 80)
    : null;

  if (isForbiddenDomain(from) || /\bspry\.vc\b/i.test(from)) {
    return { ok: false, code: "SPRY_VC_FORBIDDEN", reason: "spry.vc drafts require the broker-dealer sick-day path." };
  }
  // A tap on a draft from an assistant's own address would send with no footer and no unsubscribe link.
  if (ASSISTANT_MAILBOXES.includes(from)) {
    return { ok: false, code: "OWN_ADDRESS_USES_SEND_OUTREACH", reason: "Mail from an assistant's own address goes through the gated send, which holds it for Sequoia when it must." };
  }
  if (channel === "decide" && !from) {
    return { ok: false, code: "FROM_REQUIRED", reason: "Say which of her mailboxes it goes from (from), or name the business (business) when it is West Peek's. Never send other mail from the West Peek mailbox by default." };
  }
  if (channel === "decide" && !WORKSPACE_MAILBOXES.includes(from)) {
    return { ok: false, code: "FROM_CANNOT_SEND", reason: `Her tap cannot send from ${from}. It can send from: ${WORKSPACE_MAILBOXES.join(", ")}. Her Send cannot use any other address yet.` };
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
