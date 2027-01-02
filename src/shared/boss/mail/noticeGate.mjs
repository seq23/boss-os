/**
 * ONE GATE: EMAIL ONLY WHEN SHE MUST ACT (owner, 7 Nov 2026: "either consolidate the emails or make
 * those notifications on some page inside boss os only").
 *
 * Her inbox, 5 to 7 Nov: fifteen "Reminder: …" emails from Simone in one minute, five Kendra "Done"
 * emails about her own alarms, a daily "Mac disk" email. Each one said "Nothing to decide — this is
 * just so you know." Ruling: an email goes only when she must decide, reply or clear something only
 * she holds. Everything else is a row on the Updates page (☰ More → Updates), and the morning email
 * carries ONE count line for it.
 *
 * The decision is a FIELD on the notice (`boss_task_notices.needs_her`, migration 0353), set where the
 * notice is written, from its kind and who asked — never from its words. The drain on her Mac
 * (scripts/ops/task-notices.mjs `sendNotice`) reads that field and nothing else: needs_her = 0 never
 * reaches the mail sender. Guard: tests/noticeGate.test.ts.
 */

/** Kinds that may reach her mail. Whether one goes NOW is `doorFor`: a stop goes to Simone first. */
export const EMAIL_KINDS = Object.freeze(["stopped", "could_not_do", "missing_secret", "drive_empty", "duty_not_running", "morning_missing"]);
/** Kinds that never need her: told on the Updates page and counted in the morning email. */
export const PAGE_KINDS = Object.freeze(["open_loop_reminder", "update", "slot_missed"]);

/**
 * Does this notice need her? Pure.
 *   · stopped / could_not_do / missing_secret / drive_empty → yes (may reach her mail; see `doorFor`);
 *   · "done#<n>" → yes for work she asked for, however she asked (owner, 7 Nov 2026: research she
 *     requested, a prep she asked for, a reply to her email are not noise); work a duty or an alarm
 *     started by itself (`systemStarted`) is told on the page;
 *   · "stop:<CODE>" (paused until a seat is back) → only for work she asked for; reminders, updates → no;
 *   · any notice about a repair Boss OS opened itself → no, unless it needs a key only she holds;
 *   · any kind not named here → yes: an unknown kind is never dropped (it goes to Simone first).
 */
export function needsHer({ kind, systemStarted = false, repair = false } = {}) {
  const k = String(kind ?? "");
  // REPAIRS NEVER WAIT ON HER (owner, 7 Nov 2026: Kendra's reports "should not need my constant
  // approval"). A repair Boss OS opened itself that stops, could not finish or proposes a fix goes back
  // to the team's rework, never to her inbox. Only a key or account she alone holds is hers.
  if (repair) return k === "missing_secret";
  if (EMAIL_KINDS.includes(k)) return true;
  // Work SHE asked for (by email, on a screen, or through Claude) is never noise: its answer is emailed.
  if (/^done(#|$)/.test(k)) return !systemStarted;
  if (k.startsWith("stop:")) return !systemStarted;
  if (PAGE_KINDS.includes(k)) return false;
  return true;
}

/**
 * DOES THIS NOTICE ASK HER FOR SOMETHING, or answer her? (the rest guard, 4 Dec 2026). An answer to work she asked
 * for (`done#…`, Simone's reply to her email) is never held: holding it would block her. Every other notice that
 * reaches her mail asks her to act (a stop, a could-not-do, a key, an unknown kind) and waits while she rests. Pure.
 */
export function asksHer(notice) {
  const k = String(notice?.kind ?? "");
  return !(k === "simone_result" || /^done(#|$)/.test(k));
}

/**
 * WHO STARTED IT (owner, 13 Nov 2026: "a job Boss OS started itself never asks her to restart it").
 * `input` is the task's input (object or JSON text). Work she asked for, however she asked (an email
 * to an employee, the employee page, a dated waiting-on check-in), is hers. A repair Boss OS opened
 * itself and a standing duty's own run (`duty_id`, stamped by duties/materialise.ts; `dutyRun` for a
 * task from before the stamp) are the system's. Anything else is hers: unknown fails toward telling
 * her. One definition for the Worker (queue/consumer.ts, duties/deliverReport.ts) and the morning
 * email (scripts/ops/your-day.mjs). Pure.
 */
export function startedBySystem(input, { dutyRun = false } = {}) {
  let i = input ?? {};
  if (typeof i === "string") { try { i = JSON.parse(i) ?? {}; } catch { i = {}; } }
  if (typeof i !== "object") return false;
  const repair = i.origin === "repair" && i.repair_kind !== "waiting_on";
  if (repair) return true;
  const sheAsked = typeof i.mail_id === "string" || (typeof i.from === "string" && i.from.includes("@")) || i.source === "employee_page" || i.repair_kind === "waiting_on" || i.origin === "waiting_on";
  if (sheAsked) return false;
  return i.duty_id != null || dutyRun === true;
}

/**
 * MAY THIS WORK ASK FOR HER YES? (owner, 16 Nov 2026: "Monday: 4 decisions" were Danielle's dated
 * Search Console check-ins, each card "No: nothing happens".) A dated waiting-on check-in is opened by
 * Zora's register, not by her (scripts/ops/waiting-on.mjs `actionTask`, owner 2 Nov 2026: "I'd rather
 * Danielle have not asked me anything"), so its finished result is accepted where it lands, like a
 * repair or a duty's run. `startedBySystem` still counts it as hers for one thing only: a STOP that
 * needs her own account is emailed (notices). A real decision (money, a send in her name, legal, her
 * sign-in) is raised by the work itself, never by the finished-result card. Pure.
 */
export function openedBySystem(input, opts = {}) {
  let i = input ?? {};
  if (typeof i === "string") { try { i = JSON.parse(i) ?? {}; } catch { i = {}; } }
  if (typeof i !== "object") return false;
  if (typeof i.mail_id === "string" || (typeof i.from === "string" && i.from.includes("@")) || i.source === "employee_page") return false;
  if (i.origin === "waiting_on" || (i.origin === "repair" && i.repair_kind === "waiting_on")) return true;
  return startedBySystem(i, opts);
}

/**
 * The drain's reading of a row. A page kind (a reminder, an update) never emails, whatever the row's
 * `needs_her` says: rows written before 7 Nov 2026 carry the column's default of 1 (migration 0353)
 * and were still emailed. Otherwise only an explicit 0 / false keeps it off email. Pure.
 */
export function emailsHer(notice) {
  return doorFor(notice) === "email";
}

/**
 * What Simone cannot do, by its very kind: a key, a sign-in, a folder, a private setting. A missing setting is put
 * back from the vault on her Mac by a session she asks (`npm run settings:push`); Simone's tools have no network, and
 * with an address setting gone her own email is refused, so it goes at once (#815: told within five minutes).
 */
export const OWNER_ONLY_KINDS = Object.freeze(["missing_secret", "setting_missing", "signin_paused", "drive_empty"]);

/**
 * SIMONE FIRST (owner, 27 Dec 2026: "if simone is such a full agent she would fix this and step in and this wount
 * never have reached me!!! it should only reach me if simone cant fixi t"). Where a notice goes now:
 *   · "page"   — the Updates page, never an email;
 *   · "email"  — her inbox: an answer to what she asked, something only she can do by its kind, or a stop Simone
 *                has tried and recorded she cannot clear (`tried`, written by her cannot_clear tool);
 *   · "simone" — everything else, unknown kinds included: held, unsent, and rung to Simone as a work turn
 *                (agents/stuckWork.ts). "Can only she clear it?" is Simone's judgement, read in context, never
 *                this label; while she cannot run it stays held and the quiet/stuck watch raises it.
 * Pure.
 */
export function doorFor(notice) {
  const k = String(notice?.kind ?? "");
  const v = notice?.needs_her;
  if (PAGE_KINDS.includes(k) || v === 0 || v === false || v === "0") return "page";
  if (k === "simone_result" || /^done(#|$)/.test(k) || OWNER_ONLY_KINDS.includes(k)) return "email";
  return hasTried(notice?.tried) ? "email" : "simone";
}

/** Her recorded turn, as stuckWork's putToHer writes it. A record that cannot be read is no turn. Pure. */
function hasTried(tried) {
  try {
    const record = JSON.parse(String(tried));
    return record !== null && typeof record === "object" && !Array.isArray(record);
  } catch {
    return false;
  }
}

/** How many days of updates the page shows and the morning email counts. */
export const UPDATES_DAYS = 7;
export const UPDATES_PATH = "/?tab=updates";

/** The one count, from the rows the page shows: unread reminders and unread other updates. Pure. */
export function updatesSummary(rows) {
  let reminders = 0;
  let updates = 0;
  for (const r of rows ?? []) {
    if (r.read_at != null) continue;
    if (r.kind === "open_loop_reminder") reminders += 1;
    else updates += 1;
  }
  return { updates, reminders, unread: updates + reminders };
}

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The one line, the same on the page and in the morning email; null when nothing is unread. Pure. */
export function updatesLine(summary) {
  const s = summary ?? { updates: 0, reminders: 0 };
  const bits = [];
  if (s.updates) bits.push(plural(s.updates, "update"));
  if (s.reminders) bits.push(plural(s.reminders, "reminder"));
  if (!bits.length) return null;
  return `${bits.join(", ")} on your Updates page, all just so you know.`;
}

/** The row's "Open ›": the loop, the research page, the task, or Systems. Pure. */
export function updateLink(row) {
  const id = String(row?.task_id ?? "");
  if (row?.kind === "open_loop_reminder") return `/?tab=loops&loop=${encodeURIComponent(id)}`;
  const page = /\/research\/(rpg_[A-Za-z0-9_-]{3,60})\b/.exec(String(row?.body ?? ""))?.[1];
  if (page) return `/research/${page}`;
  if (/^tsk_[a-z0-9]+$/.test(id)) return `/?task=${id}`;
  return "/?tab=systems";
}

/** A row as the page shows it: a title with no job code, and one grey sub line. Pure. */
export function updateRow(row) {
  // The job code a notice's subject ends with: a task's (tsk_…), or a campaign's ([cmp_…], [guess_…]).
  const title = String(row?.subject ?? "").replace(/\s*(?:\[?tsk_[a-z0-9]+\]?|\[[a-z]+_[a-z0-9_-]+\])\s*$/i, "").trim();
  const first = String(row?.body ?? "").split("\n").map((l) => l.trim()).find((l) => l && !/^Reply to this email/.test(l)) ?? "";
  const line = first.replace(/^What is waiting:\s*/, "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  // The weekly powers check is all of its lines and no other screen shows them, so none is cut.
  const whole = String(row?.id ?? "").startsWith("simone-powers-") ? String(row?.body ?? "").replace(/\s+/g, " ").trim() : "";
  return {
    id: String(row?.id ?? ""), kind: String(row?.kind ?? ""), from: String(row?.from_name ?? ""),
    title, line: whole || (line.length > 140 ? `${line.slice(0, 139).trimEnd()}…` : line),
    at: Number(row?.created_at ?? 0), read_at: row?.read_at == null ? null : Number(row.read_at), link: updateLink(row),
  };
}
