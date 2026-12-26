/**
 * Noelle's calendar and add-only live data (Open Loops f71t6a, 26 Dec 2026): Simone's paths, never a second copy.
 * She reads the calendar (an invitation's title stays hidden, it is its sender's words), adds a block with no
 * guests, and adds a record from `liveDataAdds.ADDABLE`. There is no edit and no delete, and nothing here sends.
 *
 * The caller is her broker (machine token); nothing in its body is trusted.
 */
import type { Env } from "../env";
import { sha256Hex } from "../lib/id";
import { audit } from "../lib/audit";
import { getSetting } from "../lib/settings";
import { OPERATIONS_ENABLED, operatingStopped } from "../lib/operatingStop";
import { readJsonObject } from "../router/types";
import { calendarAgenda, calendarReadWindow, mailboxAllowed, newBlockPeriod, putOnCalendar } from "../commands/google";
import { simoneAccountGate } from "./simoneAccounts";
import { addRecord } from "./liveDataAdds";
import { recordAgentDecision } from "../routes/decisions";
import { DEFAULT_MAILBOX } from "../../../shared/boss/commands/parse.mjs";
import { simoneDecision } from "../../../shared/boss/decisions/decisions.mjs";
import { NOELLE_CONTROL_KEY, readControl } from "../../../shared/boss/growth/noelleControl.mjs";
import { containsCredential } from "../../../shared/boss/service/secretLines.mjs";

export const NOELLE_DATA_TOOLS = ["calendar_agenda", "block_calendar", "add_record"] as const;
/** Calendar blocks and records together, in any 24 hours. */
export const NOELLE_DAILY_WRITES = 10;
const ALLOWED = { calendar_agenda: ["from", "to", "calendar"], block_calendar: ["title", "date", "through", "at", "minutes", "calendar", "reason"] };

const refuse = (code: string) => ({ ok: false as const, code });

// The same rule as her control row, asked again by the statement that writes: a missing row is "run".
const MAY_WRITE = `${OPERATIONS_ENABLED} AND NOT EXISTS (SELECT 1 FROM settings WHERE key = ? AND value <> ''
  AND CASE WHEN json_valid(value) THEN json_extract(value, '$.state') IS NOT 'run' ELSE 1 END)`;

async function running(env: Env): Promise<boolean> {
  return !await operatingStopped(env.DB) && readControl(await getSetting(env.DB, NOELLE_CONTROL_KEY)).state === "run";
}

/** A lost decision row never fails her write: recordAgentDecision logs it by name. */
const decided = (env: Env, d: Record<string, unknown>, reason: string, key: string) =>
  recordAgentDecision(env.DB, { ...d, by: "Noelle", business: "personal", why: reason.slice(0, 600), source: "agent", source_ref: `noelle:${key}` });

export async function noelleDataTool(env: Env, request: unknown, now: number) {
  if (!await running(env)) return refuse("NOELLE_NOT_RUNNING");
  const body = (request && typeof request === "object" ? request : {}) as { run?: unknown; tool?: unknown; task?: unknown };
  if (typeof body.run !== "string" || !/^noelle-[A-Za-z0-9._-]{1,80}$/.test(body.run)) return refuse("NOELLE_RUN_REQUIRED");
  if (!(NOELLE_DATA_TOOLS as readonly unknown[]).includes(body.tool)) return refuse("TOOL_NOT_ALLOWED");
  const tool = body.tool as (typeof NOELLE_DATA_TOOLS)[number];
  const task = body.task && typeof body.task === "object" && !Array.isArray(body.task) ? JSON.stringify(body.task) : "";
  const args = task && task.length <= 8000 ? readJsonObject(task) : null;
  if (!args) return refuse("NOELLE_ARGUMENTS_REQUIRED");
  if (tool !== "add_record" && Object.keys(args).some((k) => !ALLOWED[tool].includes(k))) return refuse("NOELLE_ARGUMENTS_UNKNOWN");

  if (tool !== "calendar_agenda") {
    const used = await env.DB.prepare(`SELECT COUNT(*) AS n FROM audit_log WHERE ts > ? AND actor = 'Noelle'
      AND action IN ('record.added', 'calendar.blocked')`).bind(now - 86_400_000).first<{ n: number }>();
    if (!used || used.n >= NOELLE_DAILY_WRITES) return refuse("NOELLE_DAILY_LIMIT");
  }

  if (tool === "add_record") {
    const added = await addRecord(env, { task }, { run: MAY_WRITE, from: "(SELECT 1)", lease: [NOELLE_CONTROL_KEY], actor: "Noelle" }, now);
    const d = simoneDecision("add_record", added);
    if (d && added.ok) await decided(env, d, String(args.reason), `record:${added.receipt}`);
    return added;
  }

  const calendar = String(args.calendar ?? DEFAULT_MAILBOX).toLowerCase();
  if (!mailboxAllowed(calendar)) return refuse("CALENDAR_NOT_LISTED");

  if (tool === "calendar_agenda") {
    const window = calendarReadWindow(args.from, args.to);
    if (!window) return refuse("CALENDAR_WINDOW_REQUIRED");
    if (!await simoneAccountGate(env, calendar, "calendar", now)) return refuse("GOOGLE_ACCOUNT_OFF");
    try {
      const result = await calendarAgenda(env, calendar, window.start, window.end, true, true);
      if (!result.ok) return refuse("CALENDAR_UNAVAILABLE");
      if (containsCredential(JSON.stringify(result), env)) return refuse("SECRET_OUTPUT");
      return { ...result, receipt: tool };
    } catch {
      return refuse("CALENDAR_UNAVAILABLE");
    }
  }

  const title = typeof args.title === "string" ? args.title.trim() : "";
  if (!title || title.length > 120) return refuse("CALENDAR_TITLE_REQUIRED");
  const reason = typeof args.reason === "string" ? args.reason.trim() : "";
  if (!reason || reason.length > 500) return refuse("CALENDAR_REASON_REQUIRED");
  if (containsCredential(`${title}\n${reason}`, env)) return refuse("CALENDAR_HOLDS_A_SECRET");
  const period = newBlockPeriod(args, now);
  if (!period) return refuse("CALENDAR_BLOCK_TIME_REQUIRED");
  if (!await simoneAccountGate(env, calendar, "calendar", now)) return refuse("GOOGLE_ACCOUNT_OFF");
  // The same block asked twice is one event. Its title is not her words (Noelle reads the web), so it is marked
  // as the marker herOwnEvent reads: no later run takes it for hers.
  const eventId = (await sha256Hex(JSON.stringify(["noelle-calendar-block", calendar, title, period.start, period.end]))).slice(0, 32);
  if (!await running(env)) return refuse("NOELLE_NOT_RUNNING");
  try {
    const put = await putOnCalendar(env, { mailbox: calendar, eventId, title, ...period, where: null, note: "", mailWords: true });
    if (!put.ok) return refuse("CALENDAR_UNAVAILABLE");
  } catch {
    return refuse("CALENDAR_UNAVAILABLE");
  }
  const logged = await env.DB.prepare(`SELECT 1 FROM audit_log WHERE action = 'calendar.blocked' AND entity_id = ?`).bind(eventId).first();
  if (!logged) {
    await audit(env.DB, { actor: "Noelle", lane: "ops", entityType: "calendar_event", entityId: eventId, action: "calendar.blocked",
      detail: { calendar, title, start: period.start, end: period.end, reason } });
  }
  const day = period.allDay ? String(period.start) : new Date(period.start as number).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  await decided(env, { what: `Put "${title}" on your calendar, ${day}`, kind: "her-taste", undo: "Delete the event in Google Calendar; Noelle cannot" },
    reason, `calendar:${eventId}`);
  return { ok: true as const, receipt: eventId, title, calendar,
    ...(period.allDay ? { date: period.start, through: args.through ?? args.date } : { start: period.start, end: period.end }) };
}
