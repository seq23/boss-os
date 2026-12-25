/**
 * THE ONE-TAP BUTTONS IN HER MORNING EMAIL (Boss fix L, 23 Oct 2026; owner rulings 2, 10, 11).
 *
 *   Send as is · Edit, then send · Skip      — a held LP reply (or an interested prospect's reply)
 *   Approve · Edit                           — the prospect email, before its first send
 *
 * PUBLIC BY NECESSITY, SAFE BY CONSTRUCTION. She taps from her phone, often not signed in, so the
 * link is its own authority: a 144-bit random token stored on the one row it acts on (the same shape
 * as the unsubscribe link). An unknown token gets the same calm page and does nothing.
 *
 * A GET NEVER ACTS, and neither does the page it returns: it says what will happen and shows one button
 * (lib/pressForm.ts). Mail scanners open links and some run script, so only her press posts it.
 *
 * SENDING IS ONLY HERE, AND ONLY ON HER TAP. The draft already sits in the LP's own thread in the
 * mailbox the LP wrote to; "Send as is" sends that draft (gmail.compose covers drafts.send — the
 * delegation grants compose, not send/modify; probed 23 Oct 2026).
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { Env, Vars } from "../env";
import { audit } from "../lib/audit";
import { pressForm, type Press } from "../lib/pressForm";
import { mintComposeToken, serviceAccountFrom } from "../wealth/gmailDraft";
import { approveTemplate, prospectPlan, redraftTemplate, followUpsReleased } from "../lp/desk";
import { redraftReply } from "../lp/templateReply";
import { approveOutcome } from "../../../shared/boss/lp/plan.mjs";
import { dismissMatch } from "../capital/dismiss";
import { isCommandToken, commandTapGet, commandTapPost } from "../commands/tap";
import { isAncestralToken, markAncestralHourDone, reminderByToken } from "../spirit/ancestralHour";
import { inviteGate, sendInvite } from "../lp/schedule";
import { isScorecardToken, scorecardTapGet, scorecardTapPost } from "./scorecard";
import { isHicksToken, hicksTapGet, hicksTapPost } from "../clients/hicksUpdate";
import { isGovToken, govTapGet, govTapPost } from "../gov/run";
import { sendLpNudge, skipLpNudge } from "../lp/nudge";
import { isInviteToken, inviteTapGet, inviteTapPost } from "../invitations/tap";
import { DROP_TOKEN_RE, dropByToken, dropTapLabel, undropByToken } from "./morning";

export const lpTap = new Hono<{ Bindings: Env; Variables: Vars }>();

const WEST_PEEK = /@westpeek\.ventures$/i;
// Boss OS has one address and keeps the tab in memory; the Deals page Prospects tab is one tap from it.
const DECK = "https://boss.sequoiataylor.com/";

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
function page(title: string, line: string, form?: { action: string; label: string }) {
  const button = form ? pressForm(form.action, form.label) : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:17px/1.5 -apple-system,system-ui,sans-serif;background:#faf8f5;color:#222;margin:0;padding:48px 20px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{margin:0 0 24px;color:#555}
button{font:inherit;padding:14px 28px;border-radius:10px;border:0;background:#1f4d3a;color:#fff}
</style></head><body><h1>${esc(title)}</h1><p>${esc(line)}</p>${button}</body></html>`;
}

type Found =
  | { kind: "lp"; row: any }
  | { kind: "prospect_reply"; row: any }
  | { kind: "template"; row: any }
  | { kind: "match"; row: any };

async function find(db: D1Database, token: string): Promise<Found | null> {
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return null;
  const lp = await db.prepare(`SELECT * FROM lp_reply_drafts WHERE tap_token = ?`).bind(token).first<any>();
  if (lp) return { kind: "lp", row: lp };
  const pr = await db.prepare(`SELECT * FROM prospects WHERE draft_tap_token = ?`).bind(token).first<any>();
  if (pr) return { kind: "prospect_reply", row: pr };
  const t = await db.prepare(`SELECT * FROM prospect_templates WHERE tap_token = ?`).bind(token).first<any>();
  if (t) return { kind: "template", row: t };
  const m = await db.prepare(`SELECT * FROM capital_match_taps WHERE token = ?`).bind(token).first<any>();
  if (m) return { kind: "match", row: m };
  return null;
}

const VERBS: Record<string, Press> = {
  send: { title: "Send this reply?", line: "It goes exactly as your email showed it.", label: "Send it" },
  skip: { title: "Skip this one?", line: "No reply goes.", label: "Skip it" },
  approve: { title: "Approve this email?", line: "It goes out on the usual schedule.", label: "Approve it" },
  dismiss: { title: "Dismiss this match?", line: "It comes back only if one side sends a new order.", label: "Dismiss it" },
  retry: { title: "Want a different draft?", line: "Nothing is sent. The new draft replaces the one waiting.", label: "Write a different draft" },
  nudge: { title: "Send the nudge?", line: "One gentle follow-up goes in the same thread.", label: "Send the nudge" },
  nonudge: { title: "No nudge?", line: "Nothing goes to them.", label: "No nudge" },
};

lpTap.get("/:token", async (c) => {
  // DROP FOR GOOD (18 Nov 2026): the page says what it drops; only her press drops it.
  if (DROP_TOKEN_RE.test(c.req.param("token"))) {
    const label = await dropTapLabel(c.env, c.req.param("token"));
    return c.html(label ? page("Drop for good?", `${label}: it leaves your morning email and Today for good, unless they write to you again.`, { action: "drop", label: "Drop for good" }) : page("That link has expired", "Nothing was changed."));
  }
  // Simone's Go? card on an invitation: Yes, go · No · Not sure (invitations/tap.ts). A GET never acts.
  if (isInviteToken(c.req.param("token"))) return inviteTapGet(c, c.req.param("token"));
  // The Hicks quarterly update: Approve · Change the words · Skip (clients/hicksUpdate.ts).
  if (isHicksToken(c.req.param("token"))) return hicksTapGet(c, c.req.param("token"));
  if (isGovToken(c.req.param("token"))) return govTapGet(c, c.req.param("token"));
  // The Scorecard's "Restart it" (owner ruling, 1 Nov 2026). A GET never acts.
  if (isScorecardToken(c.req.param("token"))) return scorecardTapGet(c, c.req.param("token"));
  // Simone's Send / Change / Try again on a draft she wrote for a person (commands/tap.ts).
  if (isCommandToken(c.req.param("token"))) return commandTapGet(c, c.req.param("token"));
  // The ancestral-hour reminder's "Done ✓" (owner, 31 Oct 2026). A GET never acts.
  if (isAncestralToken(c.req.param("token"))) {
    const known = await reminderByToken(c.env.DB, c.req.param("token"));
    if (!known || c.req.query("do") !== "done") return c.html(page("This link has done its job", "Nothing else to do here."), 200);
    return c.html(page("Ancestral hour done?", "It is recorded for this month and the reminders stop.", { action: "done", label: "Mark it done" }));
  }
  const action = c.req.query("do") ?? "";
  const f = await find(c.env.DB, c.req.param("token"));
  if (!f) return c.html(page("This link has done its job", "Nothing else to do here."), 200);
  if (f.kind === "template" && action === "edit") {
    return c.redirect(DECK, 302);
  }
  const press = VERBS[action];
  if (!press) return c.html(page("This link has done its job", "Nothing else to do here."), 200);
  return c.html(page(press.title, press.line, { action, label: press.label }));
});

/** Send a held Gmail draft from the mailbox it sits in. */
export async function sendDraft(env: Env, mailbox: string, draftId: string, fetchImpl: typeof fetch = fetch, expectMessageId: string | null = null): Promise<{ ok: boolean; why?: string; messageId?: string }> {
  if (!WEST_PEEK.test(mailbox)) return { ok: false, why: "that reply does not sit in a West Peek mailbox" };
  const creds = serviceAccountFrom(env);
  if (!creds) return { ok: false, why: "the Google key is not on the Worker" };
  const tok = await mintComposeToken(creds, mailbox, fetchImpl);
  if (!tok.ok) return { ok: false, why: `Google refused the sign-in (${tok.status})` };
  /*
   * "SEND AS IS" SENDS ONLY WHAT HER EMAIL SHOWED (owner, 24 Oct 2026). The morning email prints the
   * held draft word for word; Gmail gives an edited draft a new message id, so a draft whose message
   * is not the one Monique wrote is not sent from here. She sends her own edit from Gmail.
   */
  if (expectMessageId) {
    const held = await fetchImpl(`https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(draftId)}?format=minimal`, { headers: { authorization: `Bearer ${tok.token}` } });
    if (!held.ok) return { ok: false, why: held.status === 404 ? "the draft is no longer in Gmail (sent or deleted by hand)" : `Gmail did not show the draft (${held.status})` };
    const j = (await held.json().catch(() => ({}))) as { message?: { id?: string } };
    if (j.message?.id !== expectMessageId) return { ok: false, why: "the draft was changed in Gmail after your email showed it, so it was not sent from here; open it in Gmail and press Send when it reads right" };
  }
  const res = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/drafts/send", {
    method: "POST",
    headers: { authorization: `Bearer ${tok.token}`, "content-type": "application/json" },
    body: JSON.stringify({ id: draftId }),
  });
  if (!res.ok) return { ok: false, why: res.status === 404 ? "the draft is no longer in Gmail (sent or deleted by hand)" : `Gmail refused it (${res.status})` };
  const j = (await res.json().catch(() => ({}))) as { id?: string };
  return { ok: true, messageId: j.id };
}

/** Is this LP row's reply closed (sent, skipped, scheduled, or wrote back with nothing held yet)? */
export function lpReplyClosed(row: { status: string; draft_body?: string | null }): boolean {
  if (["sent", "skipped", "scheduled"].includes(row.status)) return true;
  if (row.status === "replied_again") return !row.draft_body;
  return false;
}

// The contract taps carry a reason or a 500-character question: nothing larger is read.
const govTapLimit = bodyLimit({ maxSize: 16 * 1024, onError: (c) => c.html(page("Too long", "That was too much text to send. Go back and shorten it."), 413) });
lpTap.use("/:token", async (c, next) => (c.req.method === "POST" && isGovToken(c.req.param("token")) ? govTapLimit(c, next) : next()));

lpTap.post("/:token", async (c) => {
  if (DROP_TOKEN_RE.test(c.req.param("token"))) {
    if (c.req.query("do") === "undo") {
      const back = await undropByToken(c.env, c.req.param("token"));
      return c.html(back ? page("It's back", `${back.label}: it shows again from the next morning email.`) : page("Nothing to undo", "Nothing was changed."));
    }
    const done = await dropByToken(c.env, c.req.param("token"));
    return c.html(done ? page("Dropped for good", `${done.label}: gone from your morning email and Today. It comes back only if they write to you again.`, { action: "undo", label: "Undo" }) : page("That link has expired", "Nothing was changed."));
  }
  if (isInviteToken(c.req.param("token"))) return inviteTapPost(c, c.req.param("token"));
  if (isHicksToken(c.req.param("token"))) return hicksTapPost(c, c.req.param("token"));
  if (isGovToken(c.req.param("token"))) return govTapPost(c, c.req.param("token"));
  if (isScorecardToken(c.req.param("token"))) return scorecardTapPost(c, c.req.param("token"));
  if (isCommandToken(c.req.param("token"))) return commandTapPost(c, c.req.param("token"));
  if (isAncestralToken(c.req.param("token"))) {
    const known = await reminderByToken(c.env.DB, c.req.param("token"));
    if (!known || c.req.query("do") !== "done") return c.html(page("This link has done its job", "Nothing else to do here."));
    const r = await markAncestralHourDone(c.env.DB, "email");
    if (r.recorded) await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "ancestor_entries", entityId: r.state.month, action: "ancestral_hour_done", detail: { source: "email" } });
    return c.html(page("Done ✓", `Your ancestral hour is recorded for ${r.state.month_name}. No more reminders this month.`));
  }
  const action = c.req.query("do") ?? "";
  const db = c.env.DB;
  const f = await find(db, c.req.param("token"));
  const now = Date.now();
  if (!f) return c.html(page("This link has done its job", "Nothing else to do here."));

  // DISMISS A MATCH (owner, 25 Oct 2026): off the email, Today and the Matches screen until a new order.
  if (f.kind === "match") {
    if (action !== "dismiss") return c.html(page("This link has done its job", "Nothing else to do here."));
    const r = await dismissMatch(c.env, { pair: f.row.pair, sig: f.row.sig, company: f.row.company, code: f.row.code }, "tap", now);
    return c.html(page(r.dismissed ? "Dismissed" : "Already dismissed", `This ${f.row.company} match will not come back unless one side sends a new order.`));
  }

  if (f.kind === "template") {
    /*
     * TRY AGAIN (owner, 25 Oct 2026): a genuinely different draft — a new opening and structure —
     * and the old one retired. The page shows the new email word for word with its own Approve.
     */
    if (action === "retry") {
      if (f.row.status !== "pending") return c.html(page("A newer version is waiting", "Use the newest one in your email."));
      const r = await redraftTemplate(db, f.row.id, { tryAgain: true }, now);
      if (!r.ok) return c.html(page("Not redrafted", `The different draft would break one of your rules (${(r.problems ?? []).join("; ")}). The one waiting is unchanged.`));
      await audit(db, { actor: "owner", lane: "ops", entityType: "prospect_template", entityId: f.row.id, action: "try_again", detail: { via: "one_tap", next: r.template.id } });
      return c.html(page("Here is a different draft", redraftReply(r.template, { released: await followUpsReleased(db), headline: "Nothing goes out until you tap Approve." }).replace(/\n+/g, " · ")));
    }
    if (action !== "approve") return c.redirect(DECK, 302);
    if (f.row.status === "approved") return c.html(page("Already approved", "It goes out on the usual schedule."));
    if (f.row.status !== "pending") return c.html(page("A newer version is waiting", "Approve the newest one in this morning's email."));
    await approveTemplate(db, f.row.id, now);
    await audit(db, { actor: "owner", lane: "ops", entityType: "prospect_template", entityId: f.row.id, action: "approved", detail: { via: "one_tap" } });
    // Say what Approve just did, from the plan itself — never an Approve that silently does nothing.
    const { forecast } = await prospectPlan(db, now);
    const o = approveOutcome(forecast);
    return c.html(page("Approved", [o.headline.replace(/^Approve → /, ""), ...o.lines].join(" ")));
  }

  // THE ONE GENTLE NUDGE (lp/nudge.ts): on a reply that already went, so before the "already sent" check.
  if (f.kind === "lp" && (action === "nudge" || action === "nonudge")) {
    const r = action === "nudge" ? await sendLpNudge(c.env, f.row, "one_tap", now) : await skipLpNudge(c.env, f.row, now);
    return c.html(page(r.title, r.line));
  }

  const row = f.row;
  const table = f.kind === "lp" ? "lp_reply_drafts" : "prospects";
  // A row that wrote back again is live once a reply to their new message is held (Today v4).
  const done = f.kind === "lp" ? lpReplyClosed(row) : ["replied", "opted_out", "bounced", "done"].includes(row.status) && !row.draft_id;
  if (done) return c.html(page(row.status === "skipped" ? "Already skipped" : "Already sent", "Nothing else to do here."));

  if (action === "skip") {
    if (f.kind === "lp") {
      await db.prepare(`UPDATE lp_reply_drafts SET status = 'skipped', decision = 'skip', decided_at = ?, updated_at = ? WHERE id = ?`).bind(now, now, row.id).run();
    } else {
      await db.prepare(`UPDATE prospects SET draft_id = NULL, draft_tap_token = NULL, updated_at = ? WHERE id = ?`).bind(now, row.id).run();
    }
    await audit(db, { actor: "owner", lane: "ops", entityType: table, entityId: row.id, action: "skipped", detail: { via: "one_tap" } });
    return c.html(page("Skipped", "No reply goes. It stays on the tracker as Skipped."));
  }

  if (action !== "send") return c.html(page("This link has done its job", "Nothing else to do here."));
  if (!row.draft_id) return c.html(page("The reply is not ready yet", "Monique will have it in tomorrow's email."));
  // A reply whose words the email could not show (an edited draft, a prospect's reply) is never sent by a tap.
  if (f.kind !== "lp" || !row.draft_body || !row.draft_message_id) return c.html(page("Open it in Gmail to send", "This reply was not shown word for word in your email, so it is not sent from here. Open the draft in Gmail and press Send when it reads right."));
  const mailbox = row.reply_from;
  // A reply confirming a time they picked goes only if that time is still free: it promises an invite.
  const gate = await inviteGate(c.env, row, now);
  if (!gate.ok) {
    await db.prepare(`UPDATE lp_reply_drafts SET send_error = ?, updated_at = ? WHERE id = ?`).bind(gate.why.slice(0, 300), now, row.id).run();
    return c.html(page("Not sent", `${gate.why}.`));
  }
  const r = await sendDraft(c.env, mailbox, row.draft_id, fetch, row.draft_message_id);
  if (!r.ok) {
    if (f.kind === "lp") {
      await db.prepare(`UPDATE lp_reply_drafts SET decision = 'send', decided_at = ?, send_error = ?, updated_at = ? WHERE id = ?`).bind(now, r.why ?? null, now, row.id).run();
    }
    await audit(db, { actor: "owner", lane: "ops", entityType: table, entityId: row.id, action: "send_failed", detail: { why: r.why } });
    return c.html(page("Not sent yet", `${r.why}. Monique tries again in the morning; you can also open the draft in Gmail and press Send.`));
  }
  if (f.kind === "lp") {
    await db.prepare(`UPDATE lp_reply_drafts SET status = 'sent', decision = 'send', decided_at = ?, sent_at = ?, send_error = NULL, updated_at = ? WHERE id = ?`).bind(now, now, now, row.id).run();
  } else {
    await db.prepare(`UPDATE prospects SET draft_id = NULL, draft_tap_token = NULL, updated_at = ? WHERE id = ?`).bind(now, row.id).run();
  }
  await audit(db, { actor: "owner", lane: "ops", entityType: table, entityId: row.id, action: "sent", detail: { via: "one_tap" } });
  // The same tap sends the calendar invite when the reply confirmed a time they picked.
  const inv = await sendInvite(c.env, row, now);
  return c.html(page("Sent", `Your reply went in their thread.${inv.line}`));
});
