/**
 * An ask she emailed whose words a backup model has drafted, and that still waits for a full model after a day, is
 * never left waiting in silence. Each gets one card on the alert door, and because that card is heard only after a
 * full model's turn, her own alarm (her Today screen, no model) stands while any of them wait.
 */
import type { Env } from "../env";
import { raiseAlarm, clearAlarm } from "../alarms/kendra";
import { raiseAlertCard } from "../alarms/alertCards";

export const DRAFT_WAIT_MS = 24 * 60 * 60_000;
export const DRAFT_WAIT_ALARM = "mail:draft-waiting";

export async function watchWaitingDrafts(env: Env, now: number): Promise<{ waiting: number }> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM tasks WHERE status = 'queued' AND created_at <= ?
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.source') END = 'boss_inbound_mail'
       AND CASE WHEN json_valid(input) THEN json_extract(input, '$.simone_draft.text') END IS NOT NULL
     ORDER BY created_at LIMIT 100`,
  ).bind(now - DRAFT_WAIT_MS).all<{ id: string }>();
  const waiting = results ?? [];
  if (!waiting.length) {
    await clearAlarm(env, DRAFT_WAIT_ALARM, "no emailed ask is waiting with only a draft", now);
    return { waiting: 0 };
  }
  const n = waiting.length;
  await raiseAlarm(env, {
    key: DRAFT_WAIT_ALARM, kind: "owner_mail", hers: true, repair: false,
    text: `${n === 1 ? "1 ask you emailed has" : `${n} asks you emailed have`} waited more than a day with only a draft that was not sent. ${n === 1 ? "It is" : "They are"} not done yet.`,
  }, now);
  for (const { id } of waiting) {
    const key = `mail-task:${id}`;
    // Once per ask: a card she or Simone closed is not opened again.
    const carded = await env.DB.prepare(`SELECT 1 AS x FROM alert_cards WHERE kind = 'draft-waiting' AND dedupe = ? LIMIT 1`).bind(key).first();
    if (!carded) await raiseAlertCard(env, { kind: "draft-waiting", key, subject: "An emailed ask has waited a day with only a draft" }, now);
  }
  return { waiting: n };
}
