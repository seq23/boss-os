/**
 * MONIQUE'S OUTREACH DESK (9 Oct 2026). Mounted at /api/outreach (public path /api/boss/outreach).
 *
 *   GET  /                      every business: route, pause, cap, today's sends, 14-day health,
 *                               prospects waiting, replies — and the two switches.
 *   POST /settings              { kill_switch?: "on"|"off", sending?: "off"|"test_only"|"live" }
 *   PUT  /business/:key         { postal_address?, resume?: true, seat_holder_domain? } — set the
 *                               CAN-SPAM footer address, lift an automatic pause, or (a business
 *                               with an exclusive seat only) name the seat holder's domain, which
 *                               outreach never writes to; "" clears it. Empty by default.
 *   POST /business/:key/list    { rows } — a one-off campaign's approved list, checked again and loaded.
 *   POST /test-send             { business_key, step } — one sample to the test recipient only.
 *   POST /tick                  run one outreach tick now (what the hourly cron runs).
 *   GET  /referrals             partners, codes and the payout ledger.
 *   POST /referrals/conversions { code, order_ref, amount_cents, customer_ref?, occurred_at? }
 *
 *   GET  /u/:token              THE UNSUBSCRIBE LINK. Public by necessity (a recipient has no
 *                               passcode). A visit shows one page with one Unsubscribe button and
 *                               changes nothing: company mail scanners open every link in a new email,
 *                               and until 24 Nov 2026 a visit unsubscribed at once (48 of 65 link
 *                               unsubscribes landed within 10 minutes of the first email, e.g. all 3
 *                               Time2Read partner contacts at one company, ~2 minutes after each send).
 *   POST /u/:token              The button, and RFC 8058 one-click from the List-Unsubscribe header:
 *                               suppresses the address the token belongs to. The token is 144 random
 *                               bits, stored per address, and reveals nothing; an unknown token gets
 *                               the same page. One page visit and one click (CAN-SPAM, 16 CFR 316.5).
 */
import { Hono, type Context } from "hono";
import type { Env, Vars } from "../env";
import { ok, badRequest, conflict, notFound, AppError } from "../lib/http";
import { audit } from "../lib/audit";
import { settingProblem } from "../../../shared/boss/settings/ownerAddresses.mjs";
import { BUSINESSES, testRecipients, businessByKey, startHold, trackingHold } from "../outreach/catalog";
import { loadApprovedList, type ListRow } from "../outreach/oneOff";
import { BOUNCE_WINDOW_MS, chicagoParts, dailyCap, screenHold } from "../outreach/brakes";
import { pausedBy } from "../../../shared/boss/businessMap.mjs";
import { domainState, effectivePostalAddress, outreachStopText, processReplies, readSettings, routeReadyFor, runOutreachTick, sendTest } from "../outreach/engine";
import { GAP_KEY, NO_MAILBOX, READ_BACK_KEY, mailboxGone, replyGap } from "../outreach/replyGap";
import { GmailSession } from "../outreach/gmail";
import { suppress } from "../outreach/suppression";
import { normaliseHolderDomain } from "../outreach/seat";
import { bearer, machineBody, recordConversion, recordReversal, referralBusiness } from "../outreach/referrals";
import { bounceSummary } from "../outreach/bounceFix";
import { campaignNoticed, campaignResearched, campaignVerified, holdOrgs, onePagerFor, researchDue, researchFound } from "../outreach/campaign";

export const outreach = new Hono<{ Bindings: Env; Variables: Vars }>();

outreach.get("/", async (c) => {
  /*
   * READ-ONLY AND A HANDFUL OF QUERIES. The Team roster calls this on every load to print the
   * brake line on Monique's card, so it must not write (it used to upsert a state row per business)
   * or fan out per business (it used to run ~50 queries) — on 9 Oct 2026 that competed with the
   * task drain in local wrangler dev and a phone journey timed out waiting for its row.
   */
  const db = c.env.DB;
  const now = Date.now();
  const today = chicagoParts(now).day;
  const [settings, states, counts, replies, sends, recent, lastTick] = await Promise.all([
    readSettings(db),
    db.prepare(`SELECT * FROM outreach_domain_state`).all<any>(),
    db.prepare(`SELECT business_key, state, COUNT(*) AS n FROM outreach_prospects WHERE source != 'test_recipient' GROUP BY business_key, state`).all<{ business_key: string; state: string; n: number }>(),
    db.prepare(`SELECT business_key, classification, COUNT(*) AS n FROM outreach_replies GROUP BY business_key, classification`).all<{ business_key: string; classification: string; n: number }>(),
    db.prepare(`SELECT business_key, status, sent_at FROM outreach_sends WHERE is_test = 0 AND status != 'failed' AND sent_at >= ?`).bind(now - BOUNCE_WINDOW_MS).all<{ business_key: string; status: string; sent_at: number }>(),
    db.prepare(`SELECT business_key, from_email, classification, excerpt, received_at FROM outreach_replies ORDER BY received_at DESC LIMIT 20`).all(),
    db.prepare(`SELECT ts, detail FROM system_events WHERE scope = 'outreach' AND event = 'tick' ORDER BY ts DESC LIMIT 1`).first<{ ts: number; detail: string }>().catch(() => null),
  ]);
  const stateOf = new Map((states.results ?? []).map((r) => [r.business_key, r]));
  // The address a business without its own would inherit at send time (engine.ts, effectivePostalAddress).
  const addresses = new Set((states.results ?? []).map((r) => String(r.postal_address ?? "").trim()).filter((x) => x.length >= 10));
  const shared = addresses.size === 1;
  const businesses = BUSINESSES.map((b) => {
    const st = stateOf.get(b.key) ?? { route_state: "awaiting_route" };
    const prospects: Record<string, number> = {};
    for (const r of counts.results ?? []) if (r.business_key === b.key) prospects[r.state] = r.n;
    const rep: Record<string, number> = {};
    for (const r of replies.results ?? []) if (r.business_key === b.key) rep[r.classification] = r.n;
    const mine = (sends.results ?? []).filter((x) => x.business_key === b.key);
    return {
      key: b.key, brand: b.oneOff ? `${b.brand}: community list` : b.brand, domain: b.domain, sender: b.sender, kind: b.kind, offer: b.offer,
      route_state: routeReadyFor(b, st) ? "ready" : "awaiting_route", route_sender: st.route_sender ?? null, route_detail: st.route_detail ?? null, route_proven_at: st.route_proven_at ?? null,
      postal_address_set: Boolean(st.postal_address) || Boolean(shared),
      postal_address_inherited: !st.postal_address && Boolean(shared),
      stop: st.stop_reason ? { text: outreachStopText(b, st.stop_reason), since: st.stop_at ?? null } : null,
      ...screenHold(pausedBy("outreach", b.key), st, trackingHold(b) ?? startHold(b, now)),
      // Which hold: "Lift the pause" lifts only paused_at; the Scorecard's hold is restarted from the Scorecard.
      paused_here: Boolean(st.paused_at), scorecard_hold: Boolean(st.scorecard_paused_at),
      daily_cap: dailyCap(st.ramp_started_at ?? null, now),
      sent_today: mine.filter((x) => chicagoParts(x.sent_at).day === today).length,
      health_14d: {
        sent: mine.length,
        bounced: mine.filter((x) => x.status === "bounced").length,
        complaints: mine.filter((x) => x.status === "complaint").length,
      },
      prospects, replies: rep,
      seat: b.seat
        ? { url: b.seat.url, active: st.seat_active === 1, end: st.seat_end ?? null, read_at: st.seat_read_at ?? null, detail: st.seat_detail ?? null, holder_domain: st.seat_holder_domain ?? null }
        : null,
    };
  });
  const tick = lastTick ? safeJson(lastTick.detail) : null;
  return ok(c, {
    // The two things that stop every send whatever the switches say (replyGap.ts).
    mailbox: GmailSession.from(c.env) ? (tick as { mailbox?: string } | null)?.mailbox ?? null : NO_MAILBOX,
    replies_unread_since: await replyGap(db),
    settings, test_recipients: settingProblem("BOSS_SIDE_INBOX") ? ["not set (the BOSS_SIDE_INBOX setting)"] : testRecipients(), businesses, recent_replies: recent.results ?? [],
    last_tick: lastTick ? { at: lastTick.ts, detail: tick } : null,
  });
});

function safeJson(s: string | null) {
  try { return s ? JSON.parse(s) : null; } catch { return s; }
}

/**
 * THE FOOTER ADDRESS FOR THE MAC'S ONE-LIST LP EMAILS (scripts/ops/lp8-drip.mjs, 15 Nov 2026): the one
 * mailing address every outreach business shares (effectivePostalAddress), behind the passcode like
 * everything here. Private runtime data: returned, never logged. null when there is none or two.
 */
outreach.get("/postal-address", async (c) => ok(c, { address: (await effectivePostalAddress(c.env.DB, "lp8_drip", null)).address }));

outreach.post("/settings", async (c) => {
  const body = await c.req.json<{ kill_switch?: string; sending?: string }>().catch(() => ({} as any));
  const now = Date.now();
  if (body.kill_switch !== undefined) {
    if (!["on", "off"].includes(body.kill_switch)) throw badRequest("kill_switch is \"on\" or \"off\".");
    await c.env.DB.prepare(`UPDATE outreach_settings SET value = ?, updated_at = ?, updated_by = 'owner' WHERE key = 'kill_switch'`).bind(body.kill_switch, now).run();
  }
  if (body.sending !== undefined) {
    if (!["off", "test_only", "live"].includes(body.sending)) throw badRequest("sending is \"off\", \"test_only\" or \"live\".");
    await c.env.DB.prepare(`UPDATE outreach_settings SET value = ?, updated_at = ?, updated_by = 'owner' WHERE key = 'sending'`).bind(body.sending, now).run();
  }
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "outreach_settings", action: "changed", detail: body });
  return ok(c, await readSettings(c.env.DB));
});

outreach.put("/business/:key", async (c) => {
  const b = businessByKey(c.req.param("key"));
  if (!b) throw notFound("No business with that key.");
  const body = await c.req.json<{ postal_address?: string; resume?: boolean; pause?: boolean; pause_reason?: string; by?: string; hold?: string; seat_holder_domain?: string }>().catch(() => ({} as any));
  const now = Date.now();
  let holder: string | null | undefined;
  if (body.seat_holder_domain !== undefined) {
    if (!b.seat) throw badRequest(`${b.brand} has no exclusive seat, so it has no seat holder.`);
    if (typeof body.seat_holder_domain !== "string") throw badRequest("seat_holder_domain is a domain such as example.com, or \"\" to clear it.");
    holder = normaliseHolderDomain(body.seat_holder_domain);
    if (holder === null && body.seat_holder_domain.trim() !== "") throw badRequest("seat_holder_domain is a domain such as example.com, or \"\" to clear it.");
  }
  await domainState(c.env.DB, b.key, now);
  if (holder !== undefined) {
    await c.env.DB.prepare(`UPDATE outreach_domain_state SET seat_holder_domain = ?, updated_at = ? WHERE business_key = ?`).bind(holder, now, b.key).run();
  }
  if (typeof body.postal_address === "string") {
    const a = body.postal_address.trim();
    if (a.length < 10) throw badRequest("A postal address is a full street or PO Box address with city, state and ZIP.");
    // The address was the stop's cause; the next tick re-raises it if anything else is still missing.
    await c.env.DB.prepare(`UPDATE outreach_domain_state SET postal_address = ?, stop_reason = NULL, stop_at = NULL, updated_at = ? WHERE business_key = ?`).bind(a, now, b.key).run();
  }
  /*
   * TONI PAUSES A SENDER OVER THRESHOLD (22 Oct 2026, duty_risk_watch). The same pause the tick's
   * brakes write, with her reason on Monique's card; `resume` clears it exactly as before. A pause
   * needs a reason — a sender that stops with no sentence is the quiet failure this repo forbids.
   */
  /*
   * THE SCORECARD'S OWN HOLD (0420, 16 Dec 2026). `hold: "scorecard"` writes and clears only the
   * scorecard columns, so a Scorecard restart can never lift a complaint, bounce or Toni pause.
   */
  const scorecardHold = body.hold === "scorecard";
  if (body.hold !== undefined && !scorecardHold) throw badRequest("hold is \"scorecard\" or left out.");
  if (body.pause === true) {
    const reason = typeof body.pause_reason === "string" ? body.pause_reason.trim().slice(0, 300) : "";
    if (reason.length < 10) throw badRequest("A pause needs { pause_reason } — the sentence Monique's card will show.");
    if (scorecardHold) {
      await c.env.DB.prepare(`UPDATE outreach_domain_state SET scorecard_paused_at = COALESCE(scorecard_paused_at, ?), scorecard_pause_reason = ?, updated_at = ? WHERE business_key = ?`).bind(now, reason, now, b.key).run();
    } else {
      await c.env.DB.prepare(`UPDATE outreach_domain_state SET paused_at = COALESCE(paused_at, ?), pause_reason = ?, updated_at = ? WHERE business_key = ?`).bind(now, reason, now, b.key).run();
    }
  }
  if (body.resume === true && scorecardHold) {
    await c.env.DB.prepare(`UPDATE outreach_domain_state SET scorecard_paused_at = NULL, scorecard_pause_reason = NULL, updated_at = ? WHERE business_key = ?`).bind(now, b.key).run();
  } else if (body.resume === true) {
    const cur = await c.env.DB.prepare(`SELECT paused_at, scorecard_paused_at FROM outreach_domain_state WHERE business_key = ?`).bind(b.key).first<any>();
    if (!cur?.paused_at && cur?.scorecard_paused_at) throw badRequest("The Scorecard holds this business, at your word.", "Restart it from the Scorecard page; that lifts the Scorecard's hold.");
    await c.env.DB.prepare(`UPDATE outreach_domain_state SET paused_at = NULL, pause_reason = NULL, updated_at = ? WHERE business_key = ?`).bind(now, b.key).run();
  }
  await audit(c.env.DB, { actor: body.by === "toni" ? "emp_risk" : "owner", lane: "ops", entityType: "outreach_domain_state", entityId: b.key, action: "changed", detail: { postal_address_set: typeof body.postal_address === "string", resume: body.resume === true, pause: body.pause === true, pause_reason: body.pause === true ? body.pause_reason ?? null : undefined, hold: scorecardHold ? "scorecard" : undefined, seat_holder_domain: holder } });
  return ok(c, await domainState(c.env.DB, b.key, now));
});

/** A one-off campaign's approved list (oneOff.ts). Loads prospects; sends nothing. */
outreach.post("/business/:key/list", async (c) => {
  const b = businessByKey(c.req.param("key"));
  if (!b) throw notFound("business");
  if (!b.oneOff) throw badRequest(`${b.brand} takes no loaded list: its addresses are found or researched.`);
  const body = await c.req.json<{ rows?: ListRow[] }>().catch(() => ({} as any));
  if (!Array.isArray(body.rows) || !body.rows.length || body.rows.length > 500) throw badRequest("rows is the approved list: 1 to 500 rows.");
  const loaded = await loadApprovedList(c.env.DB, b, body.rows, Date.now(), fetch).catch((err: Error) => {
    if (err.message.startsWith("Refused:")) throw badRequest(err.message);
    throw err;
  });
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "outreach_domain_state", entityId: b.key, action: "changed", detail: { approved_list_loaded: loaded } });
  return ok(c, loaded);
});

outreach.post("/test-send", async (c) => {
  const body = await c.req.json<{ business_key?: string; step?: number }>().catch(() => ({} as any));
  const b = businessByKey(body.business_key ?? "");
  if (!b) throw badRequest("business_key names no business.");
  const step = [0, 1].includes(Number(body.step)) ? (Number(body.step) as 0 | 1) : 0;
  const settings = await readSettings(c.env.DB);
  if (settings.killSwitch) throw badRequest("The kill switch is on.");
  const st = await domainState(c.env.DB, b.key, Date.now());
  if (!routeReadyFor(b, st)) throw badRequest(`${b.sender} is not proven yet: ${st.route_detail ?? "awaiting the route"}.`);
  const mailbox = GmailSession.from(c.env);
  if (!mailbox) throw badRequest("The Worker holds no Google key (GSC_SERVICE_ACCOUNT_JSON).");
  return ok(c, await sendTest(c.env, mailbox, b, step, Date.now(), `test step ${step + 1}`));
});

outreach.post("/tick", async (c) => ok(c, await runOutreachTick(c.env)));

/**
 * ENDS THE HOLD ON SENDING (replyGap.ts). The note says where the replies from the gap were read. The
 * connected mailbox is read first: unreadable, or with a reply still unread, and the hold stays.
 */
outreach.post("/replies-read-back", async (c) => {
  const body = await c.req.json<{ note?: unknown }>().catch(() => ({} as { note?: unknown }));
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length < 20) throw badRequest("note says where the replies from the gap were read (20 characters or more).");
  const gap = await replyGap(c.env.DB);
  if (!gap) throw badRequest("No replies are waiting to be read back.");
  const mailbox = GmailSession.from(c.env);
  if (!mailbox) throw conflict(NO_MAILBOX);
  const now = Date.now();
  let read;
  try {
    read = await processReplies(c.env, mailbox, now, gap);
  } catch (err) {
    throw conflict(mailboxGone(err) ? NO_MAILBOX : `The mailbox could not be read, so the hold stays: ${(err as Error).message}`);
  }
  if (read.held.replies) throw conflict(`${read.held.replies} replies in the mailbox are still unread, so the hold stays.`);
  await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO outreach_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, 'owner')
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
      .bind(READ_BACK_KEY, JSON.stringify({ since: gap, at: now, note: note.slice(0, 500) }), now),
    c.env.DB.prepare(`DELETE FROM outreach_settings WHERE key = ?`).bind(GAP_KEY),
  ]);
  await audit(c.env.DB, { actor: "owner", lane: "ops", entityType: "outreach_settings", action: "replies_read_back", detail: { since: gap, read: read.handled } });
  return ok(c, { handled: read.handled });
});

/**
 * THE BOUNCE AGENT'S LAST DAY (rule 4, 23 Oct 2026): replacements found, bounced addresses dropped for
 * good, businesses whose bounce pause lifted. Simone's morning email turns it into one "done" line
 * (scripts/ops/your-day.mjs bounceLine); she never gets a bounce email.
 */
outreach.get("/bounce-fixes", async (c) => {
  return ok(c, await bounceSummary(c.env.DB, Date.now()));
});

outreach.get("/referrals", async (c) => {
  const partners = await c.env.DB.prepare(`SELECT id, business_key, email, name, code, share_bps, created_at FROM referral_partners ORDER BY created_at DESC`).all();
  const payouts = await c.env.DB.prepare(`SELECT partner_id, period, amount_cents, conversions, state, lines FROM referral_payouts ORDER BY period DESC`).all();
  const conversions = await c.env.DB.prepare(`SELECT code, business_key, order_ref, amount_cents, refunded_cents, occurred_at FROM referral_conversions ORDER BY occurred_at DESC LIMIT 100`).all();
  return ok(c, { partners: partners.results ?? [], payouts: payouts.results ?? [], conversions: conversions.results ?? [] });
});

/**
 * A sale or a refund. Two callers: the owner's session, or a product's site with its own key
 * (outreach/referrals.ts, the machine door), which writes that product's rows and sends nothing about a buyer.
 */
async function referralPost<T>(c: Context<{ Bindings: Env; Variables: Vars }>, amountField: "amount_cents" | "refunded_cents",
  write: (body: ReturnType<typeof machineBody>, only?: string) => Promise<T>) {
  const token = bearer(c.req.header("authorization"));
  let only: string | undefined;
  if (token !== null) {
    const business = await referralBusiness(c.env, token);
    if (!business) throw new AppError(401, "That key opens no referral door.");
    only = business;
  }
  const body = await c.req.json<any>().catch(() => null);
  if (!body) throw badRequest(`Send JSON: { code, order_ref, ${amountField} }.`);
  return ok(c, await write(only ? machineBody(body, amountField) : body, only));
}

outreach.post("/referrals/conversions", (c) => referralPost(c, "amount_cents", (body, only) => recordConversion(c.env.DB, body, Date.now(), only)));
outreach.post("/referrals/reversals", (c) => referralPost(c, "refunded_cents", (body, only) => recordReversal(c.env.DB, body, only)));

/** The public unsubscribe door, mounted ABOVE the session gate in boss/index.ts. */
export const unsubscribe = new Hono<{ Bindings: Env; Variables: Vars }>();

async function unsubscribeByToken(env: Env, token: string): Promise<void> {
  const p = await env.DB.prepare(`SELECT email FROM outreach_prospects WHERE unsub_token = ?`).bind(token).first<{ email: string }>();
  if (p) await suppress(env.DB, p.email, "unsubscribe link", "link");
}

const SHELL = (title: string, inner: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>` +
  `<style>:root{color-scheme:light dark}body{font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5}` +
  `button{font:inherit;font-weight:600;padding:.75rem 1.5rem;min-height:44px;border-radius:.5rem;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer}</style></head>` +
  `<body>${inner}</body></html>`;

/** Done: shown after the button or a one-click POST. */
export const UNSUBSCRIBED_PAGE = SHELL("Unsubscribed",
  `<h1 style="font-size:1.4rem">You are unsubscribed.</h1><p>You will not receive any more emails from us. No further action is needed.</p>`);

/** A visit: one button, nothing changed yet. The form posts back to this same address. */
export const CONFIRM_PAGE = SHELL("Unsubscribe",
  `<h1 style="font-size:1.4rem">Unsubscribe from these emails?</h1><p>Press the button and you will not hear from us again.</p>` +
  `<form method="post"><button type="submit">Unsubscribe</button></form>`);

// A GET never unsubscribes: mail scanners and link previews fetch every link in a new email.
unsubscribe.get("/:token", (c) => c.html(CONFIRM_PAGE));

// The button, and RFC 8058 one-click: mail clients POST here from the List-Unsubscribe header.
unsubscribe.post("/:token", async (c) => {
  await unsubscribeByToken(c.env, c.req.param("token"));
  return c.html(UNSUBSCRIBED_PAGE);
});

/**
 * THE PARTNER ONE-PAGER (owner, 8 Nov 2026). Public by necessity, like the unsubscribe link: the
 * person it was sent to has no passcode. The token is 144 random bits per campaign; the page holds
 * only the catalog's words and the organisation's name, never a person's. Unknown token: not found.
 */
export const partnerPage = new Hono<{ Bindings: Env; Variables: Vars }>();
partnerPage.get("/:token", async (c) => {
  let background: ((p: Promise<unknown>) => void) | undefined;
  try { const ctx = c.executionCtx; if (typeof ctx?.waitUntil === "function") background = (p) => ctx.waitUntil(p); } catch { /* no context (tests): awaited inline */ }
  const html = await onePagerFor(c.env, c.req.param("token"), background);
  return html ? c.html(html) : c.html("<!doctype html><title>Not found</title><p>This page is not available.</p>", 404);
});

/** The Mac's half of partner campaigns (simone-commands.mjs, t2r-groups.mjs), behind the passcode. */
outreach.post("/campaigns/:id/verdicts", async (c) => {
  const b = await c.req.json<{ verdicts?: Array<{ email: string; result: string }> }>().catch(() => null);
  if (!b || !Array.isArray(b.verdicts)) throw badRequest("verdicts[] is required");
  return ok(c, await campaignVerified(c.env, c.req.param("id"), b.verdicts, Date.now()));
});
outreach.post("/campaigns/:id/research", async (c) => {
  const b = await c.req.json<{ people?: Array<{ name?: string; email?: string; source_url?: string }>; seen?: Array<{ name?: string; email?: string }>; domain?: string; failed?: string }>().catch(() => null);
  if (!b || (!Array.isArray(b.people) && !b.failed)) throw badRequest("people[] is required (an empty list means nothing was found), or failed");
  return ok(c, await campaignResearched(c.env, c.req.param("id"), b, Date.now()));
});
outreach.post("/campaigns/:id/noticed", async (c) => {
  await campaignNoticed(c.env, c.req.param("id"));
  return ok(c, { recorded: true });
});
outreach.get("/partner-orgs/research-due", async (c) => ok(c, { orgs: await researchDue(c.env) }));
outreach.post("/partner-orgs/:id/found", async (c) => {
  const b = await c.req.json<{ found?: Array<{ name: string; title?: string; email?: string; source_url?: string; verdict?: string }>; domain?: string; seen?: Array<{ name?: string; email?: string }> }>().catch(() => null);
  if (!b || !Array.isArray(b.found)) throw badRequest("found[] is required (an empty list means nobody was found)");
  return ok(c, await researchFound(c.env, c.req.param("id"), b.found, Date.now(), { domain: b.domain ?? null, seen: b.seen ?? [] }));
});
/** The organisations a business targets next, in order (her "hold these orgs for later" by API). */
outreach.get("/partner-orgs", async (c) => ok(c, { orgs: (await c.env.DB.prepare(`SELECT id, business_key, org_name, position, state, campaign_id, note FROM outreach_partner_orgs ORDER BY business_key, position`).all()).results ?? [] }));
outreach.post("/partner-orgs", async (c) => {
  const b = await c.req.json<{ business_key?: string; orgs?: string[]; after?: string | null }>().catch(() => null);
  const biz = b?.business_key ? businessByKey(b.business_key) : null;
  if (!biz?.partner || !Array.isArray(b?.orgs) || !b!.orgs.length) throw badRequest("business_key of a partner sequence and orgs[] are required");
  return ok(c, await holdOrgs(c.env, biz, b!.orgs.map(String), b!.after ?? null, Date.now()));
});
