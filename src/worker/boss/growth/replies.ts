/**
 * NOELLE'S REPLIES ON THE WORKER (29 Nov 2026, the owner's approved plan, step 9; rules in shared/boss/growth/replies.mjs).
 *
 *   POST /growth/noelle/replies        (machine token, her broker's reply-draft verb) her drafts: shape-checked, one per
 *                                       thread ever, then read by Claude (CHECK_PROMPT); checked or refused.
 *   GET  /growth/noelle/replies/next   (machine token, her broker's threads-post verb) one checked Threads draft with a
 *                                       post id, within today's cap, for the Mac to post through Meta's API.
 *   POST /growth/noelle/replies/posted (machine token) a Threads reply posted by the API: its permalink, a ledger row.
 *   GET  /growth/replies/sitting/:day  (her session) the batch page for a Sunday sitting.
 *   POST /growth/replies/:id/posted|skip  (her session, the page's buttons) what happened at the sitting.
 *
 * The heartbeat (noelleWatch, 22:05 Central) books the sitting on Wednesdays (bookSitting: a block on her calendar,
 * Sunday 10:00 Central, and one line in Noelle's morning section) and closes it on Sundays (closeSitting: carried
 * once, then dropped, each with a reason). Nothing here posts to Reddit or Quora: she presses Post herself.
 */
import type { Env } from "../env";
import { readJsonObject } from "../router/types";
import { newId } from "../lib/id";
import { dayIdInZone } from "../../../shared/boss/timezone";
import {
  ACCOUNTS, CHECK_PROMPT, DRAFTS_PER_RUN, MIN_ROWS, SITTING, THREADS_PER_DAY,
  centralAt, closeOut, draftProblem, nextSunday, planSitting, type ReplyRow,
} from "../../../shared/boss/growth/replies.mjs";
import { HER_CALENDAR } from "../../../shared/boss/invitations/invitations.mjs";
import { BOSS_ORIGIN } from "../../../shared/boss/research/page.mjs";

const DAY_MS = 86_400_000;

// ─── The model seam (tests swap in a fake; production reads on Claude: the hard_internal chain's API lane) ───
export type CheckReading = { verdict: "pass" | "fail"; reasons: string[] } | null;
export type Checker = (env: Env, input: { draft: ReplyRow; others: string[] }) => Promise<CheckReading>;
export const CHECK_JSON = {
  name: "reply_check",
  schema: {
    type: "object",
    properties: { verdict: { type: "string", enum: ["pass", "fail"] }, reasons: { type: "array", items: { type: "string" } } },
    required: ["verdict", "reasons"],
    additionalProperties: false,
  } as Record<string, unknown>,
};
/*
 * THE CHECK IS CLAUDE (her ruling 9 Dec 2026, "all model routing"): a draft she will post in her name is a review, so
 * it walks chains.json `hard_internal` ("reviews") through firstRead.ts `readLadder`: Claude on her key through the
 * cap's ledger, never a free model. No lane answers: null, and the draft stays "drafted" for the next run.
 */
export const claudeReplyChecker: Checker = async (env, { draft, others }) => {
  const { readLadder } = await import("../intake/firstRead");
  const out = await readLadder<NonNullable<CheckReading>>(env, {
    prompt: `${CHECK_PROMPT}\n\n${JSON.stringify({ business: draft.business, platform: draft.platform, account: draft.account, place: draft.place,
      thread_title: draft.thread_title ?? null, community_rules: draft.rules_note ?? null, reply: draft.draft_text, other_replies_this_week: others.slice(0, 20) })}`,
    json: CHECK_JSON, caller: "noelle_reply_check", kind: "hard_internal",
    read: (text) => {
      const j = readJsonObject(text) as { verdict?: unknown; reasons?: unknown } | null;
      return j && (j.verdict === "pass" || j.verdict === "fail") ? { verdict: j.verdict, reasons: Array.isArray(j.reasons) ? j.reasons.map(String).slice(0, 8) : [] } : "not a verdict";
    },
  });
  return out.value;
};
let checkerImpl: Checker = claudeReplyChecker;
export function setReplyChecker(f: Checker | null): void { checkerImpl = f ?? claudeReplyChecker; }

const ledger = (env: Env, run: string | null, day: string, business: string, channel: string, item: string, now: number) =>
  env.DB.prepare(`INSERT OR IGNORE INTO noelle_actions (id, run_id, day, kind, business, channel, item, floor_source, created_at) VALUES (?,?,?,?,?,?,?,'not read',?)`)
    .bind(newId("nla"), run ?? "sitting", day, "reply", business, channel, item.slice(0, 300), now).run();

/** Her drafts from one run. Returns { written, refused: [{thread_url, why}] }. */
export async function recordDrafts(env: Env, body: any, now = Date.now()) {
  const drafts = Array.isArray(body?.drafts) ? body.drafts : null;
  if (!drafts?.length) throw new Error("NAMED STOP [REPLY_SHAPE] send { drafts: [...] }");
  if (drafts.length > DRAFTS_PER_RUN) throw new Error(`NAMED STOP [REPLY_CAP] at most ${DRAFTS_PER_RUN} drafts a run`);
  const run = typeof body.run === "string" ? body.run.slice(0, 120) : null;
  const refused: Array<{ thread_url: string; why: string }> = [];
  const fresh: ReplyRow[] = [];
  for (const d of drafts) {
    const why = draftProblem(d);
    if (why) { refused.push({ thread_url: String(d?.thread_url ?? "").slice(0, 200), why }); continue; }
    const id = newId("rpl");
    const r = await env.DB.prepare(`INSERT OR IGNORE INTO reply_drafts (id, run_id, platform, account, business, place, thread_url, thread_title, thread_age_days,
        why_seen, google_rank, ai_cited, rules_note, reply_to_id, draft_text, status, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'drafted',?,?)`)
      .bind(id, run, d.platform, d.account, d.business, d.place.trim(), d.thread_url, d.thread_title ?? null, d.thread_age_days ?? null, d.why_seen.trim(),
        Number.isInteger(d.google_rank) ? d.google_rank : null, d.ai_cited ? 1 : 0, typeof d.rules_note === "string" ? d.rules_note.slice(0, 2000) : null,
        d.reply_to_id ?? null, d.draft_text, now, now).run();
    if (!r.meta?.changes) { refused.push({ thread_url: d.thread_url, why: "a reply for this thread was drafted before (one per thread, ever)" }); continue; }
    fresh.push({ ...d, id, status: "drafted", created_at: now });
  }
  const week = ((await env.DB.prepare(`SELECT draft_text FROM reply_drafts WHERE created_at >= ? AND status IN ('checked','booked','posted') LIMIT 60`).bind(now - 7 * DAY_MS).all<{ draft_text: string }>()).results ?? []).map((x) => x.draft_text);
  let checked = 0, failed = 0;
  for (const d of fresh) {
    const reading = await checkerImpl(env, { draft: d, others: [...week, ...fresh.filter((x) => x.id !== d.id).map((x) => x.draft_text)] });
    // A model that could not be read leaves the draft "drafted", never "checked": the next run's drafts retry it.
    if (!reading) continue;
    await env.DB.prepare(`UPDATE reply_drafts SET check_verdict = ?, check_reasons = ?, status = ?, updated_at = ? WHERE id = ?`)
      .bind(reading.verdict, JSON.stringify(reading.reasons), reading.verdict === "pass" ? "checked" : "refused", now, d.id).run();
    if (reading.verdict === "pass") { checked++; week.push(d.draft_text); }
    else { failed++; refused.push({ thread_url: d.thread_url, why: `the check failed it: ${reading.reasons.join("; ").slice(0, 300)}` }); }
  }
  return { written: fresh.length, checked, unchecked: fresh.length - checked - failed, refused };
}

/** Drafts the model could not read yet: checked again (the heartbeat and each new batch). */
export async function recheckDrafted(env: Env, now = Date.now()) {
  const rows = (await env.DB.prepare(`SELECT * FROM reply_drafts WHERE status = 'drafted' ORDER BY created_at LIMIT 20`).all<ReplyRow>()).results ?? [];
  let n = 0;
  for (const d of rows) {
    const reading = await checkerImpl(env, { draft: d, others: [] });
    if (!reading) continue;
    await env.DB.prepare(`UPDATE reply_drafts SET check_verdict = ?, check_reasons = ?, status = ?, updated_at = ? WHERE id = ?`)
      .bind(reading.verdict, JSON.stringify(reading.reasons), reading.verdict === "pass" ? "checked" : "refused", now, d.id).run();
    n++;
  }
  return n;
}

/** Which accounts are still warming up: fewer than 21 days since their first posted reply (3-4 weeks, the plan). */
async function warming(env: Env, now: number) {
  const first = (await env.DB.prepare(`SELECT platform, account, MIN(updated_at) AS t FROM reply_drafts WHERE status = 'posted' GROUP BY platform, account`).all<{ platform: string; account: string; t: number }>()).results ?? [];
  const old = new Set(first.filter((r) => now - r.t >= 21 * DAY_MS).map((r) => `${r.platform}:${r.account}`));
  return new Set(Object.entries(ACCOUNTS).flatMap(([p, list]) => list.map((a) => `${p}:${a}`)).filter((k) => !old.has(k)));
}

/** Wednesday: book Sunday's sitting. Returns the morning line, or null when nothing was to be said. */
export async function bookSitting(env: Env, now = Date.now(), put = async (input: any) => (await import("../commands/google")).putOnCalendar(env, input)) {
  const today = dayIdInZone(now);
  const sunday = nextSunday(today);
  const rows = (await env.DB.prepare(`SELECT * FROM reply_drafts WHERE status = 'checked' AND platform IN ('reddit','quora','threads') ORDER BY created_at LIMIT 200`).all<ReplyRow>()).results ?? [];
  const plan = planSitting(rows, await warming(env, now));
  if (plan.rows.length < MIN_ROWS) {
    await ledger(env, null, today, "spry", "sitting", `skipped ${sunday}: ${plan.rows.length} threads`, now);
    return `Reddit sitting Sunday ${sunday}: skipped this week (${plan.rows.length} thread${plan.rows.length === 1 ? "" : "s"} worth a reply; it books at ${MIN_ROWS}).`;
  }
  const start = centralAt(sunday, SITTING.hour, SITTING.minute);
  const link = `${BOSS_ORIGIN}/api/boss/growth/replies/sitting/${sunday}`;
  const accounts = [...new Set(plan.rows.map((r) => `${r.platform}:${r.account}`))];
  const cal = await put({ mailbox: HER_CALENDAR, allDay: false, start, end: start + plan.minutes * 60_000, eventId: `rsit${sunday.replace(/-/g, "")}`,
    title: `Reddit sitting — ${plan.rows.length} replies, ~${plan.minutes} min`, where: null,
    note: `Noelle's replies for this week, pre-filled one by one in your Chrome; you press Post.\n${plan.rows.length} replies from ${accounts.join(", ")}.\nThe batch page: ${link}` });
  if (!cal.ok) throw new Error(`NAMED STOP [SITTING_NOT_BOOKED] ${cal.why}`);
  for (const r of plan.rows) await env.DB.prepare(`UPDATE reply_drafts SET status = 'booked', sitting_day = ?, updated_at = ? WHERE id = ?`).bind(sunday, now, r.id).run();
  await ledger(env, null, today, "spry", "sitting", `booked ${sunday}: ${plan.rows.length} replies`, now);
  return `Reddit sitting Sunday ${sunday} at 10:00 Central: ${plan.rows.length} replies from ${accounts.length} account${accounts.length === 1 ? "" : "s"}, about ${plan.minutes} minutes. It is on your calendar; the batch page has every reply: ${link}`;
}

/** Sunday night: what was not posted is carried once, then dropped, each with its reason. */
export async function closeSitting(env: Env, now = Date.now()) {
  const today = dayIdInZone(now);
  const rows = (await env.DB.prepare(`SELECT * FROM reply_drafts WHERE sitting_day = ? AND status IN ('booked','skipped')`).bind(today).all<ReplyRow>()).results ?? [];
  let carried = 0, dropped = 0;
  for (const r of rows) {
    const next = closeOut(r, today, Math.floor((now - (r.created_at ?? now)) / DAY_MS));
    if (!next) continue;
    await env.DB.prepare(`UPDATE reply_drafts SET status = ?, carried_count = ?, sitting_day = ?, reason = ?, updated_at = ? WHERE id = ?`)
      .bind(next.status, next.carried_count ?? r.carried_count ?? 0, next.status === "checked" ? null : r.sitting_day, next.reason, now, r.id).run();
    await ledger(env, null, today, r.business, r.platform, `${next.status === "checked" ? "carried" : "dropped"}: ${r.thread_url} (${next.reason})`, now);
    if (next.status === "checked") carried++; else dropped++;
  }
  return { carried, dropped };
}

/** A Threads draft with a post id, checked, for an account under today's cap. */
export async function nextThreadsDraft(env: Env, now = Date.now()) {
  const since = now - DAY_MS;
  const rows = (await env.DB.prepare(`SELECT * FROM reply_drafts WHERE platform = 'threads' AND status = 'checked' AND reply_to_id IS NOT NULL AND posting_at IS NULL ORDER BY created_at LIMIT 20`).all<ReplyRow>()).results ?? [];
  for (const r of rows) {
    // A claimed draft counts toward the cap too: it may be live on Threads already.
    const n = Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM reply_drafts WHERE platform = 'threads' AND account = ? AND ((status = 'posted' AND updated_at >= ?) OR (status = 'checked' AND posting_at >= ?))`).bind(r.account, since, since).first<{ n: number }>())?.n ?? 0);
    if (n >= THREADS_PER_DAY) continue;
    // Claim before publishing (engineering check on #631): only one caller wins the row, so a reply is never posted
    // twice. An ambiguous publish stays claimed for her to check by hand; only a clean refusal releases it.
    const won = await env.DB.prepare(`UPDATE reply_drafts SET posting_at = ? WHERE id = ? AND status = 'checked' AND posting_at IS NULL`).bind(now, r.id).run();
    if ((won.meta.changes ?? 0) > 0) return { ...r, posting_at: now };
  }
  return null;
}

/** Threads refused the reply before anything was made: the claim is released so a later tick may try again. */
export async function releaseThreadsDraft(env: Env, id: string) {
  const r = await env.DB.prepare(`UPDATE reply_drafts SET posting_at = NULL WHERE id = ? AND platform = 'threads' AND status = 'checked'`).bind(id).run();
  return { released: (r.meta.changes ?? 0) > 0 };
}

const PERMALINK = /^https:\/\/(?:www\.|old\.)?(?:reddit\.com|quora\.com|threads\.net|threads\.com)\/\S+$/;
/** A reply was posted (her button at the sitting, or the Threads API through her broker): its receipt. */
export async function markPosted(env: Env, id: string, permalink: string, by: "owner" | "api", now = Date.now()) {
  if (!PERMALINK.test(permalink)) throw new Error("NAMED STOP [REPLY_PERMALINK] paste the reply's own link (reddit.com, quora.com or threads.net)");
  const r = await env.DB.prepare(`SELECT * FROM reply_drafts WHERE id = ?`).bind(id).first<ReplyRow>();
  if (!r) throw new Error("NAMED STOP [REPLY_UNKNOWN] no such draft");
  const allowed = by === "api" ? r.platform === "threads" && r.status === "checked" : ["booked", "checked"].includes(r.status);
  if (!allowed) throw new Error(`NAMED STOP [REPLY_STATE] this draft is ${r.status}`);
  await env.DB.prepare(`UPDATE reply_drafts SET status = 'posted', permalink = ?, updated_at = ? WHERE id = ?`).bind(permalink, now, id).run();
  await ledger(env, null, dayIdInZone(now), r.business, r.platform, permalink, now);
  return { posted: true };
}
export async function markSkipped(env: Env, id: string, now = Date.now()) {
  const r = await env.DB.prepare(`UPDATE reply_drafts SET status = 'skipped', updated_at = ? WHERE id = ? AND status = 'booked'`).bind(now, id).run();
  if (!r.meta?.changes) throw new Error("NAMED STOP [REPLY_STATE] only a booked reply can be skipped");
  return { skipped: true };
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
/** The batch page: every reply of the sitting in order, each with its thread, why, the text and two buttons. */
export async function sittingPage(env: Env, day: string) {
  const rows = (await env.DB.prepare(`SELECT * FROM reply_drafts WHERE sitting_day = ? ORDER BY created_at`).bind(day).all<ReplyRow>()).results ?? [];
  const plan = planSitting(rows.filter((r) => r.status === "booked").map((r) => ({ ...r, status: "checked" })));
  const done = rows.filter((r) => r.status !== "booked");
  const card = (r: ReplyRow & { slot?: number }) => `<article><p class="m">${r.slot !== undefined ? `<b>+${r.slot} min</b> · ` : ""}${esc(r.platform)} · <b>${esc(r.account)}</b> · ${esc(r.place)} · ${esc(r.business)}${r.thread_age_days != null ? ` · ${esc(r.thread_age_days)} days old` : ""}</p>
<p><a href="${esc(r.thread_url)}" rel="noopener" target="_blank">${esc(r.thread_title || r.thread_url)}</a></p><p class="m">Why this thread: ${esc(r.why_seen)}${r.google_rank ? ` · Google #${esc(r.google_rank)}` : ""}${r.ai_cited ? " · cited by an AI answer" : ""}</p>
<pre>${esc(r.draft_text)}</pre>${r.slot !== undefined ? `<form method="post" action="/api/boss/growth/replies/${esc(r.id)}/posted"><input name="permalink" type="url" placeholder="Paste the posted reply's link" required><button>Posted</button></form>
<form method="post" action="/api/boss/growth/replies/${esc(r.id)}/skip"><button class="s">Skip</button></form>` : `<p class="m"><b>${esc(r.status)}</b>${r.permalink ? ` · <a href="${esc(r.permalink)}">the reply</a>` : ""}</p>`}</article>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reddit sitting ${esc(day)}</title>
<style>:root{--bg:#faf9f6;--fg:#1d1d1b;--m:#6b6a64;--l:#e4e1d8;--c:#fff;--a:#2f5d50}@media (prefers-color-scheme:dark){:root{--bg:#161614;--fg:#ecebe6;--m:#a3a198;--l:#33322d;--c:#1f1f1c;--a:#8cc5b2}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,system-ui,sans-serif}main{max-width:760px;margin:0 auto;padding:24px 16px}
article{background:var(--c);border:1px solid var(--l);border-radius:10px;padding:12px 14px;margin:12px 0;overflow-wrap:anywhere}.m{color:var(--m);font-size:.9rem;margin:4px 0}
pre{white-space:pre-wrap;font:inherit;background:var(--bg);border:1px solid var(--l);border-radius:8px;padding:10px;margin:8px 0}a{color:var(--a)}form{display:inline-flex;gap:8px;margin:4px 8px 0 0;flex-wrap:wrap;max-width:100%}
input{flex:1;min-width:0;width:100%;padding:8px;border:1px solid var(--l);border-radius:6px;background:var(--c);color:var(--fg)}button{padding:8px 14px;border-radius:6px;border:0;background:var(--a);color:#fff;font-weight:600}button.s{background:var(--l);color:var(--fg)}</style></head>
<body><main><h1>Reddit sitting · ${esc(day)}</h1><p class="m">${plan.rows.length} to post, about ${plan.minutes} minutes, in this order (each account at least ${10} minutes apart). Each reply is pre-filled in its own account's Chrome profile; read it, press Post, paste its link here.</p>
${plan.rows.map(card).join("\n") || "<p>Nothing left to post.</p>"}${done.length ? `<h2>Done</h2>${done.map(card).join("\n")}` : ""}</main></body></html>`;
}
