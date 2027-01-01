/**
 * An ask she emailed that is still not done after a day is never left waiting in silence, whether a backup model
 * drafted it or nothing did. Each gets one card on the alert door, and because that card is heard only after a full
 * model's turn, her own alarm (her Today screen, no model) names them and stands while any of them wait. A job she
 * stopped (cancelled), held or took over is hers, and is not counted.
 */
import type { Env } from "../env";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { raiseAlertCard } from "../alarms/alertCards";
import { SIMONE_AVAILABLE } from "./simone";

export const DRAFT_WAIT_MS = 24 * 60 * 60_000;
export const DRAFT_WAIT_ALARM = "mail:draft-waiting";

const NAMED = 3;

export async function watchWaitingDrafts(env: Env, now: number): Promise<{ waiting: number }> {
  // A job booked for later waits from its start, not from the day it was booked. A running job still waits.
  const { results } = await env.DB.prepare(
    `SELECT id, title, json_extract(input, '$.subject') AS subject, json_extract(input, '$.simone_draft.text') IS NOT NULL AS drafted
       FROM (SELECT id, title, status, created_at, CASE WHEN json_valid(input) THEN input ELSE '{}' END AS input FROM tasks
              WHERE status IN ('queued', 'running'))
      WHERE json_extract(input, '$.source') = 'boss_inbound_mail' AND ${SIMONE_AVAILABLE}
        AND COALESCE(CAST(strftime('%s', json_extract(input, '$.not_before.at')) AS INTEGER) * 1000, created_at) <= ?
      ORDER BY created_at, id LIMIT 100`,
  ).bind(now - DRAFT_WAIT_MS).all<{ id: string; title: string; subject: string | null; drafted: number }>();
  const waiting = results ?? [];
  const first = waiting[0];
  if (!first) {
    await clearAlarm(env, DRAFT_WAIT_ALARM, "no emailed ask has waited more than a day", now);
    return { waiting: 0 };
  }
  const n = waiting.length;
  const name = (t: { title: string; subject: string | null }) => `"${String(t.subject || t.title).trim().slice(0, 80)}"`;
  const names = waiting.slice(0, NAMED).map(name).join(", ") + (n > NAMED ? ` and ${n - NAMED} more` : "");
  const drafted = first.drafted ? "A draft is saved on its page and was not sent." : "Nothing is drafted yet.";
  await raiseAlarm(env, {
    key: DRAFT_WAIT_ALARM, kind: "owner_mail", hers: true, repair: false, subject_id: first.id,
    text: n === 1
      ? `An ask you emailed has waited more than a day and is not done: ${names}. ${drafted}`
      : `${n} asks you emailed have waited more than a day and are not done: ${names}. The link opens the oldest.`,
  }, now);
  for (const { id } of waiting) {
    const key = `mail-task:${id}`;
    // Once per ask: a card she or Simone closed is not opened again.
    const carded = await env.DB.prepare(`SELECT 1 AS x FROM alert_cards WHERE kind = 'draft-waiting' AND dedupe = ? LIMIT 1`).bind(key).first();
    if (!carded) await raiseAlertCard(env, { kind: "draft-waiting", key, subject: "An emailed ask has waited a day and is not done" }, now);
  }
  return { waiting: n };
}
