#!/usr/bin/env node
/**
 * THE PRACTICE EMAILS (owner, 31 Oct 2026). Rides the errand-reminders tick (every 10 minutes,
 * dispatched by the Boss OS Worker through GitHub Actions job-errand-reminders.yml) rather than a scheduler of its own.
 *
 * Boss OS decides what is due and claims it, so nothing goes twice (`POST /practice/nudges/due`,
 * src/worker/boss/practice/lapse.ts):
 *   - the tough-love email: mid-morning on the first missed morning gate, then days 2, 4, 7 and every 3 (21 Dec 2026);
 *   - the midday push: today's law and the Midday gate, once, while the gate is open;
 *   - the ancestral hour's last-day warning, at 6pm Central, when the month's hour is not done.
 * This sends each from Imani, Director of Practice, to the owner ONLY (`OWNER_TO`), then says it went.
 */
import { OWNER_TO } from "./lib/duty-kit.mjs";
import { sendersFor, employeeMail, postEmployeeMail } from "./notify.mjs";

/**
 * Every practice email goes to her and to nobody else: `OWNER_TO`, never an address from the notice,
 * which carries none. Signed "Imani, Director of Practice", who owns Body and Spirit.
 */
export function practiceLayout(notice) {
  // The owner layout (7 Nov 2026): a nudge is a Note; its one tiny action is what line 1 asks of her.
  const decide = notice.decide ?? [];
  // The missed-gate email is a short letter: her coach's lines first, in order, then the one thing to do (21 Dec 2026).
  if (notice.letter) return { to: OWNER_TO, subject: notice.subject, layout: { happened: notice.happened, decide }, owner: { layout: "note", why: notice.happened, act: "Three minutes puts it right.", lineTail: notice.details ?? [], decideTitle: "Do just this" } };
  return { to: OWNER_TO, subject: notice.subject, layout: { happened: notice.happened, details: notice.details ?? [], decide }, owner: { layout: "note", why: notice.happened, act: decide.length ? "One small thing to do, below." : null } };
}

export async function practiceNudges(api, deliver = (imani, notice) => postEmployeeMail(imani, employeeMail(imani, practiceLayout(notice)), undefined, { alert: "reminder" }), senders = sendersFor, tally = { owed: 0, sent: 0, unread: false }) {
  const r = await api.post("/practice/nudges/due");
  const due = r?.due ?? [];
  if (!Array.isArray(r?.due)) tally.unread = true;
  tally.owed += due.length;
  if (!due.length) return { line: `Practice: nothing due (${(r?.lines ?? []).join("; ") || "no answer"}).`, failed: [] };
  const [found] = senders("Imani");
  const imani = { ...found, name: "Imani, Director of Practice" };
  const sent = [];
  const failed = [];
  for (const n of due) {
    const res = await deliver(imani, n.notice);
    if (!res.ok) { failed.push(`practice ${n.kind} ${n.day} (${res.status ?? res.error ?? "refused"})`); continue; }
    tally.sent++;
    await api.post(`/practice/nudges/${n.day}/${n.kind}/sent`);
    sent.push(n.kind === "lapse" ? `lapse day ${n.streak_days} (${n.tier})` : n.kind);
  }
  return { line: `Practice: ${sent.length ? `sent ${sent.join(", ")}` : "nothing sent"}.`, failed };
}
