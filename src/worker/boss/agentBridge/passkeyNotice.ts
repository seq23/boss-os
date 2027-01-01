/**
 * Every passkey saved for bridge approvals is emailed to her: if she did not add it, this is how she finds out.
 * A send that fails leaves notified_at empty; the page says so and the bridge's hourly pass tries again.
 */
import { ownerEmail } from "../../../shared/boss/mail/ownerLayout.mjs";
import type { Env } from "../env";
import { sendDeveloperAlert, type AlertDraft } from "../mail/alertSend";

export function passkeyEmail(): AlertDraft {
  const subject = "A passkey was saved for Agent Bridge approvals";
  return ownerEmail({
    who: "Kendra", layout: "note", subject,
    why: "A passkey is what says yes to Agent Bridge work as you.",
    act: "If you just added it, do nothing. If you did not: in Cloudflare, save a new BRIDGE_PASSKEY_SETUP_CODE, then use it on your phone to replace every passkey.",
    happened: "A passkey was saved on the Agent Bridge page.",
  });
}

export function setupCodeStoppedEmail(): AlertDraft {
  const subject = "Ten wrong setup codes for Agent Bridge, so setup stopped for an hour";
  return ownerEmail({
    who: "Kendra", layout: "note", subject,
    why: "The setup code is what lets a phone save the passkey that says yes as you.",
    act: "If that was you, wait an hour and type the code exactly as saved. If it was not: someone has your Boss OS passcode, so change it, and save a new BRIDGE_PASSKEY_SETUP_CODE in Cloudflare.",
    happened: "Ten wrong setup codes were typed within an hour.",
  });
}

/** Sent once, by the tenth wrong code. A send that fails changes nothing: the codes stay stopped. */
export async function sendSetupCodeStopped(env: Env, now: number): Promise<void> {
  try {
    await sendDeveloperAlert(env, setupCodeStoppedEmail(), { where: "bridge_passkey", employee: "emp_chief" }, fetch.bind(globalThis), now);
  } catch {
    console.warn(JSON.stringify({ level: "warn", what: "bridge_setup_code_notice_unsent" }));
  }
}

/** True when nothing is left waiting to be told. */
export async function sendPasskeyNotices(env: Env, now: number): Promise<boolean> {
  const { results } = await env.DB
    .prepare("SELECT id FROM agent_bridge_passkeys WHERE notified_at IS NULL ORDER BY created_at LIMIT 5")
    .all<{ id: string }>();
  let all = true;
  for (const key of results) {
    try {
      await sendDeveloperAlert(env, passkeyEmail(), { where: "bridge_passkey", employee: "emp_chief" }, fetch.bind(globalThis), now);
      await env.DB.prepare("UPDATE agent_bridge_passkeys SET notified_at = ? WHERE id = ?").bind(now, key.id).run();
    } catch {
      all = false;
      console.warn(JSON.stringify({ level: "warn", what: "bridge_passkey_notice_unsent" }));
    }
  }
  return all;
}
