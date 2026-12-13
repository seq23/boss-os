/**
 * INDUSTRY GUIDES MAIL FAN-OUT (owner, 13 Oct 2026). A second, tiny Worker, deployed on its own
 * (workers/industry-guides-mail-fanout/wrangler.toml; no bindings, one secret, no HTTP surface).
 *
 * Cloudflare Email Routing allows one destination per rule, and hello@theindustryguides.com must
 * reach TWO: the owner's inbox (always; never removed) and st@time-2-read.com, the mailbox Monique's
 * outreach engine reads, so a guide prospect's "stop" reply is suppressed exactly as it is for the
 * side businesses. The hello@ routing rule points at this Worker; it forwards every message to both.
 *
 * Each forward is attempted independently: one failing never blocks the other. Only when EVERY
 * forward fails does it reject, so the sender gets a bounce instead of silent loss.
 *
 * THE OWNER'S INBOX IS THIS WORKER'S OWN SECRET, `BOSS_SIDE_INBOX` (13 Dec 2026, #815): set on this
 * Worker, not only on boss-os. Without it that forward fails by name and the other still goes; its
 * deploy stops by name first (scripts/deploy/owner-settings.mjs). No log here carries an address.
 */
import { sideInbox } from "../shared/boss/settings/ownerAddresses.mjs";

export const OUTREACH_MAILBOX = "st@time-2-read.com";
export const FANOUT_ADDRESS = "hello@theindustryguides.com";
export interface FanoutEnv { BOSS_SIDE_INBOX?: string }

export interface Forwardable {
  to: string;
  forward(rcptTo: string, headers?: Headers): Promise<unknown>;
  setReject(reason: string): void;
}

/** Which inbox, by its role: what the logs and the tests read. */
export type Destination = "owner inbox" | "outreach mailbox";
export interface FanoutResult {
  delivered: Destination[];
  failed: Array<{ to: Destination; error: string }>;
}

/**
 * Forward to every destination for the fan-out address; anything else that reaches this Worker
 * (a mis-pointed rule) goes to the owner's inbox only. Both are verified Email Routing destinations.
 */
export async function fanout(message: Forwardable, env: FanoutEnv): Promise<FanoutResult> {
  const address: Record<Destination, () => string> = { "owner inbox": () => sideInbox(env), "outreach mailbox": () => OUTREACH_MAILBOX };
  const targets: Destination[] = message.to.trim().toLowerCase() === FANOUT_ADDRESS ? ["owner inbox", "outreach mailbox"] : ["owner inbox"];
  const settled = await Promise.allSettled(targets.map(async (t) => message.forward(address[t]())));
  const out: FanoutResult = { delivered: [], failed: [] };
  settled.forEach((s, i) => {
    const to = targets[i]!;
    if (s.status === "fulfilled") out.delivered.push(to);
    else out.failed.push({ to, error: String((s.reason as Error)?.message ?? s.reason).replace(/[^\s<>"']+@[^\s<>"']+/g, "(address)") });
  });
  if (out.failed.length) console.error(JSON.stringify({ event: "fanout_partial_failure", ...out }));
  if (!out.delivered.length) message.setReject("Temporary delivery failure; please try again later.");
  return out;
}

export default {
  async email(message: ForwardableEmailMessage, env: FanoutEnv): Promise<void> {
    await fanout(message, env);
  },
};
