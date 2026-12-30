/**
 * ALERT CARDS: every Boss OS alert becomes a card for its owner first, then Simone is rung.
 *
 * Routing is one table (src/shared/boss/alertRing.mjs). This file keeps the cards and rings the boss:
 * a card of Simone's own is in her next turn at once, anyone else's once its deadline passes, and both again
 * once a day until it is closed. While Noelle is off her cards wait for her and ring nobody.
 *
 * A card is DATA, never a task. The turn it rings is a stopped-work turn (limited tools, no mail and no
 * sending tool), and it is given ids, kinds and the table's own words only: never a subject or a body.
 */
import { clearAlarm } from "./kendra";
import type { Env } from "../env";
import { newId } from "../lib/id";
import { logEvent } from "../lib/log";
import { noelleMayRun } from "../growth/noelle";
import { fileSimoneMessage, simoneDayStart } from "../agents/simone";
import { STUCK_SOURCE } from "../../../shared/boss/simoneStuck.mjs";
import { ALERT_KINDS, BOSS_SEAT, GROWTH_KINDS, alertKind, alertOwner } from "../../../shared/boss/alertRing.mjs";
import { SEAT_ADDRESSES } from "../../../shared/boss/seats/office.mjs";
import { dayIdInZone, zonedTime } from "../../../shared/boss/timezone";

export const URGENT_MS = 60 * 60_000;
const BATCH = 20;

/** When the boss is rung: never for a record, an hour for an urgent card, else the next 06:30 Central. */
export function deadlineFor(urgency: "urgent" | "normal" | "record", now: number): number | null {
  if (urgency === "record") return null;
  if (urgency === "urgent") return now + URGENT_MS;
  const [y, m, d] = dayIdInZone(now).split("-").map(Number) as [number, number, number];
  const today = zonedTime(y, m, d, 6, undefined, 30);
  // Day d+1 past the month's end rolls into the next month, and the zone is read again for that day.
  return today > now ? today : zonedTime(y, m, d + 1, 6, undefined, 30);
}

/** The seat a mail sender's name belongs to ("Noelle" is emp_growth). An unknown name is the boss's card. */
function seatOf(sender: string | null): string | null {
  const name = (sender ?? "").trim().toLowerCase();
  return Object.entries(SEAT_ADDRESSES as Record<string, string>).find(([, address]) => address.split("@")[0] === name)?.[0] ?? null;
}

export interface AlertInput {
  kind?: string | null;
  subject: string;
  sender?: string | null;
  /** What makes two raises the same alert. Without one, the subject does. */
  key?: string | null;
}

export async function raiseAlertCard(env: Env, input: AlertInput, now: number) {
  const kind = alertKind(input.kind) as keyof typeof ALERT_KINDS;
  const subject = input.subject.trim().slice(0, 160);
  const dedupe = (input.key?.trim() || subject).slice(0, 160);
  const owner = alertOwner(kind, { senderSeat: seatOf(input.sender ?? null) });
  const deadline = deadlineFor(ALERT_KINDS[kind]!.urgency, now);
  const closed = deadline === null ? now : null;
  if (closed === null) {
    const open = await env.DB.prepare(`UPDATE alert_cards SET seen = seen + 1, last_at = ? WHERE kind = ? AND dedupe = ? AND closed_at IS NULL
      RETURNING id, owner, boss, opened_at, deadline_at`).bind(now, kind, dedupe)
      .first<{ id: string; owner: string; boss: string; opened_at: number; deadline_at: number }>();
    if (open) return { id: open.id, kind, owner: open.owner, boss: open.boss, openedAt: open.opened_at, deadlineAt: open.deadline_at, again: true };
  }
  const id = newId("alc");
  await env.DB.prepare(`INSERT INTO alert_cards (id, kind, dedupe, owner, boss, sender, subject, opened_at, last_at, deadline_at, closed_at, closed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, kind, dedupe, owner, BOSS_SEAT, input.sender?.slice(0, 40) ?? null, subject, now, now, deadline, closed, closed === null ? null : "record").run();
  await logEvent(env.DB, { level: "info", scope: "queue", event: "alert_card", lane: "ops", entityId: id, detail: { kind, owner, deadline } });
  return { id, kind, owner, boss: BOSS_SEAT, openedAt: now, deadlineAt: deadline, again: false };
}

/** Give Simone one turn holding every card that is due her. One turn at a time. */
export async function ringForAlerts(env: Env, now: number): Promise<{ rung: string[] }> {
  const dayStart = simoneDayStart(now);
  // Noelle's cards wait for her while she is off. A switch that cannot be read is off, so they stay held, open.
  const waiting = (await noelleMayRun(env).catch(() => false)) ? [] : GROWTH_KINDS;
  const held = waiting.length ? `AND kind NOT IN (${waiting.map(() => "?").join(",")})` : "";
  const { results } = await env.DB.prepare(`SELECT id, kind, owner, opened_at, deadline_at FROM alert_cards
    WHERE closed_at IS NULL ${held} AND (
      (rung_at IS NULL AND (owner = boss OR deadline_at <= ?))
      OR (deadline_at <= ? AND rung_at < MAX(deadline_at, ?)))
    ORDER BY rung_at IS NOT NULL, deadline_at LIMIT ${BATCH}`)
    .bind(...waiting, now, now, dayStart).all<{ id: string; kind: string; owner: string; opened_at: number; deadline_at: number }>();
  const due = results ?? [];
  if (!due.length) return { rung: [] };
  const busy = await env.DB.prepare(`SELECT 1 AS x FROM tasks WHERE employee_id = ? AND status IN ('queued','running') AND created_at >= ?
    AND CASE WHEN json_valid(input) THEN json_extract(input, '$.unit') END = 'alerts' LIMIT 1`).bind(BOSS_SEAT, dayStart).first();
  if (busy) return { rung: [] };
  const ids = due.map((c) => c.id);
  const body = [
    "Alerts that are yours now. Each line is a record made by code: an id, a kind, its owner and whether it is past its deadline.",
    "For each: look at what the records say. If it needs a fix, file_repair with its id. When it is settled, mark_cleared with its id and what you saw. If only she can act, cannot_clear. A card you cannot settle stays open and comes back to you tomorrow.",
    "",
    ...due.map((c) => `${c.id} · ${c.kind} · owner ${c.owner} · ${c.deadline_at <= now ? "past its deadline" : "open"} · ${ALERT_KINDS[alertKind(c.kind)]!.what}`),
  ].join("\n");
  await fileSimoneMessage(env, { source: STUCK_SOURCE as "simone_stuck", unit: "alerts", stuck: ids, subject: "Alerts to clear", body },
    `simone-alerts:${now}`, now);
  await env.DB.prepare(`UPDATE alert_cards SET rung_at = ? WHERE id IN (${ids.map(() => "?").join(",")})`).bind(now, ...ids).run();
  await logEvent(env.DB, { level: "info", scope: "queue", event: "simone_rung_alerts", lane: "ops", entityId: ids[0]!, detail: { ids } });
  return { rung: ids };
}

/** Closed once, by whoever settled it. */
export async function closeAlertCard(env: Env, id: string, by: string, reason: string, now: number): Promise<boolean> {
  const done = await env.DB.prepare(`UPDATE alert_cards SET closed_at = ?, closed_by = ?, reason = ? WHERE id = ? AND closed_at IS NULL`)
    .bind(now, by.slice(0, 40), reason.slice(0, 500), id).run();
  if ((done.meta?.changes ?? 0) === 0) return false;
  await clearAlarm(env, `task:alert:${id}`, "The alert was cleared.", now);
  return true;
}

export async function listAlertCards(env: Env, now: number) {
  const { results } = await env.DB.prepare(`SELECT id, kind, owner, boss, sender, subject, opened_at, last_at, seen, deadline_at, rung_at, closed_at, closed_by, reason
    FROM alert_cards WHERE closed_at IS NULL OR opened_at >= ? ORDER BY closed_at IS NOT NULL, opened_at DESC LIMIT 200`)
    .bind(now - 7 * 86_400_000).all();
  return results ?? [];
}
