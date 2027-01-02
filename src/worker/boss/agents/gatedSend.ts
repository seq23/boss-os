/**
 * AN ASSISTANT'S BUSINESS SEND, THROUGH THE GATES THAT ALREADY EXIST (25 Dec 2026, "i wnat my full agnts to
 * be albe to publish and send").
 *
 * One email from Simone's or Noelle's own address for one live business on the business map. `sender` is
 * set by the Worker route that calls this, never by a model's words. Nothing here is a new gate or a new
 * send path:
 *  - the sender rules are `validateSimoneOwnSend`; a passed email waits as 'outbox' and the Mac job
 *    sends it with the errand mail transport (the Worker has no send as Simone's mailbox);
 *  - the gates are `~/bin/pov-gates.mjs send-gates` (expert, quality, buyer, legal), run on the Mac by
 *    the tool broker, which alone can set `request.gate`; the model cannot;
 *  - her yes is the existing held draft (`boss_commands` kind 'email', state 'shown', her tap);
 *  - "has one of this kind gone out before" reads the same `boss_commands` rows;
 *  - suppression, the one-click unsubscribe and the postal address are the outreach engine's own.
 *
 * Anything it cannot establish sends nothing: no business on the map, no address on file, no PASS for
 * exactly these words, no NeverBounce "valid" for a new recipient.
 *
 * WAITING FOR A PLAN (30 Dec 2026, "or wait until credits back"). Gates that answer UNKNOWN (nobody could
 * read the words) do not throw the email away: the exact words are stored as 'waiting_check' and
 * `waitingSend.ts` tries them again. A retry is this same function, so every check runs again. A HELD
 * answer is never stored.
 */
import type { Env } from "../env";
import { showHeldDraft } from "../commands/run";
import { newId, sha256Hex } from "../lib/id";
import { randomToken } from "../outreach/lists";
import { hasPlaceholder } from "./mailNames";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { isSuppressed, normaliseEmail } from "../outreach/suppression";
import { getSetting, setSetting } from "../lib/settings";
import { effectivePostalAddress } from "../outreach/engine";
import { canSpamFooter, companyLines, unsubscribeUrl } from "../outreach/compose";
import { aiLineFor, placeAiLine, takeAiLine } from "../../../shared/boss/mail/aiLine.mjs";
import { businessByKey } from "../outreach/catalog";
import { startOfDay } from "../../../shared/boss/schedule/clock.mjs";
import sites from "../../../shared/boss/maps/sites.json";
import { findEntry, reasonOf } from "../../../shared/boss/businessMap.mjs";
import {
  validateSimoneOwnSend,
  ASSISTANT_SENDERS,
  SIMONE_OWN_SEND_DAILY_CAP,
  type AssistantKey,
} from "../../../shared/boss/commands/simoneMail.mjs";

/** The rows these sends leave in outreach: an address either assistant wrote to is not the engine's. */
const ASSISTANT_SOURCES: string[] = Object.values(ASSISTANT_SENDERS).map((a) => a.source);

/** The first email and at most three follow-ups to one person for one business. */
export const MAX_EMAILS_PER_RECIPIENT = 4;

/** Her yes, or a partner's: nothing for these goes out on the gates alone. */
export const PARTNER_BUSINESSES = ["west-peek", "west-peek-ventures"];

/** Her own-mailbox sends are stored as kind 'email' marked own_send: boss_commands allows no kind of their own. */
const OWN_SEND = `kind = 'email' AND json_extract(spec,'$.own_send') = 1`;

/** How long an email waits for a plan before it stops and goes back to whoever wrote it. */
export const SEND_WAIT_MS = 24 * 3_600_000;
/** The first retry of a waiting email; `waitingSend.ts` doubles it from here. */
export const SEND_RETRY_MS = 10 * 60_000;
/** Every state in which an email to someone is still on its way: a second one is not taken. */
const HELD_KEY = "send_hold:";
const ON_ITS_WAY = `'shown','outbox','waiting_check','checking'`;
const NONE_ON_ITS_WAY = `NOT EXISTS (SELECT 1 FROM boss_commands WHERE kind = 'email' AND state IN (${ON_ITS_WAY})
  AND json_extract(spec,'$.business') = ? AND lower(json_extract(spec,'$.to')) = ?)`;

/** A stored email being tried again: its own row, what had gone to them when it was written, and its exact words. */
export interface Waited {
  id: string;
  prior: number;
  sha: string;
  expires: number;
  since: number;
}

/** The address is real words a person wrote; the gate is judged over exactly these. */
export function outreachHash(business: string, to: string, subject: string, body: string): Promise<string> {
  return sha256Hex(JSON.stringify([business, to, subject, body]));
}

/** Who on the recipient's side is an LP, from the records themselves. No words are matched. */
async function isLpAddress(db: D1Database, email: string): Promise<boolean> {
  const row = await db.prepare(
    `SELECT 1 AS lp FROM people p WHERE lower(p.email) = ?
       AND (EXISTS (SELECT 1 FROM lps l WHERE l.person_id = p.id OR (l.organization_id IS NOT NULL AND l.organization_id = p.organization_id))
         OR EXISTS (SELECT 1 FROM relationships r WHERE r.person_id = p.id AND r.kind = 'lp'))
     LIMIT 1`,
  ).bind(email).first<{ lp: number }>();
  return Boolean(row);
}

export interface GateAnswer {
  /** The hash this Worker handed out: the gates judged these words and no others. */
  sha256?: unknown;
  verdict?: unknown;
  address_valid?: unknown;
  why?: unknown;
}

export async function sendOutreach(
  env: Env,
  input: {
    taskId: string;
    mailId: string | null;
    args: Record<string, unknown> | null;
    gate: GateAnswer | null;
    sender?: AssistantKey;
    waiting?: Waited;
    /** Her own words that asked for this email, for a rewrite she taps later. Empty for an agent's own work. */
    ask?: string;
  },
  now = Date.now(),
) {
  const refuse = (code: string, reason: string) => ({ ok: false as const, code, reason });
  const args = input.args;
  const waiting = input.waiting;
  const who = ASSISTANT_SENDERS[input.sender ?? "simone"];
  const entry = findEntry(String(args?.business ?? ""));
  if (!entry || (entry.kind !== "business" && entry.kind !== "unit")) {
    return refuse("BUSINESS_NOT_ON_MAP", "Name one business from the business map.");
  }
  if (entry.status !== "live") {
    return refuse("BUSINESS_NOT_LIVE", `${entry.label} is ${entry.status} (${reasonOf(entry)}).`);
  }

  // An email that waited counts on the day it was released, not the day it was written.
  const sent = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM boss_commands WHERE ${OWN_SEND} AND coalesce(json_extract(spec,'$.queued_at'), created_at) >= ?`,
  ).bind(startOfDay(now)).first<{ n: number }>();
  const valid = validateSimoneOwnSend(
    { to: args?.to, subject: args?.subject, body: args?.body },
    { sentToday: sent?.n ?? 0, dailyCap: SIMONE_OWN_SEND_DAILY_CAP, sender: who.key },
  );
  if (!valid.ok) return refuse(valid.code, valid.reason);
  const { subject, body } = valid;
  const to = normaliseEmail(valid.to);
  if (containsCredential(`${subject}\n${body}`, env)) return refuse("SECRET_OUTPUT", "The words carry a key or password.");
  if (hasPlaceholder(`${subject}\n${body}`)) {
    return refuse("PLACEHOLDER_NOT_HERE", "A sealed-mail placeholder is in the words. It cannot go out.");
  }

  // Never mail someone who said stop, or someone the outreach engine already has in hand.
  if (await isSuppressed(env.DB, to)) return refuse("RECIPIENT_SUPPRESSED", "They asked not to be mailed, or their address bounced.");
  const known = (await env.DB.prepare(`SELECT source, state FROM outreach_prospects WHERE lower(email) = ?`)
    .bind(to).all<{ source: string; state: string }>()).results ?? [];
  if (known.some((p) => p.state === "suppressed" || p.state === "bounced")) {
    return refuse("RECIPIENT_SUPPRESSED", "They asked not to be mailed, or their address bounced.");
  }
  if (known.some((p) => ASSISTANT_SOURCES.includes(p.source) && p.state === "replied")) {
    return refuse("THEY_REPLIED", "They answered an earlier email. That is a conversation now, not a follow-up.");
  }
  if (known.some((p) => !ASSISTANT_SOURCES.includes(p.source) && p.state !== "replied")) {
    return refuse("ENGINE_OWNS_RECIPIENT", "Outreach already has this address on its own schedule. A second sender would double up.");
  }

  const prior = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM boss_commands WHERE kind = 'email' AND state IN ('sent','outbox')
       AND json_extract(spec,'$.business') = ? AND lower(json_extract(spec,'$.to')) = ?`,
  ).bind(entry.key, to).first<{ n: number }>();
  const already = prior?.n ?? 0;
  if (already >= MAX_EMAILS_PER_RECIPIENT) {
    return refuse("FOLLOW_UP_LIMIT", "They have had the first email and three follow-ups. That is the end of it.");
  }
  const type = already > 0 ? "follow_up" : "intro";

  const pending = await env.DB.prepare(
    `SELECT id, state FROM boss_commands WHERE kind = 'email' AND state IN (${ON_ITS_WAY}) AND id <> ?
       AND json_extract(spec,'$.business') = ? AND lower(json_extract(spec,'$.to')) = ? LIMIT 1`,
  ).bind(waiting?.id ?? "", entry.key, to).first<{ id: string; state: string }>();
  if (pending) {
    const why = pending.state === "shown" ? "A draft to them is already waiting for her tap."
      : pending.state === "outbox" ? "An email to them is already queued and has not gone yet."
        : "An email to them is already waiting for the send check and has not gone yet.";
    return { ...refuse("ALREADY_WAITING", why), receipt: pending.id };
  }
  if (waiting && already !== waiting.prior) {
    return refuse("ANOTHER_EMAIL_WENT", "Another email to them went while this one waited, so these words are out of date.");
  }
  const hash = await outreachHash(entry.key, to, subject, body);
  if (waiting && hash !== waiting.sha) return refuse("WORDS_CHANGED", "The stored words are not the words that were written.");
  // A released row has its own id, so the id of a second ask in the same task no longer collides with it.
  const askedInTask = !waiting && await env.DB.prepare(
    `SELECT 1 AS done FROM boss_commands WHERE kind = 'email' AND state IN ('sent','outbox')
       AND json_extract(spec,'$.task_id') = ? AND lower(json_extract(spec,'$.to')) = ? LIMIT 1`,
  ).bind(input.taskId, to).first();
  if (askedInTask) return refuse("DUPLICATE_RECIPIENT_IN_TASK", "Already sent to them in this task.");

  const recipientName = typeof args?.recipient_name === "string" ? args.recipient_name.trim().slice(0, 80) : "";
  // What "Try again" and "Change" write from.
  const ask = (input.ask ?? "").slice(0, 2000);
  const purpose = typeof args?.purpose === "string" && args.purpose.trim() ? args.purpose.trim().slice(0, 500) : `an email for ${entry.label} with the subject "${subject}"`;

  /** Move a stored email on. Only a row this attempt still holds moves, so a cancel wins. */
  const release = async (state: "shown" | "outbox", spec: object, result: object) => {
    const moved = await env.DB.prepare(
      `UPDATE boss_commands SET state = ?, spec = ?, result = ?, updated_at = ? WHERE id = ? AND state = 'checking'`,
    ).bind(state, JSON.stringify({ ...spec, task_id: input.taskId, sender: who.key, title: `Email to ${recipientName || to} (${entry.label})`, waited_since: waiting!.since }), JSON.stringify(result), now, waiting!.id).run();
    return moved.meta.changes > 0;
  };
  const gone = () => refuse("NO_LONGER_WAITING", "It was stopped while it was being checked, so nothing was sent.");

  /** File the words as a draft that only her tap sends. */
  const holdForHer = async (code: string, reason: string, text: string, unsubscribe_url: string) => {
    const id = waiting?.id ?? `cmd_${(await sha256Hex(`send_outreach:${input.taskId}:${to}`)).slice(0, 32)}`;
    const spec = { from_mailbox: who.mailbox, to,recipient_name: recipientName, business: entry.key, business_label: entry.label, outreach_type: type, held_for: code, unsubscribe_url, footer: footerOf(unsubscribe_url), her_ask: ask, purpose };
    const result = { draft_subject: subject, draft_text: text, shown_at: now };
    let filed: boolean;
    if (waiting) {
      filed = await release("shown", spec, result);
      if (!filed) return gone();
    } else {
      filed = (await env.DB.prepare(
        `INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at)
         VALUES (?, ?, 'email', 'shown', ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
      ).bind(id, input.mailId, JSON.stringify(spec), JSON.stringify(result), now, now).run()).meta.changes > 0;
    }
    if (filed) await showHeldDraft(env, id, reason, now);
    return { ok: false as const, code, reason, receipt: id, requires_tap: true };
  };

  // The CAN-SPAM footer and the disclosure line, from the outreach engine's own parts. Every email carries them, a held one too.
  const outreachKey = [entry.key, entry.key.replace(/-/g, "")].find((k) => businessByKey(k)) ?? entry.key;
  const catalog = businessByKey(outreachKey);
  const own = await env.DB.prepare(`SELECT postal_address FROM outreach_domain_state WHERE business_key = ?`)
    .bind(outreachKey).first<{ postal_address: string | null }>();
  const { address } = await effectivePostalAddress(env.DB, outreachKey, own?.postal_address);
  if (!address) return refuse("NO_POSTAL_ADDRESS", `No postal address is on file for ${entry.label}, so no business email can go.`);
  const ai = aiLineFor(entry.label, who.name);
  const lines = catalog ? companyLines(catalog, address) : [`${entry.label}, ${address}`];
  // The reader needs a way to the thing being written about. Only a live site of this business, never a guessed one.
  const site = sites.rows.find((s) => s.id === entry.key && s.status === "live");
  const link_line = site?.url && !body.includes(site.domain ?? site.url) ? `${entry.label}: ${site.url}\n\n` : "";
  // Kept beside a held email and put back under every new version. Built from its parts, never cut from the finished
  // letter by length: an AI line the writer typed is lifted out of the body, and the cut then lost the opt-out link.
  const footerOf = (link: string) => placeAiLine(`${link_line}${canSpamFooter("", link, lines)}`, takeAiLine(body).line ?? ai).trim();
  const withFooter = (link: string) => `${placeAiLine(`${body}\n\n${link_line}${canSpamFooter("", link, lines)}`, ai)}\n`;

  /** The recipient's own unsubscribe link, one per address. 'done' keeps the outreach engine from ever sequencing the row. */
  const theirLink = async (): Promise<string | null> => {
    await env.DB.prepare(
      `INSERT INTO outreach_prospects (id, business_key, email, email_domain, segment, source, source_url,
         mx_verified_at, state, step, unsub_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'done', 0, ?, ?, ?)
       ON CONFLICT(business_key, email) DO UPDATE SET unsub_token = unsub_token`,
    ).bind(newId("opr"), outreachKey, to, to.split("@")[1] ?? "", who.key, who.source, `${who.key}:send_outreach`, now, randomToken(), now, now).run();
    const row = await env.DB.prepare(`SELECT unsub_token FROM outreach_prospects WHERE business_key = ? AND email = ?`)
      .bind(outreachKey, to).first<{ unsub_token: string }>();
    return row?.unsub_token ? unsubscribeUrl(row.unsub_token) : null;
  };
  const noLink = () => refuse("NO_UNSUBSCRIBE_LINK", "Could not make their unsubscribe link, so nothing was sent.");

  // LP and West Peek mail waits for a yes, always, and its words are never shown to a gate model. The only
  // row filed in outreach is the one that holds the address's unsubscribe token.
  const yesFirst = PARTNER_BUSINESSES.includes(entry.key)
    ? { code: "PARTNER_BUSINESS", reason: "West Peek mail needs a partner's yes. It is filed for her tap." }
    : await isLpAddress(env.DB, to)
      ? { code: "LP_RECIPIENT", reason: "LP email always waits for her yes. It is filed for her tap." }
      : null;
  if (yesFirst) {
    const link = await theirLink();
    if (!link) return noLink();
    return holdForHer(yesFirst.code, yesFirst.reason, withFooter(link), link);
  }

  const offers = (entry as { offers?: Array<{ buyer?: string }> }).offers ?? [];
  const buyer = offers.find((o) => o.buyer)?.buyer ?? null;
  const brain = typeof entry.brain === "string" ? entry.brain : null;
  const runGates = Boolean(buyer && brain);
  const verifyAddress = type === "intro";

  /** Nobody could read the words: keep exactly these, once, and say so. */
  const waitForAPlan = async (said: string) => {
    const reason = "The send check could not be read, so this email has not gone. It is stored and tried again by itself for up to 24 hours.";
    // Words a retry already held stay held: they are not stored to try their luck again.
    if (await getSetting(env.DB, `${HELD_KEY}${hash}`)) return refuse("WORDS_WERE_HELD", "The send gates already held these exact words. Change them before sending again.");
    const id = `cmd_${(await sha256Hex(`send_check:${input.taskId}:${to}:${now}`)).slice(0, 32)}`;
    const expires = now + SEND_WAIT_MS;
    const stored = await env.DB.prepare(
      `INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at)
       SELECT ?, ?, 'email', 'waiting_check', ?, ?, ?, ? WHERE ${NONE_ON_ITS_WAY} RETURNING id`,
    ).bind(
      id, input.mailId,
      JSON.stringify({ from_mailbox: who.mailbox, to, recipient_name: recipientName, business: entry.key, business_label: entry.label, outreach_type: type, task_id: input.taskId, sender: who.key, prior: already, words_sha: hash, title: `Email to ${recipientName || to} (${entry.label})`, expires, her_ask: ask, purpose }),
      JSON.stringify({ draft_subject: subject, draft_body: body, why: `${reason}${said}`, next_try: now + SEND_RETRY_MS, attempts: 1 }),
      now, now, entry.key, to,
    ).first<{ id: string }>();
    if (!stored) return refuse("ALREADY_WAITING", "An email to them is already on its way.");
    return { ...refuse("WAITING_FOR_A_PLAN", reason), receipt: id, waiting: true as const, until: expires };
  };

  if (!input.gate && (runGates || verifyAddress)) {
    return {
      ...refuse("GATES_NEEDED", "Not sent: the gates have not run on these words."),
      check: { sender: who.name,
        sha256: hash, run_gates: runGates, verify_address: verifyAddress,
        business: { key: entry.key, label: entry.label, brain, buyer },
        to, subject, text: withFooter(unsubscribeUrl("per-recipient-link")),
      },
    };
  }
  if (runGates || verifyAddress) {
    const said = typeof input.gate?.why === "string" ? ` ${input.gate.why.slice(0, 600)}` : "";
    if (input.gate?.sha256 !== hash) return refuse("GATES_NOT_PASSED", "The check was made on different words. Send it again.");
    if (runGates && input.gate.verdict === "UNKNOWN") {
      return waiting ? refuse("WAITING_FOR_A_PLAN", `The send check could not be read.${said}`) : waitForAPlan(said);
    }
    // "HELD" is the gates' word for a hold (pov-gates sendGates). Only the hash is kept, so those words are never stored to wait.
    if (runGates && input.gate.verdict === "HELD") await setSetting(env.DB, `${HELD_KEY}${hash}`, String(now));
    if (runGates && input.gate.verdict !== "PASS") return refuse("GATES_NOT_PASSED", `The send gates did not pass it.${said}`);
    if (verifyAddress && input.gate.address_valid !== true) {
      return refuse("ADDRESS_NOT_VERIFIED", `NeverBounce did not say this address is good.${said}`);
    }
  }

  const link = await theirLink();
  if (!link) return noLink();
  const text = withFooter(link);

  if (!buyer || !brain) {
    return holdForHer("NO_BUYER_ON_MAP", `The map names no buyer for ${entry.label}, so the buyer gate cannot run. It is filed for her tap.`, text, link);
  }
  const firstSent = await env.DB.prepare(
    `SELECT 1 AS done FROM boss_commands WHERE kind = 'email' AND state = 'sent'
       AND json_extract(spec,'$.business') = ? AND json_extract(spec,'$.outreach_type') = ? LIMIT 1`,
  ).bind(entry.key, type).first<{ done: number }>();
  if (!firstSent) {
    const kind = type === "intro" ? "first email" : "follow-up";
    return holdForHer("FIRST_OF_KIND", `The first ${kind} for ${entry.label} waits for her yes. It passed the gates and is filed for her tap.`, text, link);
  }

  const id = waiting?.id ?? `cmd_${(await sha256Hex(`${who.source}:${input.taskId}:${to}`)).slice(0, 32)}`;
  const spec = { own_send: true, from_mailbox: valid.from, reply_to: valid.replyTo, to, subject, business: entry.key, business_label: entry.label, outreach_type: type, gated_sha256: hash, unsubscribe_url: link, task_id: input.taskId, recipient_name: recipientName };
  const result = { draft_subject: subject, draft_text: text };
  // The Worker's mailboxes cannot send as an assistant: the row waits in 'outbox' for the Mac's next mail run.
  if (waiting) {
    // `expires` goes with it: a released email that the mail run cannot carry still stops in time.
    if (!await release("outbox", { ...spec, queued_at: now, expires: waiting.expires }, result)) return gone();
  } else {
    const inserted = await env.DB.prepare(
      `INSERT INTO boss_commands (id, mail_id, kind, state, spec, result, created_at, updated_at)
       SELECT ?, ?, 'email', 'outbox', ?, ?, ?, ? WHERE ${NONE_ON_ITS_WAY} ON CONFLICT(id) DO NOTHING RETURNING id`,
    ).bind(id, input.mailId, JSON.stringify(spec), JSON.stringify(result), now, now, entry.key, to).first<{ id: string }>();
    if (!inserted) return refuse("DUPLICATE_RECIPIENT_IN_TASK", "Already sent to them in this task.");
  }
  return {
    ok: true as const, receipt: id, queued: true as const, from: valid.from, to, business: entry.key, outreach_type: type,
    note: `Passed the gates. Not sent yet: it goes from the ${who.name} mailbox on the next mail run.`,
  };
}
