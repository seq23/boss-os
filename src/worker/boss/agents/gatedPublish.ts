/**
 * SIMONE'S SOCIAL POST, THROUGH THE GATES AND THE SENDER THAT ALREADY EXIST (25 Dec 2026, "i wnat my
 * full agnts to be albe to publish and send").
 *
 * One post for one live business on the business map. Nothing here is a new gate or a new sender:
 *  - the gates are Noelle's `gatePost` and `~/bin/pov-gates.mjs send-gates`, run on the Mac by the tool
 *    broker, which alone can set `request.gate`; the model cannot;
 *  - the sender is Noelle's LinkedIn publish (scripts/ops/noelle-linkedin.mjs), on the Mac, with its ledger;
 *  - her yes is an approvals row. The first post for a business on a channel waits for it, and every
 *    West Peek post does.
 *
 * Only LinkedIn posts by API today. Reddit is hers. Anything this cannot establish posts nothing.
 */
import type { Env } from "../env";
import { newId, sha256Hex } from "../lib/id";
import { audit } from "../lib/audit";
import { hasPlaceholder } from "./mailNames";
import { PARTNER_BUSINESSES } from "./gatedSend";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";
import { findEntry, reasonOf } from "../../../shared/boss/businessMap.mjs";
import { claimReceipt, closeReceipt, dropReceipt } from "./cloud/receipts";

/** LinkedIn's limit for a post's words; the floor is the one Noelle's post bank uses. */
export const POST_MIN = 40;
export const POST_MAX = 3000;

/** The broker's answer about these exact words: the gates, the ledger, and after posting the post's id. */
export interface PublishGate { sha256?: unknown; verdict?: unknown; first?: unknown; why?: unknown; urn?: unknown; not_sent?: unknown }

const refuse = (code: string, reason: string) => ({ ok: false as const, code, reason });
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

export const publishHash = (channel: string, business: string, text: string): Promise<string> =>
  sha256Hex(JSON.stringify([channel, business, text]));

/** The words of the newest post she said yes to, for this business and channel, that has not gone out. */
async function approvedWords(env: Env, business: string, channel: string): Promise<string> {
  const row = await env.DB.prepare(
    `SELECT a.payload FROM approvals a
      WHERE a.kind = 'social_post' AND a.origin_type = 'simone_publish' AND a.status = 'approved'
        AND json_extract(a.payload,'$.business') = ? AND json_extract(a.payload,'$.channel') = ?
        AND NOT EXISTS (SELECT 1 FROM audit_log l
                         WHERE l.entity_type = 'social_post' AND l.entity_id = a.origin_id AND l.action = 'posted')
      ORDER BY a.requested_at DESC LIMIT 1`,
  ).bind(business, channel).first<{ payload: string }>();
  try { return str(JSON.parse(row?.payload ?? "{}").text); } catch { return ""; }
}

export async function publishPost(
  env: Env,
  input: { args: Record<string, unknown> | null; gate: PublishGate | null; actor?: "simone" | "noelle" },
  now = Date.now(),
) {
  const args = input.args;
  if (!args) return refuse("BAD_POST", "Give the business, the channel and the words.");

  const channel = str(args.channel).toLowerCase();
  if (channel === "reddit") return refuse("REDDIT_IS_HERS", "Reddit is hers to post. Nothing was posted.");
  if (channel !== "linkedin") {
    return refuse("NO_SENDER", `Only LinkedIn can be posted by API today, so nothing went to ${channel || "an unnamed channel"}.`);
  }

  const entry = findEntry(str(args.business));
  if (!entry || (entry.kind !== "business" && entry.kind !== "unit")) {
    return refuse("BUSINESS_NOT_ON_MAP", "That business is not on the business map, so nothing was posted.");
  }
  if (entry.status !== "live") return refuse("BUSINESS_NOT_LIVE", `${entry.label} is ${entry.status} (${reasonOf(entry)}).`);
  const offers = (entry as { offers?: Array<{ buyer?: string }> }).offers ?? [];
  const buyer = offers.find((o) => o.buyer)?.buyer ?? null;
  const brain = typeof entry.brain === "string" ? entry.brain : null;
  if (!buyer || !brain) {
    return refuse("GATES_CANNOT_RUN", `The business map names no ${buyer ? "brain" : "buyer"} for ${entry.label}, so the gates cannot judge a post.`);
  }

  const text = str(args.text) || await approvedWords(env, entry.key, channel);
  if (!text) return refuse("NOTHING_APPROVED", `No words were given, and no approved ${entry.label} post is waiting to go out.`);
  if (text.length < POST_MIN || text.length > POST_MAX) {
    return refuse("BAD_POST", `A post is ${POST_MIN} to ${POST_MAX} characters; this one is ${text.length}.`);
  }
  if (containsCredential(text, env)) return refuse("HAS_SECRET", "The words hold a key or password, so nothing was posted.");
  if (hasPlaceholder(text)) return refuse("HAS_PLACEHOLDER", "The words still have a blank to fill in, so nothing was posted.");

  const hash = await publishHash(channel, entry.key, text);
  const gate = input.gate;
  if (!gate) {
    return {
      ...refuse("GATES_NEEDED", "Not posted: the gates have not run on these words."),
      check: { sha256: hash, business: { key: entry.key, label: entry.label, brain, buyer }, channel, text },
    };
  }
  if (gate.sha256 !== hash) return refuse("GATES_NOT_PASSED", "The check was made on different words. Ask again.");
  if (gate.verdict !== "PASS") {
    return refuse("GATES_NOT_PASSED", `The send gates did not pass it. ${str(gate.why).slice(0, 600)}`.trim());
  }

  // Her yes: the first of this kind (an unknown history counts as first), and everything for West Peek.
  const partner = PARTNER_BUSINESSES.includes(entry.key);
  if (partner || gate.first !== false) {
    const why = partner
      ? "A West Peek post needs a partner's yes."
      : `This is the first ${entry.label} post on LinkedIn from here, and the first of a kind waits for her yes.`;
    const row = await env.DB.prepare(
      `SELECT id, status FROM approvals
        WHERE kind = 'social_post' AND origin_type = 'simone_publish' AND origin_id = ?
        ORDER BY requested_at DESC LIMIT 1`,
    ).bind(hash).first<{ id: string; status: string }>();
    if (row?.status === "rejected") return refuse("SHE_SAID_NO", "She said no to these words, so they were not posted.");
    if (row?.status !== "approved") {
      const waiting = row && (row.status === "pending" || row.status === "deferred") ? row.id : null;
      const id = waiting ?? newId("apr");
      if (!waiting) {
        await env.DB.batch([
          env.DB.prepare(
            `INSERT INTO approvals (id, lane, title, summary, kind, origin_type, origin_id, risk,
                                    payload, status, requested_at, expires_at)
             VALUES (?,'ops',?,?,'social_post','simone_publish',?,'medium',?,'pending',?,NULL)`,
          ).bind(
            id, `Post on LinkedIn for ${entry.label}?`, `${why}\n\n${text}`, hash,
            JSON.stringify({ business: entry.key, channel, text }), now,
          ),
          env.DB.prepare(
            `INSERT INTO approval_events (id, approval_id, ts, event, detail) VALUES (?,?,?,'raised',?)`,
          ).bind(newId("ape"), id, now, JSON.stringify({ business: entry.key, channel })),
        ]);
        await audit(env.DB, {
          actor: input.actor ?? "simone", lane: "ops", entityType: "social_post", entityId: hash,
          action: "held", detail: { business: entry.key, channel, approval_id: id },
        });
      }
      return {
        ...refuse("FIRST_POST_WAITS", `Not posted. ${why} It is waiting in Approvals; after her yes, ask to post the approved one.`),
        approval_id: id, raised: !waiting, preview: { business: entry.label, text },
      };
    }
  }

  const urn = str(gate.urn);
  // The receipt sits in Boss OS: a container's own ledger is gone with its turn (see cloud/receipts.ts).
  const item = `linkedin:${entry.key}:${hash}`;
  if (gate.not_sent === true) {
    await dropReceipt(env.DB, item, "post");
    return refuse("NOT_POSTED", "Nothing left, so these words can be asked for again.");
  }
  if (!urn) {
    if (await claimReceipt(env.DB, item, "post", now) !== "yours") {
      return refuse("ALREADY_POSTED", "These exact words were already posted, or may have been. Look on LinkedIn.");
    }
    return { ...refuse("POST_NOW", "Cleared to post; not posted yet."), sha256: hash, business: entry.key };
  }
  await closeReceipt(env.DB, item, "post", now);
  await audit(env.DB, {
    actor: input.actor ?? "simone", lane: "ops", entityType: "social_post", entityId: hash,
    action: "posted", detail: { business: entry.key, channel, urn },
  });
  return { ok: true as const, code: "POSTED", business: entry.label, channel, url: `https://www.linkedin.com/feed/update/${urn}/` };
}
