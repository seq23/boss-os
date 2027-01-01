/**
 * THE DEVELOPER ALERT SENDER (her words 26 Dec 2026: the full agents never stand down). One email, to
 * the developer's own two addresses, when Simone or Noelle goes quiet, gets stuck or costs too much, or
 * when a passkey is saved for Agent Bridge approvals.
 *
 * It takes no recipient and no sender from its caller: both are decided here, so nothing that reaches
 * this file can email anyone else. Its two callers each hold their own once-only rule: agents/heartbeat.ts
 * (once per block) and agentBridge/passkeyNotice.ts (once per passkey). Held to all of that by
 * scripts/validate/spry-vc-never-sends.mjs.
 */
import type { Env } from "../env";
import { ownerGmail } from "../../../shared/boss/settings/ownerAddresses.mjs";
import type { OwnerMinimum } from "../../../shared/boss/mail/ownerLayout.mjs";
import { throughOwnerDoor } from "./ownerDoor";
import { stageSentMail } from "./history";
import { mailboxAllowed } from "../commands/google";
import { serviceAccountFrom, mintComposeToken } from "../wealth/gmailDraft";

const ALERT_MAILBOX = "sequoia@westpeek.ventures";

export interface AlertDraft { subject: string; text: string; html: string; minimum: OwnerMinimum }

const b64 = (s: string) => {
  let out = "";
  for (const byte of new TextEncoder().encode(s)) out += String.fromCharCode(byte);
  return btoa(out);
};
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

export async function sendDeveloperAlert(env: Env, draft: AlertDraft, opts: { where: string; employee: string }, fetchImpl: typeof fetch, now: number): Promise<void> {
  const to = [...new Set([ownerGmail(env), ALERT_MAILBOX])].join(", ");
  const mail = await throughOwnerDoor(env, { to, subject: draft.subject, text: draft.text, html: draft.html }, { where: opts.where, replyTo: ALERT_MAILBOX, minimum: draft.minimum, repair: false });
  const creds = serviceAccountFrom(env);
  if (!creds || !mailboxAllowed(ALERT_MAILBOX)) throw new Error("there is no Google key to send with");
  const token = await mintComposeToken(creds, ALERT_MAILBOX, fetchImpl, now);
  if (!token.ok) throw new Error(`Google refused the sign-in (${token.status})`);
  const edge = `beat-${now}`;
  const part = (type: string, body: string) => `--${edge}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(b64(body))}`;
  const raw = [
    `From: Boss OS <${ALERT_MAILBOX}>`, `To: ${to}`, `Subject: =?UTF-8?B?${b64(mail.subject)}?=`, "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${edge}"`, "",
    `${part("text/plain", mail.text)}${part("text/html", mail.html ?? draft.html)}--${edge}--`,
  ].join("\r\n");
  const receipt = await stageSentMail(env, { from: ALERT_MAILBOX, to, subject: mail.subject, text: mail.text, html: mail.html ?? draft.html, raw, employee_id: opts.employee });
  try {
    const res = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { authorization: `Bearer ${token.token}`, "content-type": "application/json" },
      body: JSON.stringify({ raw: b64(raw).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Gmail refused the send (${res.status})`);
    const j = (await res.json()) as { id?: string };
    await receipt.accepted(j.id ?? "");
  } catch (e) {
    await receipt.failed();
    throw e;
  }
}
