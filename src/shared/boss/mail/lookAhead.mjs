/**
 * THE WEEK AHEAD, FROM SIMONE (27 Dec 2026, the parity gap with West Peek OS's chief of staff).
 * Monday's morning email carries one short section: what only the owner can do, what is due in the
 * next seven days, the meetings ahead, and what closed or appeared on the list last week. It replaces
 * the old Monday "This week" deadline list. Never a second email, never a model: every line is a row
 * or a calendar event the server already holds, and dates are Central calendar days, so a clock
 * change cannot move a row into or out of a week.
 *
 * A source that could not be read is said in one line. Nothing to say and everything read: no section.
 * Parked, growth, proving, check and paused-business rows never show, and nothing already shown
 * higher up in the same email is said twice.
 */

import { dayOf } from "../schedule/clock.mjs";
import { isPausedBusiness } from "../businessMap.mjs";
import { HER, isDay, loopKey, systemRow, trulyHers, PAGE_PATH } from "../openLoops/openLoops.mjs";
import { dedupeEvents, isAttending, others } from "../meetingPrep/prep.mjs";
import { cleanText, lineProblems } from "./plain.mjs";

export const LOOK_AHEAD_TITLE = "Your week ahead, from Simone";
export const OPEN_TASK_STATUSES = Object.freeze(["queued", "running", "awaiting_approval", "classified", "assigned"]);
const CAPS = Object.freeze({ needs: 5, due: 5, meetings: 3, closed: 3, added: 3 });

const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const weekdayOf = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** The line as she reads it, or the same line without the words that cannot be shown: never dropped. */
function say(lead, words, tail = "") {
  const line = `${lead}: ${cleanText(words).replace(/[.!?]+$/, "")}${tail}.`;
  return lineProblems(line).length ? `${lead}: one item whose title cannot be shown here.` : line;
}

export function lookAheadSection({ facts, events, calendarFailed = 0, today, shown = {}, decideCount = 0, her = [], time, guestName, origin }) {
  const to = addDays(today, 6);
  const since = addDays(today, -7);
  const inWeek = (d) => isDay(d) && d >= today && d <= to;
  const lastWeek = (ms) => Number.isFinite(ms) && dayOf(ms) >= since && dayOf(ms) < today;
  const loopLink = (l) => [{ label: "Open it", url: `${origin}${PAGE_PATH}&loop=${encodeURIComponent(l.id)}` }];
  const unread = [];
  let cut = false;
  const capped = (list, max) => {
    if (list.length > max) cut = true;
    return list.slice(0, max);
  };

  const tasks = facts?.tasks ?? null;
  const loops = facts?.loops ?? null;
  if (!facts) unread.push("Your jobs and Open Loops list could not be read for the week ahead, so treat them as unknown.");
  else {
    if (!tasks) unread.push("Jobs with due dates could not be read, so one may be missing.");
    if (!loops) unread.push("Your Open Loops list could not be read, so what is due and what changed may be missing.");
  }
  if (!Array.isArray(events)) unread.push("Your calendars could not be read, so meetings are missing here.");
  else if (calendarFailed > 0) unread.push("At least one of your calendars could not be read, so a meeting may be missing.");

  // ── the list ────────────────────────────────────────────────────────────────
  const rows = (loops ?? []).filter((l) => !isPausedBusiness(l.business) && String(l.title ?? "").trim());
  const stillOpen = new Set(rows.filter((l) => l.status === "open").map((l) => l.id));
  const live = rows.filter((l) => l.status === "open" && (l.section === "not_finished" || l.section === "decide") && !l.is_check);
  const said = new Set();
  const once = (list) => list.filter((l) => {
    const key = loopKey(l.title);
    if (said.has(key) || shown.loopIds?.has(l.id) || shown.saidTitle?.(l.title)) return false;
    said.add(key);
    return true;
  });
  const soonest = (l) => [l.due_date, l.next_date].filter(inWeek).sort()[0] ?? null;
  const byDay = (a, b) => String(a.day ?? "9999").localeCompare(String(b.day ?? "9999"));

  const needs = capped(
    once(live.filter((l) => trulyHers(l) && !(l.blocked_by && stillOpen.has(l.blocked_by)))
      .map((l) => ({ ...l, day: soonest(l) }))
      .filter((l) => l.day || l.section === "decide")
      .sort(byDay)),
    CAPS.needs,
  ).map((l) => ({ text: say(l.day ? `Only you, ${weekdayOf(l.day)}` : "Only you, needs your call", l.title), links: loopLink(l) }));

  const dueTasks = (tasks ?? [])
    .map((t) => ({ day: String(t.due ?? "").slice(0, 10), task: t }))
    .filter((d) => inWeek(d.day) && OPEN_TASK_STATUSES.includes(d.task.status))
    .map(({ day, task }) => ({ day, item: { text: say(`Due ${weekdayOf(day)}`, task.title, task.employee_name ? ` (${task.employee_name})` : ""), links: [{ label: "Open it", url: `${origin}/?task=${encodeURIComponent(task.id)}` }] } }));
  const dueRows = capped(once(live.filter((l) => l.owner !== HER && !systemRow(l) && inWeek(l.due_date)))
    .map((l) => ({ day: l.due_date, item: { text: say(`Due ${weekdayOf(l.due_date)}`, l.title), links: [] } }))
    .sort(byDay), CAPS.due);
  // Every dated job keeps its line and its link, never cut for room: the Monday list this replaces had both.
  const due = [...dueTasks, ...dueRows].sort(byDay).map((d) => d.item);

  // ── the calendar (today's calls have their own line higher up) ──────────────
  const meetings = capped(
    dedupeEvents((events ?? []).filter((e) => !e.all_day && dayOf(e.scheduled_at) > today && dayOf(e.scheduled_at) <= to))
      .filter((e) => isAttending(e, her) && others(e, her).length),
    CAPS.meetings,
  ).map((e) => {
    const people = others(e, her).map(guestName).filter(Boolean);
    const names = people.slice(0, 3).join(", ") + (people.length > 3 ? " and others" : "");
    return { text: say(`Meeting ${weekdayOf(dayOf(e.scheduled_at))} ${time(e.scheduled_at)}`, String(e.title ?? "").trim() || "Untitled", names ? ` with ${names}` : ""), links: [] };
  });

  // ── what changed: last week's seven days, so two Mondays never tell one row twice ──
  const change = (lead, list, max) => capped(once(list), max).map((l) => ({ text: say(lead, l.title), links: [] }));
  const closed = change("Closed last week", rows.filter((l) => l.status === "closed" && !systemRow(l) && lastWeek(l.closed_at)).sort((a, b) => b.closed_at - a.closed_at), CAPS.closed);
  const added = change("New last week", rows.filter((l) => l.status === "open" && (l.section === "not_finished" || l.section === "decide") && !l.is_check && !systemRow(l) && lastWeek(l.created_at)).sort((a, b) => b.created_at - a.created_at), CAPS.added);

  const body = [...needs, ...due, ...meetings, ...closed, ...added];
  if (!body.length && !unread.length) return null;
  const top = body.length && decideCount ? [{ text: decideCount === 1 ? "Only you: the decision at the top of this email." : `Only you: the ${decideCount} decisions at the top of this email.`, links: [] }] : [];
  const items = [
    ...top,
    ...body,
    ...(cut ? [{ text: "There is more on your list than fits here.", links: [] }] : []),
    ...unread.map((text) => ({ text, links: [] })),
  ];
  return { title: LOOK_AHEAD_TITLE, items, link: { label: "Open your list ›", url: `${origin}${PAGE_PATH}` }, empty: null };
}

/** What the email says when the section itself breaks: the email still goes. */
export const lookAheadBroke = () => ({ title: LOOK_AHEAD_TITLE, items: [{ text: "The week ahead could not be put together today, so treat it as unknown.", links: [] }], link: null, empty: null });
