#!/usr/bin/env node
/**
 * SIMONE'S HANDS ON HER MAC — the half of "Simone does it by email" a Worker cannot do.
 *
 * Owner, 25 Oct 2026: anything a Claude session could do with her tools, an email to Simone does.
 * The Worker (src/worker/boss/commands/run.ts) reads the email, makes invites on her Workspace
 * calendars and holds every draft for her Send. This tick does the rest, every ten minutes
 * (launchd com.seq.boss-simone-commands, scripts/ops/install-simone-commands.sh):
 *
 *   1. LOOKUPS through HER OWN Drive and Gmail (the Claude connectors on her seat are bound to her
 *      personal account; no delegation can read it). Drive file names first, then each file's
 *      sharing list, then Gmail. Every candidate comes back WITH its evidence; a run whose own event
 *      stream shows no successful Drive or Gmail call is refused as a guess (`requireTool`).
 *   2. DRAFTS in her voice, from her words and — for one of her products — facts read from that
 *      product's own repo on this Mac. The draft goes to the Worker, which shows it to her word for
 *      word with Send / Change / Try again. A DRAFT IS NEVER SENT TO A THIRD PARTY FROM HERE.
 *   2b. ERRANDS (owner, 26 Oct 2026), the one exception: a booking or request to a business whose
 *      address she wrote in her own email (`errandIn`). Her email is the approval, so the request
 *      goes now, as "Simone, Chief of Staff to Sequoia Taylor", from simone@ with Reply-To simone@ and no
 *      copy to her (`postErrandMail` in notify.mjs). The words are one fixed letter around one phrase
 *      (`errandText`), checked by `errandProblems` before anything goes. Their answer comes back to
 *      the Worker, which tells her what they said; a card or deposit request is always hers.
 *   3. BOUNCE CHECKS in the mailbox an invite or email went from (gmail.readonly, delegated).
 *   4. NOTICES: the plain emails the Worker laid out for her (a lookup's answer, a draft to approve,
 *      a bounce), sent as Simone with the command's code so her reply lands on it.
 *
 * Exit 7 with NAMED STOP [NOTHING_WAITING] when there was nothing to do (Rule 0: never a silent 0).
 *   npm run -s vault:run -- node scripts/ops/simone-commands.mjs
 */
import os from "node:os";
import path from "node:path";
import { bossApi, askClaudeJson, googleToken, gmailHeaders, OWNER_TO, loadState, saveState } from "./lib/duty-kit.mjs";
import { sendersFor, employeeMail, postEmployeeMail, flushSentMail, errandMail, postErrandMail, responseDuplicate } from "./notify.mjs";
import { sendKey } from "./lib/send-once.mjs";
import { addMorningLines } from "../../src/shared/boss/mail/morning.mjs";
import { finishPrep } from "./meeting-prep.mjs";
import { neverBounceCheck } from "./lp-prospects.mjs";
import { eachItem } from "../../src/shared/boss/duties/stall.mjs";
import { ASSISTANT_SENDERS } from "../../src/shared/boss/commands/simoneMail.mjs";
import { PRODUCT_REPOS, ACCESS_CODE_SHAPE, errandText, errandProblems, followUpProblems, refreshErrandSignature, OWNER_TZ } from "../../src/shared/boss/commands/parse.mjs";
import { leaveCommandCount } from "./lib/simone-count.mjs";
import { outreachGate, planRoom } from "./lib/simone-send-gates.mjs";

/*
 * TIME-2-READ'S CODE TABLE (seq23/dailystory, supabase/migrations/20261025120000_access_codes.sql).
 * A code is a row, so a new one needs no rebuild. The service-role key comes from the vault by NAME
 * through vault:run and is never printed. The name carries the vendor (reserved names are never used).
 */
const SUPABASE_URL = process.env.DAILYSTORY_SUPABASE_URL ?? "https://cpzeuogomaixamrtnnmj.supabase.co";
export const SUPABASE_KEY_NAME = "DAILYSTORY_SUPABASE_SERVICE_ROLE_KEY";

/**
 * The PostgREST calls for one code command, in order. Pure, so the test checks them against the
 * table's own migration. `op`: create (insert, a conflict means it already exists), off (active =
 * false), count (read the signups view). Every op ends by reading the view, so she always gets the counts.
 */
export function codeCalls(spec, base = SUPABASE_URL) {
  const rest = `${base}/rest/v1`;
  const view = { method: "GET", url: `${rest}/${ACCESS_CODE_SHAPE.view}?select=${ACCESS_CODE_SHAPE.view_columns.join(",")}&order=code` };
  if (spec.op === "create") {
    return [{ method: "POST", url: `${rest}/${ACCESS_CODE_SHAPE.table}`, prefer: "return=representation",
      body: { code: spec.code, trial_days: spec.trial_days, label: spec.label ?? null, active: true } }, view];
  }
  if (spec.op === "off") {
    return [{ method: "PATCH", url: `${rest}/${ACCESS_CODE_SHAPE.table}?code=eq.${encodeURIComponent(spec.code)}`, prefer: "return=representation", body: { active: false } }, view];
  }
  return [view];
}

/** Run a code command against Supabase. `{ ok, done, already, missing, codes }` or `{ ok: false, why }`. */
export async function runCode(spec, { key = process.env[SUPABASE_KEY_NAME], fetchImpl = fetch } = {}) {
  if (!key) return { ok: false, why: `time-2-read's Supabase service key (${SUPABASE_KEY_NAME}) is not in the vault` };
  const out = { ok: true, done: true, already: false, missing: false, codes: [] };
  for (const call of codeCalls(spec)) {
    const res = await fetchImpl(call.url, {
      method: call.method,
      headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", ...(call.prefer ? { prefer: call.prefer } : {}) },
      ...(call.body ? { body: JSON.stringify(call.body) } : {}),
    });
    if (call.method === "POST" && res.status === 409) { out.already = true; continue; }
    if (!res.ok) return { ok: false, why: `Supabase refused the ${call.method} (${res.status})` };
    const rows = await res.json().catch(() => []);
    if (call.method === "PATCH" && Array.isArray(rows) && rows.length === 0) out.missing = true;
    if (call.method === "GET") out.codes = Array.isArray(rows) ? rows : [];
  }
  return out;
}

const READONLY = "https://www.googleapis.com/auth/gmail.readonly";
const LOOKUP_TOOLS = "select:mcp__claude_ai_Google_Drive__search_files,mcp__claude_ai_Google_Drive__get_file_permissions,mcp__claude_ai_Google_Drive__get_file_metadata,mcp__claude_ai_Gmail__search_threads,mcp__claude_ai_Gmail__get_thread";

/** The lookup prompt. Pure, so the test reads exactly what the seat is told. */
export function lookupPrompt(spec) {
  const hints = (spec.hints ?? []).filter(Boolean);
  return [
    `Find the email address of ${spec.name}${spec.relation ? ` (the owner's ${spec.relation})` : ""}. Search only; never send, share or change anything.`,
    hints.length ? `1. Google Drive: search file NAMES for ${hints.map((h) => `"${h}"`).join(", ")} (try shorter forms too). For every matching file, read its sharing list (get_file_permissions) and note each person's name and address.` : "1. Google Drive: search file names and contents for the name; read each match's sharing list.",
    `2. Gmail: search for "${spec.name}" (from:, to:, and the name in the body) and note the addresses that go with that name.`,
    "3. Keep ONLY addresses you actually saw in a tool result. Never construct or guess an address. A candidate needs evidence: which file shared with it, or which email thread used it, and whether the person's name appears next to it.",
    'Answer with JSON only, in a ```json block: {"candidates":[{"email":"...","name":"the name shown with it or null","evidence":["shared on the file \\"<file name>\\" as <display name>", "emailed you on <date>: \\"<subject>\\""]}]}. Most likely first. An empty list if nothing was found.',
  ].join("\n");
}

/** The draft prompt. Her voice, her facts, nothing invented. */
export function draftPrompt(spec, { changeNote = null, previous = null, reasons = "" } = {}) {
  const repo = PRODUCT_REPOS.find((p) => p.product === spec.brand);
  const local = repo ? `~/GitHub/${repo.github_repo.split("/")[1]}` : null;
  const to = `${spec.recipient_name || "the recipient"} <${spec.to}>`;
  const assistant = Object.values(ASSISTANT_SENDERS).find((s) => s.mailbox === spec.from_mailbox);
  return [
    assistant
      ? `Write an email from ${assistant.name}, Sequoia Taylor's assistant, to ${to}. It goes out from ${assistant.name}'s own address, so it is in ${assistant.name}'s name and never written as Sequoia: warm, direct, short sentences, no corporate filler, no money ask, signed "${assistant.name}".`
      : `Write an email from Sequoia Taylor to ${to}. It goes out in HER name, so it is in her voice: warm, direct, short sentences, no corporate filler, no exclamation-mark pile-ups, signed "Sequoia".`,
    spec.ask || spec.her_ask ? `What she asked for, in her words: """${spec.ask || spec.her_ask}"""` : "",
    spec.purpose ? `The part that is this email: """${spec.purpose}"""` : "",
    spec.code ? `The code to give them, exactly: ${spec.code}` : "",
    local ? `Facts about ${spec.brand} come ONLY from its own repo on this Mac: read ${local}/README.md and the landing page copy under ${local} (Read/Grep/Glob). Never invent a feature, a price or a claim about a competitor that the repo does not support; if a comparison is not supported, describe what it does instead.` : "",
    typeof reasons === "string" ? reasons : "",
    changeNote ? `She asked for this change to the previous version: """${changeNote}"""\nPrevious version:\n"""${previous ?? ""}"""`
      : previous ? `She asked for another version of this one. Keep its facts and invent none. Previous version:\n"""${previous}"""` : "",
    'Answer with JSON only, in a ```json block: {"subject":"...","text":"the whole email body as plain text"}.',
  ].filter(Boolean).join("\n\n");
}

/** The errand prompt: one phrase for the fixed letter, from her words only. Pure. */
export function errandPrompt(spec, now = Date.now()) {
  const today = new Intl.DateTimeFormat("en-US", { timeZone: OWNER_TZ, weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(new Date(now));
  return [
    `Sequoia Taylor asked her assistant Simone to send a request to a business at <${spec.to}>. Today is ${today} (Central time).`,
    `Her words: """${spec.ask}"""`,
    "Write two things, and nothing else:",
    '1. "request": ONE phrase that completes the sentence "I\'m writing on behalf of Sequoia Taylor to request ...". Use only what her words say: the thing (a table, an appointment ...), the business name if she gave it, how many people ("+1" means two people, "a table for two"), the day as a full date (resolve "Thursday" to the next one from today), and the time window. Invent nothing: no phone number, no occasion, no card, no money, no address, no link, no mention of AI. Example: "a table for two at The Example Club on Thursday, October 29, any time after 8:00 pm".',
    '2. "subject": a short subject such as "Reservation request: Thursday, October 29, party of 2".',
    'Answer with JSON only, in a ```json block: {"subject":"...","request":"..."}.',
  ].join("\n");
}

/** The errand that goes, from the model's phrase: `{ subject, request, text, problems }`. Pure. */
export function buildErrand(json, { freeOnly = false } = {}) {
  const subject = String(json?.subject ?? "").trim();
  const request = String(json?.request ?? "").trim().replace(/^to request\s+/i, "");
  return { subject, request, text: errandText(request, { freeOnly }), problems: errandProblems({ subject, request }) };
}

/**
 * The employeeMail arguments for a notice the Worker laid out. Pure; the gate and the send are
 * postEmployeeMail's. A notice stored before `errandReplyNotice` carried its Decide card only in
 * `morning.decide`, with no top-level `decide` — that older shape is read too (as one item, not a
 * second list), so a row still `notice_state = 'due'` from before this change sends correctly on
 * the next tick rather than needing a one-off fix.
 */
export function noticeArgs(id, notice, to = OWNER_TO, { layout = null } = {}) {
  const decide = notice.decide ?? (notice.morning?.decide ? [notice.morning.decide] : []);
  // The owner layout (7 Nov 2026): a command is work she asked for, so its answer is "here's what
  // you asked for" (D), or "approve this" (A) when it waits on her word; a reminder is a Note.
  return {
    to, subject: notice.subject, layout: { happened: notice.happened, details: notice.details ?? [], decide }, refs: [id],
    // A notice that says what it wants of her (`why`, `act`: partner campaigns) opens with exactly that.
    owner: { layout: layout ?? (decide.length ? "approve" : "delivered"), why: notice.why ?? notice.happened, ...(notice.act ? { act: notice.act } : {}) },
    // A partner campaign's notice answers her own email, in her thread (outreach/campaign.ts).
    ...(Array.isArray(notice.thread) && notice.thread.length ? { thread: notice.thread } : {}),
  };
}

/** Send what waits in 'outbox' from its assistant's own mailbox (Simone's or Noelle's), each one once, each with its one-click unsubscribe. */
export async function runOwnSends(sends, api, { fetchImpl = fetch } = {}) {
  let did = 0;
  const failures = [];
  // No list is not an empty list: the Worker did not answer for these, so no count is claimed.
  if (!Array.isArray(sends)) { console.log("OWN_SENDS not offered by the Worker."); return { did, failures }; }
  for (const s of sends) {
    if ((await api.get(`/commands/${s.id}`)).state !== "outbox") continue;
    // Fail closed: an email with no working way to stop more of them does not go.
    if (!/^https:\/\//.test(s.unsubscribe ?? "")) {
      console.error(`NAMED STOP [NO_UNSUBSCRIBE_LINK] ${s.id}: no unsubscribe link came with this email, so it was not sent.`);
      await api.post(`/commands/${s.id}/failed`, { why: "it had no unsubscribe link, so it was not sent" });
      failures.push(s.id);
      continue;
    }
    const sent = await postErrandMail(errandMail({ to: s.to, subject: s.subject, text: s.text, unsubscribe: s.unsubscribe, business: s.business, sender: s.sender }), fetchImpl, { commandId: s.id, idempotencyKey: sendKey("own-send", s.id) });
    if (sent.duplicate === "busy") { console.log(`NOT SENT TWICE ${s.id}: another copy of this job is sending that email.`); continue; }
    if (sent.duplicate) {
      if ((await api.get(`/commands/${s.id}`)).state === "outbox") {
        console.error(`NAMED STOP [OWN_SEND_UNRECORDED] ${s.id}: Resend already took this email under its key, but nothing recorded it; it is not sent again here.`);
        failures.push(s.id);
      } else console.log(`NOT SENT TWICE ${s.id}: another copy of this job already sent that email.`);
      continue;
    }
    if (sent.ok) { await api.post(`/commands/${s.id}/own-sent`, { message_id: sent.id }); did++; }
    else { await api.post(`/commands/${s.id}/failed`, { why: `the send was refused (${sent.error})` }); failures.push(s.id); }
  }
  console.log(`OWN_SENDS ${sends.length} waiting, ${did} sent.`);
  return { did, failures };
}

/**
 * THE CHECKS FOR AN EMAIL WAITING FOR A PLAN (30 Dec 2026, "or wait until credits back"). The Worker hands
 * over the stored words only when a plan has room here; this runs the checks a fresh send gets and posts the
 * answer back. The Worker decides what it means: it runs every other check again and sends nothing from
 * here. Nothing of the email is printed.
 */
export async function runSendChecks(checks, api, { gate = outreachGate } = {}) {
  let did = 0;
  for (const c of checks ?? []) {
    const answer = await gate(c.check).catch(() => ({ sha256: c.check?.sha256, verdict: "UNKNOWN", address_valid: false, why: "the check could not be run" }));
    const r = await api.post(`/commands/${c.id}/checked`, { gate: answer });
    console.log(`SEND_CHECK ${c.id}: ${r.outcome}`);
    did++;
  }
  return did;
}

async function main() {
  leaveCommandCount(null); // unread until this tick has counted; simone.mjs says the job's one OWED line
  await flushSentMail(fetch, undefined, { errandKey: process.env.BOSS_OS_MAIL_KEY });
  const api = await bossApi();
  const room = await planRoom();
  const work = await api.post("/commands/tick", { send_checks: room });
  // One line every tick, so the log shows the waiting emails were looked at (or why not).
  console.log(`SEND_CHECKS plan_room=${room ? "yes" : "no"} offered=${work.send_checks ? work.send_checks.length : "unknown"}`);
  for (const id of work.send_checks_stopped ?? []) console.error(`NAMED STOP [SEND_CHECK_EXPIRED] ${id}: no plan read its send check in 24 hours, so it did not go.`);
  let did = 0;
  let missed = 0; // waiting work this tick did not get to do and did not hand on either
  const failures = [];

  for (const l of work.lookups ?? []) {
    const r = askClaudeJson(lookupPrompt(l.spec), { model: "sonnet", maxTurns: 40, timeoutMs: 600_000, requireTool: /Google_Drive|Gmail/i, toolSearch: LOOKUP_TOOLS });
    if (r.ok && Array.isArray(r.json?.candidates)) { await api.post(`/commands/${l.id}/lookup`, { candidates: r.json.candidates }); did++; }
    else { await api.post(`/commands/${l.id}/failed`, { why: r.why ?? "the lookup returned no candidate list" }); failures.push(l.id); }
  }

  for (const d of work.drafts ?? []) {
    const r = askClaudeJson(draftPrompt(d.spec, { changeNote: d.change_note, previous: d.previous, reasons: d.rewrite_reasons }), { model: "sonnet", maxTurns: 20, timeoutMs: 600_000 });
    if (r.ok && r.json?.subject && r.json?.text) { await api.post(`/commands/${d.id}/draft`, { subject: r.json.subject, text: r.json.text }); did++; }
    else { await api.post(`/commands/${d.id}/failed`, { why: r.why ?? "the draft came back without a subject or body" }); failures.push(d.id); }
  }

  for (const c of work.codes ?? []) {
    const r = await runCode(c.spec);
    if (r.ok) { await api.post(`/commands/${c.id}/code`, { done: r.done, already: r.already, missing: r.missing, codes: r.codes }); did++; }
    else {
      if (/not in the vault/.test(r.why)) console.error(`NAMED STOP [NO_SUPABASE_KEY] ${r.why}; the code goes through Danielle instead.`);
      await api.post(`/commands/${c.id}/failed`, { why: r.why }); failures.push(c.id);
    }
  }

  for (const e of work.errands ?? []) {
    const freeOnly = e.spec.free_only === true;
    // Only earlier records need to be turned into a request phrase by the Mac tick.
    const r = freeOnly ? { ok: true, json: e.spec }
      : askClaudeJson(errandPrompt(e.spec), { model: "sonnet", maxTurns: 3, timeoutMs: 180_000 });
    const built = r.ok ? buildErrand(r.json, { freeOnly }) : null;
    if (!built || built.problems.length) {
      await api.post(`/commands/${e.id}/failed`, { why: built ? `the request was not fit to send (${built.problems.join("; ")})` : (r.why ?? "no request came back") });
      failures.push(e.id); continue;
    }
    if ((await api.get(`/commands/${e.id}`)).state !== "queued") continue;
    const sent = await postErrandMail(errandMail({ to: e.spec.to, subject: built.subject, text: built.text }), fetch, { commandId: e.id, idempotencyKey: sendKey("errand", e.id) });
    if (sent.duplicate === "busy") { console.log(`NOT SENT TWICE ${e.id}: another copy of this job is sending the errand.`); continue; }
    if (sent.duplicate) {
      // Another copy sent it. If that copy recorded it, this one is done; if it is still queued, the send was never
      // recorded (a run that died between Resend and /errand-sent), so say so loudly rather than quietly skip it.
      if ((await api.get(`/commands/${e.id}`)).state === "queued") {
        console.error(`NAMED STOP [ERRAND_SENT_UNRECORDED] ${e.id}: Resend already took this errand under its key, but nothing recorded it; it is not sent again here.`);
        failures.push(e.id);
      } else console.log(`NOT SENT TWICE ${e.id}: another copy of this job already sent the errand.`);
      continue;
    }
    if (sent.ok) { await api.post(`/commands/${e.id}/errand-sent`, { message_id: sent.id, subject: built.subject, text: built.text, request: built.request }); did++; }
    else { await api.post(`/commands/${e.id}/failed`, { why: `the send was refused (${sent.error})` }); failures.push(e.id); }
  }

  // Email from Simone's own address that passed the gates (or her tap) and is waiting in 'outbox'.
  const own = await runOwnSends(work.own_sends, api);
  did += own.did; failures.push(...own.failures);

  // Her answer or her cancellation, in THEIR thread (her reply was the approval). Never a card: the
  // Worker refused those words before they were queued, and followUpProblems checks again here.
  for (const f of work.errand_follow_ups ?? []) {
    const text = refreshErrandSignature(f.text);
    const problems = followUpProblems(text);
    if (problems.length) { await api.post(`/commands/${f.id}/failed`, { why: `the follow-up was not fit to send (${problems.join("; ")})` }); failures.push(f.id); continue; }
    if ((await api.get(`/commands/${f.id}`)).state !== "follow_up") continue;
    const sent = await postErrandMail(errandMail({ to: f.to, cc: f.cc ?? [], subject: f.subject, text, inReplyTo: f.in_reply_to }), fetch, { commandId: f.id, idempotencyKey: sendKey("errand-follow-up", f.id, f.text) });
    if (sent.duplicate) { console.log(`NOT SENT TWICE ${f.id}: another copy of this job ${sent.duplicate === "busy" ? "is sending" : "already sent"} the follow-up.`); continue; }
    if (sent.ok) { await api.post(`/commands/${f.id}/errand-followed-up`, { message_id: sent.id }); did++; }
    else { console.error(`NAMED STOP [ERRAND_FOLLOW_UP_NOT_SENT] ${f.id}: ${sent.error}`); failures.push(f.id); }
  }

  // 5. MEETING PREP (26 Oct 2026): she answered "what's this meeting about?" in the prep's thread;
  //    the finished prep goes back in that thread, from Simone (meeting-prep.mjs `finishPrep`).
  for (const p of work.preps ?? []) {
    const r = await finishPrep(api, p).catch((e) => ({ ok: false, error: String(e?.message ?? e) }));
    if (r.ok) { did++; console.log(`simone-commands: the finished prep for ${p.spec?.who ?? p.id} went in her thread`); }
    else { await api.post(`/commands/${p.id}/failed`, { why: `the finished prep was not sent (${r.error})` }); failures.push(p.id); }
  }

  const byMailbox = new Map();
  for (const b of work.bounce_checks ?? []) if (b.mailbox && b.address) byMailbox.set(b.mailbox, [...(byMailbox.get(b.mailbox) ?? []), b]);
  for (const [mailbox, checks] of byMailbox) {
    let token;
    try { token = await googleToken(READONLY, mailbox); } catch (e) { console.error(`NAMED STOP [BOUNCE_UNREADABLE] ${mailbox}: ${e.message}`); missed += checks.length; continue; }
    for (const b of checks) {
      const hits = await gmailHeaders(token, `from:(mailer-daemon OR postmaster) newer_than:3d "${b.address}"`, 5).catch(() => []);
      const after = hits.filter((h) => Date.parse(h.date) >= new Date(b.since).setUTCHours(0, 0, 0, 0));
      if (after.length) { await api.post(`/commands/${b.id}/bounced`, { address: b.address }); did++; }
    }
  }

  // Monique's campaign notices, in her own thread, from Monique (the one who did the work). A receipt
  // waiting from the last tick goes BEFORE this tick's checks, so the done reply never replaces it.
  const [monique] = sendersFor("Monique");
  const sendCampaignNotices = async (list) => {
    await eachItem(list ?? [], async (n) => {
      const res = await postEmployeeMail(monique, employeeMail(monique, noticeArgs(n.id, n.notice)), fetch, { idempotencyKey: sendKey("campaign-notice", n.id, n.notice), alert: "weekly-report" });
      const dup = await responseDuplicate(res);
      if (dup === "busy") { console.log(`NOT SENT TWICE ${n.id}: another copy of this job is sending the campaign notice.`); return; }
      if (res.ok || dup === "sent_elsewhere") { await api.post(`/outreach/campaigns/${n.id}/noticed`); did++; }
      else { console.error(`NAMED STOP [NOTICE_NOT_SENT] ${n.id}: ${res.status}`); missed++; }
    }, { label: (n) => `the campaign notice ${n.id}` });
  };
  await sendCampaignNotices(work.campaign_notices);

  // PARTNER CAMPAIGNS (outreach/campaign.ts). Research first (owner, 9 Nov 2026): each person's published
  // address on public pages, one campaign a tick, through the research seats' ladder (t2r-groups.mjs).
  for (const s of heldOnce(work.campaign_stops ?? [])) console.error(s);
  for (const r of (work.campaign_research ?? []).slice(0, 1)) {
    const { personResearch } = await import("./t2r-groups.mjs");
    const found = await personResearch(r).catch((e) => ({ failed: String(e?.message ?? e).slice(0, 300) }));
    if (found.failed) { console.error(`NAMED STOP [PERSON_RESEARCH_FAILED] ${r.id}: ${found.failed}; asked again in an hour.`); failures.push(r.id); }
    await api.post(`/outreach/campaigns/${r.id}/research`, found); did++;
  }
  // Then NeverBounce before any first email: "invalid" moves the person to their next address, unsent.
  for (const c of work.campaigns ?? []) {
    if (!c.emails?.length) continue;
    const { verdicts } = await neverBounceCheck(c.emails, { cacheFile: path.join(os.homedir(), ".boss-os", "campaigns", "neverbounce-cache.json") });
    if (!verdicts.length) { console.error(`NAMED STOP [CAMPAIGN_NOT_VERIFIED] ${c.id}: NeverBounce gave no verdict, so nobody is queued.`); failures.push(c.id); continue; }
    await api.post(`/outreach/campaigns/${c.id}/verdicts`, { verdicts }); did++;
  }

  // Notices last, so a lookup or draft made this tick goes out this tick.
  const again = (work.lookups?.length || work.drafts?.length || work.codes?.length || work.errands?.length || work.errand_follow_ups?.length || work.own_sends?.length || work.campaigns?.length || did) ? await api.post("/commands/tick") : work;
  const [simone] = sendersFor("Simone");
  for (const n of again.notices ?? []) {
    if ((await api.get(`/commands/${n.id}`)).result?.owner_handling) continue;
    const res = await postEmployeeMail(simone, employeeMail(simone, noticeArgs(n.id, n.notice)), fetch, { idempotencyKey: sendKey("notice", n.id, n.notice), alert: "task-notice" });
    const dup = await responseDuplicate(res);
    if (dup === "busy") { console.log(`NOT SENT TWICE ${n.id}: another copy of this job is sending the notice.`); continue; }
    if (dup === "sent_elsewhere") { await api.post(`/commands/${n.id}/noticed`); did++; continue; }
    if (res.ok) {
      // An errand's answer also goes into her morning email: a line, or a Decide item for a card ask.
      const m = n.notice?.morning;
      if (m?.line || m?.decide) {
        try { addMorningLines("notices", { lines: m.line ? [m.line] : [], decide: m.decide ? [m.decide] : [] }); }
        catch (e) { console.error(`NAMED STOP [MORNING_LINE_NOT_WRITTEN] ${n.id}: ${e.message}`); }
      }
      await api.post(`/commands/${n.id}/noticed`); did++;
    }
    else { console.error(`NAMED STOP [NOTICE_NOT_SENT] ${n.id}: ${res.status}`); missed++; }
  }

  // This tick's done replies, after the checks above.
  if (again !== work) await sendCampaignNotices(again.campaign_notices);

  // Last: one check can take 30 minutes, and nothing else this tick owes waits for it.
  did += await runSendChecks(work.send_checks, api);

  if (failures.length) console.error(`${failures.length} command(s) failed and went to Danielle as jobs: ${failures.join(", ")}`);
  leaveCommandCount({ owed: did + failures.length + missed, done: did });
  if (!did && !failures.length) { console.log("NAMED STOP [NOTHING_WAITING] no lookup, draft, errand, prep, bounce or notice was waiting."); process.exit(7); }
  console.log(`simone-commands: ${did} thing(s) done.`);
}

/**
 * A HELD COMMAND IS SAID ONCE (5 Dec 2026 audit: the parked Time-2-Read campaign was re-skipped with the same
 * SKIPPED [PAUSED_BY_OWNER] line on every tick, all day). The server already holds a campaign whose business the
 * map pauses or parks (campaign.ts macCampaignWork); this keeps the Mac's log honest without repeating it:
 *   - the first tick a campaign is held prints one note: HELD … until the map says live, not tried again;
 *   - later ticks print nothing for it while the same hold stands;
 *   - when it is no longer held (the map says live, or the campaign closed), one RELEASED line.
 * Every other stop (a guessing pause, a NeverBounce miss) prints every tick, as before. State:
 * ~/.boss-os/duties/simone-held.json. Pure apart from that file; returns the lines to print.
 */
export function heldOnce(stops, { load = () => loadState("simone-held"), save = (st) => saveState("simone-held", st) } = {}) {
  let prev = {};
  try { prev = load()?.held ?? {}; } catch { prev = {}; } // unreadable: say each hold again, never stay silent
  const held = {};
  const out = [];
  for (const s of stops) {
    const m = /^SKIPPED \[PAUSED_BY_OWNER\] ([^:\s]+): (.*)$/.exec(String(s));
    if (!m) { out.push(s); continue; }
    held[m[1]] = m[2];
    if (prev[m[1]] !== m[2]) out.push(`HELD [PAUSED_BY_OWNER] ${m[1]}: ${m[2]} Held until the map says live: no research or address checks for it, and this is not said again until then.`);
  }
  for (const id of Object.keys(prev)) if (!(id in held)) out.push(`RELEASED ${id}: no longer held by the business map; it runs again from this tick.`);
  if (JSON.stringify(prev) !== JSON.stringify(held)) {
    try { save({ at: new Date().toISOString(), held }); } catch { /* not saved: the next tick says it again */ }
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(String(e?.message ?? e)); process.exit(1); });
}
