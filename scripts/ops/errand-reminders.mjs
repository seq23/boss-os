#!/usr/bin/env node
/**
 * SIMONE: "DO YOU STILL WANT TO GO?" (owner, 26 Oct 2026: "Simone needs to send a reminder 28 hrs
 * before to ask if i still want to go"). The Boss OS Worker dispatches GitHub Actions job-errand-reminders.yml
 * every 10 minutes for duty_errand_reminders.
 *
 * Asks Boss OS which bookings are 28 hours away (`POST /commands/errand-reminders`: the true instant
 * of each booking, New York time, minus 28 hours), sends each one email from Simone — what, where,
 * when, their rules and cancellation terms, "Yes, keep it" / "Cancel it" — and marks it sent so it
 * never goes twice. Her "cancel" (tap or reply) has Simone cancel with the business in their thread.
 * A run with nothing due says so by name and exits 0: the check itself is the work.
 */
import { bossApi, OWNER_TO } from "./lib/duty-kit.mjs";
import { sendersFor, employeeMail, postEmployeeMail } from "./notify.mjs";
import { aiLineFor } from "../../src/shared/boss/mail/aiLine.mjs";
import { noticeArgs } from "./simone-commands.mjs";
import { practiceNudges } from "./practice-nudges.mjs";
import { macQuietSendKey } from "../../src/shared/boss/backends/macQuiet.mjs";
import { owedLines } from "../../src/shared/boss/supervision/owed.mjs";
import { outputLine } from "../../src/shared/boss/alarms/rules.mjs";

/** The work this tick owed: every email due across the queues, how many went, and whether any queue went unread. */
export const emailTally = () => ({ owed: 0, sent: 0, unread: false });

/** The count owed: a queue that could not be read makes it unknown, never zero. */
export const tallyOwed = (tally) => (tally.unread ? null : tally.owed);

async function main() {
  const api = await bossApi();
  const { reminders } = await api.post("/commands/errand-reminders");
  const [simone] = sendersFor("Simone");
  let sent = 0;
  const failed = [];
  const tally = emailTally();
  if (!Array.isArray(reminders)) tally.unread = true;
  for (const r of reminders ?? []) {
    if ((await api.get(`/commands/${r.id}`)).result?.owner_handling) continue;
    tally.owed++;
    const res = await postEmployeeMail(simone, employeeMail(simone, noticeArgs(r.id, r.notice, OWNER_TO, { layout: "note" })), undefined, { alert: "reminder" });
    if (res.ok) { await api.post(`/commands/${r.id}/reminded`); sent++; tally.sent++; }
    else failed.push(`${r.id} (${res.status ?? res.error ?? "refused"})`);
  }
  const ancestral = await ancestralReminder(api, fetch, sendersFor, tally);
  if (ancestral.failed) failed.push(ancestral.failed);
  // The practice emails (the lapse ladder, the midday push, the ancestral hour's 6pm warning) ride this tick too.
  const practice = await practiceNudges(api, undefined, sendersFor, tally);
  failed.push(...practice.failed);
  const hicks = await hicksUpdateNotice(api, fetch, sendersFor, tally);
  if (hicks.failed) failed.push(hicks.failed);
  const followups = await simoneFollowupsDue(api, fetch, sendersFor, tally);
  failed.push(...followups.failed);
  const gov = await govOutbox(api, fetch, sendersFor, tally);
  failed.push(...gov.failed);
  // Her Mac gone quiet (16 Dec 2026): said from the cloud, because the Mac's own drain is what stopped.
  const quiet = await macQuietReminder(api, fetch, sendersFor, tally);
  if (quiet.failed) failed.push(quiet.failed);
  console.log(owedLines(tallyOwed(tally), "emails sent", "every queue was read and no email was due"));
  console.log(outputLine(tally.sent, "emails sent"));
  if (failed.length) { console.error(`NAMED STOP [REMINDER_NOT_SENT] ${failed.join(", ")}`); process.exit(1); }
  console.log(`${sent ? `ERRAND-REMINDERS: ${sent} reminder(s) sent.` : "ERRAND-REMINDERS: checked; no booking is 28 hours away."} ${ancestral.line} ${practice.line} ${hicks.line} ${followups.line} ${gov.line} ${quiet.line}`);
}

/** The ancestral hour's reminder, in the owner layout (7 Nov 2026): a Note with one tap. Pure. */
export function ancestralMail(notice) {
  return { to: OWNER_TO, subject: notice.subject, layout: { happened: notice.happened, details: notice.details ?? [], decide: notice.decide ?? [] }, owner: { layout: "note", why: notice.happened } };
}

/** The Hicks update for her approval, in the owner layout (7 Nov 2026): approve this (A), vN on the draft. Pure. */
export function hicksMail(notice, version = null) {
  return { to: OWNER_TO, subject: notice.subject, layout: { happened: notice.happened, details: notice.details ?? [], decide: notice.decide ?? [] }, owner: { layout: "approve", why: notice.happened, version: version ?? null } };
}

/**
 * THE ANCESTRAL HOUR (owner, 31 Oct 2026: "on the last day of the month and 3 days before ... maybe
 * email a reminder"). Rides this tick rather than a scheduler of its own. Boss OS decides whether one
 * is due — the first and last day of the end-of-month window, from 10:00 Central, never when the
 * month's hour is done, never twice for one day (`POST /spirit/ancestral-hour/reminder` claims the
 * day) — and this sends it from Imani, who owns the practice, to the owner only, then reports it sent.
 */
export async function ancestralReminder(api, fetchImpl = fetch, senders = sendersFor, tally = emailTally()) {
  const r = await api.post("/spirit/ancestral-hour/reminder");
  if (!r) tally.unread = true;
  if (r?.due) tally.owed++;
  if (!r?.due) return { line: `Ancestral hour: no reminder due (${r?.reason ?? "no answer"}).`, sent: false };
  const [imani] = senders("Imani");
  const res = await postEmployeeMail(imani, employeeMail(imani, ancestralMail(r.notice)), fetchImpl, { alert: "reminder" });
  if (!res.ok) return { line: "Ancestral hour: reminder NOT sent.", failed: `ancestral-hour ${r.day} (${res.status ?? res.error ?? "refused"})`, sent: false };
  tally.sent++;
  await api.post(`/spirit/ancestral-hour/reminder/${r.day}/sent`);
  return { line: `Ancestral hour: reminder sent for ${r.day}.`, sent: true };
}

/** The quiet-Mac email in the owner layout: an alarm (C) from Kendra, Systems, with the one thing to do. Pure. */
export function macQuietMail(notice) {
  return {
    to: OWNER_TO, subject: notice.subject, layout: { happened: notice.broke, details: [], decide: notice.decide ?? [] },
    owner: { layout: "alarm", why: notice.why, act: notice.act, broke: notice.broke, lost: notice.lost, doing: notice.doing, happenedLabel: "What broke:" },
  };
}

/**
 * HER MAC HAS GONE QUIET (owner, 16 Dec 2026). Boss OS decides (src/shared/boss/backends/macQuiet.mjs: three of
 * the Mac's polling hours with no check-in, once per quiet spell) and this sends it from Kendra to her only,
 * then reports the spell sent. A route the Worker does not serve yet is a named line the next run retries.
 */
export async function macQuietReminder(api, fetchImpl = fetch, senders = sendersFor, tally = emailTally()) {
  let r;
  try { r = await api.post("/backends/mac-quiet/notice"); } catch (e) {
    tally.unread = true;
    const why = String(e?.message ?? e);
    if (/→ 404\b/.test(why)) return { line: "NAMED STOP [MAC_QUIET_ROUTE_NOT_LIVE] Boss OS does not serve the quiet-Mac check yet (deploy pending); the next run retries.", sent: false };
    return { line: "Mac check-in: NOT checked.", failed: `mac-quiet notice (${why.slice(0, 120)})`, sent: false };
  }
  if (!r) tally.unread = true;
  if (r?.due) tally.owed++;
  if (!r?.due) return { line: `Mac check-in: no email due (${r?.reason ?? "no answer"}).`, sent: false };
  const [kendra] = senders("Kendra");
  // The idempotency key holds across runs (the provider's, 24 h), and the route hands every retry the spell's first
  // notice word for word, so a run whose sent-mark was lost does not email her twice (Codex review of #951).
  const res = await postEmployeeMail(kendra, employeeMail(kendra, macQuietMail(r.notice)), fetchImpl, { idempotencyKey: macQuietSendKey(r.spell), event: macQuietSendKey(r.spell), alert: "mac-quiet" });
  if (!res.ok) return { line: "Mac check-in: quiet-Mac email NOT sent.", failed: `mac-quiet ${r.spell} (${res.status ?? res.error ?? "refused"})`, sent: false };
  tally.sent++;
  try { await api.post(`/backends/mac-quiet/${r.spell}/sent`); } catch (e) {
    return { line: "Mac check-in: quiet-Mac email sent to you; its sent-mark was NOT recorded (the next run's retry carries the same key, so it is not a second email).", failed: `mac-quiet ${r.spell} sent-mark (${String(e?.message ?? e).slice(0, 120)})`, sent: true };
  }
  return { line: "Mac check-in: quiet-Mac email sent to you.", sent: true };
}

/**
 * THE HICKS QUARTERLY UPDATE'S APPROVAL EMAIL (owner, 3 Nov 2026). Boss OS drafts it on the first Monday
 * of Feb/May/Aug/Nov (src/worker/boss/clients/hicksUpdate.ts); this sends the waiting draft to HER only,
 * from Camille, word for word with Approve / Change the words / Skip, then reports it emailed. It never
 * emails the client: the only way the words reach them is her Approve, which opens her own Gmail.
 */
export async function hicksUpdateNotice(api, fetchImpl = fetch, senders = sendersFor, tally = emailTally()) {
  /*
   * 3 Nov 2026, 13:47 and 13:57 UTC: main ran this before production served the route (land promotes
   * only after e2e on main, ~25 minutes), the 404 threw, and the whole tick went red. A route this
   * Worker does not serve yet is a named note the next run retries, never a red tick; any other
   * failure is still a failure by name, and the errands and practice emails above have already gone.
   */
  let r;
  try { r = await api.post("/clients/hicks-update/notice"); } catch (e) {
    tally.unread = true;
    const why = String(e?.message ?? e);
    if (/→ 404\b/.test(why)) return { line: "NAMED STOP [HICKS_ROUTE_NOT_LIVE] Boss OS does not serve the Hicks update yet (deploy pending); the next run retries.", sent: false };
    return { line: "Hicks update: NOT checked.", failed: `hicks-update notice (${why.slice(0, 120)})`, sent: false };
  }
  if (!r) tally.unread = true;
  if (r?.due) tally.owed++;
  if (!r?.due) return { line: `Hicks update: nothing waiting (${r?.reason ?? "no answer"}).`, sent: false };
  const [camille] = senders("Camille");
  const res = await postEmployeeMail(camille, employeeMail(camille, hicksMail(r.notice, r.version)), fetchImpl, { alert: "owner-question" });
  if (!res.ok) return { line: "Hicks update: approval email NOT sent.", failed: `hicks-update ${r.id} (${res.status ?? res.error ?? "refused"})`, sent: false };
  tally.sent++;
  await api.post(`/clients/hicks-update/${r.id}/emailed?version=${r.version ?? 0}`);
  return { line: "Hicks update: approval email sent to you.", sent: true };
}

/**
 * One gov email from Camille (owner, 12 Dec 2026: "camille do all"). `row.body` is the layout as JSON
 * (src/shared/boss/gov/core.ts GovLayout: the line saying who it is from, the decision with its buttons,
 * the headed sections), laid out by the shared email layout at send time. Her lane is a Note in the owner
 * layout to her own address; Valerie's and Scooter's lanes go to the address set for their lane. A
 * recipient that names the brokerage is refused (panel Decision 14), and so is a body that is not a layout:
 * nothing half-formed is sent. Pure.
 */
export function govMail(row, ownerTo = OWNER_TO) {
  const to = row.lane === "sequoia" ? (row.to || ownerTo) : row.to;
  if (!to || /spry\.vc|spry\s+ventures|brokerage/i.test(String(to))) return null;
  let layout;
  try { layout = JSON.parse(String(row.body ?? "")); } catch { return null; }
  if (!layout || typeof layout.happened !== "string" || !layout.happened.trim()) return null;
  // A row queued before the line moved to the bottom has none: it gets one, so it still sends.
  layout = { ...layout, aiLine: layout.aiLine ?? aiLineFor("Sequoia Taylor", "Camille") };
  if (row.lane === "sequoia") {
    const why = row.kind === "digest" ? "Your Monday contracts and grants digest. Nothing to do unless one is worth a Yes." : row.kind === "amber" ? "Your Amber Grant kit." : "A bid you said Yes to closes soon.";
    return { to, subject: row.subject, layout, owner: { layout: "note", why } };
  }
  // A person to reach (13 Dec 2026 ship-review): Valerie and Scooter get her address from the vault at send time,
  // never stored in the repo or the database. A reply to Camille would wake an agent turn, so it is never offered.
  const help = ownerTo ? [{ label: "Questions? Email Sequoia Taylor", url: `mailto:${ownerTo}` }] : [];
  return { to, subject: row.subject, layout: { ...layout, footerLinks: [...help, ...(layout.footerLinks ?? [])] } };
}

/**
 * CAMILLE'S CONTRACTS AND GRANTS EMAILS (src/worker/boss/gov/run.ts parks them in gov_outbox): the Monday
 * digest per lane, the T-3 / T-1 reminders after a Yes, and the Amber kit notices. Each is sent once and
 * reported emailed. A lane with no address is a named line, never a red tick.
 */
export async function govOutbox(api, fetchImpl = fetch, senders = sendersFor, tally = emailTally()) {
  let r;
  try { r = await api.get("/gov/outbox/next"); } catch (e) {
    tally.unread = true;
    const why = String(e?.message ?? e);
    if (/→ 404\b/.test(why)) return { line: "NAMED STOP [GOV_ROUTE_NOT_LIVE] Boss OS does not serve the gov digest yet (deploy pending); the next run retries.", failed: [] };
    return { line: "Gov digest: NOT checked.", failed: [`gov outbox (${why.slice(0, 120)})`] };
  }
  const held = (r?.held ?? []).map((h) => `${h.lane} (${h.why})`);
  const rows = r?.rows ?? [];
  if (!Array.isArray(r?.rows)) tally.unread = true;
  tally.owed += rows.length;
  if (!rows.length) return { line: `Gov digest: nothing due${held.length ? `; held: ${held.join(", ")}` : ""}.`, failed: [] };
  const [camille] = senders("Camille");
  const failed = [];
  let sent = 0;
  for (const row of rows) {
    const mail = govMail(row);
    if (!mail) { failed.push(`gov ${row.id} (no allowed recipient, or the body is not a layout)`); continue; }
    // A lane that is not hers reaches another person and nobody approved the words: the send door reads the
    // finished letter for the AI line. Hers goes unsaid, which the door lets through to her addresses only.
    const res = await postEmployeeMail(camille, employeeMail(camille, mail), fetchImpl, { idempotencyKey: `gov-${row.id}`, alert: "reminder", approval: row.lane === "sequoia" ? null : "none" });
    // The door's own words, so a run says which stop held it (a missing AI line reads as that, not as a number).
    if (!res.ok) { failed.push(`gov ${row.id} (${res.status ?? res.error ?? "refused"} ${String((await res.text?.().catch(() => "")) ?? "").slice(0, 300)})`); continue; }
    tally.sent++;
    await api.post(`/gov/outbox/${row.id}/emailed`);
    sent++;
  }
  return { line: `Gov digest: ${sent} email(s) sent${held.length ? `; held: ${held.join(", ")}` : ""}.`, failed };
}

/** Plain-English follow-up or one-off dated reminder email from Simone (Phase 5). Pure. */
export function followupMail(notice) {
  return {
    to: OWNER_TO,
    subject: notice.subject,
    layout: { happened: notice.happened, details: notice.details ?? [], decide: [] },
    owner: { layout: "note", why: notice.happened },
  };
}

/**
 * SIMONE PHASE 5 DAILY CHASER & DATED REMINDERS.
 * Checks due open asks (`next_chase_at <= now`) and one-off dated reminders (`remind_at <= now`),
 * emails Sequoia in plain English from Simone, and marks each chased/completed.
 */
export async function simoneFollowupsDue(api, fetchImpl = fetch, senders = sendersFor, tally = emailTally()) {
  let r;
  try { r = await api.post("/simone/followups/due"); } catch (e) {
    tally.unread = true;
    const why = String(e?.message ?? e);
    if (/→ 404\b/.test(why)) return { line: "Simone follow-ups: route pending deploy; next run retries.", sent: 0, failed: [] };
    return { line: "Simone follow-ups: NOT checked.", sent: 0, failed: [`simone-followups (${why.slice(0, 120)})`] };
  }
  const items = r?.followups ?? [];
  if (!Array.isArray(r?.followups)) tally.unread = true;
  tally.owed += items.length;
  if (!items.length) return { line: "Simone follow-ups: nothing due.", sent: 0, failed: [] };
  const [simone] = senders("Simone");
  let sent = 0;
  const failed = [];
  for (const item of items) {
    // Two follow-ups can read alike once their names are left out: each is its own event, by its id.
    const named = item.plain ? { plain: followupMail({ ...item, ...item.plain }), event: `followup:${item.id}` } : {};
    const res = await postEmployeeMail(simone, employeeMail(simone, followupMail(item)), fetchImpl, { ...named, alert: "reminder" });
    if (res.ok) {
      tally.sent++;
      await api.post("/simone/followups/chased", { id: item.id });
      sent++;
    } else {
      failed.push(`followup ${item.id} (${res.status ?? res.error ?? "refused"})`);
    }
  }
  return { line: `Simone follow-ups: ${sent} sent.`, sent, failed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(`errand-reminders failed: ${e?.message ?? e}`); process.exit(1); });
}
